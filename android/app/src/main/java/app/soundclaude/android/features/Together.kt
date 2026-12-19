package app.soundclaude.android.features

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.soundclaude.android.audio.Ev
import app.soundclaude.android.audio.Player
import app.soundclaude.android.core.Api
import app.soundclaude.android.core.ScError
import app.soundclaude.android.core.Track
import app.soundclaude.android.core.User
import app.soundclaude.android.core.await
import app.soundclaude.android.core.json
import app.soundclaude.android.core.trackOf
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import okhttp3.CacheControl
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.security.SecureRandom
import kotlin.math.abs
import kotlin.math.max

/** The small server people and devices meet through (cloudflare/worker.js). */
object Relay {
    // the address lives in the repository, so it can change without a new release
    private const val CONFIG = "https://raw.githubusercontent.com/VedSut/SoundClaude/main/together.json"
    private const val ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    @Serializable private data class Config(val url: String = "")

    suspend fun server(): String {
        val text = Api.http.newCall(Request.Builder().url(CONFIG).cacheControl(CacheControl.FORCE_NETWORK).build()).await().use {
            if (!it.isSuccessful) throw ScError("network")
            kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { it.body.string() }
        }
        val url = runCatching { json.decodeFromString<Config>(text).url }.getOrDefault("").trimEnd('/')
        if (!url.startsWith("https://")) throw ScError("not_deployed")
        return url.replaceFirst("https:", "wss:")
    }
    fun code(): String { val r = ByteArray(8).also { SecureRandom().nextBytes(it) }; return r.map { ABC[(it.toInt() and 255) % ABC.length] }.joinToString("") }
}

/**
 * Listening together: people in one room hear the same track at the same
 * second. Only "which track, playing or not, what second" goes through the
 * server; everybody streams the music from SoundCloud themselves.
 */
object Together {
    @Serializable data class Queued(val k: Int = 0, val id: String = "", val n: Int = 0, val mine: Boolean = false)
    @Serializable data class Skip(val n: Int = 0, val need: Int = 1, val mine: Boolean = false)
    @Serializable data class Mark(val id: String = "", val user: String = "", val kind: Int = 0, val at: Double = 0.0)
    private class State(val id: String, val playing: Boolean, val pos: Double, val at: Long)

    val kinds = listOf("Огонь", "Люблю", "Разрыв", "Смешно", "Грустно")

    var room by mutableStateOf(""); private set
    var open by mutableStateOf(false); private set          // the line to the room is up
    var peers by mutableIntStateOf(0); private set
    var status by mutableStateOf("")
    var ready by mutableStateOf(false); private set         // the server knows queues and reactions
    var queue by mutableStateOf<List<Queued>>(emptyList()); private set
    var skip by mutableStateOf(Skip()); private set
    val marks = mutableStateListOf<Mark>()
    val tracks = mutableStateMapOf<String, Track>()
    val faces = mutableStateMapOf<String, User>()
    /** The latest reaction to show over the wave. */
    var pop by mutableStateOf<Mark?>(null); private set
    var popCount by mutableIntStateOf(0); private set

    private var ws: WebSocket? = null
    private var host = false
    private var offset = 0L
    private var pings: Job? = null
    private var applying = false
    private var incoming: State? = null
    private var last: State? = null
    private var sendLater: Job? = null
    private var roomTrack = ""
    private var lastTime = 0.0
    private val asked = HashSet<String>()
    private val main get() = Player.main
    private val ID = Regex("\\d{1,20}")

    /** A friend's radio (Radio.kt) is a room where only the friend leads. */
    private class Tuned(val seal: RemoteSeal, val name: String) { var n = 0L }
    private var radio by mutableStateOf<Tuned?>(null)
    private var held = false             // paused here on purpose
    private var dumb = ""                // the radio's track that does not play here
    val tuned get() = if (radio != null) room else ""
    val friend get() = radio?.name ?: ""

