package app.soundclaude.android.features

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.soundclaude.android.audio.Ev
import app.soundclaude.android.audio.Player
import app.soundclaude.android.core.Api
import app.soundclaude.android.core.Playlist
import app.soundclaude.android.core.Prefs
import app.soundclaude.android.core.ScError
import app.soundclaude.android.core.Store
import app.soundclaude.android.core.Track
import app.soundclaude.android.core.User
import app.soundclaude.android.core.codeOf
import app.soundclaude.android.core.json
import app.soundclaude.android.core.ru
import app.soundclaude.android.core.trackOf
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonPrimitive
import java.text.Collator
import java.text.Normalizer
import java.time.LocalDate
import java.time.format.TextStyle
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.random.Random

/** A saved list anybody on screen can follow: reading [rev] subscribes to it. */
abstract class Live {
    protected var rev by mutableIntStateOf(0)
    protected fun changed() { rev++ }
    protected fun follow() = rev
}

// ---------------------------------------------------------------- folders
/** Folders for tracks. They live on this phone and never touch the account. */
object Folders : Live() {
    @Serializable data class Folder(val id: String, val name: String, val tracks: List<Track> = emptyList())

    private var items: List<Folder> = emptyList()
    fun init() { items = Store.load<List<Folder>>("folders") ?: emptyList(); changed() }
    private fun put(l: List<Folder>) { items = l; Store.save("folders", l); changed() }

    val all: List<Folder> get() { follow(); return items }
    fun get(id: String) = all.find { it.id == id }
    fun create(name: String, t: Track? = null): String {
        val id = "f" + System.currentTimeMillis().toString(36)
        put(items + Folder(id, name, listOfNotNull(t?.slim())))
        return id
    }
    /** Puts the track in or takes it out; true if it is inside now. */
    fun flip(id: String, t: Track): Boolean {
        var inside = false
        put(items.map { f ->
            if (f.id != id) f
            else if (f.tracks.any { it.id == t.id }) f.copy(tracks = f.tracks.filter { it.id != t.id })
            else { inside = true; f.copy(tracks = listOf(t.slim()) + f.tracks) }
        })
        return inside
    }
    fun rename(id: String, name: String) = put(items.map { if (it.id == id) it.copy(name = name) else it })
    fun remove(id: String) = put(items.filter { it.id != id })

    /** Folders from the other device: same id or name is one folder. */
    fun merge(other: List<Folder>) {
        val out = items.toMutableList()
        for (f in other) {
            val i = out.indexOfFirst { it.id == f.id || it.name == f.name }
            if (i < 0) out.add(f) else out[i] = out[i].copy(tracks = (out[i].tracks + f.tracks).distinctBy { it.id })
        }
        put(out)
    }
}

// ---------------------------------------------------------------- playlists
/** Playlists made in the app. SoundCloud wants a captcha for changes to the
    account's own ones, so those are shown but not edited. */
object Lists : Live() {
    @Serializable data class Own(val id: String, val title: String, val tracks: List<Track> = emptyList())

    private var items: List<Own> = emptyList()
    fun init() { items = Store.load<List<Own>>("playlists") ?: emptyList(); changed() }
    private fun put(l: List<Own>) { items = l; Store.save("playlists", l); changed() }

    fun raw() = items
    fun isLocal(id: String) = id.startsWith("local-")
    val all: List<Playlist> get() { follow(); return items.map(::view) }
    fun open(id: String): Playlist { follow(); return view(items.find { it.id == id } ?: throw ScError("http_404")) }

    private fun view(l: Own) = Playlist(
        id = JsonPrimitive(l.id), kind = "playlist", title = l.title, artwork_url = l.tracks.firstOrNull { it.artwork_url != null }?.artwork_url,
        track_count = l.tracks.size, duration = l.tracks.sumOf { it.duration }, tracks = l.tracks)

