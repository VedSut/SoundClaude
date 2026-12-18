package app.soundclaude.android.features

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import android.net.Uri
import android.os.Environment
import android.provider.MediaStore
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.FileProvider
import androidx.core.content.res.ResourcesCompat
import androidx.core.net.toUri
import app.soundclaude.android.BuildConfig
import app.soundclaude.android.R
import app.soundclaude.android.audio.Ev
import app.soundclaude.android.audio.Player
import app.soundclaude.android.core.Api
import app.soundclaude.android.core.Prefs
import app.soundclaude.android.core.ScError
import app.soundclaude.android.core.Store
import app.soundclaude.android.core.Track
import app.soundclaude.android.core.User
import app.soundclaude.android.core.Vault
import app.soundclaude.android.core.art
import app.soundclaude.android.core.await
import app.soundclaude.android.core.explain
import app.soundclaude.android.core.json
import app.soundclaude.android.core.plural
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.FormBody
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Request
import java.io.File
import java.io.OutputStream
import java.security.MessageDigest
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/** Sent to outside services: names the app, nothing about the person. */
private val APP_UA = "SoundClaude/${BuildConfig.VERSION_NAME} (Android player)"

private suspend fun textOf(req: Request): String = Api.http.newCall(req).await().use { r ->
    if (!r.isSuccessful) throw ScError("http_${r.code}")
    withContext(Dispatchers.IO) { r.body.string() }
}

// ---------------------------------------------------------------- lyrics
object Lyrics {
    data class Line(val at: Double, val words: String)
    class Found(val text: String, val lines: List<Line>, val source: String)
    @Serializable private data class Hit(val trackName: String = "", val artistName: String = "", val duration: Double? = null, val plainLyrics: String? = null, val syncedLyrics: String? = null)

    private val known = HashMap<String, Found?>()

    /** "Artist - Title (prod. X)" → who and what to look for. */
    fun names(t: Track): kotlin.Pair<String, String> {
        var artist = t.artist; var title = t.title
        Regex("^(.{2,60}?)\\s+[-–—]\\s+(.+)$").find(title)?.let { artist = it.groupValues[1]; title = it.groupValues[2] }
        title = title.replace(Regex("[(\\[{][^)\\]}]*[)\\]}]"), " ").replace(Regex("\\b(feat|ft|prod)\\b\\.?.*$", RegexOption.IGNORE_CASE), " ").replace(Regex("\\s+"), " ").trim()
        return artist.trim() to title.ifEmpty { t.title }
    }

    /** A description that reads like lyrics: many short lines without links. */
    private fun fromDescription(text: String?): String? {
        val lines = (text ?: "").replace("\r", "").split("\n").map { it.trim() }
        val noise = Regex("https?:|www\\.|@|instagram|telegram|vk\\.com|prod\\.|©", RegexOption.IGNORE_CASE)
        val sung = lines.filter { it.isNotEmpty() && !noise.containsMatchIn(it) }
        if (sung.size < 10 || sung.size < lines.count { it.isNotEmpty() } * 0.8 || sung.sumOf { it.length } / sung.size > 60) return null
        return lines.joinToString("\n").trim()
    }

    private fun timed(lrc: String?): List<Line> = (lrc ?: "").lines().flatMap { l ->
        val words = l.replace(Regex("\\[[^]]*]"), "").trim()
        Regex("\\[(\\d+):(\\d+(?:\\.\\d+)?)]").findAll(l).map { Line(it.groupValues[1].toInt() * 60 + it.groupValues[2].toDouble(), words) }
    }.sortedBy { it.at }

    private fun plain(s: String) = s.lowercase().replace(Regex("[^\\p{L}\\p{N}]+"), "")

    /** Only a candidate that is plausibly this song: close length or same artist. */
    private fun pick(found: List<Hit>, t: Track): Hit? {
        val (artist, title) = names(t)
        fun off(h: Hit) = abs((h.duration ?: 0.0) - t.seconds)
        return found.filter { (it.plainLyrics != null || it.syncedLyrics != null) && plain(it.trackName) == plain(title) && (off(it) < 8 || plain(it.artistName) == plain(artist)) }
            .minWithOrNull(compareBy<Hit> { it.syncedLyrics == null }.thenBy { off(it) })
    }

    private suspend fun ask(title: String, artist: String): List<Hit> {
        val u = "https://lrclib.net/api/search".toHttpUrl().newBuilder().addQueryParameter("track_name", title)
        if (artist.isNotEmpty()) u.addQueryParameter("artist_name", artist)
        return json.decodeFromString(textOf(Request.Builder().url(u.build()).header("User-Agent", APP_UA).build()))
    }

