package app.soundclaude.android.audio

import android.content.Context
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.AudioProcessorChain
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.audio.SonicAudioProcessor
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.hls.HlsMediaSource
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import androidx.media3.extractor.DefaultExtractorsFactory
import app.soundclaude.android.core.Api
import app.soundclaude.android.core.Stream
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.ConcurrentLinkedQueue
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/** SoundChain inside ExoPlayer, after the speed change, as on the desktop. */
@OptIn(UnstableApi::class)
class ChainProcessor(private val set: SoundSettings) : BaseAudioProcessor() {
    private var chain: SoundChain? = null
    private var buf = FloatArray(0)
    val powers = ConcurrentLinkedQueue<Double>()
    val scope = Scope()
    @Volatile private var levelDb = 0f
    @Volatile private var levelTime = 0f

    @Synchronized fun setLevel(db: Float, time: Float) { levelDb = db; levelTime = time; chain?.let { it.levelDb = db; it.levelTime = time } }

    override fun onConfigure(f: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
        if (f.encoding != C.ENCODING_PCM_16BIT || f.channelCount > 2) return AudioProcessor.AudioFormat.NOT_SET
        return AudioProcessor.AudioFormat(f.sampleRate, 2, C.ENCODING_PCM_16BIT)
    }

    @Synchronized override fun onFlush(streamMetadata: AudioProcessor.StreamMetadata) {
        // after a seek or a speed change the filters go on; only another sample rate needs new ones
        if (chain != null && scope.rate == inputAudioFormat.sampleRate) return
        scope.rate = inputAudioFormat.sampleRate
        chain = SoundChain(set, inputAudioFormat.sampleRate).also {
            it.levelDb = levelDb; it.levelTime = levelTime
            it.onPower = { p -> powers.add(p) }
        }
    }

    @Synchronized override fun onReset() { chain = null }

    /** The next track starts with silent filters and its own level. */
    @Synchronized fun fresh() { chain = null }

    @Synchronized override fun queueInput(input: ByteBuffer) {
        val ch = inputAudioFormat.channelCount
        val frames = input.remaining() / 2 / ch
        if (frames == 0) return
        if (buf.size < frames * 2) buf = FloatArray(frames * 2)
        input.order(ByteOrder.nativeOrder())
        for (i in 0 until frames) {
            val l = input.short / 32768f
            buf[i * 2] = l
            buf[i * 2 + 1] = if (ch == 2) input.short / 32768f else l
        }
        chain?.process(buf, frames)
        val out = replaceOutputBuffer(frames * 4)
        for (i in 0 until frames) {
            scope.put((buf[i * 2] + buf[i * 2 + 1]) * 0.5f)
            out.putShort(short(buf[i * 2])); out.putShort(short(buf[i * 2 + 1]))
        }
        out.flip()
    }

    private fun short(v: Float) = (v * 32767f).coerceIn(-32768f, 32767f).toInt().toShort()
}

@OptIn(UnstableApi::class)
private class Chain(private val own: ChainProcessor) : AudioProcessorChain {
    private val sonic = SonicAudioProcessor()
    override fun getAudioProcessors(): Array<AudioProcessor> = arrayOf(sonic, own)
    override fun applyPlaybackParameters(p: PlaybackParameters): PlaybackParameters { sonic.setSpeed(p.speed); sonic.setPitch(p.pitch); return p }
    override fun applySkipSilenceEnabled(on: Boolean) = false
    override fun getMediaDuration(playout: Long): Long = if (sonic.isActive) sonic.getMediaDuration(playout) else playout
    override fun getSkippedOutputFrameCount() = 0L
}

/** One ExoPlayer with its place in the sound path. Two of them make a transition. */
@OptIn(UnstableApi::class)
class Deck(ctx: Context, set: SoundSettings, private val main: CoroutineScope, private val tell: (Deck, Event) -> Unit) {
    enum class Event { State, Ready, Ended, Error }

    val sound = ChainProcessor(set)
    val exo: ExoPlayer
    var track: QItem? = null            // what is loaded (or being loaded) here
    var attached = false
    var tail: Job? = null               // still sounding after it has handed over
    var master = 1f
        set(v) { field = v; exo.volume = v * fade }
    private var fade = 1f
        set(v) { field = v; exo.volume = v * master }
    private var ramp: Job? = null
    private var from = 0L
    private var scopeFrom = 0L
    private val source = DefaultDataSource.Factory(ctx, DefaultHttpDataSource.Factory().setUserAgent(Api.UA))

