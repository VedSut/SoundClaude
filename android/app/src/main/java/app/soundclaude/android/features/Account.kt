package app.soundclaude.android.features

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.soundclaude.android.audio.Ev
import app.soundclaude.android.audio.Player
import app.soundclaude.android.audio.QItem
import app.soundclaude.android.audio.Source
import app.soundclaude.android.audio.Tone
import app.soundclaude.android.core.Api
import app.soundclaude.android.core.Prefs
import app.soundclaude.android.core.ScError
import app.soundclaude.android.core.Store
import app.soundclaude.android.core.Track
import app.soundclaude.android.core.User
import app.soundclaude.android.core.codeOf
import app.soundclaude.android.core.explain
import app.soundclaude.android.core.trackOf
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

/** Short messages at the bottom of the screen. */
object Say {
    var text by mutableStateOf(""); private set
    var count by mutableIntStateOf(0); private set
    operator fun invoke(msg: String) { text = msg; count++ }
}

/** Runs a change the user asked for and says what came of it. */
fun act(fn: suspend () -> String?) = Player.main.launch {
    try { fn()?.let { Say(it) } }
    catch (e: CancellationException) { throw e }
    catch (e: Throwable) { Say(explain(codeOf(e))) }
}

/** Who is signed in, their likes, and the queue from last time. */
object Account {
    var me by mutableStateOf<User?>(null); private set
    /** Why the sign-in screen is up, if there is something to say. */
    var notice by mutableStateOf("")
    private val liked = mutableStateMapOf<String, Boolean>()
    private val main get() = Player.main

    fun likedIds(): List<String> = liked.keys.toList()
    fun isLiked(t: Track): Boolean = pending[t.key]?.on ?: (liked[t.key] == true)

    // ------------------------------------------------------------ sign in / out
    /** Opens as the last account at once, the network catches up later. */
    fun boot() {
        val saved = Store.load<User>("me")
        if (!Api.loggedIn || saved == null) return
        signedIn(saved)
        main.launch {
            try { me = Api.obj<User>("/me").also { Store.save("me", it) } }
            catch (e: ScError) { if (e.code == "session_expired") signedOut(explain(e.code)) }
        }
    }

    fun signedIn(u: User) {
        me = u; notice = ""
        Store.save("me", u)
        pending.clear()
        Store.load<Map<String, Wish>>("pending-${u.id}")?.let { pending.putAll(it) }
        Mine.forget(); Cache.drop("")
        Rescue.use(u.id)
        restoreQueue(u.id)
        liked.clear()
        Store.load<List<String>>("liked-${u.id}")?.forEach { liked[it] = true }
        main.launch {
            try {
                val p = Api.page("/users/${u.id}/track_likes", mapOf("linked_partitioning" to "1", "limit" to "200"))
                if (me?.id != u.id) return@launch
                val ids = p.items.mapNotNull(::trackOf).map { it.key }
                if (p.next == null) liked.keys.retainAll(ids.toSet())           // this is the whole list
                ids.forEach { liked[it] = true }
                saveLiked()
            } catch (_: ScError) {}
            delay(5000); flushLikes()
            delay(20_000); lookForLost()
        }
    }

    fun signedOut(msg: String) {
        Api.setSession(null)
        Together.leave()
        me = null; notice = msg
        Store.remove("me"); Store.remove("resume-queue"); Store.remove("resume-position")
        liked.clear(); pending.clear(); Mine.forget(); Cache.drop(""); follows = null
        Sleep.set(0)
        Player.stop()
    }

    fun lookForLost() = main.launch {
        val u = me ?: return@launch
        try {
            val n = Rescue.scan(u.id)
            if (n == 1) Say("Пропал трек из лайков: ${Rescue.gone[0].title}. Лайки → Пропали")
            else if (n > 1) Say("Пропали треки из лайков: $n. Лайки → Пропали")
        } catch (_: ScError) {}
    }

    // ------------------------------------------------------------ likes
    private fun saveLiked() { me?.let { Store.save("liked-${it.id}", liked.keys.toList()) } }
    private fun setLiked(t: Track, on: Boolean) {
        if (on) liked[t.key] = true else { liked.remove(t.key); Rescue.forget(t.key) }
        saveLiked()
    }

