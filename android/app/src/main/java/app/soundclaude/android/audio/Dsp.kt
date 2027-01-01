package app.soundclaude.android.audio

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.random.Random

// The sound path of the desktop app (ui/js/audio.js), sample by sample:
//
//   track → level → [headroom → equaliser → bass → limiter] → out
//        │       └→ reverb ──────────────────────────────────┘
//        └→ K-weighting → loudness of the track

val BANDS = intArrayOf(60, 150, 400, 1000, 2400, 15000)
fun fromDb(db: Float) = 10f.pow(db / 20f)

/** What the user has chosen; shared by both decks and the clip renderer. */
class SoundSettings {
    @Volatile var even = true
    @Volatile var gains = FloatArray(BANDS.size); private set
    @Volatile var bass = false; private set
    @Volatile var reverb = 0f
    /** Grows with every change of a filter, so the audio thread knows to rebuild it. */
    @Volatile var version = 0; private set

    val processed get() = even || bass || gains.any { it != 0f }
    val headroomDb get() = -(max(0f, gains.max()) + if (bass) 6f else 0f) * 0.7f

    fun setEq(g: FloatArray) { gains = FloatArray(BANDS.size) { g.getOrElse(it) { 0f }.coerceIn(-12f, 12f) }; version++ }
    fun setBassOn(on: Boolean) { bass = on; version++ }
}

/** Second-order filter for two channels (Audio EQ Cookbook, as browsers do it). */
class Biquad {
    private var b0 = 1f; private var b1 = 0f; private var b2 = 0f; private var a1 = 0f; private var a2 = 0f
    private val z = FloatArray(4)

    private fun set(b0: Double, b1: Double, b2: Double, a0: Double, a1: Double, a2: Double) {
        this.b0 = (b0 / a0).toFloat(); this.b1 = (b1 / a0).toFloat(); this.b2 = (b2 / a0).toFloat()
        this.a1 = (a1 / a0).toFloat(); this.a2 = (a2 / a0).toFloat()
    }

    fun peaking(sr: Int, f: Double, q: Double, db: Double) {
        val a = 10.0.pow(db / 40); val w = 2 * PI * f / sr; val al = sin(w) / (2 * q); val c = cos(w)
        set(1 + al * a, -2 * c, 1 - al * a, 1 + al / a, -2 * c, 1 - al / a)
    }

    fun shelf(sr: Int, f: Double, db: Double, low: Boolean) {
        val a = 10.0.pow(db / 40); val w = 2 * PI * f / sr; val c = cos(w); val s = if (low) 1 else -1
        val k = 2 * sqrt(a) * sin(w) / 2 * sqrt(2.0)
        set(a * ((a + 1) - s * (a - 1) * c + k), s * 2 * a * ((a - 1) - s * (a + 1) * c), a * ((a + 1) - s * (a - 1) * c - k),
            (a + 1) + s * (a - 1) * c + k, -s * 2 * ((a - 1) + s * (a + 1) * c), (a + 1) + s * (a - 1) * c - k)
    }

    fun highpass(sr: Int, f: Double, q: Double) {
        val w = 2 * PI * f / sr; val al = sin(w) / (2 * q); val c = cos(w)
        set((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al)
    }

    fun run(x: Float, ch: Int): Float {
        val i = ch * 2
        val y = b0 * x + z[i]
        z[i] = b1 * x - a1 * y + z[i + 1]
        z[i + 1] = b2 * x - a2 * y
        return y
    }

    fun clear() = z.fill(0f)
}

/** Keeps boosted bands from clipping: 3 ms look-ahead, 120 ms release. */
private class Limiter(sr: Int) {
    private val size = max(1, sr * 3 / 1000)
    private val buf = FloatArray(size * 2)
    private var at = 0
    private var gain = 1f
    private val top = fromDb(-2f)
    private val attack = 1 - exp(-1f / (sr * 0.001f))
    private val release = 1 - exp(-1f / (sr * 0.12f))
    var l = 0f; var r = 0f

    fun run(il: Float, ir: Float) {
        val peak = max(abs(il), abs(ir))
        val want = if (peak > top) top * (peak / top).pow(0.05f) / peak else 1f     // ratio 20
        gain += (want - gain) * if (want < gain) attack else release
        l = buf[at * 2] * gain; r = buf[at * 2 + 1] * gain
        buf[at * 2] = il; buf[at * 2 + 1] = ir
        at = (at + 1) % size
    }
    fun clear() { buf.fill(0f); gain = 1f }
}

class Fft(private val n: Int) {
    private val co = FloatArray(n / 2) { cos(2 * PI * it / n).toFloat() }
    private val si = FloatArray(n / 2) { sin(2 * PI * it / n).toFloat() }
    private val rev = IntArray(n).also { r -> for (i in 1 until n) r[i] = r[i shr 1] shr 1 or if (i and 1 == 1) n shr 1 else 0 }

