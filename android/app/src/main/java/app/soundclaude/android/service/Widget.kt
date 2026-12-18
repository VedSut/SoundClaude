package app.soundclaude.android.service

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.view.View
import android.widget.RemoteViews
import app.soundclaude.android.MainActivity
import app.soundclaude.android.R
import app.soundclaude.android.audio.Ev
import app.soundclaude.android.audio.Player
import app.soundclaude.android.core.art
import app.soundclaude.android.features.Account
import app.soundclaude.android.features.Pictures
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Home-screen widget: what plays, and the buttons. */
class Widget : AppWidgetProvider() {
    override fun onUpdate(ctx: Context, m: AppWidgetManager, ids: IntArray) = draw(ctx)
    override fun onReceive(ctx: Context, i: Intent) {
        when (i.action) {
            "toggle" -> { Link.ensure(ctx); Player.toggle() }
            "next" -> { Link.ensure(ctx); Player.next() }
            "prev" -> { Link.ensure(ctx); Player.prev() }
            "like" -> Player.current?.let { Account.toggleLike(it.track); draw(ctx) }
            else -> super.onReceive(ctx, i)
        }
    }

    companion object {
        private var cover: Bitmap? = null
        private var coverOf = ""
        private var job: Job? = null

        fun watch(ctx: Context) = Player.on(Ev.Track, Ev.State) { job?.cancel(); job = Player.main.launch { delay(120); draw(ctx) } }

        private fun ids(ctx: Context) = AppWidgetManager.getInstance(ctx).getAppWidgetIds(ComponentName(ctx, Widget::class.java))

        private fun rounded(b: Bitmap): Bitmap {
            val out = Bitmap.createBitmap(240, 240, Bitmap.Config.ARGB_8888); val box = RectF(0f, 0f, 240f, 240f)
            Canvas(out).apply { clipPath(Path().apply { addRoundRect(box, 40f, 40f, Path.Direction.CW) }); drawBitmap(b, null, box, Paint(Paint.FILTER_BITMAP_FLAG)) }
            return out
        }

        fun draw(ctx: Context) {
            if (ids(ctx).isEmpty()) return
            val t = Player.current?.track
            val v = RemoteViews(ctx.packageName, R.layout.widget)
            v.setTextViewText(R.id.w_title, t?.title ?: "Ничего не играет")
            v.setTextViewText(R.id.w_artist, t?.artist ?: "Откройте SoundClaude")
            v.setImageViewResource(R.id.w_play, if (Player.playing || Player.loading) R.drawable.ic_pause else R.drawable.ic_play)
            v.setImageViewResource(R.id.w_like, if (t != null && Account.isLiked(t)) R.drawable.ic_heart_full else R.drawable.ic_heart)
            v.setViewVisibility(R.id.w_like, if (t == null) View.GONE else View.VISIBLE)
            fun send(id: Int, act: String) = v.setOnClickPendingIntent(id, PendingIntent.getBroadcast(ctx, 0, Intent(ctx, Widget::class.java).setAction(act), PendingIntent.FLAG_IMMUTABLE))
            send(R.id.w_play, "toggle"); send(R.id.w_next, "next"); send(R.id.w_prev, "prev"); send(R.id.w_like, "like")
            v.setOnClickPendingIntent(R.id.w_root, PendingIntent.getActivity(ctx, 0, Intent(ctx, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE))
            val src = t?.art("t300x300") ?: ""
            if (src == coverOf && cover != null) v.setImageViewBitmap(R.id.w_art, cover) else v.setImageViewResource(R.id.w_art, R.drawable.widget_art)
            AppWidgetManager.getInstance(ctx).updateAppWidget(ComponentName(ctx, Widget::class.java), v)
            if (src.isNotEmpty() && src != coverOf) {
                coverOf = src; cover = null
                Player.main.launch { Pictures.load(src)?.let { if (coverOf == src) { cover = rounded(it); draw(ctx) } } }
            }
        }
    }
}
