package app.soundclaude.mobile

import android.app.*
import android.content.*
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.net.wifi.WifiManager
import android.os.*
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

class PlaybackService : Service() {
    companion object {
        var send: ((String) -> Unit)? = null
        var active: PlaybackService? = null
        private const val CHANNEL = "playback"
    }

    private lateinit var session: MediaSession
    private val handler = Handler(Looper.getMainLooper())
    private val artLoader = Executors.newSingleThreadExecutor()
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null

    private var playing = false
    private var title = ""
    private var artist = ""
    private var duration = 0L
    private var position = 0L
    private var artUrl = ""
    private var artBitmap: Bitmap? = null
    private var lastKey = ""

    private val timeout = Runnable { stopSelf() }

    private val noisy = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) {
                send?.invoke("pause")
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        active = this
        wakeLock = getSystemService(PowerManager::class.java)
            ?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "SoundClaude::Playback")
            ?.apply { setReferenceCounted(false) }
        val wifiMode = if (Build.VERSION.SDK_INT >= 29) WifiManager.WIFI_MODE_FULL_LOW_LATENCY
        else @Suppress("DEPRECATION") WifiManager.WIFI_MODE_FULL_HIGH_PERF
        wifiLock = applicationContext.getSystemService(WifiManager::class.java)
            ?.createWifiLock(wifiMode, "SoundClaude::Wifi")
            ?.apply { setReferenceCounted(false) }

        if (Build.VERSION.SDK_INT >= 26) {
            getSystemService(NotificationManager::class.java)
                .createNotificationChannel(NotificationChannel(CHANNEL, "Музыка", NotificationManager.IMPORTANCE_LOW))
        }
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
        val filter = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(noisy, filter, RECEIVER_NOT_EXPORTED)
        else registerReceiver(noisy, filter)
    }

    private fun holdLocks(on: Boolean) {
        if (on) {
            if (wakeLock?.isHeld == false) runCatching { wakeLock?.acquire(6 * 3600_000L) }
            if (wifiLock?.isHeld == false) runCatching { wifiLock?.acquire() }
        } else {
            if (wakeLock?.isHeld == true) runCatching { wakeLock?.release() }
            if (wifiLock?.isHeld == true) runCatching { wifiLock?.release() }
        }
    }

    private fun intent(action: String) = PendingIntent.getService(
        this,
        action.hashCode(),
        Intent(this, PlaybackService::class.java).setAction(action),
        PendingIntent.FLAG_IMMUTABLE
    )

    override fun onStartCommand(i: Intent?, flags: Int, id: Int): Int {
        val data = i?.getStringExtra("data")
        if (data != null) update(JSONObject(data))
        else i?.action?.let { send?.invoke(it) }
        return START_NOT_STICKY
    }

    fun update(d: JSONObject) {
        val now = d.optBoolean("playing")
        val nextTitle = d.optString("title")
        val nextArtist = d.optString("artist")
        val nextDuration = d.optLong("duration")
        val nextArt = d.optString("art")
        position = d.optLong("position")

        val key = "$nextTitle|$nextArtist|$nextDuration|$nextArt"
        val changed = lastKey != key
        title = nextTitle
        artist = nextArtist
        duration = nextDuration

        if (nextArt != artUrl) {
            artUrl = nextArt
            artBitmap = null
            if (nextArt.startsWith("https://")) loadArtwork(nextArt)
        }

        holdLocks(now)

        session.setPlaybackState(
            PlaybackState.Builder()
                .setActions(
                    PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
                        PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS or PlaybackState.ACTION_SEEK_TO
                )
                .setState(
                    if (now) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED,
                    position,
                    if (now) 1f else 0f
                )
                .build()
        )

        if (!changed && playing == now) return
        lastKey = key
        playing = now
        handler.removeCallbacks(timeout)
        if (!playing) handler.postDelayed(timeout, 300000)
        publishNotification()
    }

    private fun loadArtwork(url: String) {
        artLoader.execute {
            val bmp = runCatching {
                val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 7000
                    readTimeout = 7000
                    instanceFollowRedirects = true
                }
                conn.inputStream.use { BitmapFactory.decodeStream(it) }
            }.getOrNull() ?: return@execute
            handler.post {
                if (active === this && artUrl == url) {
                    artBitmap = bmp
                    publishNotification()
                }
            }
        }
    }

    private fun publishNotification() {
        val meta = MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
            .putLong(MediaMetadata.METADATA_KEY_DURATION, duration)
        artBitmap?.let {
            meta.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, it)
            meta.putBitmap(MediaMetadata.METADATA_KEY_ART, it)
        }
        session.setMetadata(meta.build())

        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_IMMUTABLE
        )
        session.setSessionActivity(open)

        val icon = applicationInfo.icon.takeIf { it != 0 } ?: android.R.drawable.ic_media_play
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
        builder.setSmallIcon(icon)
            .setContentTitle(title)
            .setContentText(artist)
            .setContentIntent(open)
            .setOnlyAlertOnce(true)
            .setOngoing(playing)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .addAction(android.R.drawable.ic_media_previous, "Назад", intent("prev"))
            .addAction(
                if (playing) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play,
                if (playing) "Пауза" else "Играть",
                intent(if (playing) "pause" else "play")
            )
            .addAction(android.R.drawable.ic_media_next, "Далее", intent("next"))
            .setStyle(Notification.MediaStyle().setMediaSession(session.sessionToken).setShowActionsInCompactView(0, 1, 2))
        artBitmap?.let { builder.setLargeIcon(it) }
        val notification = builder.build()

        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(81, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        } else {
            startForeground(81, notification)
        }
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        send?.invoke("pause")
        stopSelf()
    }

    override fun onBind(intent: Intent?) = null

    override fun onDestroy() {
        active = null
        handler.removeCallbacks(timeout)
        holdLocks(false)
        artLoader.shutdownNow()
        runCatching { unregisterReceiver(noisy) }
        session.release()
        super.onDestroy()
    }
}
