package app.soundclaude.android.features

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import android.net.Uri
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLExt
import android.opengl.GLES20
import android.opengl.GLUtils
import android.view.Surface
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.SonicAudioProcessor
import androidx.media3.common.util.UnstableApi
import app.soundclaude.android.R
import app.soundclaude.android.audio.Pcm
import app.soundclaude.android.audio.Player
import app.soundclaude.android.audio.SoundChain
import app.soundclaude.android.core.Api
import app.soundclaude.android.core.ScError
import app.soundclaude.android.core.Track
import app.soundclaude.android.core.art
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import kotlin.math.max
import kotlin.math.min

/**
 * A vertical video of a part of the track: cover, wave, title, and the sound
 * as it plays (speed, reverb, bass). Unlike on the desktop it is rendered
 * rather than recorded, so it is ready sooner than it plays.
 */
@OptIn(UnstableApi::class)
object Clip {
    const val W = 1080
    const val H = 1920
    const val MAX = 60
    private const val FPS = 30

    class Scene(val back: Bitmap, val peaks: FloatArray)

    suspend fun scene(ctx: Context, t: Track, a: Double, b: Double): Scene {
        val img = Pictures.load(t.art())
        val all = t.waveform_url?.let { try { Api.waveform(it, 800) } catch (_: ScError) { null } }
        val from = a / t.seconds; val to = b / t.seconds
        val peaks = FloatArray(64) { i ->
            if (all == null) 0.25f else {
                val x = ((from + (to - from) * i / 64) * all.size).toInt(); val y = max(x + 1, ((from + (to - from) * (i + 1) / 64) * all.size).toInt())
                var m = 0f; for (j in x until min(y, all.size)) m = max(m, all[j]); m
            }
        }
        return Scene(withContext(Dispatchers.Default) { backdrop(ctx, t, img) }, peaks)
    }

    private fun backdrop(ctx: Context, t: Track, img: Bitmap?): Bitmap {
        val b = Bitmap.createBitmap(W, H, Bitmap.Config.ARGB_8888); val g = Canvas(b)
        val p = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
        g.drawColor(0xFF111318.toInt())
        if (img != null) {
            val side = H + 280f; val x = (W - H) / 2f - 140
            g.drawBitmap(blur(Bitmap.createScaledBitmap(img, 160, 160, true), 6), null, RectF(x, -140f, x + side, -140 + side), p)
            g.drawColor(0x940A0B0E.toInt())
            val box = RectF(140f, 300f, 940f, 1100f)
            g.save(); g.clipPath(Path().apply { addRoundRect(box, 48f, 48f, Path.Direction.CW) }); g.drawBitmap(img, null, box, p); g.restore()
        }
        val title = Pictures.pen(Pictures.face(ctx, R.font.unbounded), 62f, 600, -1).apply { textAlign = Paint.Align.CENTER }
        g.drawText(Pictures.fit(title, t.title, 940f), W / 2f, 1240f, title)
        val who = Pictures.pen(Pictures.face(ctx, R.font.onest), 42f, 500, 0xA8FFFFFF.toInt()).apply { textAlign = Paint.Align.CENTER }
        g.drawText(Pictures.fit(who, t.artist, 900f), W / 2f, 1312f, who)
        return b
    }

    /** Three passes of a box blur look like a Gaussian one. */
    private fun blur(b: Bitmap, r: Int): Bitmap {
        val w = b.width; val h = b.height; var px = IntArray(w * h); b.getPixels(px, 0, w, 0, 0, w, h)
        repeat(3) {
            for (dir in 0..1) {
                val out = IntArray(w * h)
                for (y in 0 until h) for (x in 0 until w) {
                    var rr = 0; var gg = 0; var bb = 0
                    for (k in -r..r) {
                        val c = if (dir == 0) px[y * w + (x + k).coerceIn(0, w - 1)] else px[(y + k).coerceIn(0, h - 1) * w + x]
                        rr += c shr 16 and 255; gg += c shr 8 and 255; bb += c and 255
                    }
                    val n = 2 * r + 1
                    out[y * w + x] = (0xFF shl 24) or (rr / n shl 16) or (gg / n shl 8) or bb / n
                }
                px = out
            }
        }
        return Bitmap.createBitmap(px, w, h, Bitmap.Config.ARGB_8888)
    }