    suspend fun find(t: Track): Found? {
        if (t.key in known) return known[t.key]
        val own = try { fromDescription(Api.obj<Track>("/tracks/${t.key}").description) } catch (_: ScError) { null }
        val res = if (own != null) Found(own, emptyList(), "Из описания трека") else {
            val (artist, title) = names(t)
            // the uploader is often not the artist: ask again by title alone
            val h = pick(ask(title, artist), t) ?: pick(ask(title, ""), t)
            h?.let { Found(it.plainLyrics ?: "", timed(it.syncedLyrics), "lrclib.net: ${it.artistName} — ${it.trackName}") }
        }
        known[t.key] = res
        return res
    }
}

// ---------------------------------------------------------------- comments
@Serializable
data class Comment(val body: String = "", val timestamp: Long? = null, val user: User? = null)

object Comments {
    /** One face per slot of the wave, so they never pile up. */
    suspend fun of(t: Track, slots: Int = 28): List<Comment> = Cache.get("comments:${t.key}", 600_000) {
        val len = max(1L, t.duration)
        Api.page("/tracks/${t.key}/comments", mapOf("threaded" to "0", "filter_replies" to "1", "limit" to "200", "linked_partitioning" to "1")).items
            .mapNotNull { runCatching { json.decodeFromJsonElement<Comment>(it) }.getOrNull() }
            .filter { it.timestamp != null && it.timestamp < len && it.body.isNotBlank() && it.user != null }
            .sortedBy { it.timestamp }.distinctBy { it.timestamp!! * slots / len }
    }
}

// ---------------------------------------------------------------- Last.fm
/** "Now playing" and scrobbles with the user's own API key. */
object LastFm {
    @Serializable private data class Conf(val key: String = "", val secret: String = "", val token: String = "", val session: String = "", val name: String = "")
    @Serializable data class Play(val artist: String, val track: String, val duration: Long, val timestamp: Long = 0)
    @Serializable private data class Sealed(val sealed: String)

    var user by mutableStateOf<String?>(null); private set
    var waiting by mutableStateOf(false)
    private var conf = Conf()
    private var flushing = false

    private fun keep(c: Conf) { conf = c; Store.save("lastfm", Sealed(Vault.seal(json.encodeToString(c)))) }

    private suspend fun call(p: Map<String, String>, c: Conf = conf): JsonObject {
        val all = (p + ("api_key" to c.key)).toSortedMap()
        val sig = MessageDigest.getInstance("MD5").digest((all.entries.joinToString("") { it.key + it.value } + c.secret).toByteArray()).joinToString("") { "%02x".format(it) }
        val form = FormBody.Builder().apply { all.forEach { (k, v) -> add(k, v) }; add("api_sig", sig); add("format", "json") }.build()
        val text = Api.http.newCall(Request.Builder().url("https://ws.audioscrobbler.com/2.0/").header("User-Agent", APP_UA).post(form).build()).await().use { r -> withContext(Dispatchers.IO) { r.body.string() } }
        val o = runCatching { json.parseToJsonElement(text) as JsonObject }.getOrNull() ?: throw ScError("network")
        o["error"]?.let { throw ScError("lastfm_${it.jsonPrimitive.contentOrNull}") }
        return o
    }

    /** Asks for a token; returns the page where the user allows it. */
    suspend fun start(key: String, secret: String): Uri {
        val good = Regex("[0-9a-fA-F]{32}")
        if (!good.matches(key.trim()) || !good.matches(secret.trim())) throw ScError("lastfm_keys")
        val c = Conf(key.trim(), secret.trim())
        val token = call(mapOf("method" to "auth.getToken"), c)["token"]?.jsonPrimitive?.contentOrNull ?: throw ScError("network")
        keep(c.copy(token = token)); waiting = true
        return "https://www.last.fm/api/auth/".toUri().buildUpon().appendQueryParameter("api_key", c.key).appendQueryParameter("token", token).build()
    }
    suspend fun finish() {
        val s = call(mapOf("method" to "auth.getSession", "token" to conf.token))["session"] as? JsonObject ?: throw ScError("network")
        keep(conf.copy(token = "", session = s["key"]?.jsonPrimitive?.contentOrNull ?: throw ScError("network"), name = s["name"]?.jsonPrimitive?.contentOrNull ?: ""))
        user = conf.name; waiting = false
    }
    fun off() { conf = Conf(); user = null; waiting = false; Store.remove("lastfm") }
    fun why(code: String) = if (code == "lastfm_keys") "Ключи не подходят: это две строки по 32 символа." else if (code.startsWith("lastfm_")) "Last.fm отказал ($code). Проверьте ключи и разрешение." else explain(code)

