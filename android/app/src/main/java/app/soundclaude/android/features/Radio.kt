package app.soundclaude.android.features

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.soundclaude.android.audio.Ev
import app.soundclaude.android.audio.Player
import app.soundclaude.android.core.Api
import app.soundclaude.android.core.Prefs
import app.soundclaude.android.core.ScError
import app.soundclaude.android.core.Track
import app.soundclaude.android.core.User
import app.soundclaude.android.core.Vault
import app.soundclaude.android.core.json
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.security.SecureRandom
import java.time.Duration

/**
 * Friends' radio: those who have this phone's code see what plays here and can
 * listen along. The computer's side and the messages: ui/js/radio.js.
 */
object Radio {
    @Serializable data class Friend(val room: String, val key: String, val user: String)
    @Serializable data class Conf(val on: Boolean = false, val room: String = "", val key: String = "", val friends: List<Friend> = emptyList())
    @Serializable data class Air(val n: Long, val id: String? = null, val playing: Boolean = false, val pos: Double = 0.0)
    class Now(val at: Long, val playing: Boolean, val track: Track?)

    /** A radio speaks at least once a minute; silence longer than this means nobody is there. */
    const val STALE = 150_000L
    private const val MOST = 15            // the server lets one address open 30 lines a minute
    private const val LINGER = 300_000L    // stays on the line this long after the music stops, to spare the battery
    private val CODE = Regex("SOUNDCLAUDE-RADIO1\\.([A-Z2-9]{8})\\.([A-Za-z0-9_-]{43})\\.(\\d{1,20})")
    private val main get() = Player.main

    var conf by mutableStateOf(Conf()); private set
    var listeners by mutableIntStateOf(0); private set
    val people = mutableStateMapOf<String, User>()
    private val now = mutableStateMapOf<String, Now>()
    private var tick by mutableIntStateOf(0)

