package app.soundclaude.android.features

import app.soundclaude.android.audio.Player
import app.soundclaude.android.core.Store
import app.soundclaude.android.core.Track
import kotlinx.serialization.Serializable
import kotlin.math.abs
import kotlin.random.Random

/** Builds a finite queue from files already on the device. */
object Journey {
    fun plan(tracks: List<Track>, minutes: Int, random: Random = Random.Default): List<Track> {
        require(minutes in 1..180)
        val remaining = tracks.filter { it.playable && it.seconds > 0 && it.seconds <= minutes * 60 }
            .distinctBy { it.key }.shuffled(random).toMutableList()
        val result = mutableListOf<Track>()
        val target = minutes * 60.0
        var total = 0.0
        while (remaining.isNotEmpty()) {
            val room = target - total
            val fitting = remaining.filter { it.seconds <= room }
            if (fitting.isEmpty()) break
            val last = result.lastOrNull()?.artist
            val variety = fitting.filter { it.artist != last }.ifEmpty { fitting }
            val next = if (room < 600) variety.minBy { abs(room - it.seconds) } else variety.first()
            result += next
            remaining.remove(next)
            total += next.seconds
        }
        return result
    }

    fun start(minutes: Int) {
        val list = plan(Blocked.keep(Offline.tracks), minutes)
        if (list.isEmpty()) { Say("Нет скачанных треков подходящей длины"); return }
        Player.playList(list, 0, finite = true)
        Say("Микс в дорогу · ${list.sumOf { it.seconds }.toInt() / 60} мин · без интернета")
    }
}

@Serializable
data class Moment(val id: String, val track: Track, val seconds: Double)

/** Per-account bookmarks of exact positions, stored only on this device. */
object Moments : Live() {
    private var owner: String? = null
    private var items = emptyList<Moment>()
    private fun load() {
        val key = "moments-${Account.me?.id ?: "guest"}"
        if (owner == key) return
        owner = key
        items = Store.load<List<Moment>>(key) ?: emptyList()
    }
    val all: List<Moment> get() { follow(); load(); return items }
    private fun put(value: List<Moment>) {
        items = value
        Store.save(owner!!, value)
        changed()
    }
    fun add() {
        val current = Player.current?.track ?: return
        load()
        val at = Player.time
        if (!at.isFinite() || at < 0) return
        if (items.any { it.track.key == current.key && abs(it.seconds - at) < 3 }) {
            Say("Этот момент уже сохранён"); return
        }
        put((listOf(Moment(java.util.UUID.randomUUID().toString(), current.slim(), at)) + items).take(100))
        Say("Момент сохранён")
    }
    fun remove(id: String) { load(); put(items.filter { it.id != id }) }
    fun play(moment: Moment) {
        Player.playList(listOf(moment.track), 0,
            seek = (moment.seconds / moment.track.seconds.coerceAtLeast(1.0)).toFloat().coerceIn(0f, 0.999f),
            finite = true)
    }
}
