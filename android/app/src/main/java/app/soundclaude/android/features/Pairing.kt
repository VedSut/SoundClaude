package app.soundclaude.android.features

import android.os.Build
import android.util.Base64
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.soundclaude.android.audio.Player
import app.soundclaude.android.core.Api
import app.soundclaude.android.core.ScError
import app.soundclaude.android.core.codeOf
import app.soundclaude.android.core.explain
import app.soundclaude.android.core.json
import app.soundclaude.android.core.tracksWord
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.io.ByteArrayOutputStream
import java.math.BigInteger
import java.nio.ByteBuffer
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.interfaces.ECPublicKey
import java.security.spec.ECFieldFp
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import java.util.zip.Deflater
import java.util.zip.Inflater
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

// Connecting the phone and the desktop app with a QR code. The computer always
// shows the code, the phone always scans it; whoever is signed in sends the
// session. The code holds no session, only a room, a key and a secret:
//
//   SOUNDCLAUDE1.<room>.<S|G>.<computer's P-256 key>.<16 secret bytes>
//
// S: the computer will send its session, G: it wants to get one. Everything after
// that is encrypted between the two (the relay sees only noise) and is the
// same on the desktop side, src-tauri/src/pair.rs.

fun b64(b: ByteArray): String = Base64.encodeToString(b, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
fun unb64(s: String): ByteArray = Base64.decode(s, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)

class PairQr(val room: String, val wants: Boolean, val key: ByteArray, val secret: ByteArray) {
    companion object {
        fun parse(text: String): PairQr? = runCatching {
            val p = text.trim().split(".")
            if (p.size != 5 || p[0] != "SOUNDCLAUDE1" || !Regex("[A-Z2-9]{8}").matches(p[1]) || p[2] !in setOf("S", "G")) return null
            PairQr(p[1], p[2] == "G", unb64(p[3]), unb64(p[4])).takeIf { it.key.size == 65 && it.secret.size == 16 }
        }.getOrNull()
    }
}

/** The keys both sides arrive at. [phone]: which side this is. */
class PairKeys(shared: ByteArray, secret: ByteArray, pcPub: ByteArray, phonePub: ByteArray, private val phone: Boolean) {
    private val pc: SecretKeySpec
    private val ph: SecretKeySpec
    /** Shown on both screens. */
    val code: String
    private var sent = 0
    private var got = 0

    init {
        val prk = hmac(secret, shared)
        val info = "soundclaude pair 1".toByteArray() + pcPub + phonePub
        var t = ByteArray(0); val okm = ByteArrayOutputStream()
        for (i in 1..3) { t = hmac(prk, t + info + i.toByte()); okm.write(t) }
        val k = okm.toByteArray()
        pc = SecretKeySpec(k, 0, 32, "AES"); ph = SecretKeySpec(k, 32, 32, "AES")
        code = "%04d".format((ByteBuffer.wrap(k, 64, 4).int.toLong() and 0xFFFFFFFFL) % 10000)
    }

    private fun hmac(key: ByteArray, data: ByteArray) = Mac.getInstance("HmacSHA256").run { init(SecretKeySpec(key, "HmacSHA256")); doFinal(data) }
    private fun crypt(mode: Int, fromPhone: Boolean, n: Int, data: ByteArray): ByteArray = Cipher.getInstance("AES/GCM/NoPadding").run {
        init(mode, if (fromPhone) ph else pc, GCMParameterSpec(128, ByteBuffer.allocate(12).putLong(4, n.toLong()).array()))
        doFinal(data)
    }
    fun seal(data: ByteArray) = crypt(Cipher.ENCRYPT_MODE, phone, sent++, data)
    /** Fails on anything missing, repeated or changed on the way. */
    fun open(data: ByteArray) = crypt(Cipher.DECRYPT_MODE, !phone, got++, data)

    companion object {
        private val curve: ECParameterSpec = AlgorithmParameters.getInstance("EC").run { init(ECGenParameterSpec("secp256r1")); getParameterSpec(ECParameterSpec::class.java) }
        fun pair(): KeyPair = KeyPairGenerator.getInstance("EC").run { initialize(ECGenParameterSpec("secp256r1")); generateKeyPair() }
        private fun fixed(n: BigInteger) = n.toByteArray().let { b -> ByteArray(32).also { o -> val k = minOf(32, b.size); b.copyInto(o, 32 - k, b.size - k) } }
        fun encode(k: KeyPair): ByteArray = (k.public as ECPublicKey).w.let { byteArrayOf(4) + fixed(it.affineX) + fixed(it.affineY) }

        fun agree(mine: KeyPair, other: ByteArray): ByteArray {
            require(other.size == 65 && other[0] == 4.toByte())
            val x = BigInteger(1, other.copyOfRange(1, 33)); val y = BigInteger(1, other.copyOfRange(33, 65))
            val p = (curve.curve.field as ECFieldFp).p
            // a point off the curve would leak our key
            require(x < p && y < p && (y * y - (x * x * x + curve.curve.a * x + curve.curve.b)).mod(p) == BigInteger.ZERO)
            val pub = KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(ECPoint(x, y), curve))
            return KeyAgreement.getInstance("ECDH").run { init(mine.private); doPhase(pub, true); generateSecret() }
        }
    }
}

