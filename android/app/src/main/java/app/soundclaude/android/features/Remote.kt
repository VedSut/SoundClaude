package app.soundclaude.android.features

import android.os.SystemClock
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.soundclaude.android.audio.Player
import app.soundclaude.android.core.Api
import app.soundclaude.android.core.Prefs
import app.soundclaude.android.core.ScError
import app.soundclaude.android.core.Track
import app.soundclaude.android.core.Vault
import app.soundclaude.android.core.json
import app.soundclaude.android.core.explain
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/** Sealed messages between the phone and the computer; the same as ui/js/seal.js. */
class RemoteSeal(key: ByteArray) {
    private val key = SecretKeySpec(key, "AES")
    private fun cipher(mode: Int, iv: ByteArray, from: String) = Cipher.getInstance("AES/GCM/NoPadding").apply { init(mode, key, GCMParameterSpec(128, iv)); updateAAD(from.toByteArray()) }
    fun seal(from: String, text: String, iv: ByteArray = ByteArray(12).also { SecureRandom().nextBytes(it) }): ByteArray = iv + cipher(Cipher.ENCRYPT_MODE, iv, from).doFinal(text.toByteArray())
    /** Fails on anything changed, or sent by somebody without the key. */
    fun open(from: String, raw: ByteArray): String = String(cipher(Cipher.DECRYPT_MODE, raw.copyOf(12), from).doFinal(raw, 12, raw.size - 12))
}

/**
 * The phone as the computer's remote: the music plays there, here are its queue
 * and buttons. The computer's side and the protocol: ui/js/remote.js.
 */
object Remote {
    @Serializable data class Song(val id: String, val title: String = "", val artist: String = "", val art: String = "", val liked: Boolean = false)
    @Serializable data class Next(val i: Int, val id: String)
    @Serializable data class State(
        val n: Long, val sid: String, val vol: Float = 0f, val track: Song? = null, val time: Double = 0.0, val dur: Double = 0.0,
        val rate: Double = 1.0, val playing: Boolean = false, val loading: Boolean = false, val next: List<Next> = emptyList(),
    )
    private class Link(val room: String, val seal: RemoteSeal)

    var state by mutableStateOf<State?>(null); private set
    /** The computer is in the room right now. */
    var there by mutableStateOf(false); private set
    var note by mutableStateOf(""); private set
    /** What is known about the tracks of its queue. */
    val tracks = mutableStateMapOf<String, Track>()
    private val asked = HashSet<String>()

    private val main get() = Player.main
    private val me = b64(ByteArray(9).also { SecureRandom().nextBytes(it) })
    private var ws: WebSocket? = null
    private var loop: Job? = null
    private var volume: Job? = null
    private var sent = 0L
    private var gotAt = 0L

    val paired: Boolean get() = Prefs["remote"] != null

    private fun link(): Link? = Prefs["remote"]?.let(Vault::open)?.split(".")?.takeIf { it.size == 2 }?.let { Link(it[0], RemoteSeal(unb64(it[1]))) }

    /** The text of the computer's QR code; false when it is something else. */
    fun take(scanned: String): Boolean {
        val m = Regex("SOUNDCLAUDE-REMOTE1\\.([A-Z2-9]{8})\\.([A-Za-z0-9_-]{43})").matchEntire(scanned.trim()) ?: return false
        stop()
        Prefs["remote"] = Vault.seal("${m.groupValues[1]}.${m.groupValues[2]}")
        return true
    }
    fun forget() { stop(); Prefs["remote"] = null }

    /** Stays on the line while the remote is on the screen. */
    fun start() {
        if (loop != null) return
        val l = link() ?: return
        note = "Подключаюсь к компьютеру…"
        loop = main.launch {
            while (true) {
                if (ws == null) try { connect(l, Relay.server()) } catch (e: ScError) { note = if (e.code == "network") explain("network") else "Сервер для связи с компьютером не включён." }
                delay(4000)
            }
        }
    }
    fun stop() { loop?.cancel(); loop = null; volume?.cancel(); ws?.close(1000, null); ws = null; state = null; there = false; note = "" }