    /** Likes SoundCloud would not take right now (captcha, no connection): kept and sent later. */
    @Serializable private data class Wish(val on: Boolean, val track: Track)
    private val pending = mutableStateMapOf<String, Wish>()
    val waiting get() = pending.size
    fun pendingLiked() = pending.values.filter { it.on }.map { it.track }
    private fun savePending() { me?.let { Store.save("pending-${it.id}", pending.toMap()) } }
    private fun later(code: String) = code in setOf("needs_site", "network", "http_429") || code.startsWith("http_5")

    fun toggleLike(t: Track) {
        val u = me ?: return
        val on = !isLiked(t)
        // an older wish that was still waiting is replaced by this one
        if (pending.remove(t.key) != null) savePending()
        setLiked(t, on)
        main.launch {
            try {
                Api.like(u.id, t.key, on)
                Cache.drop("likes"); Mine.forget()
                Say(if (on) "Добавлено в лайки" else "Убрано из лайков")
            } catch (e: ScError) {
                if (me?.id != u.id) return@launch
                if (later(e.code)) {
                    pending[t.key] = Wish(on, t.slim()); savePending()
                    Say(if (on) "Лайк сохранён в приложении. Отправлю в SoundCloud, когда он его примет." else "Лайк убран в приложении. Отправлю в SoundCloud позже.")
                } else { setLiked(t, !on); Say(explain(e.code)) }
            }
        }
    }

    private var flushing = false
    suspend fun flushLikes() {
        val u = me ?: return
        if (flushing) return
        flushing = true
        try {
            for ((id, w) in pending.toMap()) {
                if (me?.id != u.id) return
                if (pending[id] !== w) continue
                try { Api.like(u.id, id, w.on) }
                catch (e: ScError) {
                    if (later(e.code) || e.code in setOf("not_logged_in", "session_expired", "http_401")) return
                    if (pending[id] === w) { pending.remove(id); savePending(); setLiked(w.track, !w.on); Say("SoundCloud не принял лайк: ${w.track.title}") }
                    continue
                }
                if (pending[id] === w) { pending.remove(id); savePending() }
                Cache.drop("likes"); Mine.forget()
            }
        } finally { flushing = false }
    }

    // ------------------------------------------------------------ following
    private var follows: HashSet<Long>? = null
    suspend fun follows(id: Long): Boolean {
        follows?.let { return id in it }
        val out = HashSet<Long>()
        var p = Api.get("/users/${me!!.id}/followings/ids", mapOf("limit" to "5000", "linked_partitioning" to "1"))
        for (n in 0 until 5) {
            val o = p as? kotlinx.serialization.json.JsonObject ?: break
            (o["collection"] as? kotlinx.serialization.json.JsonArray)?.forEach { x -> x.toString().trim('"').toLongOrNull()?.let(out::add) }
            p = Api.get(Api.pageOf(o).next ?: break)
        }
        follows = out
        return id in out
    }
    suspend fun follow(u: User, on: Boolean) {
        Api.follow(u.id, on)
        if (on) follows?.add(u.id) else follows?.remove(u.id)
        Cache.drop("stream")
    }

    // ------------------------------------------------------------ the queue from last time
    @Serializable private data class SavedQueue(val user: Long = 0, val index: Int = 0, val queue: List<Track> = emptyList(), val similar: List<Int> = emptyList(), val finite: Boolean = false)
    @Serializable private data class SavedAt(val id: Long = 0, val time: Double = 0.0)

    private fun restoreQueue(user: Long) {
        if (Player.current != null) return
        val s = Store.load<SavedQueue>("resume-queue") ?: return
        val t = s.queue.getOrNull(s.index) ?: return
        if (s.user != user) return
        val at = Store.load<SavedAt>("resume-position")
        Player.restore(s.queue.mapIndexed { i, x -> QItem(x, i in s.similar) }, s.index, if (at?.id == t.id) max(0.0, at.time) else 0.0, finite = s.finite)
    }

    fun init() {
        var soon: Job? = null
        var last = 0L
        fun saveAt() {
            val t = Player.current?.track ?: return
            if (me == null) return
            last = System.currentTimeMillis()
            Store.save("resume-position", SavedAt(t.id, Player.time.toLong().toDouble()))
        }
        Player.on(Ev.Track, Ev.Queue, Ev.Modes) {
            if (soon?.isActive != true) soon = main.launch {
                delay(400)
                val user = me?.id ?: return@launch
                if (Player.current == null) return@launch
                val from = max(0, Player.index - 40)
                val part = Player.queue.drop(from).take(200)
                Store.save("resume-queue", SavedQueue(user, Player.index - from, part.map { it.track.slim() }, part.indices.filter { part[it].similar }, finite = Player.finiteQueue))
                saveAt()
            }
        }
        Player.on(Ev.State, Ev.Seek) { saveAt() }
        Player.on(Ev.Time) { if (System.currentTimeMillis() - last > 5000) saveAt() }
        Player.onError = { Say(explain(it)) }
        Player.refill = ::refill
        main.launch { while (isActive) { delay(180_000); flushLikes() } }
    }

