package app.soundclaude.android.audio

import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import app.soundclaude.android.core.ScError
import java.io.File
import java.nio.ByteOrder

/** Decodes sound files with the phone's own decoders. */
object Pcm {
    /** Calls [out] with interleaved samples, channels, rate and time (µs), until it returns false. */
    fun decode(file: File, fromUs: Long = 0, out: (ShortArray, Int, Int, Long) -> Boolean) {
        val ex = MediaExtractor()
        var codec: MediaCodec? = null
        try {
            ex.setDataSource(file.path)
            val track = (0 until ex.trackCount).firstOrNull { ex.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true }
                ?: throw ScError("no_stream")
            ex.selectTrack(track)
            if (fromUs > 0) ex.seekTo(fromUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
            val format = ex.getTrackFormat(track)
            val c = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME)!!)
            codec = c
            c.configure(format, null, null, 0)
            c.start()
            var ch = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
            var rate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
            val info = MediaCodec.BufferInfo()
            var fed = false
            while (true) {
                if (!fed) {
                    val i = c.dequeueInputBuffer(5000)
                    if (i >= 0) {
                        val n = ex.readSampleData(c.getInputBuffer(i)!!, 0)
                        if (n < 0) { c.queueInputBuffer(i, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM); fed = true }
                        else { c.queueInputBuffer(i, 0, n, ex.sampleTime, 0); ex.advance() }
                    }
                }
                val o = c.dequeueOutputBuffer(info, 5000)
                if (o == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    ch = c.outputFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
                    rate = c.outputFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE)
                } else if (o >= 0) {
                    val b = c.getOutputBuffer(o)!!.order(ByteOrder.nativeOrder())
                    b.position(info.offset); b.limit(info.offset + info.size)
                    val s = ShortArray(info.size / 2); b.asShortBuffer().get(s)
                    c.releaseOutputBuffer(o, false)
                    if (s.isNotEmpty() && !out(s, ch, rate, info.presentationTimeUs)) break
                    if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) break
                }
            }
        } catch (e: ScError) { throw e }
        catch (_: Exception) { throw ScError("no_stream") }
        finally { runCatching { codec?.stop() }; codec?.release(); ex.release() }
    }

    /** The whole file as mono at [sr], averaged down. */
    fun mono(file: File, sr: Int): FloatArray {
        var buf = FloatArray(sr * 300); var n = 0
        var sum = 0f; var count = 0; var pos = 0.0
        decode(file) { s, ch, rate, _ ->
            val step = sr.toDouble() / rate
            for (f in 0 until s.size / ch) {
                var v = 0f
                for (c in 0 until ch) v += s[f * ch + c]
                sum += v / ch / 32768f; count++; pos += step
                if (pos >= 1) {
                    pos -= 1
                    if (n == buf.size) buf = buf.copyOf(n * 2)
                    buf[n++] = sum / count; sum = 0f; count = 0
                }
            }
            true
        }
        return buf.copyOf(n)
    }
}
