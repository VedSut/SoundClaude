package app.soundclaude.mobile

import android.app.*
import android.content.*
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.*
import org.json.JSONObject

class PlaybackService : Service() {
    companion object {
        var send: ((String) -> Unit)? = null
        var active: PlaybackService? = null
        private const val CHANNEL = "playback"
    }
    private lateinit var session: MediaSession
    private val handler = Handler(Looper.getMainLooper())
    private var playing = false
    private val timeout = Runnable { stopSelf() }
    private val noisy = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action == android.media.AudioManager.ACTION_AUDIO_BECOMING_NOISY) send?.invoke("pause")
        }
    }

    override fun onCreate() {
        super.onCreate()
        active = this
        if (Build.VERSION.SDK_INT >= 26) getSystemService(NotificationManager::class.java)
            .createNotificationChannel(NotificationChannel(CHANNEL, "Музыка", NotificationManager.IMPORTANCE_LOW))
        session = MediaSession(this, "SoundClaude")
        session.setCallback(object : MediaSession.Callback() {
            override fun onPlay() { send?.invoke("play") }
            override fun onPause() { send?.invoke("pause") }
            override fun onSkipToPrevious() { send?.invoke("prev") }
            override fun onSkipToNext() { send?.invoke("next") }
            override fun onSeekTo(pos: Long) { send?.invoke("seek:$pos") }
            override fun onStop() { onPause(); stopSelf() }
        })
        session.isActive = true
        val filter = IntentFilter(android.media.AudioManager.ACTION_AUDIO_BECOMING_NOISY)
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(noisy, filter, RECEIVER_NOT_EXPORTED)
        else registerReceiver(noisy, filter)
    }

    private fun intent(action: String) = PendingIntent.getService(this, 0,
        Intent(this, PlaybackService::class.java).setAction(action), PendingIntent.FLAG_IMMUTABLE)

    override fun onStartCommand(i: Intent?, flags: Int, id: Int): Int {
        val data = i?.getStringExtra("data")
        if (data != null) update(JSONObject(data))
        else i?.action?.let { send?.invoke(it) }
        return START_NOT_STICKY
    }

    private var last = ""
    fun update(d: JSONObject) {
        val now = d.optBoolean("playing")
        val title = d.optString("title")
        val artist = d.optString("artist")
        val duration = d.optLong("duration")
        val key = "$title|$artist|$duration"
        val changed = last != key
        if (changed) {
            last = key
            session.setMetadata(MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, title)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
                .putLong(MediaMetadata.METADATA_KEY_DURATION, duration).build())
        }
        session.setPlaybackState(PlaybackState.Builder()
            .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
                PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS or PlaybackState.ACTION_SEEK_TO)
            .setState(if (now) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED,
                d.optLong("position"), if (now) 1f else 0f).build())
        if (!changed && playing == now) return
        playing = now
        handler.removeCallbacks(timeout)
        if (!playing) handler.postDelayed(timeout, 300000)
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP), PendingIntent.FLAG_IMMUTABLE)
        session.setSessionActivity(open)
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
        val notification = builder.setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle(title).setContentText(artist).setContentIntent(open)
            .setOnlyAlertOnce(true).setOngoing(now).setVisibility(Notification.VISIBILITY_PUBLIC)
            .addAction(android.R.drawable.ic_media_previous, "Назад", intent("prev"))
            .addAction(if (now) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play,
                if (now) "Пауза" else "Играть", intent(if (now) "pause" else "play"))
            .addAction(android.R.drawable.ic_media_next, "Далее", intent("next"))
            .setStyle(Notification.MediaStyle().setMediaSession(session.sessionToken).setShowActionsInCompactView(0,1,2))
            .build()
        startForeground(81, notification)
    }
    override fun onTaskRemoved(rootIntent: Intent?) { send?.invoke("pause"); stopSelf() }
    override fun onBind(intent: Intent?) = null
    override fun onDestroy() {
        active = null
        handler.removeCallbacks(timeout)
        unregisterReceiver(noisy)
        session.release()
        super.onDestroy()
    }
}
