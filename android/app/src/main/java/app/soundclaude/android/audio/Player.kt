package app.soundclaude.android.audio

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.ContextCompat
import app.soundclaude.android.core.Prefs
import app.soundclaude.android.core.Store
import app.soundclaude.android.core.Track
import app.soundclaude.android.core.codeOf
import app.soundclaude.android.features.Offline
import app.soundclaude.android.features.Taste
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/** One place in the queue. The same song queued twice is two of these. */
class QItem(val track: Track, var similar: Boolean = false) { val id get() = track.key }

/** A list that can grow while it plays (infinite scroll). */
interface Source { suspend fun loadMore(): Boolean }

enum class Ev { Track, State, Time, Queue, Modes, Loop, Seek, Rate, Slept, Finished }

data class Tone(val rate: Float = 1f, val reverb: Float = 0f, val pitch: Boolean = false)
data class Loop(val a: Double, val b: Double? = null)

/**
 * The player: queue, streams, transitions between tracks, audio focus.
 * A port of ui/js/player.js; everything here runs on the main thread.
 */
object Player {
    private lateinit var ctx: Context
    val main = MainScope()
    private val now = Dispatchers.Main.immediate
    val sound = SoundSettings()
    private lateinit var decks: Array<Deck>
    lateinit var deck: Deck; private set
    private val spare get() = decks[if (deck === decks[0]) 1 else 0]
    lateinit var loudness: Loudness; private set

    // ---- what the interface follows
    var current by mutableStateOf<QItem?>(null); private set
    var playing by mutableStateOf(false); private set
    var loading by mutableStateOf(false); private set
    var shuffle by mutableStateOf(false); private set
    var repeat by mutableStateOf("off"); private set          // off | all | one
    var loop by mutableStateOf<Loop?>(null); private set
    var tone by mutableStateOf(Tone()); private set
    var queueRev by mutableIntStateOf(0); private set
    var stopAfter by mutableStateOf(false)
    /** Grows with every jump, so that what is drawn at rest is drawn again. */
    var seeks by mutableIntStateOf(0); private set

    var queue: MutableList<QItem> = mutableListOf(); private set     // always in the order it will play
    private var original: MutableList<QItem>? = null                  // the list's own order while shuffle is on
    var source: Any? = null; private set
    var index = -1; private set

    private var token = 0
    var attached = false; private set
    var startAt: Double? = null; private set
    var asleep = false; private set
    private var failures = 0
    private var fade = 1f
    private var duck = 1f
    var rate = 1f; private set
    private var plan: Dj.Plan? = null
    var hold = false
    var follow = false
    private var armed: Job? = null
    private var loopTimer: Job? = null
    private var ticker: Job? = null
    private var lostAt = 0L
    private var unready: QItem? = null
    private var starting: Job? = null

    var refill: (suspend () -> Unit)? = null
    var onError: (String) -> Unit = {}

    private val listeners = HashMap<Ev, MutableList<() -> Unit>>()
    fun on(vararg ev: Ev, fn: () -> Unit): () -> Unit {
        ev.forEach { listeners.getOrPut(it) { mutableListOf() }.add(fn) }
        return { ev.forEach { listeners[it]?.remove(fn) }; Unit }
    }
    private fun emit(ev: Ev) {
        when (ev) {
            Ev.State -> { playing = attached && deck.playing; tick() }
            Ev.Queue, Ev.Track, Ev.Modes -> queueRev++
            Ev.Seek -> seeks++
            else -> {}
        }
        listeners[ev]?.toList()?.forEach { it() }
    }