    fun run(re: FloatArray, im: FloatArray, inverse: Boolean = false) {
        for (i in 0 until n) { val j = rev[i]; if (i < j) { var t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t } }
        var len = 2
        while (len <= n) {
            val half = len / 2; val step = n / len
            var i = 0
            while (i < n) {
                var k = 0
                for (j in i until i + half) {
                    val wr = co[k]; val wi = if (inverse) si[k] else -si[k]
                    val xr = re[j + half] * wr - im[j + half] * wi
                    val xi = re[j + half] * wi + im[j + half] * wr
                    re[j + half] = re[j] - xr; im[j + half] = im[j] - xi
                    re[j] += xr; im[j] += xi
                    k += step
                }
                i += len
            }
            len *= 2
        }
        if (inverse) for (i in 0 until n) { re[i] /= n; im[i] /= n }
    }
}

/** The large room of the desktop app: 2.8 s of decaying noise, convolved in blocks. */
private class Reverb(sr: Int) {
    private val block = 1024
    private val n = block * 2
    private val fft = Fft(n)
    private val parts: Int
    private val irRe: Array<FloatArray>; private val irIm: Array<FloatArray>       // [channel * parts + part]
    private val inRe: Array<FloatArray>; private val inIm: Array<FloatArray>
    private val input = Array(2) { FloatArray(n) }
    private val out = Array(2) { FloatArray(block) }
    private val re = FloatArray(n); private val im = FloatArray(n)
    private var fill = 0
    private var head = 0

    init {
        val len = (sr * 2.8).toInt()
        val rnd = Random(7)
        val ir = Array(2) { FloatArray(len) { i -> (rnd.nextFloat() * 2 - 1) * (1 - i.toFloat() / len).pow(3.2f) } }
        // as loud as a browser's normalised convolver
        val rms = sqrt(ir.sumOf { c -> c.sumOf { (it * it).toDouble() } } / (2.0 * len))
        val k = (0.00125 / rms * 44100 / sr).toFloat()
        parts = (len + block - 1) / block
        irRe = Array(2 * parts) { FloatArray(n) }; irIm = Array(2 * parts) { FloatArray(n) }
        for (c in 0..1) for (p in 0 until parts) {
            val a = irRe[c * parts + p]
            for (i in 0 until block) a[i] = ir[c].getOrElse(p * block + i) { 0f } * k
            fft.run(a, irIm[c * parts + p])
        }
        inRe = Array(2 * parts) { FloatArray(n) }; inIm = Array(2 * parts) { FloatArray(n) }
    }

    var l = 0f; var r = 0f

    fun run(il: Float, ir: Float) {
        l = out[0][fill]; r = out[1][fill]
        input[0][block + fill] = il; input[1][block + fill] = ir
        if (++fill == block) { fill = 0; turn() }
    }

    private fun turn() {
        head = (head + parts - 1) % parts
        for (c in 0..1) {
            val ar = inRe[c * parts + head]; val ai = inIm[c * parts + head]
            input[c].copyInto(ar); ai.fill(0f)
            fft.run(ar, ai)
            re.fill(0f); im.fill(0f)
            for (p in 0 until parts) {
                val k = c * parts + (head + p) % parts
                val xr = inRe[k]; val xi = inIm[k]; val hr = irRe[c * parts + p]; val hi = irIm[c * parts + p]
                for (i in 0..block) {
                    re[i] += xr[i] * hr[i] - xi[i] * hi[i]
                    im[i] += xr[i] * hi[i] + xi[i] * hr[i]
                }
            }
            for (i in 1 until block) { re[n - i] = re[i]; im[n - i] = -im[i] }        // a real signal: the other half mirrors
            fft.run(re, im, true)
            re.copyInto(out[c], 0, block, n)
            input[c].copyInto(input[c], 0, block, n)
        }
    }

    fun clear() { inRe.forEach { it.fill(0f) }; inIm.forEach { it.fill(0f) }; input.forEach { it.fill(0f) }; out.forEach { it.fill(0f) }; fill = 0 }
}

/** One track's way through the sound path. Runs on an audio thread. */
class SoundChain(private val set: SoundSettings, private val sr: Int) {
    private val eq = Array(BANDS.size) { Biquad() }
    private val bass = Biquad()
    private val lim = Limiter(sr)
    private val w1 = Biquad().apply { shelf(sr, 1500.0, 4.0, false) }
    private val w2 = Biquad().apply { highpass(sr, 38.0, 1.06) }
    private var verb: Reverb? = null
    private var version = -1
    private var level = -1f
    private var pre = 1f
    private var wet = 0f
    private var sum = 0.0
    private var count = 0

    /** Gain that evens this track out, in dB, and how fast to get there (s). */
    @Volatile var levelDb = 0f
    @Volatile var levelTime = 0f
    /** Mean squares of the track, one a second. */
    var onPower: ((Double) -> Unit)? = null

    private fun rebuild() {
        version = set.version
        val g = set.gains
        for (i in BANDS.indices) when (i) {
            0 -> eq[i].shelf(sr, 60.0, g[i].toDouble(), true)
            BANDS.size - 1 -> eq[i].shelf(sr, 9000.0, g[i].toDouble(), false)
            else -> eq[i].peaking(sr, BANDS[i].toDouble(), 0.9, g[i].toDouble())
        }
        bass.shelf(sr, 110.0, if (set.bass) 9.0 else 0.0, true)
    }