    val inRoom get() = room.isNotEmpty() && ready
    private fun send(fn: JsonObjectBuilder.() -> Unit) { if (radio == null) ws?.send(buildJsonObject(fn).toString()) }
    // while the room has a queue, the server says what comes next, for the host too
    private fun follow() { Player.follow = ws != null && (radio != null || (!host && peers > 1) || (ready && queue.isNotEmpty())) }

    fun init() {
        Player.on(Ev.Finished) { if (ws != null && ready && queue.isNotEmpty()) Player.current?.let { q -> send { put("t", "ended"); put("id", q.id) } } }
        var playing = false; var slept = false
        Player.on(Ev.Slept) { if (ws != null) slept = true }
        Player.on(Ev.Track) {
            lastTime = 0.0
            if (Player.current == null) { if (ws != null) leave(); return@on }
            if (radio != null && !applying) { untune(); return@on }         // another track was picked here
            if (ws != null && !applying && !Player.asleep) share()
        }
        Player.on(Ev.Seek) { if (ws != null && !applying && !Player.asleep) share() }
        Player.on(Ev.State) {
            if (Player.loading || Player.startAt != null || Player.playing == playing) return@on
            playing = Player.playing
            if (Player.asleep) return@on
            if (playing && slept && ws != null && last != null) { slept = false; incoming = last; apply(); return@on }    // woken up: back to what the room plays now
            slept = false
            if (radio != null) {
                if (applying || Player.deck.ended) return@on
                if (held && playing && last != null) { incoming = last; held = false; apply() } else held = !playing
                return@on
            }
            if (ws != null && !applying && !Player.deck.ended) share()
        }
        Player.on(Ev.Time) {
            val now = Player.time; val id = Player.current?.id
            // only what playback has just walked over; a seek walks over nothing
            if (ready && Player.playing && now > lastTime && now - lastTime < 1.5) marks.filter { it.id == id && it.at > lastTime && it.at <= now }.forEach(::show)
            lastTime = now
        }
    }

    private fun show(m: Mark) { pop = m; popCount++ }
    fun create() = connect(Relay.code(), true)
    fun join(code: String) { val c = code.trim().uppercase(); if (Regex("[A-Z2-9]{8}").matches(c)) connect(c, false) else status = "В коде восемь букв и цифр." }

    fun tune(f: Radio.Friend, name: String) = connect(f.room, false, Tuned(RemoteSeal(unb64(f.key)), name))
    fun untune() { if (radio != null) leave("Радио выключено") }

