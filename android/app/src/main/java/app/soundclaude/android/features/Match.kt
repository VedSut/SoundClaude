package app.soundclaude.android.features

import app.soundclaude.android.core.Api
import app.soundclaude.android.core.Track
import app.soundclaude.android.core.User
import app.soundclaude.android.core.trackOf
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/** Two accounts' likes side by side. The same numbers as ui/js/match.js. */
object Match {
    class Shared(val user: User, val mine: Int, val theirs: Int)
    class Result(val percent: Int, val tracks: List<Track>, val artists: List<Shared>)

    private fun artist(t: Track) = t.user?.id?.takeIf { it != 0L }
    private fun genre(t: Track) = t.genre?.trim()?.lowercase()?.ifEmpty { null }
    private fun <K : Any> count(l: List<Track>, key: (Track) -> K?): Map<K, Int> = l.mapNotNull(key).groupingBy { it }.eachCount()
    private fun <K> cosine(a: Map<K, Int>, b: Map<K, Int>): Double {
        val x = a.values.sumOf { it.toDouble() * it }; val y = b.values.sumOf { it.toDouble() * it }
        return if (x > 0 && y > 0) a.entries.sumOf { (k, v) -> v.toDouble() * (b[k] ?: 0) } / sqrt(x * y) else 0.0
    }

    /** 0..100: the same tracks weigh most, then artists, then genres. */
    fun compare(a: List<Track>, b: List<Track>): Result {
        val has = b.mapTo(HashSet()) { it.id }
        val both = a.filter { it.id in has }
        val mine = count(a, ::artist); val theirs = count(b, ::artist)
        val users = (a + b).mapNotNull { it.user }.associateBy { it.id }
        val artists = mine.keys.filter { it in theirs }.map { Shared(users.getValue(it), mine.getValue(it), theirs.getValue(it)) }
            .sortedWith(compareByDescending<Shared> { min(it.mine, it.theirs) }.thenByDescending { it.mine + it.theirs })
        val same = if (a.isNotEmpty() && b.isNotEmpty()) sqrt(both.size.toDouble() / min(a.size, b.size)) else 0.0
        val far = (1 - same) * (1 - cosine(mine, theirs)) * (1 - 0.5 * cosine(count(a, ::genre), count(b, ::genre)))
        return Result((100 * (1 - far)).roundToInt(), both, artists)
    }

    /** What both like, then in turn what only one of them has, shared artists first. */
    fun blend(a: List<Track>, b: List<Track>, r: Result, size: Int = 40): List<Track> {
        val both = r.tracks.mapTo(HashSet()) { it.id }; val close = r.artists.mapTo(HashSet()) { it.user.id }
        fun own(l: List<Track>) = l.filter { it.id !in both }.partition { artist(it) in close }.let { it.first + it.second }
        val x = own(a); val y = own(b)
        val turns = (0 until max(x.size, y.size)).flatMap { listOfNotNull(x.getOrNull(it), y.getOrNull(it)) }
        return (r.tracks.take(size / 2) + turns).distinctBy { it.id }.take(size)
    }

    /** Up to 1000 newest likes; they are public on SoundCloud. */
    suspend fun likes(id: String): List<Track> {
        var p = Api.page("/users/$id/track_likes", mapOf("linked_partitioning" to "1", "limit" to "200"))
        val out = p.items.mapNotNull(::trackOf).toMutableList()
        repeat(4) { p = Api.page(p.next ?: return@repeat); out += p.items.mapNotNull(::trackOf) }
        return out.distinctBy { it.id }
    }
}
