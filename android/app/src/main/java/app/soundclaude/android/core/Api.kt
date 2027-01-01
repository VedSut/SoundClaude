package app.soundclaude.android.core

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

data class Page(val items: List<JsonObject>, val next: String?)
data class Stream(val url: String, val kind: String)          // kind: hls | mp3 | file

suspend fun Call.await(): Response = suspendCancellableCoroutine { c ->
    c.invokeOnCancellation { cancel() }
    enqueue(object : Callback {
        override fun onResponse(call: Call, response: Response) = c.resume(response) { _, r, _ -> r.close() }
        override fun onFailure(call: Call, e: IOException) = c.resumeWithException(ScError("network"))
    })
}

/**
 * SoundCloud through the API its own website uses (api-v2). The signed-in
 * session is the website's `oauth_token`. A port of src-tauri/src/api.rs.
 */
internal fun decodeSessionUser(text: String): User =
    try { json.decodeFromString<User>(text) }
    catch (_: kotlinx.serialization.SerializationException) { throw ScError("bad_response") }
    catch (_: IllegalArgumentException) { throw ScError("bad_response") }

object Api {
    private const val BASE = "https://api-v2.soundcloud.com"
    const val UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"

    val http: OkHttpClient = OkHttpClient.Builder()
        .callTimeout(25, TimeUnit.SECONDS)
        .addInterceptor { c ->
            val r = c.request()
            c.proceed(if (r.header("User-Agent") == null) r.newBuilder().header("User-Agent", UA).build() else r)
        }
        .build()
    /** For sound files: a slow connection may take minutes. */
    val slow: OkHttpClient = http.newBuilder().callTimeout(240, TimeUnit.SECONDS).readTimeout(60, TimeUnit.SECONDS).build()

    @Serializable private data class Sealed(val sealed: String = "")
    @Serializable private data class Client(val client_id: String = "")

    @Volatile private var token: String? = null
    @Volatile private var clientId: String? = null
    private val refresh = Mutex()
    private var refreshedAt = 0L
    private val recovery = Mutex()

    fun init() {
        token = Store.load<Sealed>("session")?.sealed?.let(Vault::open)?.ifEmpty { null }
        clientId = Store.load<Client>("client")?.client_id?.ifEmpty { null }
    }

    val loggedIn get() = token != null
    /** Only for handing the session to the user's own computer (Pair). */
    fun sessionToken(): String? = token

    fun setSession(t: String?) {
        token = t
        if (t == null) Store.remove("session") else Store.save("session", Sealed(Vault.seal(t)))
    }

    /** Checks a pasted or received token and signs in with it. */
    suspend fun login(raw: String): User {
        val t = raw.trim().trim('"', '\'').removePrefix("oauth_token=").removePrefix("OAuth ").trim().trimEnd(';')
        if (t.length < 12 || t.any { it.isWhitespace() || it.code !in 33..126 }) throw ScError("token_bad")
        val me = me(t) ?: throw ScError("token_rejected")
        setSession(t)
        return me
    }

    /** Whose session this is, or null if SoundCloud clearly rejects it. */
    private suspend fun me(t: String): User? {
        var cid = clientId(null)
        for (attempt in 0..1) {
            val url = "$BASE/me".toHttpUrlOrNull()!!.newBuilder().addQueryParameter("client_id", cid).build()
            val res = http.newCall(Request.Builder().url(url).header("Authorization", "OAuth $t").header("Origin", "https://soundcloud.com").build()).await()
            res.use {
                if (it.isSuccessful) {
                    val text = body(it)
                    return decodeSessionUser(text)
                }
                if (it.code != 401) throw ScError("http_${it.code}")
            }
            val fresh = clientId(cid)
            if (fresh == cid) return null
            cid = fresh
        }
        return null
    }

    private suspend fun body(r: Response): String = withContext(Dispatchers.IO) {
        try { r.body.string() } catch (_: IOException) { throw ScError("network") }
    }

    /** The public client id of the web app; with [stale] a fresh one, at most once a minute. */
    private suspend fun clientId(stale: String?): String {
        clientId?.let { if (it != stale) return it }
        return refresh.withLock {
            clientId?.let { if (it != stale || System.currentTimeMillis() - refreshedAt < 60_000) return it }
            val id = scrape()
            refreshedAt = System.currentTimeMillis()
            clientId = id
            Store.save("client", Client(id))
            id
        }
    }

