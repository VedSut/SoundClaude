package app.soundclaude.android

import android.Manifest
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Intent
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.view.textclassifier.TextClassifier
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.LaunchedEffect
import androidx.lifecycle.lifecycleScope
import app.soundclaude.android.audio.Player
import app.soundclaude.android.core.Api
import app.soundclaude.android.core.Prefs
import app.soundclaude.android.core.Track
import app.soundclaude.android.features.Account
import app.soundclaude.android.features.Pairing
import app.soundclaude.android.features.Remote
import app.soundclaude.android.features.Say
import app.soundclaude.android.features.Update
import app.soundclaude.android.features.act
import app.soundclaude.android.service.Link
import app.soundclaude.android.service.Overlay
import app.soundclaude.android.ui.C
import app.soundclaude.android.ui.Root
import app.soundclaude.android.ui.Scan
import app.soundclaude.android.ui.Nav
import app.soundclaude.android.ui.openLink
import app.soundclaude.android.ui.addRadio
import app.soundclaude.android.ui.openMatch
import app.soundclaude.android.ui.trackCard
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    companion object { var visible = false; private set; private var opened = false }
    private val notify = registerForActivityResult(ActivityResultContracts.RequestPermission()) {}

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        enableEdgeToEdge()
        val intro = saved == null && !opened && Prefs.intro && intent?.action == Intent.ACTION_MAIN
        opened = true
        setContent {
            Root(intro)
            // dark themes need light system icons, whatever the phone's own theme is
            LaunchedEffect(C.p.dark) {
                val clear = android.graphics.Color.TRANSPARENT
                val s = if (C.p.dark) SystemBarStyle.dark(clear) else SystemBarStyle.light(clear, clear)
                enableEdgeToEdge(s, s)
            }
            LaunchedEffect(Account.me != null) {
                if (Account.me != null && Prefs.releases && Build.VERSION.SDK_INT >= 33 && Prefs["askedNotify"] == null) { delay(6000); Prefs["askedNotify"] = "1"; notify.launch(Manifest.permission.POST_NOTIFICATIONS) }
            }
        }
        Link.ensure(this)
        if (saved == null) take(intent)
        lifecycleScope.launch { delay(4000); Update.check(); Update.info?.let { Say("Вышла версия SoundClaude ${it.version}. Обновить можно в настройках.") } }
    }

    override fun onNewIntent(i: Intent) { super.onNewIntent(i); setIntent(i); take(i) }

    private fun take(i: Intent?) {
        when (i?.action) {
            Intent.ACTION_SEND -> i.getStringExtra(Intent.EXTRA_TEXT)?.let { if (Api.linkOf(it) != null) openLink(this, it) else Say("Это не ссылка SoundCloud.") }
            Intent.ACTION_VIEW -> i.dataString?.let { openLink(this, it) }
            // test builds only: the QR text without the camera
            "app.soundclaude.PAIR" -> if (BuildConfig.DEBUG) i.getStringExtra("qr")?.let { if (Remote.take(it)) Nav.go("remote") else { Scan.open = true; Pairing.start(it) } }
            "app.soundclaude.RADIO" -> if (BuildConfig.DEBUG) i.getStringExtra("code")?.let(::addRadio) ?: Nav.go("radio")
            "app.soundclaude.MATCH" -> if (BuildConfig.DEBUG) i.getStringExtra("link")?.let(::openMatch) ?: Nav.go("match")
            "app.soundclaude.TRACK" -> i.getStringExtra("track")?.filter(Char::isDigit)?.ifEmpty { null }?.let { id -> act { trackCard(this, Api.obj<Track>("/tracks/$id")); null } }
        }
    }

    override fun onStart() { super.onStart(); visible = true; Overlay.hideMini() }
    override fun onStop() { super.onStop(); visible = false; if (Prefs.autoMini && Player.playing && !isChangingConfigurations) Overlay.showMini() }

    /** A copied SoundCloud link is offered once. Only a copy that Android itself
        calls a link is read; anything marked as sensitive never is. */
    override fun onWindowFocusChanged(has: Boolean) {
        super.onWindowFocusChanged(has)
        if (!has || Account.me == null || !Prefs.clipLinks || Build.VERSION.SDK_INT < 31) return
        val cm = getSystemService(ClipboardManager::class.java)
        val d = cm.primaryClipDescription ?: return
        val stamp = d.timestamp.toString()
        if (stamp == Prefs["clipSeen"]) return
        Prefs["clipSeen"] = stamp
        if (d.extras?.getBoolean(if (Build.VERSION.SDK_INT >= 33) ClipDescription.EXTRA_IS_SENSITIVE else "android.content.extra.IS_SENSITIVE") == true) return
        if (d.label == "SoundClaude") return                        // our own "copy link"
        if (d.classificationStatus != ClipDescription.CLASSIFICATION_COMPLETE || d.getConfidenceScore(TextClassifier.TYPE_URL) < 0.5f) return
        val text = cm.primaryClip?.getItemAt(0)?.text?.toString() ?: return
        if (Api.linkOf(text) != null) openLink(this, text)
    }
}