    fun create(title: String, tracks: List<Track> = emptyList()): String {
        val id = "local-" + System.currentTimeMillis().toString(36)
        put(listOf(Own(id, title, tracks.map { it.slim() })) + items)
        return id
    }
    fun add(id: String, t: Track): Boolean {
        val l = items.find { it.id == id } ?: return false
        if (l.tracks.any { it.id == t.id }) return false
        put(items.map { if (it.id == id) it.copy(tracks = it.tracks + t.slim()) else it })
        return true
    }
    fun drop(id: String, t: Track) = put(items.map { l -> if (l.id == id) l.copy(tracks = l.tracks.filter { it.id != t.id }) else l })
    fun rename(id: String, title: String) = put(items.map { if (it.id == id) it.copy(title = title) else it })
    fun remove(id: String) = put(items.filter { it.id != id })
    fun merge(other: List<Own>) {
        val out = items.toMutableList()
        for (p in other) {
            val i = out.indexOfFirst { it.id == p.id }
            if (i < 0) out.add(p) else out[i] = out[i].copy(tracks = (out[i].tracks + p.tracks).distinctBy { it.id })
        }
        put(out)
    }

    val sorts = listOf("new" to "Сначала новые", "old" to "Сначала старые", "title" to "По названию",
        "artist" to "По исполнителю", "short" to "Сначала короткие", "long" to "Сначала длинные")

    fun arrange(tracks: List<Track>, q: String, sort: String): List<Track> {
        val words = q.lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() }
        val list = tracks.filter { t -> val s = "${t.title} ${t.artist} ${t.genre ?: ""}".lowercase(); words.all { it in s } }
        val by = Collator.getInstance(ru).apply { strength = Collator.PRIMARY }
        return when (sort) {
            "title" -> list.sortedWith { a, b -> by.compare(a.title, b.title) }
            "artist" -> list.sortedWith { a, b -> by.compare(a.artist, b.artist) }
            "old" -> list.reversed()
            "short" -> list.sortedBy { it.duration }
            "long" -> list.sortedByDescending { it.duration }
            else -> list
        }
    }
}

// ---------------------------------------------------------------- hidden
/** "Don't show this": left out of selections and similar music. */
object Blocked : Live() {
    @Serializable data class T(val title: String = "", val artist: String = "")
    @Serializable data class U(val name: String = "")
    @Serializable data class Data(val tracks: Map<String, T> = emptyMap(), val users: Map<String, U> = emptyMap())
    data class Entry(val user: Boolean, val id: String, val name: String, val sub: String)

    private var data = Data()
    fun init() { data = Store.load<Data>("blocked") ?: Data(); changed() }
    private fun put(d: Data) { data = d; Store.save("blocked", d); changed() }

    fun raw() = data
    fun hasUser(id: Long?) = id != null && data.users.containsKey(id.toString())
    fun has(t: Track) = data.tracks.containsKey(t.key) || hasUser(t.user?.id)
    fun keep(l: List<Track>) = l.filter { !has(it) }
    fun add(t: Track) = put(data.copy(tracks = data.tracks + (t.key to T(t.title, t.artist))))
    fun add(u: User) = put(data.copy(users = data.users + (u.id.toString() to U(u.username))))
    fun remove(e: Entry) = put(if (e.user) data.copy(users = data.users - e.id) else data.copy(tracks = data.tracks - e.id))
    fun merge(d: Data) = put(Data(data.tracks + d.tracks, data.users + d.users))
    val entries: List<Entry> get() {
        follow()
        return data.users.map { (id, u) -> Entry(true, id, u.name, "Исполнитель целиком") } +
            data.tracks.map { (id, t) -> Entry(false, id, t.title, t.artist) }
    }
}

// ---------------------------------------------------------------- smart shuffle
/** Remembers which tracks get listened to the end and which get skipped. */
object Taste {
    private var data = LinkedHashMap<String, List<Int>>()         // id -> [finished, skipped]
    private var id: String? = null
    private var heard = 0.0
    private var length = 0.0
    private var last = 0L

    fun init() {
        data = LinkedHashMap(Store.load<Map<String, List<Int>>>("taste") ?: emptyMap())
        Player.on(Ev.Time) {
            val now = System.currentTimeMillis(); val dt = (now - last) / 1000.0
            last = now
            if (Player.playing && Player.startAt == null && dt > 0 && dt < 2) { heard += dt * Player.rate; length = Player.duration }
        }
        Player.on(Ev.Track) {
            id?.let { if (heard > 2 && length > 0) { if (heard >= length * 0.75) note(it, 0) else if (heard < min(30.0, length * 0.35)) note(it, 1) } }
            id = Player.current?.id
            heard = 0.0; length = 0.0
        }
    }