    private suspend fun send(p: Play, scrobble: Boolean) {
        val m = mutableMapOf("method" to if (scrobble) "track.scrobble" else "track.updateNowPlaying", "sk" to conf.session, "artist" to p.artist, "track" to p.track, "duration" to p.duration.toString())
        if (scrobble) m["timestamp"] = p.timestamp.toString()
        call(m)
    }

    private var queue = emptyList<Play>()
    private suspend fun flush(add: Play? = null) {
        if (add != null) { queue = (queue + add).takeLast(200); Store.save("lastfm-queue", queue) }
        if (flushing) return
        flushing = true
        try {
            while (queue.isNotEmpty() && user != null) {
                val p = queue.first()
                try { send(p, true) } catch (e: ScError) {
                    // offline, rate limit or a lost session: keep it for later
                    if (e.code in setOf("network", "lastfm_9", "lastfm_11", "lastfm_16", "lastfm_29")) break
                }
                queue = queue - p; Store.save("lastfm-queue", queue)
            }
        } finally { flushing = false }
    }

    fun init() {
        Store.load<Sealed>("lastfm")?.let { s -> Vault.open(s.sealed)?.let { runCatching { json.decodeFromString<Conf>(it) }.getOrNull() } }?.let { conf = it; if (it.session.isNotEmpty()) user = it.name }
        queue = Store.load<List<Play>>("lastfm-queue") ?: emptyList()
        var heard = 0.0; var started = 0L; var sent = false; var told = false; var last = 0L
        fun begin() { heard = 0.0; started = 0; sent = false; told = false }
        fun info(): Play { val (a, n) = Lyrics.names(Player.current!!.track); return Play(a, n, Math.round(Player.duration), started) }
        Player.on(Ev.Track) { begin() }
        Player.on(Ev.Time) {
            val now = System.currentTimeMillis(); val dt = (now - last) / 1000.0
            last = now
            if (user == null || Player.current == null || !Player.playing || Player.startAt != null) return@on
            if (sent && Player.time < 3) begin()                  // started over (repeat one): counts again
            if (started == 0L) started = now / 1000
            if (dt > 0 && dt < 2) heard += dt * Player.rate
            if (!told && heard > 3) { told = true; val p = info(); Player.main.launch { runCatching { send(p, false) } } }
            if (!sent && Player.duration > 30 && heard >= min(Player.duration / 2, 240.0)) { sent = true; val p = info(); Player.main.launch { runCatching { flush(p) } } }
        }
        if (user != null) Player.main.launch { runCatching { flush() } }
    }
}

// ---------------------------------------------------------------- new versions
/** New versions are GitHub releases with an APK; Android itself refuses one
    that is not signed with the same key. */
object Update {
    class Info(val version: String, val url: String, val size: Long)
    var info by mutableStateOf<Info?>(null); private set
    var error by mutableStateOf("")
    var busy by mutableStateOf(""); private set

    private fun parts(v: String) = v.split(".").map { it.toIntOrNull() ?: 0 }.let { (it + listOf(0, 0, 0)).take(3) }
    fun newer(a: String, b: String): Boolean { for ((x, y) in parts(a).zip(parts(b))) if (x != y) return x > y; return false }

    suspend fun check() {
        try {
            val o = json.parseToJsonElement(textOf(Request.Builder().url("https://api.github.com/repos/VedSut/SoundClaude/releases?per_page=10").header("User-Agent", APP_UA).build())) as JsonArray
            var best: Info? = null
            for (r in o.filterIsInstance<JsonObject>()) for (a in (r["assets"] as? JsonArray)?.filterIsInstance<JsonObject>() ?: continue) {
                val v = Regex("SoundClaude-(\\d+\\.\\d+\\.\\d+)\\.apk").matchEntire(a["name"]?.jsonPrimitive?.contentOrNull ?: "")?.groupValues?.get(1) ?: continue
                val url = a["browser_download_url"]?.jsonPrimitive?.contentOrNull ?: continue
                if (url.startsWith("https://github.com/VedSut/SoundClaude/") && newer(v, best?.version ?: BuildConfig.VERSION_NAME)) best = Info(v, url, a["size"]?.jsonPrimitive?.contentOrNull?.toLongOrNull() ?: 0)
            }
            info = best; error = ""
        } catch (e: ScError) { error = explain(e.code) }
        catch (_: IllegalArgumentException) { error = explain("bad_response") }
    }

