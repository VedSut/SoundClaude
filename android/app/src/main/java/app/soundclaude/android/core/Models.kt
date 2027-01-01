package app.soundclaude.android.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonPrimitive
import java.text.NumberFormat
import java.util.Locale

// Field names are SoundCloud's own: the same JSON travels between the phone and
// the desktop app when a library is moved over.

val json = Json {
    ignoreUnknownKeys = true
    coerceInputValues = true
    explicitNulls = false
    isLenient = true
}

/** An error with one of the codes `explain` can put into words. */
class ScError(val code: String) : Exception(code)

fun codeOf(e: Throwable): String = when (e) {
    is ScError -> e.code
    is java.io.IOException -> "network"
    else -> e.message ?: e.javaClass.simpleName
}

@Serializable
data class Visual(val visual_url: String? = null)

@Serializable
data class Visuals(val visuals: List<Visual>? = null)

@Serializable
data class User(
    val id: Long = 0,
    val kind: String? = null,
    val username: String = "",
    val avatar_url: String? = null,
    val permalink_url: String? = null,
    val first_name: String? = null,
    val full_name: String? = null,
    val followers_count: Long? = null,
    val track_count: Long? = null,
    val likes_count: Long? = null,
    val city: String? = null,
    val country_code: String? = null,
    val verified: Boolean = false,
    val visuals: Visuals? = null,
)

@Serializable
data class Track(
    val id: Long = 0,
    val kind: String? = null,
    val title: String = "",
    val duration: Long = 0,
    val artwork_url: String? = null,
    val waveform_url: String? = null,
    val permalink_url: String? = null,
    val policy: String? = null,
    val streamable: Boolean? = null,
    val genre: String? = null,
    val playback_count: Long? = null,
    val likes_count: Long? = null,
    val favoritings_count: Long? = null,
    val sharing: String? = null,
    val description: String? = null,
    val user: User? = null,
) {
    val key get() = id.toString()
    val playable get() = policy != "BLOCK" && streamable != false
    val private get() = sharing == "private"
    val artist get() = user?.username ?: ""
    val seconds get() = duration / 1000.0

    /** Only what is worth keeping on disk. */
    fun slim() = copy(
        favoritings_count = null, description = null,
        likes_count = likes_count ?: favoritings_count,
        user = user?.let { User(id = it.id, username = it.username, avatar_url = it.avatar_url, permalink_url = it.permalink_url) },
    )
}

@Serializable
data class Playlist(
    val id: JsonElement? = null,
    val urn: String? = null,
    val kind: String? = null,
    val title: String = "",
    val short_title: String? = null,
    val short_description: String? = null,
    val description: String? = null,
    val artwork_url: String? = null,
    val calculated_artwork_url: String? = null,
    val permalink_url: String? = null,
    val duration: Long? = null,
    val track_count: Int? = null,
    val tracks: List<Track>? = null,
    val user: User? = null,
) {
    val system get() = kind == "system-playlist"
    /** System playlists are addressed by urn, ordinary ones by id. */
    val key get() = if (system) urn ?: "" else id?.jsonPrimitive?.contentOrNull ?: ""
    val name get() = title.replace(Regex("^Related tracks:\\s*", RegexOption.IGNORE_CASE), "").ifEmpty { short_title ?: "" }
    val sub: String
        get() {
            if (system) {
                if (title.startsWith("Related tracks:", true)) return "Похожие треки"
                return short_description ?: description ?: ""
            }
            val n = track_count ?: tracks?.size
            return listOfNotNull(user?.username?.ifEmpty { null }, n?.let { tracksWord(it) }).joinToString(", ")
        }
}

private fun JsonObject.obj(k: String) = this[k] as? JsonObject
private fun JsonObject.str(k: String) = runCatching { this[k]?.jsonPrimitive?.contentOrNull }.getOrNull()

/** Feed and search items can wrap the track; playlists are skipped. */
fun trackOf(item: JsonObject): Track? {
    val o = item.obj("origin") ?: item.obj("track") ?: item
    val kind = o.str("kind")
    if (kind != null && kind != "track") return null
    if (o.str("title").isNullOrEmpty()) return null
    return runCatching { json.decodeFromJsonElement<Track>(o) }.getOrNull()
}