    private val pen = Paint(Paint.ANTI_ALIAS_FLAG)
    fun frame(g: Canvas, s: Scene, p: Float) {
        g.drawBitmap(s.back, 0f, 0f, null)
        val n = s.peaks.size; val step = (W - 200f) / n
        for (i in 0 until n) {
            val h = max(10f, s.peaks[i] * 220); val x = 100 + i * step + step * 0.22f
            pen.color = if ((i + 0.5f) / n <= p) 0xFFFF5500.toInt() else 0x47FFFFFF
            g.drawRoundRect(x, 1500 - h / 2, x + step * 0.56f, 1500 + h / 2, step * 0.28f, step * 0.28f, pen)
        }
    }

    /** The part of the track as it sounds in the player: 16-bit stereo. */
    private fun sound(file: File, a: Double, b: Double, levelDb: Float): kotlin.Pair<ByteArray, Int> {
        val tone = Player.tone
        val raw = ByteArrayOutputStream(); var sr = 44100
        Pcm.decode(file, (a * 1e6).toLong()) { s, ch, rate, us ->
            sr = rate
            val t0 = us / 1e6
            val buf = ByteBuffer.allocate(s.size / ch * 4).order(ByteOrder.nativeOrder())
            for (f in 0 until s.size / ch) {
                val t = t0 + f.toDouble() / rate
                if (t < a || t >= b) continue
                val l = s[f * ch]; buf.putShort(l); buf.putShort(if (ch > 1) s[f * ch + 1] else l)
            }
            raw.write(buf.array(), 0, buf.position())
            t0 < b
        }
        var pcm = raw.toByteArray()
        if (pcm.size < 4000) throw ScError("no_stream")
        if (tone.rate != 1f) {
            val sonic = SonicAudioProcessor().apply { setSpeed(tone.rate); setPitch(if (tone.pitch) tone.rate else 1f) }
            sonic.configure(AudioProcessor.AudioFormat(sr, 2, C.ENCODING_PCM_16BIT)); sonic.flush(AudioProcessor.StreamMetadata.DEFAULT)
            val input = ByteBuffer.allocateDirect(pcm.size).order(ByteOrder.nativeOrder()).put(pcm).apply { flip() }
            val out = ByteArrayOutputStream()
            fun drain() { while (true) { val o = sonic.output; if (!o.hasRemaining()) break; val x = ByteArray(o.remaining()); o.get(x); out.write(x) } }
            while (input.hasRemaining()) { sonic.queueInput(input); drain() }
            sonic.queueEndOfStream(); drain(); sonic.reset()
            pcm = out.toByteArray()
        }
        val sh = ByteBuffer.wrap(pcm).order(ByteOrder.nativeOrder()).asShortBuffer()
        val x = FloatArray(sh.remaining()) { sh.get(it) / 32768f }
        SoundChain(Player.sound, sr).apply { this.levelDb = levelDb }.process(x, x.size / 2)
        val fade = min(x.size / 2, sr / 25)                         // no click at the very end
        for (f in 0 until fade) { val k = f.toFloat() / fade; val i = x.size - 2 - f * 2; if (i >= 0) { x[i] *= k; x[i + 1] *= k } }
        val done = ByteBuffer.allocate(x.size * 2).order(ByteOrder.nativeOrder())
        for (v in x) done.putShort((v * 32767).coerceIn(-32768f, 32767f).toInt().toShort())
        return done.array() to sr
    }