    private fun note(id: String, k: Int) {
        val e = (data.remove(id) ?: listOf(0, 0)).toMutableList()
        e[k] = min(30, e[k] + 1)
        data[id] = e                                              // newest last
        if (data.size > 4000) data.keys.take(500).forEach { data.remove(it) }
        Store.save("taste", data.toMap())
    }

    /** Liked-by-behaviour tracks tend to come first, and one artist does not
        play twice in a row when that can be avoided. */
    fun <T> shuffle(list: List<T>, track: (T) -> Track): List<T> {
        if (!Prefs.smart) return list.shuffled()
        val out = list.map { x ->
            val (done, skip) = data[track(x).key] ?: listOf(0, 0)
            x to Random.nextDouble().pow(1 / max(0.15, min(4.0, (1.0 + done) / (1 + 1.5 * skip))))
        }.sortedByDescending { it.second }.map { it.first }.toMutableList()
        fun who(x: T) = track(x).user?.id
        for (i in 1 until out.size) {
            if (who(out[i]) == null || who(out[i]) != who(out[i - 1])) continue
            val j = (i + 1 until out.size).firstOrNull { who(out[it]) != who(out[i - 1]) } ?: continue
            out.add(i, out.removeAt(j))
        }
        return out
    }
    fun shuffle(list: List<Track>) = shuffle(list) { it }
}

// ---------------------------------------------------------------- statistics
/** Counted on this phone, never sent anywhere. */
object Stats : Live() {
    @Serializable data class Data(val days: Map<String, Map<String, Double>> = emptyMap(), val tracks: Map<String, Track> = emptyMap())
    class Bar(val key: String, val label: String, val name: String) { var sec = 0.0 }
    class Summary(val bars: List<Bar>, val tracks: List<Pair<Track, Double>>, val artists: List<Pair<User, Double>>) { val total = bars.sumOf { it.sec } }

    private var days = HashMap<String, HashMap<String, Double>>()
    private var tracks = HashMap<String, Track>()
    private var last = 0L
    private var unsaved = 0.0

    fun init() {
        val d = Store.load<Data>("stats") ?: Data()
        val old = LocalDate.now().minusDays(400).toString()
        d.days.filterKeys { it >= old }.forEach { (k, v) -> days[k] = HashMap(v) }
        val used = days.values.flatMapTo(HashSet()) { it.keys }
        d.tracks.filterKeys { it in used }.forEach { (k, v) -> tracks[k] = v }
        Player.on(Ev.Time) {
            val now = System.currentTimeMillis(); val dt = (now - last) / 1000.0
            last = now
            val q = Player.current
            if (q == null || !Player.playing || Player.startAt != null || dt <= 0 || dt > 2) return@on
            val day = days.getOrPut(LocalDate.now().toString()) { HashMap() }
            day[q.id] = (day[q.id] ?: 0.0) + dt
            if (q.id !in tracks) tracks[q.id] = q.track.slim()
            unsaved += dt
            if (unsaved > 30) save()
        }
        Player.on(Ev.State) { if (!Player.playing) save() }
    }

    fun snapshot() = Data(days.mapValues { (_, v) -> v.mapValues { Math.round(it.value * 100) / 100.0 } }, tracks.toMap())
    private fun save() { if (unsaved > 0) { unsaved = 0.0; Store.save("stats", snapshot()); changed() } }
    fun clear() { days.clear(); tracks.clear(); Store.save("stats", Data()); changed() }

    /** Days from the other device. The larger number wins instead of adding up,
        so moving the same library twice does not double it. */
    fun merge(d: Data) {
        for ((day, list) in d.days) { val mine = days.getOrPut(day) { HashMap() }; for ((id, s) in list) mine[id] = max(mine[id] ?: 0.0, s) }
        for ((id, t) in d.tracks) tracks.putIfAbsent(id, t)
        Store.save("stats", snapshot()); changed()
    }

    fun heard(): List<Track> = tracks.values.toList()
    fun recent(n: Long): Set<String> {
        val from = LocalDate.now().minusDays(n).toString()
        return days.filterKeys { it >= from }.values.flatMapTo(HashSet()) { d -> d.filterValues { it > 15 }.keys }
    }

