package app.soundclaude.android.features

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import app.soundclaude.android.R
import app.soundclaude.android.core.Api
import app.soundclaude.android.core.Track
import app.soundclaude.android.core.User
import app.soundclaude.android.core.art
import app.soundclaude.android.core.plural
import app.soundclaude.android.core.trackOf
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.max
import kotlin.math.roundToLong

/** "Итоги года": the counting is the same as in ui/js/year.js, the pages as in ui/js/recap.js. */
object Year {
    class Like(val year: Int, val track: Track?)
    class Result(
        val year: Int, val sec: Double, val months: List<Double>, val best: Pair<String, Double>?, val since: String?,
        val tracks: List<Pair<Track, Double>>, val artists: List<Pair<User, Double>>, val liked: Int, val loved: Pair<User, Int>?,
    )

    /** In January people still look back at the year that has just ended. */
    fun of(now: LocalDate) = now.year - if (now.monthValue == 1) 1 else 0

    fun count(stats: Stats.Data, likes: List<Like>, year: Int): Result {
        val days = stats.days.filterKeys { it.startsWith("$year-") }
            .mapValues { (_, l) -> l.filterKeys { it in stats.tracks } }.filterValues { it.values.sum() > 0 }.toSortedMap()
        val sums = days.mapValues { it.value.values.sum() }
        val per = HashMap<String, Double>()
        for (l in days.values) for ((id, s) in l) per[id] = (per[id] ?: 0.0) + s
        val tracks = per.map { (id, s) -> stats.tracks.getValue(id) to s }.sortedByDescending { it.second }
        val artists = tracks.filter { it.first.user != null }.groupBy { it.first.user!!.id }.map { (_, l) -> l[0].first.user!! to l.sumOf { it.second } }.sortedByDescending { it.second }
        val mine = likes.filter { it.year == year }
        val loved = mine.mapNotNull { it.track?.user }.groupBy { it.id }.values.maxByOrNull { it.size }?.let { it[0] to it.size }
        return Result(year, sums.values.sum(), (1..12).map { m -> sums.filterKeys { it.substring(5, 7).toInt() == m }.values.sum() },
            sums.maxByOrNull { it.value }?.toPair(), days.keys.firstOrNull(), tracks, artists, mine.size, loved)
    }

    /** Likes, newest first, back to the start of that year. */
    suspend fun likes(user: Long, year: Int): List<Like> {
        val out = ArrayList<Like>()
        var p = Api.page("/users/$user/track_likes", mapOf("linked_partitioning" to "1", "limit" to "200"))
        for (n in 0..60) {
            p.items.mapTo(out) { o ->
                val at = runCatching { Instant.parse(o["created_at"]!!.jsonPrimitive.contentOrNull).atZone(ZoneId.systemDefault()).year }.getOrDefault(0)
                Like(at, trackOf(o))
            }
            if ((out.lastOrNull()?.year ?: 0) < year) break
            p = Api.page(p.next ?: break)
        }
        return out
    }

    private fun time(sec: Double): Pair<Long, String> {
        val min = max(1L, (sec / 60).roundToLong()); val long = min >= 120; val n = if (long) (min / 60.0).roundToLong() else min
        return n to if (long) plural(n, "час", "часа", "часов") else plural(n, "минута", "минуты", "минут")
    }
    private fun day(key: String) = LocalDate.parse(key).format(DateTimeFormatter.ofPattern("d MMMM", Locale.forLanguageTag("ru")))

    private const val W = 1080
    private const val H = 1920
    private const val INK = 0xFF000000.toInt()
    private const val SIGNAL = 0xFFFF5500.toInt()

    private class Sheet(ctx: Context, back: Int, private val ink: Int, one: String, two: String) {
        val un = Pictures.face(ctx, R.font.unbounded); val on = Pictures.face(ctx, R.font.onest)
        val b: Bitmap = Bitmap.createBitmap(W, H, Bitmap.Config.ARGB_8888); val g = Canvas(b)
        init { g.drawColor(back); text(one, 72f, 350f, 104f, 800); text(two, 72f, 470f, 104f, 800); text("SoundClaude", 72f, 1680f, 34f, 600) }
        fun text(t: String, x: Float, y: Float, size: Float, w: Int, c: Int = ink, head: Boolean = true) { val p = Pictures.pen(if (head) un else on, size, w, c); g.drawText(Pictures.fit(p, t, W - x - 60), x, y, p) }
        fun pic(p: Bitmap?, x: Float, y: Float, size: Float, r: Float) {
            val box = RectF(x, y, x + size, y + size)
            g.save(); g.clipPath(Path().apply { addRoundRect(box, r, r, Path.Direction.CW) })
            g.drawColor(0xFFC9CDD2.toInt()); p?.let { g.drawBitmap(it, null, box, Paint(Paint.FILTER_BITMAP_FLAG)) }
            g.restore()
        }
    }