    /** Renders seconds [a]..[b] of [t]; returns the video in the gallery. */
    suspend fun render(ctx: Context, t: Track, s: Scene, a: Double, b: Double, progress: (Float) -> Unit): Uri = withContext(Dispatchers.Default) {
        val file = Offline.audioFile(t)
        val level = if (Player.sound.even) Player.loudness.gain(t.key) else 0f
        val (pcm, sr) = sound(file, a, b, level)
        currentCoroutineContext().ensureActive()
        val seconds = pcm.size / 4.0 / sr
        val tmp = File(ctx.cacheDir, "clip.mp4").apply { delete() }
        val mux = MediaMuxer(tmp.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
        val video = MediaCodec.createEncoderByType("video/avc"); val audio = MediaCodec.createEncoderByType("audio/mp4a-latm")
        var gl: Gl? = null
        try {
            video.configure(MediaFormat.createVideoFormat("video/avc", W, H).apply {
                setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
                setInteger(MediaFormat.KEY_BIT_RATE, 6_000_000); setInteger(MediaFormat.KEY_FRAME_RATE, FPS); setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
            }, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            val screen = Gl(video.createInputSurface()); gl = screen
            audio.configure(MediaFormat.createAudioFormat("audio/mp4a-latm", sr, 2).apply {
                setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC); setInteger(MediaFormat.KEY_BIT_RATE, 192_000)
            }, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            video.start(); audio.start()

            class Packet(val track: Int, val data: ByteBuffer, val info: MediaCodec.BufferInfo)
            val early = ArrayList<Packet>(); val ids = intArrayOf(-1, -1); var running = false
            val ended = booleanArrayOf(false, false); val info = MediaCodec.BufferInfo()
            /** Takes what an encoder has ready; the muxer starts once both have told their format. */
            fun drain(which: Int, c: MediaCodec, wait: Long) {
                while (!ended[which]) {
                    val i = c.dequeueOutputBuffer(info, wait)
                    if (i == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                        ids[which] = mux.addTrack(c.outputFormat)
                        if (ids.all { it >= 0 }) { mux.start(); running = true; early.forEach { mux.writeSampleData(ids[it.track], it.data, it.info) }; early.clear() }
                    } else if (i >= 0) {
                        val d = c.getOutputBuffer(i)!!
                        if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
                            if (running) mux.writeSampleData(ids[which], d, info)
                            else early.add(Packet(which, ByteBuffer.allocate(info.size).put(d).apply { flip() }, MediaCodec.BufferInfo().apply { set(0, info.size, info.presentationTimeUs, info.flags) }))
                        }
                        if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) ended[which] = true
                        c.releaseOutputBuffer(i, false)
                    } else return
                }
            }

            val bmp = Bitmap.createBitmap(W, H, Bitmap.Config.ARGB_8888); val g = Canvas(bmp)
            val frames = (seconds * FPS).toInt().coerceAtLeast(1)
            var fed = 0
            for (n in 0 until frames) {
                currentCoroutineContext().ensureActive()
                frame(g, s, n.toFloat() / frames)
                screen.draw(bmp, n * 1_000_000_000L / FPS)
                drain(0, video, 0)
                // the sound keeps pace with the picture
                while (fed < pcm.size && fed / 4.0 / sr < (n + 2.0) / FPS) {
                    val i = audio.dequeueInputBuffer(0); if (i < 0) break
                    val buf = audio.getInputBuffer(i)!!; val k = min(min(buf.capacity(), 8192), pcm.size - fed)
                    buf.put(pcm, fed, k); audio.queueInputBuffer(i, 0, k, fed / 4L * 1_000_000 / sr, 0); fed += k
                    drain(1, audio, 0)
                }
                if (n % 6 == 0) progress(n.toFloat() / frames)
            }
            video.signalEndOfInputStream()
            var closed = false
            while (!ended[0] || !ended[1]) {
                currentCoroutineContext().ensureActive()
                if (!closed) {
                    val i = audio.dequeueInputBuffer(5000)
                    if (i >= 0) {
                        val buf = audio.getInputBuffer(i)!!; val k = min(min(buf.capacity(), 8192), pcm.size - fed)
                        buf.put(pcm, fed, k); closed = fed + k >= pcm.size
                        audio.queueInputBuffer(i, 0, k, fed / 4L * 1_000_000 / sr, if (closed) MediaCodec.BUFFER_FLAG_END_OF_STREAM else 0); fed += k
                    }
                }
                drain(0, video, 2000); drain(1, audio, 2000)
            }
            mux.stop()
        } finally {
            gl?.release(); runCatching { video.stop() }; video.release(); runCatching { audio.stop() }; audio.release(); runCatching { mux.release() }
        }
        val name = "SoundClaude ${t.artist} - ${t.title}".replace(Regex("[<>:\"/\\\\|?*\\p{Cntrl}]"), " ").replace(Regex("\\s+"), " ").trim(' ', '.').take(110)
        Pictures.save(ctx, "$name.mp4", true) { o -> tmp.inputStream().use { it.copyTo(o) } }.also { tmp.delete() }
    }