    private suspend fun scrape(): String {
        val html = http.newCall(Request.Builder().url("https://soundcloud.com/").build()).await().use { body(it) }
        val scripts = Regex("src=\"(https://a-v2\\.sndcdn\\.com/[^\"]+\\.js)\"").findAll(html).map { it.groupValues[1] }.toList()
        val id = Regex("client_id[:=][\"']?([A-Za-z0-9]{32})(?![A-Za-z0-9])")
        for (src in scripts.asReversed()) {              // the id lives in one of the last bundles
            val js = try { http.newCall(Request.Builder().url(src).build()).await().use { body(it) } } catch (_: ScError) { continue }
            id.find(js)?.let { return it.groupValues[1] }
        }
        throw ScError("no_client_id")
    }

    private fun url(path: String, query: Map<String, String>?): HttpUrl {
        val full = if (path.startsWith("$BASE/")) path
        else if (path.startsWith("/") && ".." !in path && "//" !in path) BASE + path
        else throw ScError("bad_path")
        val u = full.toHttpUrlOrNull() ?: throw ScError("bad_path")
        if (u.host != "api-v2.soundcloud.com") throw ScError("bad_path")
        return u.newBuilder().apply { query?.forEach { (k, v) -> setQueryParameter(k, v) } }.build()
    }

    /**
     * A 401 first gets a fresh client id. Even then it does not end the session:
     * single tracks and streams are refused this way too, so only /me decides.
     * If /me cannot be asked, its error goes out and the session stays.
     */
    private suspend fun send(method: String, url: HttpUrl): Response {
        val t = token
        var cid = clientId(null)
        var retried = false
        while (true) {
            val req = Request.Builder().url(url.newBuilder().setQueryParameter("client_id", cid).build())
                .method(method, if (method == "GET") null else ByteArray(0).toRequestBody())
                .header("Accept", "application/json, text/javascript, */*; q=0.1")
                .header("Origin", "https://soundcloud.com").header("Referer", "https://soundcloud.com/")
            if (t != null) req.header("Authorization", "OAuth $t")
            val res = http.newCall(req.build()).await()
            if (res.code != 401) return res
            if (!retried) {
                retried = true
                val fresh = try { clientId(cid) } catch (e: ScError) { res.close(); throw e }
                if (fresh != cid) { res.close(); cid = fresh; continue }
            }
            if (t == null) return res
            res.close()
            recovery.withLock {
                if (token == t) {                        // not a newer sign-in
                    if (me(t) != null) throw ScError("access_denied")
                    if (token == t) setSession(null)
                }
            }
            throw ScError("session_expired")
        }
    }

    suspend fun get(path: String, query: Map<String, String>? = null): JsonElement {
        val res = send("GET", url(path, query))
        return res.use {
            if (!it.isSuccessful) throw ScError("http_${it.code}")
            val text = body(it)
            withContext(Dispatchers.Default) { runCatching { json.parseToJsonElement(text) }.getOrElse { throw ScError("bad_response") } }
        }
    }

    suspend inline fun <reified T> obj(path: String, query: Map<String, String>? = null): T =
        runCatching { json.decodeFromJsonElement<T>(get(path, query)) }.getOrElse { throw if (it is ScError || it is kotlinx.coroutines.CancellationException) it else ScError("bad_response") }

    suspend fun page(path: String, query: Map<String, String>? = null): Page = pageOf(get(path, query))

    fun pageOf(v: JsonElement): Page {
        if (v is JsonArray) return Page(v.filterIsInstance<JsonObject>(), null)
        val o = v as? JsonObject ?: return Page(emptyList(), null)
        return Page((o["collection"] as? JsonArray)?.filterIsInstance<JsonObject>() ?: emptyList(),
            o["next_href"]?.takeIf { it !is JsonNull }?.jsonPrimitive?.contentOrNull)
    }

    // Everything the app may change on the account: a like and a follow.
    private val LIKE = Regex("/users/\\d+/track_likes/\\d+")
    private val FOLLOW = Regex("/me/followings/\\d+")

    private suspend fun action(method: String, path: String) {
        val ok = (method in setOf("PUT", "DELETE") && LIKE.matches(path)) || (method in setOf("POST", "DELETE") && FOLLOW.matches(path))
        if (!ok) throw ScError("bad_path")
        send(method, url(path, null)).use {
            if (it.isSuccessful) return
            // SoundCloud wants a captcha, which only its site can show
            if (it.code == 403 && it.header("x-datadome") != null && "captcha" in body(it)) throw ScError("needs_site")
            throw ScError("http_${it.code}")
        }
    }
    suspend fun like(me: Long, id: String, on: Boolean) = action(if (on) "PUT" else "DELETE", "/users/$me/track_likes/$id")
    suspend fun follow(id: Long, on: Boolean) = action(if (on) "POST" else "DELETE", "/me/followings/$id")

