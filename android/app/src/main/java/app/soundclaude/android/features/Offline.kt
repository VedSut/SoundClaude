package app.soundclaude.android.features

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import app.soundclaude.android.core.Api
import app.soundclaude.android.core.ScError
import app.soundclaude.android.core.Store
import app.soundclaude.android.core.Stream
import app.soundclaude.android.core.Track
import app.soundclaude.android.core.await
import app.soundclaude.android.core.codeOf
import app.soundclaude.android.core.explain
import app.soundclaude.android.core.json
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.Serializable
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Request
import java.io.File
import java.io.IOException

/** Tracks saved for listening without a connection, in the app's private folder. */
object Offline : Live() {
    private val downloads = Array(32) { kotlinx.coroutines.sync.Mutex() }
    @Serializable private data class Item(val track: Track, val bytes: Long = 0)
    private const val LIMIT = 400_000_000L

    private lateinit var net: ConnectivityManager
    private lateinit var dir: File
    private lateinit var tmp: File
    private var items = LinkedHashMap<String, Item>()

    fun init(ctx: Context) {
        net = ctx.getSystemService(ConnectivityManager::class.java)
        dir = File(Store.dir, "offline").apply { mkdirs() }
        tmp = File(ctx.cacheDir, "audio").apply { mkdirs() }
        tmp.listFiles()?.forEach { it.delete() }
        val all = runCatching { json.decodeFromString<Map<String, Item>>(File(dir, "index.json").readText()) }.getOrNull() ?: emptyMap()
        all.filterTo(items) { (id, _) -> sound(id).isFile }
        changed()
    }

    fun online(): Boolean = net.getNetworkCapabilities(net.activeNetwork)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true

    private fun sound(id: String) = File(dir, "$id.audio")
    private fun save() {
        val text = json.encodeToString(items.toMap())
        val t = File(dir, "index.tmp"); t.writeText(text)
        if (!t.renameTo(File(dir, "index.json"))) { File(dir, "index.json").delete(); t.renameTo(File(dir, "index.json")) }
        changed()
    }

    fun has(t: Track): Boolean { follow(); return t.key in items }
    val tracks: List<Track> get() { follow(); return items.values.map { it.track }.reversed() }
    val size: Long get() { follow(); return items.values.sumOf { it.bytes } }

    /** Where the player gets a track's sound: the saved file if there is one. */
    suspend fun stream(t: Track): Stream =
        if (t.key in items && sound(t.key).isFile) Stream(sound(t.key).toURI().toString(), "file") else Api.stream(t.key)

    /** For tempo analysis and clips: the whole sound as a file. */
    suspend fun audioFile(t: Track): File = withContext(Dispatchers.IO) {
        sound(t.key).takeIf { it.isFile } ?: File(tmp, "${t.key}.audio").also { f ->
            if (!f.isFile) {
                tmp.listFiles()?.sortedBy { it.lastModified() }?.dropLast(3)?.forEach { it.delete() }
                download(t.key, f)
            }
        }
    }

    private suspend fun fetch(url: String, to: java.io.OutputStream, room: Long): Long {
        if (url.toHttpUrlOrNull()?.isHttps != true) throw ScError("offline_format")
        return Api.slow.newCall(Request.Builder().url(url).build()).await().use { r ->
            if (!r.isSuccessful) throw ScError("http_${r.code}")
            val src = r.body.byteStream(); val buf = ByteArray(64 * 1024); var n = 0L
            while (true) {
                val k = try { src.read(buf) } catch (_: IOException) { throw ScError("network") }
                if (k < 0) break
                n += k
                if (n > room) throw ScError("offline_too_big")
                try { to.write(buf, 0, k) } catch (_: IOException) { throw ScError("offline_disk") }
            }
            n
        }
    }

    /** The pieces of an HLS playlist, in order, its header piece first. */
    fun parts(base: String, text: String): List<String> {
        val root = base.toHttpUrlOrNull() ?: throw ScError("offline_format")
        fun join(u: String) = root.resolve(u)?.toString() ?: throw ScError("offline_format")
        val out = ArrayList<String>()
        for (raw in text.lines()) {
            val line = raw.trim()
            if (line.isEmpty()) continue
            if (line.startsWith("#EXT-X-KEY") || line.startsWith("#EXT-X-SESSION-KEY")) { if ("METHOD=NONE" !in line) throw ScError("offline_protected") }
            else if (line.startsWith("#EXT-X-BYTERANGE") || line.startsWith("#EXT-X-STREAM-INF")) throw ScError("offline_format")
            else if (line.startsWith("#EXT-X-MAP:")) {
                if ("BYTERANGE" in line) throw ScError("offline_format")
                out += join(Regex("URI=\"([^\"]+)\"").find(line)?.groupValues?.get(1) ?: throw ScError("offline_format"))
            } else if (!line.startsWith("#")) out += join(line)
        }
        if (out.isEmpty()) throw ScError("offline_format")
        return out
    }