    private fun connect(l: Link, base: String) {
        ws = Api.http.newWebSocket(Request.Builder().url("$base/room/${l.room}").build(), object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) { main.launch { if (ws === webSocket) send("hi") } }
            override fun onMessage(webSocket: WebSocket, text: String) { main.launch { if (ws === webSocket) frame(l, text) } }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { main.launch { lost(webSocket) } }
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null); main.launch { lost(webSocket) } }
        })
    }
    private fun lost(s: WebSocket) { if (ws === s) { ws = null; there = false; note = "Связь прервалась, подключаюсь снова…" } }

    private fun frame(l: Link, t: String) {
        val o = runCatching { json.parseToJsonElement(t) as JsonObject }.getOrNull() ?: return
        when (o["t"]?.jsonPrimitive?.contentOrNull) {
            "peers" -> if (o["n"]?.jsonPrimitive?.contentOrNull == "1") { there = false; note = "Компьютер не на связи. Откройте на нём SoundClaude." }
            "state" -> {
                val p = (o["track"] as? JsonObject)?.get("p")?.jsonPrimitive?.contentOrNull ?: return
                // our own and other phones' messages do not open as the computer's
                val s = runCatching { json.decodeFromString<State>(l.seal.open("pc", unb64(p))) }.getOrNull() ?: return
                val old = state
                if (old != null && old.sid == s.sid && s.n <= old.n) return
                state = s; gotAt = SystemClock.elapsedRealtime(); there = true; note = ""
                learn(s.next.map { it.id })
            }
        }
    }

    private fun learn(ids: List<String>) {
        val want = ids.filter { it !in tracks && asked.add(it) }
        if (want.isEmpty()) return
        main.launch {
            val got = try { Playlists.hydrate(want.map { buildJsonObject { put("id", it) } }) } catch (_: ScError) { emptyList() }
            if (got.isEmpty()) asked.removeAll(want.toSet())          // no connection: ask again with the next message
            got.forEach { tracks[it.key] = it }
        }
    }

    /** Where the computer is in the track by now. */
    fun time(): Double {
        val s = state ?: return 0.0
        val run = if (s.playing && !s.loading) (SystemClock.elapsedRealtime() - gotAt) / 1000.0 * s.rate else 0.0
        return (s.time + run).coerceIn(0.0, s.dur.coerceAtLeast(0.0))
    }

    private fun send(what: String, more: JsonObjectBuilder.() -> Unit = {}) {
        val l = link() ?: return
        sent = maxOf(sent + 1, System.currentTimeMillis())
        val p = b64(l.seal.seal("phone", buildJsonObject { put("do", what); put("from", me); put("n", sent); put("sid", state?.sid ?: ""); more() }.toString()))
        ws?.send(buildJsonObject { put("t", "state"); putJsonObject("track") { put("id", 0); put("p", p) }; put("playing", false); put("pos", 0) }.toString())
    }

    // The screen answers at once; the computer's next message has the last word.
    private fun guess(s: State) { state = s; gotAt = SystemClock.elapsedRealtime() }

    fun toggle() { val s = state ?: return; guess(s.copy(playing = !s.playing, time = time())); send("play") { put("on", !s.playing) } }
    fun next() = send("next")
    fun prev() = send("prev")
    fun seek(at: Double) { val s = state ?: return; val t = s.track ?: return; guess(s.copy(time = at)); send("seek") { put("id", t.id); put("at", at) } }
    fun like() { val s = state ?: return; val t = s.track ?: return; guess(s.copy(track = t.copy(liked = !t.liked), time = time())); send("like") { put("id", t.id); put("on", !t.liked) } }
    fun go(q: Next) = send("go") { put("i", q.i); put("id", q.id) }
    fun volume(v: Float) {
        guess((state ?: return).copy(vol = v, time = time()))
        // a moving finger makes dozens of these a second, the server takes ten
        if (volume?.isActive != true) volume = main.launch { delay(150); send("vol") { put("v", state?.vol ?: v) } }
    }

    /** The same track, second and queue on this phone; the computer falls silent. */
    fun here() = act {
        val s = state ?: return@act null
        val now = s.track ?: return@act null
        val list = Playlists.hydrate((listOf(now.id) + s.next.map { it.id }).map { buildJsonObject { put("id", it) } })
        if (list.firstOrNull()?.key != now.id || !list[0].playable) return@act "Этот трек на телефоне не включается."
        // the computer may have gone on to another track meanwhile
        if (state?.track?.id != now.id) return@act "На компьютере уже другой трек. Нажмите ещё раз."
        val at = time()
        if (Player.shuffle) Player.shuffle(false)            // its order is already the one to keep
        Player.playList(list, 0, if (s.dur > 0) (at / s.dur).toFloat() else null)
        send("play") { put("on", false) }
        null
    }
}