    /** Downloads the APK and hands it to the system installer, which asks the user. */
    fun install(ctx: Context) = act {
        val u = info ?: return@act null
        if (busy.isNotEmpty()) return@act null
        busy = "Скачиваю…"
        try {
            val dir = File(ctx.cacheDir, "update").apply { mkdirs(); listFiles()?.forEach { it.delete() } }
            val f = File(dir, "SoundClaude-${u.version}.apk")
            Api.slow.newCall(Request.Builder().url(u.url).build()).await().use { r ->
                if (!r.isSuccessful) throw ScError("http_${r.code}")
                withContext(Dispatchers.IO) {
                    f.outputStream().use { o ->
                        val src = r.body.byteStream(); val buf = ByteArray(128 * 1024); var n = 0L; var shown = -1
                        while (true) {
                            val k = src.read(buf); if (k < 0) break
                            o.write(buf, 0, k); n += k
                            val pct = if (u.size > 0) (n * 100 / u.size).toInt() else 0
                            if (pct != shown) { shown = pct; withContext(Dispatchers.Main) { busy = "Скачиваю $pct %" } }
                        }
                    }
                }
            }
            val uri = FileProvider.getUriForFile(ctx, ctx.packageName + ".files", f)
            // not ACTION_VIEW: with a file manager on the phone that asks which app should open the file
            @Suppress("DEPRECATION")
            ctx.startActivity(Intent(Intent.ACTION_INSTALL_PACKAGE).setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK))
            null
        } finally { busy = "" }
    }
}

// ---------------------------------------------------------------- pictures and videos
object Pictures {
    suspend fun load(url: String): Bitmap? = try {
        val u = url.toHttpUrlOrNull()
        withContext(Dispatchers.IO) {
            if (u != null) Api.http.newCall(Request.Builder().url(u).build()).await().use { if (it.isSuccessful) BitmapFactory.decodeStream(it.body.byteStream()) else null }
            else if (url.startsWith("file:")) BitmapFactory.decodeFile(url.toUri().path) else null
        }
    } catch (_: Exception) { null }

    /** Average colour of an artwork, favouring saturated pixels. Flat, never a gradient. */
    fun average(b: Bitmap): Int {
        val s = Bitmap.createScaledBitmap(b, 16, 16, true); val px = IntArray(256); s.getPixels(px, 0, 16, 0, 0, 16, 16)
        var r = 0f; var g = 0f; var bl = 0f; var w = 0f
        for (p in px) {
            val x = p shr 16 and 255; val y = p shr 8 and 255; val z = p and 255
            val k = 1 + (maxOf(x, y, z) - minOf(x, y, z)) / 32f
            r += x * k; g += y * k; bl += z * k; w += k
        }
        return (0xFF shl 24) or ((r / w).toInt() shl 16) or ((g / w).toInt() shl 8) or (bl / w).toInt()
    }

    fun face(ctx: Context, font: Int): Typeface = ResourcesCompat.getFont(ctx, font) ?: Typeface.DEFAULT
    fun pen(face: Typeface, size: Float, weight: Int, color: Int) = Paint(Paint.ANTI_ALIAS_FLAG).apply { typeface = face; textSize = size; this.color = color; fontVariationSettings = "'wght' $weight" }
    fun fit(p: Paint, text: String, max: Float): String {
        if (p.measureText(text) <= max) return text
        var s = text
        while (s.length > 1 && p.measureText("$s…") > max) s = s.dropLast(1)
        return "$s…"
    }

    /** Writes into Pictures/SoundClaude or Movies/SoundClaude, visible in the gallery. */
    suspend fun save(ctx: Context, name: String, video: Boolean, write: (OutputStream) -> Unit): Uri = withContext(Dispatchers.IO) {
        val old = android.os.Build.VERSION.SDK_INT < 29
        val dir = if (video) Environment.DIRECTORY_MOVIES else Environment.DIRECTORY_PICTURES
        val v = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(MediaStore.MediaColumns.MIME_TYPE, if (video) "video/mp4" else "image/png")
            if (!old) { put(MediaStore.MediaColumns.RELATIVE_PATH, "$dir/SoundClaude"); put(MediaStore.MediaColumns.IS_PENDING, 1) }
            else {
                @Suppress("DEPRECATION") val f = File(Environment.getExternalStoragePublicDirectory(dir), "SoundClaude").apply { mkdirs() }
                @Suppress("DEPRECATION") put(MediaStore.MediaColumns.DATA, File(f, name).path)
            }
        }
        val uri = ctx.contentResolver.insert(if (video) MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v) ?: throw ScError("offline_disk")
        try {
            ctx.contentResolver.openOutputStream(uri)!!.use(write)
            if (!old) ctx.contentResolver.update(uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
        } catch (e: Exception) { ctx.contentResolver.delete(uri, null, null); throw ScError("offline_disk") }
        uri
    }

