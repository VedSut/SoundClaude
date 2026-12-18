package app.soundclaude.android.audio

import app.soundclaude.android.core.Prefs
import app.soundclaude.android.features.Offline
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.ln
import kotlin.math.ln1p
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

/** Tempo of a stretch of mono audio; [beat] is seconds to its first beat. */
data class Beat(val bpm: Double, val conf: Double, val beat: Double)

object Tempo {
    const val SR = 11025
    private const val HOP = 128
    private const val FPS = SR.toDouble() / HOP

    /** Onset strength per frame: how much louder (mostly in the bass) it just got. */
    private fun onsets(x: FloatArray, from: Int, to: Int): FloatArray {
        val n = (to - from) / HOP
        val out = FloatArray(n)
        var low = 0f; var pl = 0f; var pf = 0f
        val k = (1 - exp(-2 * PI * 180 / SR)).toFloat()
        for (i in 0 until n) {
            var el = 0f; var ef = 0f
            for (j in from + i * HOP until from + (i + 1) * HOP) { low += k * (x[j] - low); el += low * low; ef += x[j] * x[j] }
            val l = ln1p(el * 40); val f = ln1p(ef * 10)
            if (i > 0) out[i] = max(0f, l - pl) + 0.5f * max(0f, f - pf)
            pl = l; pf = f
        }
        return out
    }

    private fun comb(o: FloatArray, period: Double): Pair<Double, Double> {
        var best = 0.0; var phase = 0.0; var p = 0.0
        while (p < period) {
            var s = 0.0; var n = 0; var i = p
            while (i < o.size - 1) { val a = i.toInt(); val f = (i - a).toFloat(); s += o[a] * (1 - f) + o[a + 1] * f; n++; i += period }
            if (n > 0 && s / n > best) { best = s / n; phase = p }
            p += 0.5
        }
        return best to phase
    }

    fun of(x: FloatArray, from: Int = 0, to: Int = x.size): Beat? {
        val o = onsets(x, from, to)
        if (o.size < FPS * 8) return null
        val mean = o.average()
        if (!(mean > 1e-6)) return null
        val lo = floor(FPS * 60 / 185).toInt(); val hi = ceil(FPS * 60 / 68).toInt()
        val ac = DoubleArray(hi * 2 + 2)
        for (lag in lo..hi * 2 + 1) {
            var s = 0.0
            for (i in 0 until o.size - lag) s += (o[i] - mean) * (o[i + lag] - mean)
            ac[lag] = s / (o.size - lag)
        }
        var lag = 0; var best = Double.NEGATIVE_INFINITY
        for (l in lo..hi) {
            val bpm = 60 * FPS / l
            val s = (ac[l] + 0.5 * ac[2 * l]) * exp(-0.5 * (ln(bpm / 128) / ln(2.0) / 0.9).pow(2))
            if (s > best) { best = s; lag = l }
        }
        if (lag == 0 || best <= 0) return null
        // the comb over the whole stretch settles the period far more precisely
        var period = lag.toDouble(); var top = comb(o, period)
        var p = lag - 1.0
        while (p <= lag + 1) { val c = comb(o, p); if (c.first > top.first) { top = c; period = p }; p += 0.02 }
        return Beat(60 * FPS / period, top.first / mean, (top.second + 0.5) / FPS)
    }
}

/** Beat-matched transitions: starts on a beat with both tracks at one tempo. */
object Dj {
    class Plan(val item: QItem, val sec: Double, val offset: Double, val ratio: Double)
    private class Known(val head: Beat?, val tail: Beat?)

    private const val SURE = 2.2
    private val known = HashMap<String, Known?>()
    private var busy = false

    /** The analysis, or null while there is none; asks for it once. */
    private fun want(q: QItem): Known? {
        if (known.containsKey(q.id)) return known[q.id]
        if (!busy && q.track.duration < 15 * 60_000) {
            busy = true
            Player.main.launch {
                val r = runCatching {
                    withContext(Dispatchers.Default) {
                        val x = Pcm.mono(Offline.audioFile(q.track), Tempo.SR)
                        val win = 50 * Tempo.SR
                        val from = max(0, x.size - win - 4 * Tempo.SR)
                        Known(Tempo.of(x, 0, min(win, x.size)), Tempo.of(x, from)?.let { it.copy(beat = from.toDouble() / Tempo.SR + it.beat) })
                    }
                }.getOrNull()
                if (known.size > 300) known.clear()
                known[q.id] = r
                busy = false
            }
        }
        return null
    }

    /** The coming hand-over, or null: an ordinary transition. */
    fun plan(cur: QItem, next: QItem, duration: Double, time: Double): Plan? {
        if (!Prefs.dj || duration < 60 || Player.follow) return null
        val out = want(cur)?.tail
        val inn = (if (known.containsKey(cur.id)) want(next) else null)?.head
        if (out == null || inn == null || out.conf < SURE || inn.conf < SURE) return null
        var ratio = out.bpm / inn.bpm
        while (ratio > 1.42) ratio /= 2
        while (ratio < 0.71) ratio *= 2
        if (abs(ratio - 1) > 0.08) return null
        val beat = 60 / out.bpm
        val start = out.beat + floor((duration - 16 * beat - 0.4 - out.beat) / beat) * beat
        if (start < time - 0.2) return null
        return Plan(next, duration - start - 0.3, inn.beat, ratio)
    }

    /** Starts at the other track's tempo, then eases back to its own. */
    fun land(d: Deck, p: Plan, tone: Tone, rate: Float) {
        if (abs(d.time - p.offset) > 0.05) d.seek(p.offset)
        val item = d.track
        val from = (p.ratio * rate).toFloat()
        d.setRate(tone, from)
        Player.main.launch {
            delay((p.sec * 1000).toLong())
            for (i in 1..20) {                       // five seconds, in steps too small to hear
                if (Player.deck !== d || d.track !== item || Player.rate != rate) return@launch
                d.setRate(tone, from + (rate - from) * i / 20)
                delay(250)
            }
        }
    }
}