    private suspend fun download(id: String, to: File) =
        downloads[(to.absolutePath.hashCode() and Int.MAX_VALUE) % downloads.size].withLock {
        if (to.isFile && to.length() >= 1024) return@withLock
        val part = File(to.path + ".part")
        try {
            val s = Api.stream(id)
            part.outputStream().buffered().use { o ->
                if (s.kind == "hls") {
                    val text = java.io.ByteArrayOutputStream().also { fetch(s.url, it, 5_000_000) }.toString("UTF-8")
                    var n = 0L
                    for (u in parts(s.url, text)) n += fetch(u, o, LIMIT - n)
                } else fetch(s.url, o, LIMIT)
            }
            if (part.length() < 1024) throw ScError("no_stream")
            if (!part.renameTo(to)) throw ScError("offline_disk")
        } catch (_: IOException) { throw ScError("offline_disk") }
        finally { part.delete() }
    }

    // ------------------------------------------------------------ saving
    private val waiting = ArrayDeque<Track>()
    private var working = false
    private val why = mapOf(
        "offline_protected" to "SoundCloud защищает этот трек от сохранения",
        "offline_format" to "этот трек отдаётся в формате, который нельзя сохранить",
        "offline_too_big" to "трек слишком большой",
        "offline_disk" to "не получилось записать файл на диск",
    )

    /** Saves tracks one after another, saying how far it is. */
    fun save(list: List<Track>) = act {
        val fresh = list.distinctBy { it.id }.filter { t -> t.key !in items && waiting.none { it.id == t.id } }
        val ok = fresh.filter { it.policy != "BLOCK" && it.policy != "SNIP" && it.streamable != false }
        if (ok.isEmpty()) return@act if (fresh.isNotEmpty()) "SoundCloud не отдаёт это целиком, сохранить нельзя" else if (working) "Уже сохраняю" else "Уже сохранено"
        waiting.addAll(ok)
        if (working) return@act "Добавлено к сохранению"
        working = true
        var done = 0; var saved = 0; var error = ""
        try {
            while (waiting.isNotEmpty()) {
                val t = waiting.first()
                val total = done + waiting.size
                Say(if (total > 1) "Сохраняю ${done + 1} из $total" else "Сохраняю «${t.title}»")
                try {
                    withContext(Dispatchers.IO) { download(t.key, sound(t.key)); cover(t) }
                    items[t.key] = Item(t.slim().let { if (art(t.key).isFile) it.copy(artwork_url = art(t.key).toURI().toString()) else it }, sound(t.key).length())
                    save(); saved++
                } catch (e: ScError) {
                    val code = codeOf(e)
                    error = why[code] ?: explain(code)
                    if (code == "network" || code == "offline_disk") { done += waiting.size; waiting.clear(); break }
                } catch (_: IOException) {
                    error = why["offline_disk"].orEmpty()
                    done += waiting.size
                    waiting.clear()
                    break
                }
                waiting.removeFirst(); done++
            }
        } finally { working = false }
        if (error.isEmpty()) { if (done > 1) "Сохранено офлайн: $saved" else "Трек сохранён, будет играть без интернета" }
        else if (done > 1) "Сохранено $saved из $done. Остальное: $error" else "Не сохранено: $error"
    }

    private fun art(id: String) = File(dir, "$id.jpg")
    /** The cover is kept next to the sound, so it shows without a connection. */
    private suspend fun cover(t: Track) {
        val u = t.artwork_url?.replace("-large", "-t300x300") ?: return
        if (u.toHttpUrlOrNull()?.host?.endsWith(".sndcdn.com") != true) return
        runCatching { art(t.key).outputStream().use { fetch(u, it, 5_000_000) } }.onFailure { art(t.key).delete() }
    }

    fun remove(t: Track) {
        items.remove(t.key); save()
        sound(t.key).delete(); art(t.key).delete()
    }
}