    fun share(ctx: Context, uri: Uri, type: String) {
        ctx.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType(type).putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
}

/** A picture of the last 30 days, drawn here from the local statistics. */
object Recap {
    private const val W = 1080
    private const val H = 1350

    suspend fun draw(ctx: Context, s: Stats.Summary): Bitmap = coroutineScope {
        val artists = s.artists.take(3); val tracks = s.tracks.take(3)
        val faces = artists.map { async { Pictures.load(it.first.art()) } }
        val covers = tracks.map { async { Pictures.load(it.first.art("t300x300")) } }
        val facePics = faces.awaitAll(); val coverPics = covers.awaitAll()
        withContext(Dispatchers.Default) {
            val ink = 0xFF000000.toInt()
            val b = Bitmap.createBitmap(W, H, Bitmap.Config.ARGB_8888); val g = Canvas(b)
            val un = Pictures.face(ctx, R.font.unbounded); val on = Pictures.face(ctx, R.font.onest)
            fun text(t: String, x: Float, y: Float, f: Typeface, size: Float, w: Int, c: Int = ink, max: Float = 2000f) { val p = Pictures.pen(f, size, w, c); g.drawText(Pictures.fit(p, t, max), x, y, p) }
            g.drawColor(0xFFFF5500.toInt())
            text("SoundClaude", 72f, 96f, un, 30f, 600)
            text("30 дней в музыке", 72f, 196f, un, 66f, 800, max = 940f)
            val min = Math.round(s.total / 60); val hours = min >= 120; val big = if (hours) Math.round(min / 60.0) else min
            text("$big", 64f, 420f, un, 220f, 800)
            text(if (hours) plural(big, "час", "часа", "часов") else plural(big, "минута", "минуты", "минут"), 72f, 480f, un, 44f, 600)

            // the month as a waveform: one bar a day
            val top = max(1.0, s.bars.maxOf { it.sec }); val step = (W - 144f) / s.bars.size
            val pen = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = ink }
            s.bars.forEachIndexed { i, d ->
                val h = max(10.0, d.sec / top * 170).toFloat(); val x = 72 + i * step + step * 0.2f
                g.drawRoundRect(x, 610 - h / 2, x + step * 0.6f, 610 + h / 2, step * 0.3f, step * 0.3f, pen)
            }
            pen.color = 0xFFFFFFFF.toInt()
            g.drawRoundRect(40f, 730f, W - 40f, 1310f, 36f, 36f, pen)

            fun column(head: String, rows: List<kotlin.Pair<String, String>>, pics: List<Bitmap?>, x: Float, round: Float) {
                text(head, x, 806f, un, 34f, 600)
                rows.forEachIndexed { i, row ->
                    val y = 850f + i * 140; val box = RectF(x, y, x + 108, y + 108)
                    g.save(); g.clipPath(Path().apply { addRoundRect(box, round, round, Path.Direction.CW) })
                    g.drawColor(0xFFE6E8EB.toInt()); pics[i]?.let { g.drawBitmap(it, null, box, Paint(Paint.FILTER_BITMAP_FLAG)) }
                    g.restore()
                    text(row.first, x + 128, y + 50, on, 30f, 700, max = 312f)
                    text(row.second, x + 128, y + 90, on, 26f, 500, 0xFF697079.toInt(), 312f)
                }
            }
            column("Исполнители", artists.map { it.first.username to "${max(1, Math.round(it.second / 60))} мин" }, facePics, 80f, 54f)
            column("Треки", tracks.map { it.first.title to it.first.artist }, coverPics, 580f, 16f)
            text("Всего треков: ${s.tracks.size}, исполнителей: ${s.artists.size}", 80f, 1282f, on, 30f, 600)
            b
        }
    }
}

/** Opens SoundCloud pages in the browser or SoundCloud's own app. */
fun openOutside(ctx: Context, url: String?) {
    val u = url?.toHttpUrlOrNull() ?: return
    if (!u.isHttps) return
    runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, u.toString().toUri()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
}