    init {
        val renderers = object : DefaultRenderersFactory(ctx) {
            override fun buildAudioSink(context: Context, float: Boolean, offload: Boolean): AudioSink =
                DefaultAudioSink.Builder(context).setEnableFloatOutput(false).setAudioProcessorChain(Chain(sound)).build()
        }
        exo = ExoPlayer.Builder(ctx, renderers)
            .setLoadControl(DefaultLoadControl.Builder().setBackBuffer(30_000, true).build())
            .setWakeMode(C.WAKE_MODE_NETWORK)
            // focus belongs to the player as a whole, not to each deck (see Player)
            .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), false)
            .build()
        exo.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(state: Int) {
                tell(this@Deck, when (state) { Player.STATE_READY -> Event.Ready; Player.STATE_ENDED -> Event.Ended; else -> Event.State })
            }
            override fun onPlayWhenReadyChanged(play: Boolean, reason: Int) = tell(this@Deck, Event.State)
            override fun onPlayerError(e: PlaybackException) = tell(this@Deck, Event.Error)
        })
    }

    val playing get() = exo.playWhenReady && exo.playbackState != Player.STATE_ENDED && exo.playbackState != Player.STATE_IDLE
    val buffering get() = exo.playbackState == Player.STATE_BUFFERING
    val ready get() = exo.playbackState == Player.STATE_READY
    val ended get() = exo.playbackState == Player.STATE_ENDED
    val time get() = exo.currentPosition / 1000.0
    val duration get() = exo.duration.let { if (it == C.TIME_UNSET || it <= 0) 0.0 else it / 1000.0 }

    fun attach(s: Stream, at: Double) {
        attached = true
        from = (at * 1000).toLong(); scopeFrom = sound.scope.written
        val item = MediaItem.fromUri(s.url)
        exo.setMediaSource(
            if (s.kind == "hls") HlsMediaSource.Factory(source).setAllowChunklessPreparation(true)
                .createMediaSource(item.buildUpon().setMimeType(MimeTypes.APPLICATION_M3U8).build())
            else ProgressiveMediaSource.Factory(source, DefaultExtractorsFactory().setConstantBitrateSeekingEnabled(true)).createMediaSource(item),
            from)
        exo.playWhenReady = false
        exo.prepare()
    }

    private var params = PlaybackParameters.DEFAULT
    fun setRate(tone: Tone, rate: Float) {
        val p = PlaybackParameters(rate, if (tone.pitch) rate else 1f)
        if (p != params) { params = p; exo.playbackParameters = p }
    }

    fun seek(sec: Double) { from = (sec * 1000).toLong(); scopeFrom = sound.scope.written; exo.seekTo(from) }

    fun release() {
        tail?.cancel(); tail = null
        track = null; attached = false
        exo.playWhenReady = false
        exo.stop()
        exo.clearMediaItems()
        sound.fresh()
        full()
    }

    fun full() { ramp?.cancel(); fade = 1f }

    /** Equal-power fade in (or out) over [sec]. */
    fun ramp(sec: Double, up: Boolean) {
        ramp?.cancel()
        fade = if (up) 0f else 1f
        ramp = main.launch {
            val t0 = System.nanoTime()
            while (true) {
                val k = ((System.nanoTime() - t0) / 1e9 / sec).coerceAtMost(1.0)
                fade = (if (up) sin(k * PI / 2) else cos(k * PI / 2)).toFloat()
                if (k >= 1) break
                delay(16)
            }
        }
    }

    /** Loudness of 512 frequencies now, for the visualizer. */
    fun levels(rate: Float): FloatArray {
        // the sound path works ahead of the ear by what lies in the phone's buffer
        val ahead = sound.scope.written - ((exo.currentPosition - from).coerceAtLeast(0) / 1000.0 / rate * sound.scope.rate).toLong() - scopeFrom
        return sound.scope.levels(sound.scope.written - ahead.coerceIn(0, sound.scope.rate * 2L))
    }
}
