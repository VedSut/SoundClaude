package app.soundclaude.android.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Looper
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.SimpleBasePlayer
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.CommandButton
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.MediaController
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionResult
import androidx.media3.session.SessionToken
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import app.soundclaude.android.App
import app.soundclaude.android.MainActivity
import app.soundclaude.android.R
import app.soundclaude.android.audio.Ev
import app.soundclaude.android.audio.Player
import app.soundclaude.android.audio.QItem
import app.soundclaude.android.core.Prefs
import app.soundclaude.android.core.ScError
import app.soundclaude.android.core.art
import app.soundclaude.android.features.Account
import app.soundclaude.android.features.Releases
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.concurrent.TimeUnit
import androidx.core.net.toUri
import androidx.media3.common.Player as MPlayer

/** Our player as Android sees it: lock screen, headset, watch, car. */
@OptIn(UnstableApi::class)
class SystemPlayer : SimpleBasePlayer(Looper.getMainLooper()) {
    private val unsubscribe = Player.on(Ev.Track, Ev.State, Ev.Queue, Ev.Modes, Ev.Seek, Ev.Rate) { invalidateState() }
    fun detach() { unsubscribe() }
    override fun handleRelease(): com.google.common.util.concurrent.ListenableFuture<*> {
        detach()
        return done
    }

    private fun item(q: QItem): MediaItemData {
        val t = q.track
        val meta = MediaMetadata.Builder().setTitle(t.title).setArtist(t.artist).setIsPlayable(true).setIsBrowsable(false)
            .setArtworkUri(t.art().ifEmpty { null }?.toUri()).build()
        val d = if (q === Player.current) (Player.duration * 1000).toLong() else t.duration
        return MediaItemData.Builder(q).setMediaItem(MediaItem.Builder().setMediaId(q.id).setMediaMetadata(meta).build()).setMediaMetadata(meta)
            .setDurationUs(if (d > 0) d * 1000 else C.TIME_UNSET).setIsSeekable(true).build()
    }

    override fun getState(): State {
        val cur = Player.current
        val b = State.Builder().setAvailableCommands(MPlayer.Commands.Builder().addAll(
            MPlayer.COMMAND_RELEASE, MPlayer.COMMAND_PLAY_PAUSE, MPlayer.COMMAND_PREPARE, MPlayer.COMMAND_STOP, MPlayer.COMMAND_SEEK_TO_DEFAULT_POSITION, MPlayer.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM,
            MPlayer.COMMAND_SEEK_TO_NEXT, MPlayer.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM, MPlayer.COMMAND_SEEK_TO_PREVIOUS, MPlayer.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM,
            MPlayer.COMMAND_SEEK_BACK, MPlayer.COMMAND_SEEK_FORWARD, MPlayer.COMMAND_SET_SHUFFLE_MODE, MPlayer.COMMAND_SET_REPEAT_MODE,
            MPlayer.COMMAND_GET_CURRENT_MEDIA_ITEM, MPlayer.COMMAND_GET_TIMELINE, MPlayer.COMMAND_GET_METADATA, MPlayer.COMMAND_SET_MEDIA_ITEM, MPlayer.COMMAND_CHANGE_MEDIA_ITEMS).build())
        if (cur == null) return b.setPlaybackState(MPlayer.STATE_IDLE).build()
        // only the neighbours: the notification needs no more, and a long queue would not fit into it
        val prev = Player.queue.getOrNull(Player.index - 1)
        val next = Player.upcoming(1).firstOrNull()?.let { Player.queue[it] }
        return b.setPlaylist(listOfNotNull(prev, cur, next).distinct().map(::item)).setCurrentMediaItemIndex(if (prev != null) 1 else 0)
            .setPlaybackState(if (Player.loading) MPlayer.STATE_BUFFERING else MPlayer.STATE_READY)
            .setPlayWhenReady(Player.playing || Player.loading, MPlayer.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST)
            .setContentPositionMs(PositionSupplier { (Player.time * 1000).toLong() })
            .setPlaybackParameters(PlaybackParameters(Player.rate))
            .setShuffleModeEnabled(Player.shuffle)
            .setRepeatMode(when (Player.repeat) { "all" -> MPlayer.REPEAT_MODE_ALL; "one" -> MPlayer.REPEAT_MODE_ONE; else -> MPlayer.REPEAT_MODE_OFF })
            .build()
    }

    private val done: ListenableFuture<*> get() = Futures.immediateVoidFuture()
    override fun handleSetPlayWhenReady(play: Boolean): ListenableFuture<*> { if (!play) Player.pause() else if (!Player.playing && !Player.loading) Player.toggle(); return done }
    override fun handlePrepare() = done
    override fun handleStop(): ListenableFuture<*> { Player.pause(); return done }
    override fun handleSetMediaItems(items: MutableList<MediaItem>, i: Int, at: Long) = done          // "resume": the queue is already here
    override fun handleSetShuffleModeEnabled(on: Boolean): ListenableFuture<*> { Player.shuffle(on); return done }
    override fun handleSetRepeatMode(mode: Int): ListenableFuture<*> { Player.cycleRepeat(); return done }
    override fun handleSeek(i: Int, at: Long, command: Int): ListenableFuture<*> {
        when (command) {
            MPlayer.COMMAND_SEEK_TO_NEXT, MPlayer.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM -> Player.next()
            MPlayer.COMMAND_SEEK_TO_PREVIOUS, MPlayer.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM -> Player.prev()
            else -> Player.setTime(if (at == C.TIME_UNSET) 0.0 else at / 1000.0)
        }
        return done
    }
}