    suspend fun draw(ctx: Context, y: Result): List<Bitmap> = coroutineScope {
        val artists = y.artists.take(5); val tracks = y.tracks.take(5)
        val loved = y.loved?.takeIf { it.second > 1 }
        val facesLater = artists.map { async { Pictures.load(it.first.art()) } }; val coversLater = tracks.map { async { Pictures.load(it.first.art("t300x300")) } }
        val lovedPic = loved?.let { async { Pictures.load(it.first.art("t500x500")) } }?.await()
        val faces = facesLater.awaitAll(); val covers = coversLater.awaitAll()
        withContext(Dispatchers.Default) {
            val out = ArrayList<Bitmap>()
            if (y.sec >= 60 && y.best != null) {
                val s = Sheet(ctx, SIGNAL, INK, "Мой ${y.year}", "в музыке"); val (n, unit) = time(y.sec); val (dn, du) = time(y.best.second)
                s.text("$n", 60f, 860f, 300f, 800); s.text(unit, 72f, 950f, 60f, 600)
                val most = y.months.max(); val step = (W - 144f) / 12
                val bar = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = INK }; val letter = Pictures.pen(s.on, 32f, 700, INK).apply { textAlign = Paint.Align.CENTER }
                y.months.forEachIndexed { i, sec ->
                    val h = max(14.0, sec / most * 280).toFloat(); val x = 72 + i * step + step * 0.2f
                    s.g.drawRoundRect(x, 1200 - h / 2, x + step * 0.6f, 1200 + h / 2, step * 0.3f, step * 0.3f, bar)
                    s.g.drawText("ЯФМАМИИАСОНД".substring(i, i + 1), 72 + (i + 0.5f) * step, 1400f, letter)
                }
                s.text("Самый музыкальный день: ${day(y.best.first)}, $dn $du", 72f, 1510f, 36f, 600, head = false)
                if (y.since!! > "${y.year}-01-07") s.text("Считаем с ${day(y.since)}", 72f, 1565f, 34f, 500, head = false)
                out += s.b
            }
            fun chart(head: String, rows: List<Pair<String, String>>, pics: List<Bitmap?>, back: Int, ink: Int, soft: Int, r: Float) {
                if (rows.isEmpty()) return
                val s = Sheet(ctx, back, ink, head, "года")
                rows.forEachIndexed { i, (name, sub) ->
                    val at = 560f + i * 205
                    s.pic(pics[i], 72f, at, 165f, r); s.text(name, 275f, at + 74, 50f, 700, head = false); s.text(sub, 275f, at + 128, 38f, 500, soft, false)
                }
                out += s.b
            }
            chart("Артисты", artists.map { (u, sec) -> u.username to time(sec).let { "${it.first} ${it.second}" } }, faces, INK, 0xFFFFFFFF.toInt(), 0xFFA9AFB6.toInt(), 83f)
            chart("Треки", tracks.map { it.first.title to it.first.artist }, covers, 0xFFE6E8EB.toInt(), INK, 0xFF5A616A.toInt(), 24f)
            if (y.liked > 0) {
                val s = Sheet(ctx, SIGNAL, INK, "Лайки", "года")
                s.text("${y.liked}", 60f, 840f, 300f, 800); s.text(plural(y.liked.toLong(), "лайк", "лайка", "лайков"), 72f, 930f, 60f, 600)
                if (loved != null) {
                    s.pic(lovedPic, 72f, 1090f, 300f, 150f)
                    s.text("Больше всего сердец", 420f, 1190f, 38f, 600, head = false); s.text(loved.first.username, 420f, 1262f, 54f, 700); s.text("Лайков: ${loved.second}", 420f, 1325f, 38f, 600, head = false)
                }
                out += s.b
            }
            out
        }
    }
}