    fun summary(period: String): Summary {
        follow()
        val now = LocalDate.now()
        fun cap(s: String) = s.trimEnd('.')
        val bars = if (period == "all") (11 downTo 0).map {
            val d = now.withDayOfMonth(1).minusMonths(it.toLong())
            Bar(d.toString().take(7), cap(d.month.getDisplayName(TextStyle.SHORT_STANDALONE, ru)), "${d.month.getDisplayName(TextStyle.FULL_STANDALONE, ru)} ${d.year}")
        } else {
            val n = if (period == "week") 7 else 30
            (n - 1 downTo 0).map {
                val d = now.minusDays(it.toLong())
                Bar(d.toString(), if (n == 7) cap(d.dayOfWeek.getDisplayName(TextStyle.SHORT, ru)) else if (it % 5 == 0) d.dayOfMonth.toString() else "",
                    "${d.dayOfWeek.getDisplayName(TextStyle.FULL, ru)}, ${d.dayOfMonth} ${d.month.getDisplayName(TextStyle.FULL, ru)}")
            }
        }
        val per = HashMap<String, Double>()
        for ((day, list) in days) {
            val bar = bars.find { day.startsWith(it.key) } ?: continue
            for ((id, s) in list) { bar.sec += s; per[id] = (per[id] ?: 0.0) + s }
        }
        val top = per.mapNotNull { (id, s) -> tracks[id]?.let { it to s } }.sortedByDescending { it.second }
        val artists = top.filter { it.first.user != null }.groupBy { it.first.user!!.id }.map { (_, l) -> l[0].first.user!! to l.sumOf { it.second } }
        return Summary(bars, top, artists.sortedByDescending { it.second })
    }
}

// ---------------------------------------------------------------- search in one's own music
object Mine {
    private var at = 0L
    private var user = 0L
    private var pool: CompletableDeferred<List<Track>>? = null
    fun forget() { pool = null }

    private suspend fun whole(path: String): Pair<List<Track>, Boolean> {
        val out = ArrayList<Track>()
        try {
            var p = Api.page(path, mapOf("linked_partitioning" to "1", "limit" to "200"))
            for (n in 0..40) { p.items.mapNotNullTo(out, ::trackOf); p = Api.page(p.next ?: break) }
        } catch (_: ScError) { return out to false }
        return out to true
    }

    private suspend fun load(me: User): List<Track> {
        pool?.let { if (user == me.id && System.currentTimeMillis() - at < 600_000) return it.await() }
        val mine = CompletableDeferred<List<Track>>()
        pool = mine; user = me.id; at = System.currentTimeMillis()
        try {
            val (likes, history) = coroutineScope {
                listOf(async { whole("/users/${me.id}/track_likes") }, async { whole("/me/play-history/tracks") }).awaitAll()
            }
            if (!likes.second || !history.second) at -= 570_000           // incomplete: try again soon
            mine.complete(likes.first + history.first)
        } catch (e: Throwable) { if (pool === mine) pool = null; mine.complete(emptyList()); throw e }
        return mine.await()
    }

    private fun fold(s: String) = Normalizer.normalize(s.lowercase(), Normalizer.Form.NFKC).replace('ё', 'е')

    suspend fun find(me: User, q: String, limit: Int = 8): List<Track> {
        val words = fold(q).split(Regex("\\s+")).filter { it.isNotEmpty() }
        if (words.isEmpty()) return emptyList()
        val remote = load(me)
        return (Account.pendingLiked() + remote + Offline.tracks + Stats.heard()).asSequence()
            .filter { t -> val hay = fold("${t.title} ${t.artist}"); words.all { it in hay } }
            .distinctBy { it.id }.take(limit).toList()
    }
}

// ---------------------------------------------------------------- what is gone
/** Liked tracks disappear from SoundCloud: notices it and helps to find the
    same music uploaded again. The file has the desktop's shape. */
object Rescue : Live() {
    @Serializable data class Info(val title: String = "", val artist: String = "", val duration: Long = 0, val art: String = "", val url: String = "")
    @Serializable data class Gone(val id: String, val why: String = "deleted", val found: Long = 0, val title: String = "", val artist: String = "", val duration: Long = 0, val art: String = "", val url: String = "")
    @Serializable data class Data(val user: Long = 0, val at: Long = 0, val tracks: Map<String, Info> = emptyMap(), val gone: List<Gone> = emptyList())