@OptIn(UnstableApi::class)
class PlaybackService : MediaSessionService() {
    private var session: MediaSession? = null
    private val like = SessionCommand("app.soundclaude.LIKE", Bundle.EMPTY)
    private var shown: Boolean? = null

    override fun onCreate() {
        super.onCreate()
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        session = MediaSession.Builder(this, SystemPlayer()).setSessionActivity(open).setCallback(object : MediaSession.Callback {
            override fun onConnect(s: MediaSession, c: MediaSession.ControllerInfo) = MediaSession.ConnectionResult.AcceptedResultBuilder(s)
                .setAvailableSessionCommands(MediaSession.ConnectionResult.DEFAULT_SESSION_COMMANDS.buildUpon().add(like).build()).build()
            override fun onCustomCommand(s: MediaSession, c: MediaSession.ControllerInfo, cmd: SessionCommand, args: Bundle): ListenableFuture<SessionResult> {
                if (cmd.customAction == like.customAction) Player.current?.let { Account.toggleLike(it.track); buttons() }
                return Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
            }
            override fun onPlaybackResumption(s: MediaSession, c: MediaSession.ControllerInfo, isForPlayback: Boolean): ListenableFuture<MediaSession.MediaItemsWithStartPosition> {
                val t = Player.current?.track ?: return Futures.immediateFailedFuture(UnsupportedOperationException())
                return Futures.immediateFuture(MediaSession.MediaItemsWithStartPosition(listOf(MediaItem.Builder().setMediaId(t.key).build()), 0, (Player.time * 1000).toLong()))
            }
        }).build()
        setMediaNotificationProvider(DefaultMediaNotificationProvider.Builder(this).setChannelName(R.string.channel_player).build().apply { setSmallIcon(R.drawable.ic_bars) })
        unsubscribe = Player.on(Ev.Track, Ev.State) { buttons() }
        buttons()
    }

    private fun buttons() {
        val on = Player.current?.let { Account.isLiked(it.track) } ?: false
        if (on == shown) return
        shown = on
        session?.setMediaButtonPreferences(listOf(CommandButton.Builder(if (on) CommandButton.ICON_HEART_FILLED else CommandButton.ICON_HEART_UNFILLED)
            .setDisplayName(if (on) "Убрать из лайков" else "Нравится").setSessionCommand(like).build()))
    }

    override fun onGetSession(c: MediaSession.ControllerInfo) = session
    override fun onTaskRemoved(rootIntent: Intent?) {
        if (!Prefs.keepPlaying) Player.pause()
        if (!Player.playing && !Player.loading) { Link.release(); stopSelf() }
    }
    private var unsubscribe: (() -> Unit)? = null
    override fun onDestroy() {
        unsubscribe?.invoke(); unsubscribe = null
        session?.run { (player as? SystemPlayer)?.detach(); player.release(); release() }
        session = null
        super.onDestroy()
    }
}

/** Keeps the service connected while there is a screen or music. */
object Link {
    private var future: ListenableFuture<MediaController>? = null
    fun ensure(ctx: Context) {
        if (future != null) return
        val app = ctx.applicationContext
        future = MediaController.Builder(app, SessionToken(app, ComponentName(app, PlaybackService::class.java))).buildAsync()
    }
    fun release() { future?.let { MediaController.releaseFuture(it) }; future = null }
}

// ---------------------------------------------------------------- new tracks
object Notices {
    private const val NEW = "releases"
    fun channels(ctx: Context) {
        ctx.getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(NEW, "Новые треки подписок", NotificationManager.IMPORTANCE_DEFAULT))
    }
    fun show(ctx: Context, title: String, text: String, track: String?) {
        val open = Intent(ctx, MainActivity::class.java).setAction("app.soundclaude.TRACK").putExtra("track", track)
        val n = Notification.Builder(ctx, NEW).setSmallIcon(R.drawable.ic_bars).setColor(0xFFFF5500.toInt()).setContentTitle(title).setContentText(text).setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(ctx, 1, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)).build()
        ctx.getSystemService(NotificationManager::class.java).notify(2, n)
    }
}

/** Looks for new tracks of the followed artists and for likes that are gone. */
class Lookout(ctx: Context, p: WorkerParameters) : CoroutineWorker(ctx, p) {
    override suspend fun doWork(): Result = withContext(Dispatchers.Main) {
        val me = Account.me ?: return@withContext Result.success()
        try {
            if (Prefs.releases) Releases.check(me.id)?.let { (title, text, t) -> Notices.show(applicationContext, title, text, t?.key) }
            Account.flushLikes()
            Account.lookForLost().join()
        } catch (_: ScError) {}
        Result.success()
    }
    companion object {
        fun schedule(ctx: Context) = WorkManager.getInstance(ctx).enqueueUniquePeriodicWork("lookout", ExistingPeriodicWorkPolicy.KEEP,
            PeriodicWorkRequestBuilder<Lookout>(30, TimeUnit.MINUTES).setConstraints(androidx.work.Constraints(requiredNetworkType = androidx.work.NetworkType.CONNECTED)).build())
    }
}