/** A long message goes as several sealed pieces; the first byte says whether more follow. */
object Pieces {
    private const val SIZE = 2200
    private const val LIMIT = 24_000_000
    fun split(text: String): List<ByteArray> {
        val d = Deflater(9).apply { setInput(text.toByteArray()); finish() }
        val out = ByteArrayOutputStream(); val buf = ByteArray(8192)
        while (!d.finished()) out.write(buf, 0, d.deflate(buf))
        d.end()
        val all = out.toByteArray()
        val n = maxOf(1, (all.size + SIZE - 1) / SIZE)
        return (0 until n).map { i -> byteArrayOf(if (i < n - 1) 1 else 0) + all.copyOfRange(i * SIZE, minOf(all.size, (i + 1) * SIZE)) }
    }
    class Joiner {
        private var acc = ByteArrayOutputStream()
        fun add(piece: ByteArray): String? {
            acc.write(piece, 1, piece.size - 1)
            if (acc.size() > LIMIT) throw ScError("bad_response")
            if (piece[0] == 1.toByte()) return null
            val i = Inflater().apply { setInput(acc.toByteArray()) }
            val out = ByteArrayOutputStream(); val buf = ByteArray(16384)
            while (!i.finished()) {
                val k = i.inflate(buf)
                if (k == 0 && (i.needsInput() || i.needsDictionary())) throw ScError("bad_response")
                out.write(buf, 0, k)
                if (out.size() > LIMIT) throw ScError("bad_response")
            }
            i.end(); acc = ByteArrayOutputStream()
            return out.toString("UTF-8")
        }
    }
}

/** Playlists, folders, statistics and hidden tracks, in the desktop's own format. */
@Serializable
data class Library(
    val playlists: List<Lists.Own> = emptyList(),
    val folders: List<Folders.Folder> = emptyList(),
    val stats: Stats.Data = Stats.Data(),
    val blocked: Blocked.Data = Blocked.Data(),
)

/** The phone's side of pairing. */
object Pairing {
    enum class Step { Off, Connecting, WaitComputer, Confirm, Working, Done, Failed }

    var step by mutableStateOf(Step.Off); private set
    var text by mutableStateOf(""); private set
    var code by mutableStateOf(""); private set
    var computer by mutableStateOf(""); private set

    private var ws: WebSocket? = null
    private var keys: PairKeys? = null
    private var joiner = Pieces.Joiner()
    private var qr: PairQr? = null
    private var watchdog: Job? = null
    private var sending: Job? = null
    private var sentAt = ArrayDeque<Long>()
    private val main get() = Player.main
    val deviceName: String get() = listOf(Build.MANUFACTURER.replaceFirstChar { it.uppercase() }, Build.MODEL).joinToString(" ").take(60)