    // ------------------------------------------------------------ endless music
    private var refilling: Job? = null
    private suspend fun refill() {
        val job = refilling?.takeIf { it.isActive } ?: main.launch { runCatching { fill() } }.also { refilling = it }
        job.join()
    }

    /** First the rest of the list being played, then tracks similar to the current one. */
    private suspend fun fill() {
        if (Player.finiteQueue) return
        val src = Player.source; val seed = Player.current; val want = 3
        while (src is Source && src === Player.source && Player.upcoming(want).size < want) if (!src.loadMore()) break
        if (seed == null || Player.upcoming(want).size >= want) return
        if (Player.finiteQueue || !Prefs.autoplay || Player.repeat != "off") return
        var found = try { Api.page("/tracks/${seed.id}/related", mapOf("limit" to "20")).items.mapNotNull(::trackOf) } catch (_: ScError) { emptyList() }
        if (found.isEmpty()) found = Playlists.load("soundcloud:system-playlists:track-stations:${seed.id}").tracks
        // the user started another list meanwhile: these suggestions are not for it
        if (Player.finiteQueue || Player.source !== src || seed !in Player.queue) return
        val have = Player.queue.mapTo(HashSet()) { it.id }
        val add = found.filter { it.playable && !Blocked.has(it) && have.add(it.key) }.take(15)
        if (add.isNotEmpty()) Player.addSimilar(add)
    }
}

// ---------------------------------------------------------------- sleep timer
object Sleep {
    private const val FADE = 20f
    private var until = 0L
    private var timer: Job? = null
    /** Minutes left, 0 when off. */
    var left by mutableIntStateOf(0); private set
    val on get() = left > 0 || Player.stopAfter

    fun set(min: Int) {
        timer?.cancel(); until = 0; left = 0
        Player.stopAfter = false; Player.setFade(1f)
        if (min <= 0) return
        until = System.currentTimeMillis() + min * 60_000L
        left = min
        timer = Player.main.launch {
            while (isActive) {
                val s = (until - System.currentTimeMillis()) / 1000f
                if (s <= 0) { Player.pause(); set(0); break }
                Player.setFade(min(1f, s / FADE))
                left = max(1, ceil(s / 60).toInt())
                delay(if (s < FADE + 2) 250 else 1000)
            }
        }
    }
    fun endOfTrack() { set(0); Player.stopAfter = true }
}

// ---------------------------------------------------------------- how it sounds
/** Speed, reverb and pitch, with a memory of what was chosen for particular tracks. */
object Tones {
    @Serializable private data class Saved(val rate: Float = 1f, val reverb: Float = 0f, val pitch: Boolean = false)
    val plain = Tone()
    val presets = listOf("Обычно" to plain, "Замедленно, с эхом" to Tone(0.85f, 0.42f, true), "Nightcore" to Tone(1.25f, 0f, true))
    private val known = mutableStateMapOf<String, Saved>()
    private var base = plain

    fun init() {
        Store.load<Map<String, Saved>>("tones")?.let { known.putAll(it) }
        Player.on(Ev.Track) {
            val t = Player.current ?: return@on
            val want = known[t.id]?.let { Tone(it.rate.coerceIn(0.5f, 2f), it.reverb.coerceIn(0f, 1f), it.pitch) } ?: base
            if (want != Player.tone) Player.applyTone(want)
        }
    }
    fun set(t: Tone) {
        val id = Player.current?.id
        if (id != null && id in known) put(id, t) else base = t        // editing a remembered track
        Player.applyTone(t)
    }
    private fun put(id: String, t: Tone) { known[id] = Saved(t.rate, t.reverb, t.pitch); Store.save("tones", known.toMap()) }
    val remembered get() = Player.current?.id?.let { it in known } == true
    fun remember(on: Boolean) {
        val id = Player.current?.id ?: return
        if (on) { if (known.size > 2000) known.remove(known.keys.first()); put(id, Player.tone); base = plain; Say("Запомнил звук для этого трека") }
        else { known.remove(id); Store.save("tones", known.toMap()); base = Player.tone; Say("Больше не запоминаю звук для этого трека") }
    }
}
