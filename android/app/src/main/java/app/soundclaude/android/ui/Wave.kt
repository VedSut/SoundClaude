package app.soundclaude.android.ui

import android.graphics.Bitmap
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import app.soundclaude.android.audio.Player
import app.soundclaude.android.core.Prefs
import app.soundclaude.android.core.Track
import app.soundclaude.android.core.art
import app.soundclaude.android.core.fmtTime
import app.soundclaude.android.features.Peaks
import app.soundclaude.android.features.Pictures
import app.soundclaude.android.features.Say
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.random.Random

/** "Song-shaped" peaks for the intro and the sign-in screen: always the same. */
fun signature(n: Int): FloatArray {
    var seed = 7L
    fun rnd(): Double { seed = seed * 16807 % 2147483647; return seed / 2147483647.0 }
    return FloatArray(n) { i ->
        val x = i.toDouble() / (n - 1)
        val env = min(1.0, x * 5) * min(1.0, (1 - x) * 3.2)
        (env * (0.62 + 0.38 * sin(x * PI * 3.1 - 0.6)) * (0.42 + 0.58 * rnd())).coerceIn(0.05, 1.0).toFloat()
    }
}

/** Bars on springs: new data, touching and seeking move physically, then everything rests. */
private class Bars {
    var n = 0
    var x = FloatArray(0); var v = FloatArray(0); var to = FloatArray(0); var c = FloatArray(0); var delay = FloatArray(0)
    var lift = FloatArray(0); var liftV = FloatArray(0); var liftTo = FloatArray(0)
    var age = 0f

    fun fit(count: Int, src: FloatArray?, animate: Boolean) {
        val old = x; val on = animate && !Prefs.calm
        if (count != n) { lift = FloatArray(count); liftV = FloatArray(count); liftTo = FloatArray(count) }
        n = count
        to = FloatArray(n) { i ->
            if (src == null || src.isEmpty()) 0.05f else {
                val a = i * src.size / n; val b = max(a + 1, (i + 1) * src.size / n)
                var m = 0f; for (k in a until min(b, src.size)) m = max(m, src[k]); m
            }
        }
        x = FloatArray(n) { if (on) (old.getOrNull(it) ?: 0f) * 0.15f else to[it] }
        v = FloatArray(n); c = FloatArray(n) { 13 + Random.nextFloat() * 3 }
        delay = FloatArray(n) { if (on) it * 0.42f / n else 0f }
        age = 0f
    }
    fun touch(p: Float) {
        for (i in 0 until n) { val d = abs(i.toFloat() / (n - 1) - p) * n; liftTo[i] = if (p >= 0 && !Prefs.calm && d < 10) (cos(d / 10 * PI / 2) * 0.14).toFloat() else 0f }
    }
    /** A small ripple outward from where the finger let go. */
    fun ripple(p: Float) { if (Prefs.calm) return; val at = (p * (n - 1)).roundToInt(); for (i in 0 until n) { val d = abs(i - at); if (d < 14) v[i] -= (14 - d) * 0.18f * to[i] } }

    fun step(dt: Float): Boolean {
        age += dt
        var moving = false
        for (i in 0 until n) {
            if (age < delay[i]) moving = true
            else {
                v[i] += (190 * (to[i] - x[i]) - c[i] * v[i]) * dt; x[i] += v[i] * dt
                if (abs(v[i]) < 0.0004f && abs(to[i] - x[i]) < 0.0004f) { x[i] = to[i]; v[i] = 0f } else moving = true
            }
            liftV[i] += (260 * (liftTo[i] - lift[i]) - 20 * liftV[i]) * dt; lift[i] += liftV[i] * dt
            if (abs(liftV[i]) < 0.0004f && abs(liftTo[i] - lift[i]) < 0.0004f) { lift[i] = liftTo[i]; liftV[i] = 0f } else moving = true
        }
        return moving
    }
}

/**
 * The waveform. [progress] is asked every frame while [live]; [onSeek] makes it
 * touchable; [onRegion]: holding a finger and dragging marks a part to repeat.
 */