    /** [x] holds [frames] stereo pairs and is changed in place. */
    fun process(x: FloatArray, frames: Int) {
        if (version != set.version) rebuild()
        val on = set.processed
        val flat = set.gains.all { it == 0f }
        val bassOn = set.bass
        val wantLevel = fromDb(levelDb)
        if (level < 0) level = wantLevel
        val kLevel = if (levelTime <= 0f) 0.01f else 1 - exp(-1f / (sr * levelTime))
        val wantPre = fromDb(set.headroomDb)
        val wantWet = set.reverb
        if (wantWet > 0 && verb == null) verb = Reverb(sr)
        val k = 1 - exp(-1f / (sr * 0.03f))
        for (f in 0 until frames) {
            val i = f * 2
            var l = x[i]; var r = x[i + 1]
            val m = w2.run(w1.run((l + r) * 0.5f, 0), 0)
            sum += m * m
            if (++count >= sr) { onPower?.invoke(2 * sum / count); sum = 0.0; count = 0 }
            level += (wantLevel - level) * kLevel
            l *= level; r *= level
            val bl = l; val br = r
            if (on) {
                pre += (wantPre - pre) * k
                l *= pre; r *= pre
                if (!flat) for (b in eq) { l = b.run(l, 0); r = b.run(r, 1) }
                if (bassOn) { l = bass.run(l, 0); r = bass.run(r, 1) }
                lim.run(l, r); l = lim.l; r = lim.r
            }
            val v = verb
            if (v != null) {
                wet += (wantWet - wet) * k
                v.run(bl, br)
                l += v.l * wet; r += v.r * wet
            }
            x[i] = l; x[i + 1] = r
        }
        if (wantWet == 0f && wet < 0.0005f) { verb = null; wet = 0f }      // costs CPU: gone once it has faded
    }

    fun clear() {
        eq.forEach { it.clear() }; bass.clear(); lim.clear(); w1.clear(); w2.clear(); verb?.clear()
        sum = 0.0; count = 0; level = -1f
    }
}

/** Measures how loud each track is and remembers it for the next time. */
class Loudness(known: Map<String, Float>, private val save: (Map<String, Float>) -> Unit) {
    val known: MutableMap<String, Float> = java.util.Collections.synchronizedMap(LinkedHashMap(known))
    var id: String? = null; private set
    private val blocks = ArrayList<Double>()
    val count get() = blocks.size

    fun reset(id: String?) { this.id = id; blocks.clear() }

    /** One more second of the playing track; its loudness so far, or null. */
    fun add(power: Double): Float? {
        if (power > 1e-6) blocks.add(power)
        if (blocks.size < 4) return null
        val gate = blocks.average() / 10                     // quiet passages do not count
        return (-0.691 + 10 * log10(blocks.filter { it >= gate }.average())).toFloat()
    }

    fun gain(id: String) = db(known[id] ?: TYPICAL)
    fun db(lufs: Float) = (TARGET - lufs).coerceIn(-14f, 5f)

    fun keep(lufs: Float) {
        val id = id ?: return
        if (blocks.size < 30 || blocks.size % 15 != 0) return
        val snapshot = synchronized(known) {
            known.remove(id)
            known[id] = Math.round(lufs * 10) / 10f
            if (known.size > 3000) known.keys.take(500).forEach { known.remove(it) }
            known.toMap()
        }
        save(snapshot)
    }

    private companion object { const val TARGET = -12f; const val TYPICAL = -9f }
}

/** The last seconds of sound for the visualizer, read where playback is audible. */
class Scope {
    private val ring = FloatArray(1 shl 17)
    @Volatile var written = 0L; private set
    @Volatile var rate = 44100

    fun put(v: Float) { ring[(written and 0x1FFFF).toInt()] = v; written++ }
    fun reset() { written = 0 }

    private val fft = Fft(1024)
    private val re = FloatArray(1024); private val im = FloatArray(1024)
    private val smooth = FloatArray(512)

    /** Byte-like levels 0..1 of 512 bins around sample [at], smoothed like a browser's analyser. */
    fun levels(at: Long): FloatArray {
        val end = min(at, written)
        for (i in 0 until 1024) {
            val p = end - 1024 + i
            val w = 0.42f - 0.5f * cos(2 * PI * i / 1024).toFloat() + 0.08f * cos(4 * PI * i / 1024).toFloat()
            re[i] = if (p < 0) 0f else ring[(p and 0x1FFFF).toInt()] * w
            im[i] = 0f
        }
        fft.run(re, im)
        for (i in 0 until 512) smooth[i] = 0.7f * smooth[i] + 0.3f * sqrt(re[i] * re[i] + im[i] * im[i]) / 1024
        return FloatArray(512) { ((20 * log10(max(1e-7f, smooth[it])) + 100) / 70).coerceIn(0f, 1f) }
    }
}