    /** Picks a playable transcoding and returns its signed address. */
    suspend fun stream(id: String): Stream {
        val t = get("/tracks/$id") as? JsonObject ?: throw ScError("no_stream")
        val auth = t["track_authorization"]?.jsonPrimitive?.contentOrNull ?: ""
        val list = (t["media"] as? JsonObject)?.get("transcodings") as? JsonArray ?: JsonArray(emptyList())
        val options = list.mapNotNull { it as? JsonObject }.mapNotNull { tc ->
            val f = tc["format"] as? JsonObject ?: return@mapNotNull null
            val proto = f["protocol"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
            val mime = f["mime_type"]?.jsonPrimitive?.contentOrNull ?: ""
            val u = tc["url"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
            if ("encrypted" in proto) return@mapNotNull null
            val hq = tc["preset"]?.jsonPrimitive?.contentOrNull?.contains("160") == true
            // 30-second previews only if nothing full-length is offered
            val snip = if (tc["snipped"]?.jsonPrimitive?.booleanOrNull == true) 10 else 0
            val (rank, kind) = when {
                proto == "progressive" && "mpeg" in mime -> 0 to "mp3"
                proto == "hls" && "mp4" in mime -> (if (hq) 1 else 2) to "hls"
                proto == "hls" && "mpeg" in mime -> 3 to "hls"
                proto == "hls" && "ogg" in mime -> 4 to "hls"
                proto == "progressive" -> 5 to "mp3"
                else -> return@mapNotNull null
            }
            Triple(rank + snip, kind, u)
        }.sortedBy { it.first }
        var last = "no_stream"
        for ((_, kind, u) in options) {
            try {
                val v = get(u, if (auth.isEmpty()) null else mapOf("track_authorization" to auth)) as? JsonObject
                v?.get("url")?.jsonPrimitive?.contentOrNull?.let { return Stream(it, kind) }
            } catch (e: ScError) { last = e.code }
        }
        throw ScError(last)
    }

    @Serializable private data class WaveFile(val height: Float? = null, val samples: List<Float> = emptyList())

    /** Real waveform peaks, reduced to [n] bars in 0..1. */
    suspend fun waveform(address: String, n: Int): FloatArray {
        val u = address.toHttpUrlOrNull()
        if (u == null || !u.isHttps || !(u.host == "sndcdn.com" || u.host.endsWith(".sndcdn.com"))) throw ScError("bad_url")
        val text = http.newCall(Request.Builder().url(address.replace(".png", ".json")).build()).await().use {
            if (!it.isSuccessful) throw ScError("http_${it.code}")
            body(it)
        }
        val w = runCatching { json.decodeFromString<WaveFile>(text) }.getOrElse { throw ScError("bad_response") }
        if (w.samples.isEmpty()) return FloatArray(n)
        val h = maxOf(1f, w.height ?: w.samples.max())
        val len = w.samples.size
        return FloatArray(n) { i ->
            val a = i * len / n
            val b = ((i + 1) * len / n).coerceIn(a + 1, len)
            var m = 0f
            for (k in a until b) m = maxOf(m, w.samples[k])
            (m / h).coerceIn(0f, 1f)
        }
    }

    // ---------------------------------------------------------------- links
    fun linkOf(text: String): HttpUrl? {
        val m = Regex("(https?://)?(www\\.|m\\.|on\\.)?soundcloud\\.com/\\S+", RegexOption.IGNORE_CASE).find(text) ?: return null
        if (m.range.first > 0 && !text[m.range.first - 1].isWhitespace()) return null
        val full = m.value.replace("http://", "https://").let { if (it.startsWith("https://")) it else "https://$it" }
        val u = full.toHttpUrlOrNull() ?: return null
        return when (u.host) {
            "soundcloud.com", "on.soundcloud.com" -> u
            "www.soundcloud.com", "m.soundcloud.com" -> u.newBuilder().host("soundcloud.com").build()
            else -> null
        }?.takeIf { it.encodedPath.length > 1 && it.username.isEmpty() }
    }

    /** What a SoundCloud link points at: the object with its `kind`. */
    suspend fun resolve(text: String): JsonObject {
        var u = linkOf(text) ?: throw ScError("bad_url")
        // short links from the phone app are a redirect to the real address
        if (u.host == "on.soundcloud.com") u = http.newCall(Request.Builder().url(u).build()).await().use { linkOf(it.request.url.toString()) } ?: throw ScError("bad_url")
        return get("/resolve", mapOf("url" to u.toString())) as? JsonObject ?: throw ScError("bad_response")
    }
}