    fun init(app: Context) {
        ctx = app
        loudness = Loudness(Store.load<Map<String, Float>>("loudness") ?: emptyMap()) { Store.save("loudness", it.toMap()) }
        decks = arrayOf(Deck(ctx, sound, main, ::deckEvent), Deck(ctx, sound, main, ::deckEvent))
        deck = decks[0]
        shuffle = Prefs.on("shuffle", false)
        repeat = Prefs["repeat"] ?: "off"
        applySound()
        main.launch { while (isActive) { delay(1000); listen() } }
        ContextCompat.registerReceiver(ctx, object : BroadcastReceiver() {
            override fun onReceive(c: Context, i: Intent) = pause()          // headphones were pulled out
        }, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY), ContextCompat.RECEIVER_NOT_EXPORTED)
    }

    fun applySound() {
        sound.even = Prefs.even
        sound.setEq(Eq.read())
        sound.setBassOn(Prefs.bass)
    }

    private fun deckEvent(d: Deck, e: Deck.Event) {
        if (d !== deck) {
            if (e == Deck.Event.Error && d.tail == null) { unready = d.track; d.release() }
            return
        }
        when (e) {
            Deck.Event.State -> {
                if (attached && d.buffering) loading = true
                emit(Ev.State)
            }
            Deck.Event.Ready -> {
                if (attached) { loading = false; if (d.playing) failures = 0 }
                emit(Ev.State); emit(Ev.Time)
            }
            Deck.Event.Ended -> {
                if (!attached || hold) return
                val l = loop
                if (l?.b != null) { deck.seek(l.a); play(); return }
                // the sleep timer comes first, in a room too
                if (follow && !stopAfter) { emit(Ev.State); emit(Ev.Finished); return }
                next(auto = true)
            }
            Deck.Event.Error -> if (current != null && attached) lost()
        }
    }

    private fun tick() {
        if (!playing) { ticker?.cancel(); ticker = null; return }
        if (ticker?.isActive == true) return
        ticker = main.launch { while (isActive) { delay(200); emit(Ev.Time); keepLoop(); prepare() } }
    }

    // ------------------------------------------------------------ audio focus
    private val audio get() = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private var hasFocus = false
    private var resumeOnGain = false
    private val focus by lazy {
        AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
            .setOnAudioFocusChangeListener { change ->
                when (change) {
                    AudioManager.AUDIOFOCUS_GAIN -> { hasFocus = true; setDuck(false); if (resumeOnGain) { resumeOnGain = false; play() } }
                    AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> setDuck(true)
                    AudioManager.AUDIOFOCUS_LOSS_TRANSIENT ->
                        // a voice message: quieter or a pause, as the user chose; a call always pauses
                        if (Prefs.duck && audio.mode == AudioManager.MODE_NORMAL) setDuck(true)
                        else if (playing || loading) { pause(); resumeOnGain = true }
                    AudioManager.AUDIOFOCUS_LOSS -> { hasFocus = false; pause() }
                }
            }.build()
    }
    private fun wake(): Boolean {
        if (!hasFocus) hasFocus = audio.requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        return hasFocus
    }

    fun play() {
        asleep = false; resumeOnGain = false
        if (!wake()) { loading = false; emit(Ev.State); return }
        deck.exo.playWhenReady = true
        emit(Ev.State)
    }

    // ------------------------------------------------------------ A-B loop
    /** Repeats from..to seconds; without [to] only the start is marked. */
    fun setLoop(from: Double, to: Double? = null) {
        val d = duration
        if (current == null || d <= 0) return
        if (to == null) loop = Loop(from.coerceIn(0.0, max(0.0, d - 1)))
        else {
            val a = max(0.0, min(from, to)); val b = min(d - 0.3, max(from, to))
            if (b - a < 0.8) return
            loop = Loop(a, b)
            armed?.cancel(); armed = null
            if (spare.track != null && spare.tail == null) spare.release()
            if (time < a || time >= b) setTime(a)
            loopTimer?.cancel()
            loopTimer = main.launch { while (isActive) { delay(40); keepLoop() } }
        }
        emit(Ev.Loop)
    }
    fun clearLoop() {
        loopTimer?.cancel(); loopTimer = null
        if (loop == null) return
        loop = null
        emit(Ev.Loop)
    }
    private fun keepLoop() {
        val l = loop ?: return
        if (l.b != null && playing && startAt == null && deck.time >= l.b) deck.seek(l.a)
    }

    val duration: Double get() {
        val d = if (startAt == null && attached) deck.duration else 0.0
        return if (d > 0) d else current?.track?.seconds ?: 0.0
    }
    val time: Double get() = startAt ?: if (attached) deck.time else 0.0
    val progress: Float get() { val d = duration; return if (d > 0) (time / d).toFloat().coerceIn(0f, 1f) else 0f }

    // ------------------------------------------------------------ queue
    /** Plays [list] from track [i]; [seek] is a 0..1 position in it. */
    var finiteQueue = false
        private set

    fun playList(list: List<Track>, i: Int, seek: Float? = null, from: Any? = null, finite: Boolean = false) {
        val t = list.getOrNull(i) ?: return
        finiteQueue = finite
        source = from
        queue = list.map { QItem(it) }.toMutableList()
        original = null
        val k = if (shuffle && !finite) mix(i) else i
        playIndex(k, at = (seek ?: 0f) * t.seconds)
    }

    /** Puts track [i] first and everything else behind it in random order. */
    private fun mix(i: Int): Int {
        original = queue.toMutableList()
        val cur = queue.getOrNull(i)
        queue = (listOfNotNull(cur) + Taste.shuffle(queue.filterIndexed { k, _ -> k != i }) { it.track }).toMutableList()
        return if (cur != null) 0 else -1
    }

    /** Where the user's own part of the queue ends and autoplay's suggestions begin. */
    private fun ownEnd(): Int { var e = queue.size; while (e - 1 > index && queue[e - 1].similar) e--; return e }

    fun extend(list: Any, more: List<Track>) {
        if (list !== source || more.isEmpty()) return
        val items = more.map { QItem(it) }
        val end = ownEnd()
        val o = original
        if (o != null) {
            val rest = Taste.shuffle(queue.subList(index + 1, end).toList() + items) { it.track }
            queue = (queue.subList(0, index + 1) + rest + queue.subList(end, queue.size)).toMutableList()
            o.addAll(items)
        } else queue.addAll(end, items)
        emit(Ev.Queue)
    }

    fun addSimilar(list: List<Track>) {
        val items = list.map { QItem(it, true) }
        queue.addAll(items); original?.addAll(items)
        emit(Ev.Queue)
    }

    fun playShuffled(list: List<Track>, from: Any? = null) {
        val ok = list.indices.filter { list[it].playable }
        if (ok.isEmpty()) return
        shuffle = true; Prefs.set("shuffle", true)
        emit(Ev.Modes)
        playList(list, ok.random(), from = from)
    }

    fun shuffle(on: Boolean) {
        if (on != shuffle && queue.isNotEmpty()) {
            val o = original
            if (on) index = mix(index)
            else if (o != null) { queue = o; original = null; index = queue.indexOf(current) }
        }
        shuffle = on; Prefs.set("shuffle", on)
        emit(Ev.Modes)
    }
    fun cycleRepeat() {
        repeat = when (repeat) { "off" -> "all"; "all" -> "one"; else -> "off" }
        Prefs["repeat"] = repeat
        emit(Ev.Modes)
    }

    /** Indices that will play after the current one, in order. */
    fun upcoming(n: Int = 30): List<Int> = (index + 1 until queue.size).asSequence().filter { queue[it].track.playable }.take(n).toList()

    fun playNext(t: Track) = insert(QItem(t), index + 1)
    fun enqueue(t: Track) = insert(QItem(t), ownEnd())

    private fun insert(q: QItem, at: Int) {
        if (current == null) { playList(listOf(q.track), 0); return }
        original?.let { o -> val after = o.indexOf(queue.getOrNull(at - 1)); o.add(if (after < 0) o.size else after + 1, q) }
        queue.add(at, q)
        emit(Ev.Queue)
    }
    fun remove(q: QItem) {
        if (queue.indexOf(q) <= index) return
        queue.remove(q); original?.remove(q)
        emit(Ev.Queue)
    }
    /** Takes everything that matches out of what is still to play. */
    fun drop(match: (Track) -> Boolean) {
        val gone = queue.filterIndexed { i, q -> i > index && match(q.track) }.toSet()
        if (gone.isEmpty()) return
        queue = queue.filter { it !in gone }.toMutableList()
        original = original?.filter { it !in gone }?.toMutableList()
        emit(Ev.Queue)
    }
    fun move(from: Int, to: Int) {
        if (from == to || min(from, to) <= index || max(from, to) >= queue.size) return
        val q = queue.removeAt(from)
        queue.add(to, q)
        q.similar = false                     // placed by hand: it is the user's choice now
        emit(Ev.Queue)
    }
    fun clearUpcoming() {
        queue = queue.take(index + 1).toMutableList()
        original = original?.let { queue.toMutableList() }
        source = null                         // do not let the page fill it again
        emit(Ev.Queue)
    }

    // ------------------------------------------------------------ playback
    /** Makes track [i] current without playing it: it waits, paused, at [at] seconds. */
    private fun park(i: Int, at: Double = 0.0, flowing: Boolean = false) {
        val q = queue.getOrNull(i) ?: return
        token++
        clearLoop()
        index = i
        current = q
        attached = false
        loading = false
        startAt = at
        armed?.cancel(); armed = null
        if (!flowing) deck.exo.playWhenReady = false
        emit(Ev.Track); emit(Ev.State); emit(Ev.Time)
    }

    fun restore(list: List<QItem>, i: Int, at: Double, finite: Boolean = false) {
        finiteQueue = finite
        source = null
        queue = list.toMutableList()
        original = if (shuffle) list.toMutableList() else null
        park(i, at)
    }

    fun playIndex(i: Int, at: Double = 0.0, auto: Boolean = false, flowing: Boolean = false) {
        if (!auto) failures = 0
        val q = queue.getOrNull(i) ?: return
        if (!q.track.playable) { onError("no_stream"); return }
        park(i, at, flowing)
        load(auto, flowing)
    }

    /** Gets the stream of the current track and plays it from [startAt].
        [flowing]: the previous track is still sounding and hands over. */
    private fun load(auto: Boolean = false, flowing: Boolean = false) {
        val q = current ?: return
        val mine = ++token
        attached = false
        if (startAt == null) startAt = 0.0
        loading = true
        emit(Ev.State)
        if (upcoming(3).size < 3) main.launch { refill?.invoke() }
        if (spare.track === q && spare.attached && startAt == 0.0) { takeSpare(flowing); begin(q); return }
        spare.release()
        deck.exo.playWhenReady = false
        deck.full()
        starting?.cancel()
        starting = main.launch(now) {
            try {
                val s = Offline.stream(q.track)
                if (mine != token) return@launch
                deck.release()
                deck.track = q
                deck.setRate(tone, rate)
                deck.attach(s, startAt ?: 0.0)
                attached = true
                startAt = null
                begin(q)
            } catch (e: CancellationException) { throw e }
            catch (e: Throwable) {
                if (mine != token) return@launch
                val code = codeOf(e)
                loading = false; attached = false
                emit(Ev.State)
                // music that runs by itself steps over a track that will not play
                val skip = code in setOf("no_stream", "access_denied", "http_403", "http_404") || (code == "network" && !Offline.online())
                if (auto && skip && ++failures < 5) next(true) else onError(code)
            }
        }
    }

    private fun begin(q: QItem) {
        loudness.reset(q.id)
        deck.sound.powers.clear()
        deck.sound.setLevel(if (sound.even) loudness.gain(q.id) else 0f, 0f)
        loading = !deck.ready
        play()
    }

    // ------------------------------------------------------------ transitions
    /** The prepared deck becomes the playing one. */
    private fun takeSpare(flowing: Boolean) {
        val old = deck; val next = spare
        val p = if (flowing) plan?.takeIf { it.item === next.track } else null
        plan = null
        val sec = p?.sec ?: if (flowing) overlap() else 0.0
        if (p != null) Dj.land(next, p, tone, rate) else { if (next.time > 0.05) next.seek(0.0); next.setRate(tone, rate) }
        deck = next
        attached = true
        startAt = null
        if (sec > 0) { old.ramp(sec, false); next.ramp(sec, true) } else next.full()
        old.track = null
        // after a hand-over without overlap the old track still plays its last moment
        if (flowing) old.tail = main.launch { delay((sec * 1000).toLong() + 400); old.tail = null; old.release() } else old.release()
    }

    private fun overlap() = min(Prefs.crossfade.toDouble(), duration / 4)

    /** Runs while playing: loads the next track ahead, then hands over on time. */
    private fun prepare() {
        val cur = current ?: return
        if (duration <= 0.0 || !duration.isFinite()) return
        if (!attached || startAt != null || loop?.b != null || hold) return
        val left = (duration - time) / rate
        val auto = repeat != "one" && !stopAfter && !follow
        val next = if (auto) upcoming(1).firstOrNull()?.let { queue[it] } else null
        val d = spare
        if (d.track != null && d.track !== next) d.release()          // the queue has changed
        if (next == null || left > 25 + Prefs.crossfade + (if (Prefs.dj) 25 else 0) || d.tail != null) return
        if (d.track == null) {
            if (unready === next) return                               // failed once: the usual path will deal with it
            d.track = next
            main.launch {
                val s = try { Offline.stream(next.track) } catch (e: CancellationException) { throw e } catch (_: Throwable) { null }
                if (d.track !== next || deck === d) return@launch
                if (s == null) { unready = next; d.release(); return@launch }
                d.setRate(tone, rate)
                d.attach(s, 0.0)
            }
            return
        }
        val p = if (rate == 1f) Dj.plan(cur, next, duration, time) else null
        plan = p
        // waits on its first beat already, so nothing has to be sought at the last moment
        if (p != null && d.ready && armed == null && abs(d.time - p.offset) > 0.02) d.seek(p.offset)
        val lead = p?.sec ?: overlap().let { if (it > 0) it else 0.09 }
        val wait = left - lead
        if (armed?.isActive == true || !d.attached || !playing || wait > 0.6) return
        armed = main.launch {
            delay(max(0.0, wait * 1000).toLong())
            armed = null
            val late = (duration - time) / rate - lead
            if (playing && spare.track === next && spare.ready && late < 0.25) next(auto = true, flowing = true)
        }
    }

    /** Speed, reverb, and whether the pitch follows the speed (as on a turntable). */
    fun applyTone(t: Tone) {
        tone = t
        sound.reverb = t.reverb
        rate = t.rate
        decks.forEach { it.setRate(t, t.rate) }
        emit(Ev.Rate)
    }

    // ------------------------------------------------------------ even loudness
    fun setEven(on: Boolean) {
        sound.even = on
        current?.let { deck.sound.setLevel(if (on) loudness.gain(it.id) else 0f, 0.2f) }
    }

    /** Once a second: how loud is this track really? */
    private fun listen() {
        val q = current
        if (!sound.even || !playing || loading || !attached || q == null || deck.track !== q) return
        var lufs: Float? = null
        while (true) lufs = loudness.add(deck.sound.powers.poll() ?: break) ?: lufs
        if (lufs == null) return
        val known = loudness.known.containsKey(q.id)
        // Too loud is corrected at once. Too quiet waits: it may just be the intro.
        if (!known && (loudness.db(lufs) < loudness.gain(q.id) || loudness.count > 25)) deck.sound.setLevel(loudness.db(lufs), 1.5f)
        loudness.keep(lufs)
    }

    /** The stream broke off: signed links run out, or the network dropped. Get a
        new link once and carry on from the same second. */
    private fun lost() {
        val was = deck.exo.playWhenReady || loading
        startAt = time
        attached = false
        token++
        deck.exo.playWhenReady = false
        loading = false
        if (was && System.currentTimeMillis() - lostAt > 15_000) { lostAt = System.currentTimeMillis(); load(true); return }
        emit(Ev.State)
        if (was) onError("network")
    }

    fun toggle() {
        if (current == null) return
        if (!attached) {
            if (!loading) load()
            else { token++; starting?.cancel(); loading = false; emit(Ev.State) }      // changed their mind while it was loading
        } else if (!playing) play() else pause()
    }

    fun pause() {
        resumeOnGain = false
        armed?.cancel(); armed = null
        if (spare.tail != null) spare.release()                  // paused in the middle of a transition
        if (attached) { deck.exo.playWhenReady = false; emit(Ev.State) } else if (loading) toggle()
    }

    fun next(auto: Boolean = false, flowing: Boolean = false) {
        if (current == null) return
        if (auto && stopAfter) {
            stopAfter = false
            asleep = true
            val up = if (follow) null else upcoming(1).firstOrNull()
            park(if (up != null && repeat != "one") up else index)
            emit(Ev.Slept)
            return
        }
        if (auto && follow) return
        if (auto && !finiteQueue && repeat == "one" && failures == 0) { setTime(0.0); play(); return }
        val up = upcoming(1).firstOrNull()
        if (up != null) { playIndex(up, auto = auto, flowing = flowing); return }
        if (finiteQueue) { pause(); emit(Ev.State); return }
        main.launch(now) {
            val mine = token
            refill?.invoke()
            if (mine != token) return@launch                     // something else was started meanwhile
            upcoming(1).firstOrNull()?.let { playIndex(it, auto = auto); return@launch }
            if (repeat == "all" || !auto) {
                // around again; a shuffled list gets a new order
                if (original != null) queue = Taste.shuffle(queue) { it.track }.toMutableList()
                val first = queue.indexOfFirst { it.track.playable }
                if (first >= 0) { playIndex(first, auto = auto); return@launch }
            }
            if (auto) emit(Ev.State)
        }
    }

    fun prev() {
        if (current == null) return
        if (time <= 3) for (i in index - 1 downTo 0) if (queue[i].track.playable) return playIndex(i)
        setTime(0.0)
    }

    fun seek(p: Float) { if (duration > 0) setTime(p * duration) }
    fun nudge(sec: Int) { if (current != null) setTime(time + sec) }

    fun setTime(sec: Double) {
        if (current == null) return
        val s = sec.coerceIn(0.0, max(0.0, duration - 0.25))
        // seeking out of the repeated part means the user is done with it
        loop?.let { l -> if (l.b != null && (s < l.a - 0.5 || s > l.b + 0.5)) clearLoop() }
        armed?.cancel(); armed = null
        if (startAt != null) startAt = s else deck.seek(s)
        emit(Ev.Time); emit(Ev.Seek)
    }

    // ------------------------------------------------------------ volume
    private var volumeRamp: Job? = null
    private fun applyVolume(sec: Float = 0f) {
        val to = fade * duck
        volumeRamp?.cancel()
        volumeRamp = main.launch(now) {
            val from = deck.master; val n = (sec * 50).toInt()
            for (i in 1..n) { decks.forEach { it.master = from + (to - from) * i / n }; delay(20) }
            decks.forEach { it.master = to }
        }
    }
    fun setFade(k: Float) { if (k != fade) { fade = k; applyVolume() } }
    private fun setDuck(on: Boolean) { val k = if (on) 0.25f else 1f; if (k != duck) { duck = k; applyVolume(if (on) 0.12f else 0.5f) } }

    fun stop() {
        finiteQueue = false
        token++
        starting?.cancel()
        clearLoop()
        armed?.cancel(); armed = null
        attached = false
        decks.forEach { it.release() }
        queue = mutableListOf(); original = null; source = null; index = -1; current = null
        loading = false; startAt = null; stopAfter = false
        emit(Ev.Track); emit(Ev.State)
    }
}

/** The equaliser's presets, as on the desktop. */
object Eq {
    val presets = listOf(
        "Без изменений" to listOf(0, 0, 0, 0, 0, 0),
        "Больше баса" to listOf(6, 4, 1, 0, 0, 0),
        "Маленькие колонки" to listOf(-4, 3, 2, 1, 2, 3),
        "Наушники" to listOf(3, 2, 0, -1, 1, 3),
        "Голос" to listOf(-4, -2, 1, 4, 3, 0),
        "Ярче" to listOf(0, 0, 0, 1, 3, 5),
        "Ночью" to listOf(-6, -3, 0, 1, 0, -2),
    )
    val names = listOf("60", "150", "400", "1k", "2,4k", "9k+")
    fun values(): List<Int> = Prefs["eq"]?.split(",")?.mapNotNull { it.toIntOrNull() }?.takeIf { it.size == BANDS.size } ?: presets[0].second
    fun read(): FloatArray = values().let { v -> FloatArray(BANDS.size) { v[it].toFloat() } }
    fun set(g: List<Int>) { Prefs["eq"] = g.joinToString(","); Player.sound.setEq(read()) }
}