@Composable
fun Wave(
    peaks: FloatArray?, modifier: Modifier, bar: Float = 3f, gap: Float = 2f, minH: Float = 2f, base: Color = C.wave, played: Color = C.signal,
    live: Boolean = false, region: Pair<Float, Float?>? = null, rev: Any? = null, onSeek: ((Float) -> Unit)? = null, onRegion: ((Float, Float) -> Unit)? = null, progress: () -> Float = { 0f },
) {
    val density = LocalDensity.current.density
    val haptic = LocalHapticFeedback.current
    val bars = remember { Bars() }
    var width by remember { mutableIntStateOf(0) }
    var frame by remember { mutableLongStateOf(0L) }
    var kick by remember { mutableIntStateOf(0) }
    var finger by remember { mutableFloatStateOf(-1f) }
    var mark by remember { mutableStateOf<Pair<Float, Float>?>(null) }
    val seek by rememberUpdatedState(onSeek)
    val select by rememberUpdatedState(onRegion)
    val where by rememberUpdatedState(progress)

    LaunchedEffect(peaks, width) {
        if (width == 0) return@LaunchedEffect
        bars.fit(max(24, ((width / density + gap) / (bar + gap)).toInt()), peaks, true)
        kick++
    }
    LaunchedEffect(kick, live, rev) {
        var last = 0L
        while (true) {
            val moving = withFrameNanos { now ->
                val dt = if (last == 0L) 0.016f else ((now - last) / 1e9f).coerceAtMost(0.033f)
                last = now
                frame = now
                bars.step(dt)
            }
            if (!moving) {
                if (!live) break
                // the bars rest: the line moves slowly, a few frames a second are enough
                kotlinx.coroutines.delay(60)
                last = 0L
            }
        }
    }

    var m = modifier.onSizeChanged { width = it.width }
    if (onSeek != null) {
        fun at(x: Float) = (x / max(1, width)).coerceIn(0f, 1f)
        m = m.pointerInput(Unit) { detectTapGestures(onLongPress = {}) { val p = at(it.x); seek?.invoke(p); bars.ripple(p); kick++ } }
            .pointerInput(Unit) {
                detectHorizontalDragGestures(onDragStart = { finger = at(it.x); bars.touch(finger); kick++ },
                    onDragEnd = { val p = finger; finger = -1f; bars.touch(-1f); seek?.invoke(p); bars.ripple(p); kick++ },
                    onDragCancel = { finger = -1f; bars.touch(-1f); kick++ }) { ch, _ -> ch.consume(); finger = at(ch.position.x); bars.touch(finger); kick++ }
            }
        if (onRegion != null) m = m.pointerInput(Unit) {
            var from = 0f
            detectDragGesturesAfterLongPress(onDragStart = { haptic.performHapticFeedback(HapticFeedbackType.LongPress); from = at(it.x); mark = from to from; kick++ },
                onDragEnd = { mark?.let { (a, b) -> if (b - a > 0.005f) select?.invoke(a, b) }; mark = null; kick++ }, onDragCancel = { mark = null; kick++ }) { ch, _ ->
                ch.consume(); val p = at(ch.position.x); mark = min(from, p) to max(from, p); kick++
            }
        }
    }
    val spoken = if (onSeek != null) Modifier.semantics { contentDescription = "Волна трека. Нажмите, чтобы перемотать" } else Modifier
    Canvas(m.then(spoken)) {
        frame
        val n = bars.n
        if (n == 0) return@Canvas
        val step = size.width / n
        val bw = max(1f, min(bar * density, step - gap * density * 0.6f))
        val upTo = (if (finger >= 0) finger else where()) * size.width
        val reg: Pair<Float, Float?>? = mark ?: region
        for (i in 0 until n) {
            val h = max(minH * density, min(size.height, max(0f, bars.x[i]) * (1 + bars.lift[i]) * size.height))
            val x = i * step + (step - bw) / 2
            val mid = (i + 0.5f) / n; val b = reg?.second
            val dim = reg != null && b != null && (mid < reg.first || mid > b)
            drawRoundRect(if (x + bw / 2 <= upTo) played else base, Offset(x, (size.height - h) / 2), Size(bw, h), CornerRadius(min(bw, h) / 2), alpha = if (dim) 0.32f else 1f)
        }
        if (reg != null) for (p in listOfNotNull(reg.first, reg.second)) drawRect(played, Offset((p * size.width - density).coerceIn(0f, size.width - 2 * density), 0f), Size(2 * density, size.height))
    }
}