    fun cancel() { close(); step = Step.Off; text = ""; code = ""; computer = "" }
    private fun close() { watchdog?.cancel(); sending?.cancel(); ws?.close(1000, null); ws = null; keys = null }
    private fun fail(msg: String) { close(); step = Step.Failed; text = msg }
    private fun patience(ms: Long, msg: String) { watchdog?.cancel(); watchdog = main.launch { delay(ms); fail(msg) } }

    fun start(scanned: String) {
        val q = PairQr.parse(scanned) ?: return fail("Это не QR-код SoundClaude. Откройте на компьютере «Подключить телефон».")
        if (q.wants && !Api.loggedIn) return fail("Компьютер ждёт вход от телефона, но на телефоне тоже нет аккаунта. Войдите на одном из устройств.")
        close()
        qr = q; joiner = Pieces.Joiner(); sentAt = ArrayDeque()
        step = Step.Connecting; text = "Подключаюсь к компьютеру…"; code = ""; computer = ""
        patience(20_000, "Компьютер не отвечает. Обновите QR-код на нём и попробуйте ещё раз.")
        main.launch {
            try {
                val mine = PairKeys.pair(); val pub = PairKeys.encode(mine)
                val k = PairKeys(PairKeys.agree(mine, q.key), q.secret, q.key, pub, phone = true)
                val base = Relay.server()
                if (qr !== q) return@launch
                keys = k
                ws = Api.http.newWebSocket(Request.Builder().url("$base/room/${q.room}").build(), object : WebSocketListener() {
                    override fun onOpen(webSocket: WebSocket, response: Response) {
                        main.launch { if (ws === webSocket) raw("H." + b64(pub) + "." + b64(k.seal(deviceName.toByteArray()))) }
                    }
                    override fun onMessage(webSocket: WebSocket, text: String) { main.launch { if (ws === webSocket) frame(text) } }
                    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { main.launch { if (ws === webSocket) fail("Связь с компьютером прервалась. Проверьте интернет и попробуйте ещё раз.") } }
                    override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { main.launch { if (ws === webSocket) fail("Компьютер закрыл соединение.") } }
                })
            } catch (e: Exception) { if (qr === q) fail(if (codeOf(e) == "network") explain("network") else "Не получилось подключиться. Обновите QR-код и попробуйте ещё раз.") }
        }
    }

    /** One message through the relay, which passes on nothing but "what is playing". */
    private fun raw(p: String) {
        ws?.send(buildJsonObject { put("t", "state"); putJsonObject("track") { put("id", 0); put("p", p) }; put("playing", false); put("pos", 0) }.toString())
    }

    private suspend fun send(text: String) {
        for (piece in Pieces.split(text)) {
            // the relay drops what comes faster than ten a second after the first forty
            val now = System.currentTimeMillis()
            while (sentAt.isNotEmpty() && now - sentAt.first() > 4000) sentAt.removeFirst()
            if (sentAt.size >= 30) delay(4100 - (now - sentAt.first()))
            sentAt.addLast(System.currentTimeMillis())
            raw("M." + b64((keys ?: return).seal(piece)))
        }
    }

    private fun frame(t: String) {
        val o = runCatching { json.parseToJsonElement(t) as JsonObject }.getOrNull() ?: return
        val type = o["t"]?.jsonPrimitive?.contentOrNull
        if (type == "peers" && step >= Step.WaitComputer && step < Step.Done && o["n"]?.jsonPrimitive?.contentOrNull == "1") return fail("Компьютер отключился. Попробуйте ещё раз.")
        if (type != "state") return
        val p = (o["track"] as? JsonObject)?.get("p")?.jsonPrimitive?.contentOrNull ?: return
        if (!p.startsWith("M.")) return
        val msg = try { joiner.add((keys ?: return).open(unb64(p.substring(2)))) ?: return }
        catch (_: Exception) { return fail("Не получилось прочитать ответ компьютера. Обновите QR-код и попробуйте ещё раз.") }
        val m = runCatching { json.parseToJsonElement(msg) as JsonObject }.getOrNull() ?: return
        message(m["t"]?.jsonPrimitive?.contentOrNull ?: "", m)
    }

