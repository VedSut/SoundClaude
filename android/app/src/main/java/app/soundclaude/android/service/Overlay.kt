package app.soundclaude.android.service

import android.content.Context
import android.content.Intent
import android.graphics.PixelFormat
import android.provider.Settings
import android.view.Gravity
import android.view.WindowManager
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.setViewTreeLifecycleOwner
import androidx.savedstate.SavedStateRegistryController
import androidx.savedstate.SavedStateRegistryOwner
import androidx.savedstate.setViewTreeSavedStateRegistryOwner
import app.soundclaude.android.MainActivity
import app.soundclaude.android.audio.Ev
import app.soundclaude.android.audio.Player
import app.soundclaude.android.audio.QItem
import app.soundclaude.android.core.Prefs
import app.soundclaude.android.core.art
import app.soundclaude.android.features.Account
import app.soundclaude.android.ui.Art
import app.soundclaude.android.ui.C
import app.soundclaude.android.ui.IconBtn
import app.soundclaude.android.ui.Icons
import app.soundclaude.android.ui.PlayBtn
import app.soundclaude.android.ui.ScTheme
import app.soundclaude.android.ui.T
import app.soundclaude.android.ui.Type
import app.soundclaude.android.ui.PlayerWave
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Windows over other apps: the floating mini player, and the card that shows
    for a moment which track came on. Both need Android's own permission. */
object Overlay {
    private class Window(val view: ComposeView, val owner: Owner, val at: WindowManager.LayoutParams)
    private class Owner : SavedStateRegistryOwner {
        private val reg = LifecycleRegistry(this)
        private val saved = SavedStateRegistryController.create(this)
        override val lifecycle: Lifecycle get() = reg
        override val savedStateRegistry get() = saved.savedStateRegistry
        fun start() { saved.performRestore(null); reg.currentState = Lifecycle.State.RESUMED }
        fun stop() { reg.currentState = Lifecycle.State.DESTROYED }
    }

    private lateinit var app: Context
    private val wm get() = app.getSystemService(WindowManager::class.java)
    private var mini: Window? = null
    private var card: Window? = null
    private var cardJob: Job? = null
    private var shownFor: QItem? = null

    fun allowed(ctx: Context) = Settings.canDrawOverlays(ctx)
    fun ask(ctx: Context) = ctx.startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, "package:${ctx.packageName}".toUri()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))

    fun init(ctx: Context) {
        app = ctx
        // once per track, when it actually starts, and only over other apps
        Player.on(Ev.State) {
            val q = Player.current ?: return@on
            if (!Player.playing || shownFor === q) return@on
            shownFor = q
            if (Prefs.overlay && !MainActivity.visible && mini == null) showCard(q)
        }
        Player.on(Ev.Track) { if (Player.current == null) hideMini() }
    }

    private fun open(x: Int, y: Int, touch: Boolean, content: @Composable (Window) -> Unit): Window? {
        if (!allowed(app)) return null
        val flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or if (touch) 0 else WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
        val p = WindowManager.LayoutParams(WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY, flags, PixelFormat.TRANSLUCENT).apply { gravity = Gravity.TOP or Gravity.START; this.x = x; this.y = y }
        val owner = Owner(); val v = ComposeView(app)
        val w = Window(v, owner, p)
        v.setViewTreeLifecycleOwner(owner); v.setViewTreeSavedStateRegistryOwner(owner)
        owner.start()
        v.setContent { ScTheme { content(w) } }
        return try { wm.addView(v, p); w } catch (_: RuntimeException) { owner.stop(); null }
    }
    private fun close(w: Window?) { w ?: return; w.owner.stop(); runCatching { wm.removeView(w.view) } }

    // ------------------------------------------------------------ what came on
    private fun showCard(q: QItem) {
        cardJob?.cancel(); close(card)
        card = open(24, 90, false) {
            Row(Modifier.clip(RoundedCornerShape(18.dp)).background(C.raised).padding(10.dp).width(250.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Art(q.track.art("t300x300"), Modifier.size(46.dp), 10.dp)
                Column { T(q.track.title, Type.row, C.ink, 1); T(q.track.artist, Type.small, C.muted, 1) }
            }
        }
        cardJob = Player.main.launch { delay(3000); close(card); card = null }
    }

    // ------------------------------------------------------------ mini player
    fun hideMini() { close(mini); mini = null }
    fun showMini() {
        if (mini != null || Player.current == null) return
        val (x, y) = Prefs["miniPos"]?.split(",")?.mapNotNull { it.toIntOrNull() }?.takeIf { it.size == 2 } ?: listOf(40, 300)
        mini = open(x, y, true) { w ->
            val q = Player.current ?: return@open
            Column(Modifier.width(300.dp).clip(RoundedCornerShape(24.dp)).background(C.raised)
                .pointerInput(Unit) {
                    detectDragGestures(onDragEnd = { Prefs["miniPos"] = "${w.at.x},${w.at.y}" }) { ch, d ->
                        ch.consume()
                        w.at.x += d.x.toInt(); w.at.y = (w.at.y + d.y.toInt()).coerceAtLeast(0)
                        runCatching { wm.updateViewLayout(w.view, w.at) }
                    }
                }.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Box(Modifier.clickable { back() }) { Art(q.track.art("t300x300"), Modifier.size(48.dp), 12.dp) }
                    Column(Modifier.weight(1f).clickable { back() }) { T(q.track.title, Type.row, C.ink, 1); T(q.track.artist, Type.small, C.muted, 1) }
                    IconBtn(Icons.cross, "Закрыть мини-плеер", size = 34.dp) { hideMini() }
                }
                PlayerWave(Modifier.height28(), bar = 2f, gap = 1.6f)
                Row(Modifier.align(Alignment.CenterHorizontally), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    val on = Account.isLiked(q.track)
                    IconBtn(if (on) Icons.heartFull else Icons.heart, "Нравится", tint = if (on) C.signal else C.text, size = 40.dp) { Account.toggleLike(q.track) }
                    IconBtn(Icons.prev, "Предыдущий", size = 40.dp) { Player.prev() }
                    PlayBtn(44.dp)
                    IconBtn(Icons.next, "Следующий", size = 40.dp) { Player.next() }
                    IconBtn(Icons.expand, "Открыть SoundClaude", size = 40.dp) { back() }
                }
            }
        }
    }
    private fun back() { hideMini(); app.startActivity(Intent(app, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)) }
    private fun Modifier.height28() = this.then(Modifier.size(width = 276.dp, height = 28.dp))
}