fun playlistOf(item: JsonObject): Playlist? {
    val o = item.obj("playlist") ?: item.obj("system_playlist") ?: item
    if (o.str("kind") != "playlist" && o.str("kind") != "system-playlist") return null
    return runCatching { json.decodeFromJsonElement<Playlist>(o) }.getOrNull()
}

fun userOf(item: JsonObject): User? =
    if (item.str("kind") == "user") runCatching { json.decodeFromJsonElement<User>(item) }.getOrNull() else null

// ------------------------------------------------------------------ pictures
private fun sized(u: String?, size: String) =
    if (u.isNullOrEmpty()) "" else if (u.startsWith("http")) u.replace("-large", "-$size") else u

fun Track.art(size: String = "t500x500") = sized(artwork_url ?: user?.avatar_url, size)
fun Playlist.art(size: String = "t500x500") =
    sized(artwork_url ?: calculated_artwork_url ?: tracks?.firstOrNull { it.artwork_url != null }?.artwork_url ?: user?.avatar_url, size)
fun User.art(size: String = "t300x300") = sized(avatar_url, size)

// ------------------------------------------------------------------ words
val ru: Locale = Locale.forLanguageTag("ru")

fun fmtTime(sec: Double): String {
    val s = if (sec.isFinite() && sec > 0) sec.toLong() else 0L
    val h = s / 3600
    val m = s % 3600 / 60
    return if (h > 0) "%d:%02d:%02d".format(h, m, s % 60) else "%d:%02d".format(m, s % 60)
}

fun fmtCount(n: Long?): String {
    if (n == null) return ""
    fun short(v: Double, unit: String) =
        NumberFormat.getNumberInstance(ru).apply { maximumFractionDigits = if (v < 100) 1 else 0 }.format(v) + " " + unit
    return when {
        n >= 1_000_000_000 -> short(n / 1e9, "млрд")
        n >= 1_000_000 -> short(n / 1e6, "млн")
        n >= 1_000 -> short(n / 1e3, "тыс.")
        else -> n.toString()
    }
}

fun plural(n: Long, one: String, few: String, many: String): String {
    val m10 = n % 10
    val m100 = n % 100
    return when {
        m10 == 1L && m100 != 11L -> one
        m10 in 2..4 && (m100 < 10 || m100 >= 20) -> few
        else -> many
    }
}

/** A shortened number takes the genitive plural: "7,6 млн прослушиваний". */
fun countWord(n: Long, one: String, few: String, many: String, number: Boolean = true): String {
    val w = if (n >= 1000) many else plural(n, one, few, many)
    return if (number) "${fmtCount(n)} $w" else w
}

fun tracksWord(n: Int) = "$n ${plural(n.toLong(), "трек", "трека", "треков")}"

fun fmtLong(sec: Double): String {
    val h = (sec / 3600).toInt()
    val m = Math.round(sec % 3600 / 60).toInt()
    return if (h > 0) "$h ч $m мин" else "${maxOf(1, m)} мин"
}

fun explain(code: String): String = when (code) {
    "no_client_id" -> "Не удалось связаться с сайтом SoundCloud. Проверьте интернет."
    "network" -> "Нет соединения с SoundCloud. Проверьте интернет."
    "session_expired", "http_401" -> "Сессия истекла. Войдите снова."
    "token_bad" -> "Это не похоже на код сессии. Скопируйте целиком значение oauth_token."
    "token_rejected" -> "SoundCloud не принял эту сессию. Возможно, она уже закончилась: войдите на сайте заново."
    "not_logged_in" -> "Войдите в аккаунт."
    "no_stream" -> "Этот трек нельзя воспроизвести."
    "needs_site" -> "SoundCloud разрешает это только на своём сайте. Открываю страницу."
    "bad_url" -> "Это не ссылка SoundCloud."
    "access_denied" -> "SoundCloud отклонил запрос. Вход в аккаунт сохранён."
    "http_403" -> "SoundCloud ограничил доступ к этому треку."
    "http_404" -> "Трек больше недоступен."
    "http_429" -> "SoundCloud просит подождать: слишком много запросов. Попробуйте через минуту."
    else -> if (code.startsWith("http_5")) "SoundCloud сейчас не отвечает. Попробуйте позже." else "Что-то пошло не так: $code"
}