    private fun message(type: String, m: JsonObject) {
        when (type) {
            "hi" -> {
                computer = m["name"]?.jsonPrimitive?.contentOrNull?.take(60) ?: "Компьютер"
                code = keys?.code ?: ""
                if (qr?.wants == true) { step = Step.Confirm; patience(120_000, "Время вышло. Отсканируйте QR-код ещё раз.") }
                else { step = Step.WaitComputer; text = "Нажмите «Разрешить» на компьютере"; patience(120_000, "На компьютере не подтвердили вход.") }
            }
            "no" -> fail(m["why"]?.jsonPrimitive?.contentOrNull?.let { if (it == "denied") "На компьютере нажали «Отмена»." else explain(it) } ?: "Компьютер отказал.")
            // ---- the computer sends its session
            "session" -> if (qr?.wants == false) {
                step = Step.Working; text = "Вхожу в аккаунт…"
                patience(60_000, "SoundCloud не отвечает. Попробуйте ещё раз.")
                val token = m["token"]?.jsonPrimitive?.contentOrNull ?: ""
                sending = main.launch {
                    try {
                        val u = Api.login(token)
                        if (Account.me?.id != u.id) { if (Account.me != null) { Player.stop() }; Account.signedIn(u) }
                        send("""{"t":"ok"}""")
                        finish("Вы вошли как ${u.username}.")
                    } catch (e: ScError) {
                        send(buildJsonObject { put("t", "no"); put("why", e.code) }.toString())
                        delay(500); fail(explain(e.code))
                    }
                }
            }
            "library" -> if (step >= Step.WaitComputer) {
                val lib = m["data"]?.let { runCatching { json.decodeFromJsonElement(Library.serializer(), it) }.getOrNull() } ?: return
                take(lib)
                sending = main.launch { send("""{"t":"done"}"""); delay(800); finish("${summary(lib)}", true) }
            }
            // ---- the computer has taken ours
            "ok" -> if (qr?.wants == true) { text = "Компьютер вошёл. Переношу плейлисты и статистику…"; patience(120_000, "Вход выполнен, но перенос данных не закончился.") }
            "done" -> if (qr?.wants == true) finish("Компьютер вошёл в ваш аккаунт.", true)
        }
    }

    /** On the sending side the library may still come after the session: leave the line open for it. */
    private fun finish(msg: String, last: Boolean = false) {
        step = Step.Done; text = msg
        watchdog?.cancel()
        if (last) close() else watchdog = main.launch { delay(90_000); close() }
    }

    /** "Allow" on the phone: the session goes to the computer that showed the code. */
    fun allow(library: Boolean) {
        val token = Api.sessionToken() ?: return fail("Войдите в аккаунт.")
        if (step != Step.Confirm) return
        step = Step.Working; text = "Передаю вход…"
        patience(60_000, "Компьютер не ответил. Попробуйте ещё раз.")
        sending = main.launch {
            send(buildJsonObject { put("t", "session"); put("token", token); put("library", library) }.toString())
            if (library) {
                val lib = json.encodeToString(Library(Lists.raw(), Folders.all, Stats.snapshot(), Blocked.raw()))
                patience(180_000, "Перенос данных не закончился. Вход уже мог выполниться, проверьте компьютер.")
                send("""{"t":"library","data":$lib}""")
            }
        }
    }
    fun deny() { main.launch { send("""{"t":"no","why":"denied"}"""); delay(300); cancel() } }

    private fun take(l: Library) { Lists.merge(l.playlists); Folders.merge(l.folders); Stats.merge(l.stats); Blocked.merge(l.blocked) }
    private fun summary(l: Library): String {
        val n = l.playlists.size + l.folders.size
        return "Перенесено: плейлистов и папок $n, в статистике ${tracksWord(l.stats.tracks.size)}."
    }
}