    private fun connect(code: String, asHost: Boolean, friend: Tuned? = null) {
        leave()
        status = "Подключаюсь…"
        main.launch {
            val base = try { Relay.server() } catch (e: ScError) {
                status = if (e.code == "not_deployed") "Сервер для совместного прослушивания ещё не включён." else "Нет интернета."; if (friend != null) Say(status); return@launch
            }
            host = asHost; room = code; radio = friend
            ws = Api.http.newBuilder().pingInterval(java.time.Duration.ofSeconds(30)).build().newWebSocket(Request.Builder().url("$base/room/$code").build(), object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) { main.launch {
                    if (ws !== webSocket) return@launch
                    open = true; status = ""
                    pings = main.launch { while (isActive) { webSocket.send(buildJsonObject { put("t", "ping"); put("c", System.currentTimeMillis()) }.toString()); delay(25_000) } }
                    if (asHost) share()
                } }
                override fun onMessage(webSocket: WebSocket, text: String) { main.launch { if (ws === webSocket) message(text) } }
                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { main.launch { if (ws === webSocket) lost() } }
                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { main.launch { if (ws === webSocket) lost() } }
            })
            follow()
        }
    }
    private fun lost() { val was = peers > 0; leave(); if (was) Say("Связь с комнатой пропала") else status = "Не получилось подключиться к комнате. Проверьте интернет и код." }

    fun leave(msg: String = "") {
        val was = ws
        ws = null; room = ""; open = false; peers = 0; incoming = null; last = null; roomTrack = ""; radio = null; held = false; dumb = ""
        pings?.cancel()
        ready = false; queue = emptyList(); marks.clear(); skip = Skip()
        Player.follow = false
        was?.close(1000, null)
        if (msg.isNotEmpty()) Say(msg)
    }

    private fun message(text: String) {
        val m = runCatching { json.parseToJsonElement(text) as JsonObject }.getOrNull() ?: return
        fun str(k: String) = m[k]?.jsonPrimitive?.contentOrNull
        fun num(k: String) = m[k]?.jsonPrimitive?.doubleOrNull
        radio?.let { r ->
            when (str("t")) {
                "peers" -> { val n = m["n"]?.jsonPrimitive?.intOrNull ?: return; if (n < 2 && peers != n) Say("${r.name}: сейчас не в сети"); peers = n; follow(); return }
                "state" -> {
                    val a = Radio.read(r.seal, m) ?: return; val at = m["at"]?.jsonPrimitive?.longOrNull ?: return
                    if (a.id == null || a.n <= r.n) return
                    r.n = a.n
                    if (System.currentTimeMillis() + offset - at > Radio.STALE) return      // left over from before the friend went away
                    val s = State(a.id, a.playing, a.pos, at)
                    last = s; incoming = s; apply(); return
                }
                "pong" -> {}
                else -> return
            }
        }
        when (str("t")) {
            "pong" -> offset = (num("now") ?: return).toLong() - ((num("c") ?: return).toLong() + System.currentTimeMillis()) / 2
            "peers" -> { val n = m["n"]?.jsonPrimitive?.intOrNull ?: return; if (peers in 1 until n) Say("К вам присоединились"); peers = n; follow() }
            "state" -> {
                val id = (m["track"] as? JsonObject)?.get("id")?.jsonPrimitive?.contentOrNull ?: ""
                val s = State(id, m["playing"]?.jsonPrimitive?.booleanOrNull == true, num("pos") ?: return, m["at"]?.jsonPrimitive?.longOrNull ?: return)
                last = s; incoming = s; roomTrack = if (ID.matches(id)) id else ""
                apply()
            }
            "hello" -> if ((num("v") ?: 0.0) >= 2) { ready = true; follow() }
            "room" -> {
                queue = runCatching { json.decodeFromJsonElement<List<Queued>>(m["q"]!!) }.getOrNull()?.filter { ID.matches(it.id) } ?: return
                m["skip"]?.let { s -> runCatching { json.decodeFromJsonElement<Skip>(s) }.getOrNull()?.let { skip = it } }
                learn(queue.map { it.id }); follow()
            }
            "reacts" -> { marks.clear(); (m["list"] as? JsonArray)?.mapNotNull(::mark)?.let { marks.addAll(it) }; marks.map { it.user }.distinct().forEach(::face) }
            "react" -> mark(m)?.let {
                marks.add(it); if (marks.size > 200) marks.removeAt(0)
                face(it.user)
                // one that is still ahead pops when playback walks over it, not twice
                if (Player.current?.id == it.id && it.at <= lastTime && lastTime - it.at < 4) show(it)
            }
            "next" -> { val id = str("id"); if (Player.current != null && (Player.current?.id == id || id == roomTrack)) { val f = Player.follow; Player.follow = false; Player.next(); Player.follow = f } }
        }
    }
    private fun mark(e: kotlinx.serialization.json.JsonElement) = runCatching { json.decodeFromJsonElement<Mark>(e) }.getOrNull()
        ?.takeIf { ID.matches(it.id) && ID.matches(it.user) && it.kind in kinds.indices && it.at.isFinite() }

    private fun face(id: String) {
        if (id in faces || !asked.add("u$id")) return
        main.launch { try { faces[id] = Api.obj<User>("/users/$id") } catch (_: ScError) { asked.remove("u$id") } }
    }
    private fun learn(ids: List<String>) {
        val want = ids.filter { it !in tracks && asked.add(it) }
        if (want.isEmpty()) return
        main.launch {
            try { Api.page("/tracks", mapOf("ids" to want.joinToString(","))).items.mapNotNull(::trackOf).filter { !it.private }.forEach { tracks[it.key] = it } }
            catch (_: ScError) { asked.removeAll(want.toSet()) }
        }
    }

    private fun share() {
        sendLater?.cancel()
        sendLater = main.launch {
            delay(150)
            val t = Player.current?.track ?: return@launch
            if (applying || radio != null || t.private) return@launch
            val s = t.slim().let { if (it.artwork_url?.startsWith("http") == true) it else it.copy(artwork_url = null) }
            send { put("t", "state"); put("track", json.encodeToJsonElement(s)); put("playing", Player.playing || Player.loading); put("pos", Math.round(Player.time * 100) / 100.0) }
        }
    }

    /** Only the id is taken from the other person: the title and the rest come
        from SoundCloud, so nobody can put their own text into our player. */
    suspend fun fetch(id: String): Track? {
        if (!ID.matches(id)) return null
        Player.current?.let { if (it.id == id) return it.track }
        return try { Api.obj<Track>("/tracks/$id").takeIf { it.key == id && it.title.isNotEmpty() && !it.private }?.slim() } catch (_: ScError) { null }
    }

    private fun apply() {
        if (applying) return
        applying = true
        sendLater?.cancel()
        main.launch {
            try {
                while (ws != null) {
                    val m = incoming ?: break
                    incoming = null
                    val t = fetch(m.id)
                    if (incoming != null || ws == null) continue
                    if (Player.asleep || held) continue                   // the sleep timer stopped us: the room plays on without us
                    if (t == null) { cant(m); continue }
                    if (Player.current?.id != m.id) {
                        Player.playList(listOf(t), 0)
                        for (i in 0 until 60) { if (ws == null || incoming != null || (!Player.loading && Player.attached)) break; delay(250) }
                        if (incoming != null) continue
                        if (!Player.attached) { cant(m); continue }
                    }
                    val at = m.pos + if (m.playing) max(0L, System.currentTimeMillis() + offset - m.at) / 1000.0 else 0.0
                    if (abs(Player.time - at) > 0.8) Player.setTime(at)
                    if (m.playing && !Player.playing) { if (Player.attached) Player.play() else Player.toggle() }
                    else if (!m.playing && Player.playing) Player.pause()
                }
                delay(700)      // our own player events from all this must not go back out as news
            } finally { applying = false; if (incoming != null && ws != null) apply() }
        }
    }
    /** The server moves on once nobody can play the room's track. */
    private fun cant(m: State) { if (radio != null) { if (dumb == m.id) return; dumb = m.id }; Say("Этот трек у вас не включается"); if (ID.matches(m.id)) send { put("t", "cant"); put("id", m.id) } }

    // ------------------------------------------------------------ the shared queue
    val skipId get() = roomTrack.ifEmpty { Player.current?.id ?: "" }
    fun add(t: Track) {
        if (t.private) return Say("Приватный трек в общую очередь не добавить")
        if (queue.any { it.id == t.key }) return Say("Этот трек уже в очереди комнаты")
        if (queue.size >= 50) return Say("В очереди комнаты уже 50 треков")
        tracks[t.key] = t
        send { put("t", "q-add"); put("id", t.key) }
        Say("Добавлено в очередь комнаты")
    }
    fun vote(q: Queued) = send { put("t", "q-vote"); put("k", q.k) }
    fun drop(q: Queued) = send { put("t", "q-drop"); put("k", q.k) }
    fun skipVote() { val id = skipId; if (id.isNotEmpty()) send { put("t", "skip"); put("id", id) } }
    fun react(kind: Int) {
        val t = Player.current?.track ?: return; val me = Account.me ?: return
        if (!t.private) send { put("t", "react"); put("id", t.key); put("user", me.id.toString()); put("kind", kind); put("at", Player.time) }
    }
}