    /** Puts a bitmap onto the encoder's surface with an exact time. */
    private class Gl(surface: Surface) {
        private val display = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
        private val context: android.opengl.EGLContext
        private val window: android.opengl.EGLSurface
        private val out = surface
        private var first = true
        private val quad: FloatBuffer = ByteBuffer.allocateDirect(64).order(ByteOrder.nativeOrder()).asFloatBuffer()
            .put(floatArrayOf(-1f, -1f, 0f, 1f, 1f, -1f, 1f, 1f, -1f, 1f, 0f, 0f, 1f, 1f, 1f, 0f)).apply { position(0) }

        init {
            val v = IntArray(2); EGL14.eglInitialize(display, v, 0, v, 1)
            val conf = arrayOfNulls<EGLConfig>(1); val n = IntArray(1)
            EGL14.eglChooseConfig(display, intArrayOf(EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8, EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT,
                0x3142 /* EGL_RECORDABLE_ANDROID */, 1, EGL14.EGL_NONE), 0, conf, 0, 1, n, 0)
            context = EGL14.eglCreateContext(display, conf[0], EGL14.EGL_NO_CONTEXT, intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE), 0)
            window = EGL14.eglCreateWindowSurface(display, conf[0], surface, intArrayOf(EGL14.EGL_NONE), 0)
            current()
            fun shader(type: Int, src: String) = GLES20.glCreateShader(type).also { GLES20.glShaderSource(it, src); GLES20.glCompileShader(it) }
            val p = GLES20.glCreateProgram()
            GLES20.glAttachShader(p, shader(GLES20.GL_VERTEX_SHADER, "attribute vec4 a; varying vec2 t; void main(){ gl_Position = vec4(a.xy, 0., 1.); t = a.zw; }"))
            GLES20.glAttachShader(p, shader(GLES20.GL_FRAGMENT_SHADER, "precision mediump float; varying vec2 t; uniform sampler2D s; void main(){ gl_FragColor = texture2D(s, t); }"))
            GLES20.glBindAttribLocation(p, 0, "a"); GLES20.glLinkProgram(p); GLES20.glUseProgram(p)
            val tex = IntArray(1); GLES20.glGenTextures(1, tex, 0); GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, tex[0])
            for (k in intArrayOf(GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_TEXTURE_MAG_FILTER)) GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, k, GLES20.GL_LINEAR)
            for (k in intArrayOf(GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_TEXTURE_WRAP_T)) GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, k, GLES20.GL_CLAMP_TO_EDGE)
            GLES20.glEnableVertexAttribArray(0); GLES20.glVertexAttribPointer(0, 4, GLES20.GL_FLOAT, false, 16, quad)
            GLES20.glViewport(0, 0, W, H)
        }
        // coroutines may go on in another thread after a suspension, the context must come along
        private fun current() { EGL14.eglMakeCurrent(display, window, window, context) }
        fun draw(b: Bitmap, ns: Long) {
            current()
            if (first) { GLUtils.texImage2D(GLES20.GL_TEXTURE_2D, 0, b, 0); first = false } else GLUtils.texSubImage2D(GLES20.GL_TEXTURE_2D, 0, 0, 0, b)
            GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
            EGLExt.eglPresentationTimeANDROID(display, window, ns)
            EGL14.eglSwapBuffers(display, window)
        }
        fun release() {
            EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
            EGL14.eglDestroySurface(display, window); EGL14.eglDestroyContext(display, context); out.release()
        }
    }
}