    /** One line to a room, opened again whenever it breaks. */
    private class Line(val room: String, val wanted: () -> Boolean = { true }, val heard: (JsonObject?) -> Unit) {
        private var ws: WebSocket? = null
        private val job: Job = main.launch {
            var pause = 5000L
            while (isActive) {
                if (!wanted()) { drop(); pause = 5000L }
                else if (ws == null) {
                    try { open(Relay.server()) } catch (_: ScError) {}
                    delay(pause); pause = if (ws == null) minOf(pause * 2, 120_000) else 5000L
                    continue
                }
                delay(2000)
            }
        }
        private fun open(base: String) {
            ws = Api.http.newBuilder().pingInterval(Duration.ofSeconds(30)).build().newWebSocket(Request.Builder().url("$base/room/$room").build(), object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) { webSocket.send("{\"t\":\"ping\",\"c\":${System.currentTimeMillis()}}") }      // once, for the server's clock
                override fun onMessage(webSocket: WebSocket, text: String) { main.launch { if (ws === webSocket) runCatching { json.parseToJsonElement(text) as JsonObject }.getOrNull()?.let(heard) } }
                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { main.launch { lost(webSocket) } }
                override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null); main.launch { lost(webSocket) } }
            })
        }
        private fun lost(s: WebSocket) { if (ws === s) { ws = null; heard(null) } }
        private fun drop() { val was = ws ?: return; ws = null; was.close(1000, null); heard(null) }
        fun send(text: String) { ws?.send(text) }
        fun close() { job.cancel(); val was = ws; ws = null; was?.close(1000, null) }
    }
    private fun JsonObject.str(k: String) = this[k]?.jsonPrimitive?.contentOrNull

    // ------------------------------------------------------------ my radio
    private var line: Line? = null
    private var seal: RemoteSeal? = null
    private var pushing: Job? = null
    private var sent = 0L
    private var played = 0L

    fun init() {
        Prefs["radio"]?.let(Vault::open)?.let { t -> runCatching { json.decodeFromString<Conf>(t) }.getOrNull() }?.let { conf = it }
        Player.on(Ev.Track, Ev.State, Ev.Seek) { if (Player.playing) played = System.currentTimeMillis(); push() }
        main.launch { while (true) { delay(60_000); if (Player.playing) played = System.currentTimeMillis(); push() } }
        air()
    }
    private fun save(c: Conf) { conf = c; Prefs["radio"] = Vault.seal(json.encodeToString(c)) }
    private fun fresh(c: Conf) = c.copy(room = Relay.code(), key = b64(ByteArray(32).also { SecureRandom().nextBytes(it) }))

    val code: String get() = "SOUNDCLAUDE-RADIO1.${conf.room}.${conf.key}.${Account.me?.id}"
    fun switch() { val c = conf.copy(on = !conf.on); save(if (c.on && c.room.isEmpty()) fresh(c) else c); air() }
    fun renew() { save(fresh(conf)); air() }

    private fun air() {
        line?.close(); line = null; listeners = 0
        if (!conf.on) return
        if (Player.playing) played = System.currentTimeMillis()
        seal = RemoteSeal(unb64(conf.key))
        line = Line(conf.room, { Account.me != null && System.currentTimeMillis() - played < LINGER }) { m ->
            if (m == null) listeners = 0
            else if (m.str("t") == "peers") { listeners = ((m["n"]?.jsonPrimitive?.intOrNull ?: 1) - 1).coerceAtLeast(0); push() }
        }
    }

    fun push() {
        if (line == null || listeners == 0 || pushing?.isActive == true) return
        pushing = main.launch {
            delay(250)
            // somebody else's radio is not passed on: two friends tuned to each other would go in circles
            val t = Player.current?.track?.takeIf { !it.private && Together.tuned.isEmpty() && Account.me != null }
            sent = maxOf(sent + 1, System.currentTimeMillis())
            val p = buildJsonObject { put("n", sent); put("id", t?.key); put("playing", t != null && (Player.playing || Player.loading)); put("pos", Math.round(Player.time * 100) / 100.0) }
            val sealed = b64((seal ?: return@launch).seal("radio", p.toString()))
            line?.send(buildJsonObject { put("t", "state"); putJsonObject("track") { put("id", 0); put("p", sealed) }; put("playing", false); put("pos", 0) }.toString())
        }
    }

    // ------------------------------------------------------------ friends
    fun isCode(text: String) = CODE.matches(text.trim())

    /** What is wrong with the code, or null when the friend is added. */
    fun add(text: String): String? {
        val (room, key, user) = CODE.matchEntire(text.trim())?.destructured ?: return "Это не код радио. Он начинается с SOUNDCLAUDE-RADIO1."
        if (room == conf.room || user == Account.me?.id?.toString()) return "Это ваш собственный код. Отправьте его другу."
        val rest = conf.friends.filter { it.user != user }           // a new code of the same friend replaces the old one
        if (rest.size >= MOST) return "Можно добавить до $MOST друзей."
        save(conf.copy(friends = rest + Friend(room, key, user)))
        if (watching != null) dial()
        return null
    }
    fun remove(f: Friend) { if (Together.tuned == f.room) Together.untune(); save(conf.copy(friends = conf.friends - f)); if (watching != null) dial() }
    fun listen(f: Friend) = Together.tune(f, people[f.user]?.username ?: "Друг")

    /** What the friend plays right now; null when they are not there. */
    fun live(f: Friend): Now? { tick; return now[f.room]?.takeIf { System.currentTimeMillis() - it.at < STALE } }

    private var watching: Job? = null
    private val lines = HashMap<Friend, Line>()
    /** A line to every friend, only while the page is on the screen. */
    fun watch() { if (watching != null) return; watching = main.launch { while (true) { delay(20_000); tick++ } }; dial() }
    fun rest() { watching?.cancel(); watching = null; lines.values.forEach { it.close() }; lines.clear(); now.clear() }

    private fun dial() {
        (lines.keys - conf.friends.toSet()).toList().forEach { lines.remove(it)?.close(); now.remove(it.room) }
        for (f in conf.friends) {
            if (f.user !in people) main.launch { try { people[f.user] = Api.obj<User>("/users/${f.user}") } catch (_: ScError) {} }
            if (f !in lines) lines[f] = follow(f)
        }
    }
    private fun follow(f: Friend): Line {
        val seal = RemoteSeal(unb64(f.key)); var offset = 0L; var n = 0L
        return Line(f.room) { m ->
            when (m?.str("t")) {
                null -> now.remove(f.room)
                "pong" -> { val c = m["c"]?.jsonPrimitive?.longOrNull; val at = m["now"]?.jsonPrimitive?.doubleOrNull; if (c != null && at != null) offset = at.toLong() - (c + System.currentTimeMillis()) / 2 }
                "peers" -> if ((m["n"]?.jsonPrimitive?.intOrNull ?: 0) < 2) now.remove(f.room)
                "state" -> {
                    val a = read(seal, m) ?: return@Line
                    if (a.n < n) return@Line                  // the last one comes again after a broken line
                    n = a.n
                    val at = (m["at"]?.jsonPrimitive?.longOrNull ?: return@Line) - offset
                    main.launch {
                        val t = a.id?.takeIf { it.matches(Regex("\\d{1,20}")) }?.let { Together.fetch(it) }
                        if (n == a.n && f in lines) now[f.room] = Now(at, a.playing, t)
                    }
                }
            }
        }
    }
    fun read(seal: RemoteSeal, m: JsonObject): Air? = runCatching { json.decodeFromString<Air>(seal.open("radio", unb64((m["track"] as JsonObject).str("p")!!))) }.getOrNull()
}