    private var data = Data()
    private var busy = false
    val gone: List<Gone> get() { follow(); return data.gone }
    val why = mapOf("deleted" to "удалён", "private" to "закрыт автором", "blocked" to "больше не играет")

    private fun put(d: Data) { data = d; Store.save("likes-seen", d); changed() }
    fun use(user: Long) { data = Store.load<Data>("likes-seen")?.takeIf { it.user == user } ?: Data(user); changed() }
    fun hide(g: Gone) = put(data.copy(gone = data.gone - g))
    /** The user took the like off themselves: that is not a loss. */
    fun forget(id: String) { if (id in data.tracks) put(data.copy(tracks = data.tracks - id)) }

    /** Compares the likes with what was there last time. Returns how many are newly gone. */
    suspend fun scan(user: Long, force: Boolean = false): Int {
        if (busy || data.user != user) return 0
        if (!force && System.currentTimeMillis() - data.at < 6 * 3600_000) return 0
        busy = true
        try {
            val now = LinkedHashMap<String, Track>()
            var p = Api.page("/users/$user/track_likes", mapOf("linked_partitioning" to "1", "limit" to "200"))
            var n = 0
            while (true) {
                p.items.mapNotNull(::trackOf).forEach { now[it.key] = it }
                val next = p.next ?: break
                if (n++ > 150) throw ScError("too_many")
                p = Api.page(next)
            }
            if (data.user != user) return 0
            val known = HashMap(data.tracks)
            if (now.isEmpty() && known.size > 3) return 0                // an empty answer is more likely a hiccup
            val lost = ArrayList<Gone>()
            fun lose(id: String, why: String) {
                val t = known.remove(id) ?: return
                if (data.gone.none { it.id == id }) lost.add(0, Gone(id, why, System.currentTimeMillis(), t.title, t.artist, t.duration, t.art, t.url))
            }
            for (id in data.tracks.keys.filter { it !in now }.take(60)) {
                try {
                    if (Api.obj<Track>("/tracks/$id").playable) known.remove(id) else lose(id, "blocked")     // still there: the like was taken off
                } catch (e: ScError) {
                    if (e.code == "http_404") lose(id, "deleted")
                    else if (e.code == "http_403") lose(id, "private")
                    else if (e.code == "network" || e.code == "http_429") break
                }
            }
            for ((id, t) in now) {
                if (t.playable) known[id] = Info(t.title, t.artist, t.duration, t.artwork_url?.replace("-large", "-t67x67") ?: "", t.permalink_url ?: "")
                else lose(id, "blocked")
            }
            if (data.user != user) return 0
            put(Data(user, System.currentTimeMillis(), known, (lost + data.gone).filter { now[it.id]?.playable != true }.take(500)))
            return lost.size
        } finally { busy = false }
    }

    private fun words(s: String) = s.lowercase().replace(Regex("[(\\[].*?[)\\]]"), " ").split(Regex("[^\\p{L}\\p{N}]+")).filter { it.length > 1 }

    fun rank(g: Gone, found: List<Track>): List<Track> {
        val want = words(g.title).toSet(); val who = words(g.artist).toSet()
        return found.filter { it.playable && it.key != g.id }.mapNotNull { t ->
            val have = words("${t.title} ${t.artist}").toSet()
            val hit = want.count { it in have }.toDouble() / max(1, want.size)
            val off = abs(t.duration - g.duration) / 1000
            if (hit < 0.5) null else t to hit * 3 + (if (off < 3) 2 else if (off < 15) 1 else 0) + (if (who.any { it in have }) 1 else 0)
        }.sortedWith(compareByDescending<Pair<Track, Double>> { it.second }.thenByDescending { it.first.playback_count ?: 0 }).take(6).map { it.first }
    }

    suspend fun search(g: Gone): List<Track> {
        suspend fun ask(q: String) = Api.page("/search/tracks", mapOf("q" to q, "limit" to "30")).items.mapNotNull(::trackOf)
        val title = words(g.title).joinToString(" ").ifEmpty { g.title }
        val found = rank(g, ask("${words(g.artist).joinToString(" ")} $title".trim()))
        return if (found.size >= 3) found else (found + rank(g, ask(title))).distinctBy { it.id }.take(6)
    }
}

// ---------------------------------------------------------------- new tracks of the followed
object Releases {
    @Serializable private data class Seen(val user: Long = 0, val seen: Long = 0)