/** A track's real waveform, or a flat line until it is known. */
@Composable
fun peaksOf(t: Track?): FloatArray? {
    var p by remember(t?.waveform_url) { mutableStateOf(Peaks.cached(t)) }
    LaunchedEffect(t?.waveform_url) { if (p == null && t != null) p = Peaks.of(t) }
    return p
}

/** The wave of what is playing now. */
@Composable
fun PlayerWave(modifier: Modifier, bar: Float = 2.5f, gap: Float = 1.6f, base: Color = C.wave, regions: Boolean = false) {
    val l = Player.loop; val d = Player.duration
    val region = if (l != null && d > 0) (l.a / d).toFloat() to l.b?.let { (it / d).toFloat() } else null
    Wave(peaksOf(Player.current?.track), modifier, bar, gap, base = base, live = Player.playing, region = region, rev = Player.current to Player.seeks,
        onSeek = { Player.seek(it) }, onRegion = if (!regions) null else { a, b ->
            if (Player.attached) {
                Player.setLoop(a * Player.duration, b * Player.duration)
                val now = Player.loop
                if (now?.b != null) Say("Повторяю ${fmtTime(now.a)} – ${fmtTime(now.b)}. Выключить: кнопка A–B") else Say("Кусок слишком короткий")
            }
        }) { Player.progress }
}

/** The time of the playing track as a state that ticks while somebody looks. */
@Composable
fun playerTime(everyMs: Long = 250): Double {
    var t by remember { mutableStateOf(Player.time) }
    LaunchedEffect(Player.current, Player.playing, Player.seeks, everyMs) {
        t = Player.time
        while (Player.playing) { kotlinx.coroutines.delay(everyMs); t = Player.time }
    }
    return t
}

/** The cover in a circle and a ring of bars driven by the sound; the ring is also the progress. */
@Composable
fun Visualizer(modifier: Modifier) {
    val track = Player.current?.track
    var cover by remember { mutableStateOf<Bitmap?>(null) }
    LaunchedEffect(track?.id) { cover = null; cover = track?.let { Pictures.load(it.art()) } }
    val ring = remember { FloatArray(128) }
    var frame by remember { mutableLongStateOf(0L) }
    var bass by remember { mutableFloatStateOf(0f) }
    val playing = Player.playing
    LaunchedEffect(playing, track?.id, Player.seeks) {
        while (true) {
            withFrameNanos { frame = it }
            val data = if (playing) Player.deck.levels(Player.rate) else null
            var moving = data != null; var low = 0f
            if (data != null) for (i in 1..12) low += data[i]
            bass = low / 12
            for (i in ring.indices) {
                val side = if (i < 64) i else 127 - i
                val want = if (data == null) 0f else data[(1 + (side / 64.0).pow(1.6) * 220).toInt()].pow(1.7f)
                ring[i] += (want - ring[i]) * if (want > ring[i]) 0.55f else 0.12f
                if (ring[i] > 0.004f) moving = true
            }
            if (!moving) break
        }
    }
    val ink = C.ink; val signal = C.signal; val img = cover?.asImageBitmap()
    Canvas(modifier.fillMaxSize()) {
        frame
        val base = min(size.width, size.height)
        val r = base * 0.24f * if (Prefs.calm) 1f else 1 + bass * 0.1f
        val inner = r + 10.dp.toPx(); val bw = max(2f, (2 * PI * inner / 128 * 0.55).toFloat()); val done = Player.progress
        for (i in ring.indices) rotate(i * 360f / 128) {
            val len = bw + ring[i] * base * 0.2f
            drawRoundRect(if (i / 128f <= done) signal else ink, Offset(center.x - bw / 2, center.y - inner - len), Size(bw, len), CornerRadius(bw / 2))
        }
        val circle = Path().apply { addOval(androidx.compose.ui.geometry.Rect(center, r)) }
        if (img == null) drawPath(circle, signal)
        else clipPath(circle) { drawImage(img, dstOffset = IntOffset((center.x - r).toInt(), (center.y - r).toInt()), dstSize = IntSize((r * 2).toInt(), (r * 2).toInt())) }
    }
}