    /** What came out since the last look, as a notification's title and text. */
    suspend fun check(me: Long): Triple<String, String, Track?>? {
        val p = Api.page("/stream", mapOf("limit" to "40", "linked_partitioning" to "1"))
        // uploads only: a repost is not a new track of that artist
        val ups = p.items.filter { it["type"]?.jsonPrimitive?.contentOrNull == "track" }.mapNotNull { o ->
            val at = runCatching { java.time.Instant.parse(o["created_at"]!!.jsonPrimitive.content).toEpochMilli() }.getOrNull() ?: return@mapNotNull null
            trackOf(o)?.let { at to it }
        }
        val newest = ups.maxOfOrNull { it.first } ?: return null
        val saved = Store.load<Seen>("releases")
        if (newest > (saved?.takeIf { it.user == me }?.seen ?: 0)) Store.save("releases", Seen(me, newest))
        if (saved?.user != me) return null                        // first look: only remember where we are
        val fresh = ups.filter { (at, t) -> at > saved.seen && t.user?.id != me && !Blocked.has(t) }.map { it.second }
        if (fresh.isEmpty()) return null
        if (fresh.size == 1) return Triple("Новый трек: ${fresh[0].artist}", fresh[0].title, fresh[0])
        return Triple("${fresh.size} ${app.soundclaude.android.core.plural(fresh.size.toLong(), "новый трек", "новых трека", "новых треков")}",
            fresh.map { it.artist }.distinct().take(5).joinToString(", "), null)
    }
}

// ---------------------------------------------------------------- digging
/** Tracks almost nobody has heard, close to what the user likes. */
object Dig {
    private const val MAX_PLAYS = 1000
    var deck by mutableStateOf<List<Track>>(emptyList()); private set
    var at by mutableIntStateOf(0); private set
    var loading by mutableStateOf(false); private set
    var from by mutableStateOf(0.0); private set
    private var ours: Track? = null

    private fun seen() = (Store.load<List<String>>("dig-seen") ?: emptyList())
    private fun remember(t: Track) = Store.save("dig-seen", (seen() - t.key + t.key).takeLast(3000))

    private suspend fun related(id: String) = runCatching { Api.page("/tracks/$id/related", mapOf("limit" to "50")).items.mapNotNull(::trackOf) }.getOrDefault(emptyList())

    private suspend fun collect(): List<Track> = coroutineScope {
        var seeds = Account.likedIds().shuffled().take(8)
        if (seeds.isEmpty()) seeds = Api.page("/me/play-history/tracks", mapOf("limit" to "25")).items.mapNotNull(::trackOf).map { it.key }.shuffled().take(8)
        val skip = seen().toSet() + Account.likedIds()
        val found = LinkedHashMap<String, Track>(); val near = HashMap<String, Track>()
        fun take(l: List<Track>) = l.forEach { t ->
            near[t.key] = t
            val n = t.playback_count
            if (t.key !in skip && !Blocked.has(t) && t.playable && !t.private && n != null && n < MAX_PLAYS && t.duration in 45_000..600_000) found[t.key] = t
        }
        seeds.map { async { related(it) } }.awaitAll().forEach(::take)
        // small tracks are neighbours of small tracks: dig further from the quietest ones
        for (hop in 0 until 3) {
            if (found.size >= 12) break
            val next = near.values.sortedBy { it.playback_count ?: Long.MAX_VALUE }.take(30).shuffled().take(8)
            next.forEach { near.remove(it.key) }
            if (next.isEmpty()) break
            next.map { async { related(it.key) } }.awaitAll().forEach(::take)
        }
        found.values.shuffled().take(40)
    }

    /** Where the loudest ~15 seconds begin, as a part of the track: usually the chorus. */
    fun chorus(peaks: FloatArray?, seconds: Double): Float {
        if (peaks == null || peaks.isEmpty() || seconds <= 40) return 0f
        val n = peaks.size; val win = max(2, Math.round(15 / seconds * n).toInt())
        var best = 0; var top = -1f; var i = (n * 0.12).toInt()
        while (i + win <= (n * 0.85).toInt()) {
            var s = 0f
            for (k in i until i + win) s += peaks[k]
            if (s > top + 1e-6) { top = s; best = i }
            i++
        }
        return max(0.0, best.toDouble() / n - 1 / seconds).toFloat()
    }

    suspend fun more() {
        if (loading) return
        loading = true; deck = emptyList(); ours = null
        try { deck = collect(); at = 0 } catch (_: ScError) {} finally { loading = false }
    }

    suspend fun play(i: Int) {
        val t = deck.getOrNull(i) ?: return
        at = i; ours = t; from = 0.0
        val k = chorus(Peaks.of(t), t.seconds)
        if (ours !== t) return
        from = k * t.seconds
        Player.playList(deck, i, k, deck)
    }

    suspend fun move(like: Boolean) {
        val t = deck.getOrNull(at) ?: return
        remember(t)
        if (like && !Account.isLiked(t)) Account.toggleLike(t)
        if (at + 1 < deck.size) play(at + 1) else { Player.pause(); more() }
    }

    /** The deck went on by itself: show that card, from its chorus. */
    suspend fun followTrack() {
        val t = Player.current?.track ?: return
        val was = ours ?: return
        if (t.id == was.id || Player.source !== deck) return
        val i = deck.indexOfFirst { it.id == t.id }
        if (i < 0) return
        deck.getOrNull(at)?.let(::remember)
        at = i; ours = t; from = 0.0
        val k = chorus(Peaks.of(t), t.seconds)
        if (Player.current?.track?.id != t.id || k == 0f || Player.time > 4) return
        from = k * t.seconds
        Player.setTime(from)
    }
}

/** Waveforms, fetched once. */
object Peaks {
    private val known = HashMap<String, FloatArray>()
    fun cached(t: Track?) = t?.waveform_url?.let { known[it] }
    suspend fun of(t: Track): FloatArray? {
        val url = t.waveform_url ?: return null
        known[url]?.let { return it }
        return try { Api.waveform(url, 400).also { if (known.size > 400) known.clear(); known[url] = it } }
        catch (_: ScError) { null }
    }
}

/** Playlists with their tracks filled in. */
object Playlists {
    class Full(val pl: Playlist, val tracks: List<Track>)

    suspend fun load(id: String): Full {
        if (Lists.isLocal(id)) return Lists.open(id).let { Full(it, it.tracks ?: emptyList()) }
        val system = id.startsWith("soundcloud:system-playlists:")
        val f = Cache.get("pl:$id", 300_000) {
            val o = Api.get(if (system) "/system-playlists/$id" else "/playlists/$id") as? JsonObject ?: throw ScError("bad_response")
            val stubs = (o["tracks"] as? JsonArray)?.filterIsInstance<JsonObject>() ?: emptyList()
            Full(json.decodeFromJsonElement<Playlist>(JsonObject(o - "tracks")), hydrate(stubs))
        }
        // mixes are SoundCloud's choice, so hidden tracks leave them; the user's own stay whole
        return if (system) Full(f.pl, Blocked.keep(f.tracks)) else f
    }

    /** Entries arrive as stubs (often just an id); fetch full tracks in order. */
    private suspend fun hydrate(stubs: List<JsonObject>): List<Track> = coroutineScope {
        val full = HashMap<Long, Track>()
        stubs.mapNotNull(::trackOf).forEach { full[it.id] = it }
        val ids = stubs.mapNotNull { it["id"]?.jsonPrimitive?.contentOrNull?.toLongOrNull() }
        ids.filter { it !in full }.chunked(50).map { b ->
            async {
                try { Api.page("/tracks", mapOf("ids" to b.joinToString(","))).items.mapNotNull(::trackOf) }
                catch (e: ScError) { if (codeOf(e) == "session_expired") throw e; emptyList() }
            }
        }.awaitAll().flatten().forEach { full[it.id] = it }
        ids.mapNotNull { full[it] }
    }
}

/** Pages show from here at once; entries expire and are fetched again. */
object Cache {
    private class Hit(val at: Long, val value: Any)
    private val map = HashMap<String, Hit>()
    @Suppress("UNCHECKED_CAST")
    suspend fun <T : Any> get(key: String, ttl: Long = 120_000, fn: suspend () -> T): T {
        map[key]?.let { if (System.currentTimeMillis() - it.at < ttl) return it.value as T }
        return fn().also { map[key] = Hit(System.currentTimeMillis(), it) }
    }
    fun drop(prefix: String) { map.keys.removeAll { it.startsWith(prefix) } }
}
