package app.soundclaude.android.ui

import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.soundclaude.android.audio.Player
import app.soundclaude.android.core.Api
import app.soundclaude.android.core.Prefs
import app.soundclaude.android.core.art
import app.soundclaude.android.core.playlistOf
import app.soundclaude.android.core.trackOf
import app.soundclaude.android.core.userOf
import app.soundclaude.android.features.Account
import app.soundclaude.android.features.Update
import app.soundclaude.android.features.act
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

@Composable
fun Root(intro: Boolean) = ScTheme {
    var playing by remember { mutableStateOf(intro) }
    Box(Modifier.fillMaxSize().background(C.canvas)) {
        if (Account.me == null) LoginPage() else Home()
        SheetHost()
        if (Scan.open) ScanPage()
        Toast(Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = if (Account.me != null && !Nav.stage && !Scan.open) 158.dp else 24.dp))
        if (playing) Intro.Play { playing = false }
    }
}

@Composable
private fun Home() {
    BackHandler(Nav.stack.size > 1 && !Nav.stage) { Nav.back() }
    BackHandler(Nav.stage) { Nav.stage = false }
    var from by remember { mutableStateOf(Offset(60f, 2000f)) }
    Box(Modifier.fillMaxSize()) {
        AnimatedContent(Nav.now, transitionSpec = {
            if (Prefs.calm) fadeIn(tween(0)) togetherWith fadeOut(tween(0))
            else (fadeIn(tween(170)) + slideInVertically(tween(260, easing = easeOut)) { it / 40 }) togetherWith fadeOut(tween(80))
        }, label = "page", contentKey = { it }) { r ->
            CompositionLocalProvider(LocalRoute provides r) {
                when (r.name) {
                    "feed" -> FeedPage(); "search" -> SearchPage(); "likes" -> LikesPage(); "playlists" -> PlaylistsPage(); "more" -> MorePage()
                    "playlist" -> PlaylistPage(r.arg); "user" -> UserPage(r.arg); "offline" -> OfflinePage(); "stats" -> StatsPage(); "dig" -> DigPage(); "remote" -> RemotePage(); "radio" -> RadioPage(); "match" -> MatchPage(r.arg); "settings" -> SettingsPage()
                }
            }
        }
        // the clock stays readable over a scrolled page
        Box(Modifier.fillMaxWidth().background(C.canvas.copy(alpha = 0.94f)).statusBarsPadding())
        Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            if (Player.current != null) Dock { from = it }
            Tabs()
        }
        StageHost(from)
    }
}

/** The big player opens as a circle out of the cover in the dock and closes back into it. */
@Composable
private fun StageHost(from: Offset) {
    val k = remember { Animatable(0f) }
    LaunchedEffect(Nav.stage) {
        if (Prefs.calm) k.snapTo(if (Nav.stage) 1f else 0f) else if (Nav.stage) k.animateTo(1f, tween(460, easing = easeOut)) else k.animateTo(0f, tween(240))
    }
    LaunchedEffect(Player.current == null) { if (Player.current == null) Nav.stage = false }
    if (k.value == 0f && !Nav.stage) return
    val hole = remember { Path() }
    Box(Modifier.fillMaxSize().drawWithContent {
        if (k.value >= 1f) return@drawWithContent drawContent()
        val r = hypot(max(from.x, size.width - from.x), max(from.y, size.height - from.y)) * k.value
        hole.reset(); hole.addOval(Rect(from, r))
        clipPath(hole) { this@drawWithContent.drawContent() }
    }) { Stage() }
}

@Composable
private fun Dock(place: (Offset) -> Unit) {
    val t = Player.current?.track ?: return
    Column(Modifier.widthIn(max = 600.dp).fillMaxWidth().padding(horizontal = 8.dp).clip(box(24.dp)).background(C.raised).pointerInput(Unit) {
        var up = 0f
        detectVerticalDragGestures(onDragStart = { up = 0f }, onDragEnd = { if (up < -40.dp.toPx()) Nav.stage = true }) { c, d -> c.consume(); up += d }
    }) {
        PlayerWave(Modifier.fillMaxWidth().height(34.dp).padding(start = 14.dp, end = 14.dp, top = 8.dp))
        Row(Modifier.fillMaxWidth().press(depth = 0.99f) { Nav.stage = true }.padding(start = 10.dp, end = 8.dp, top = 6.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Art(t.art("t120x120"), Modifier.size(46.dp).onGloballyPositioned { place(it.boundsInRoot().center) }, 12.dp, round = Prefs.theme == "sakura")
            Column(Modifier.weight(1f).padding(horizontal = 12.dp)) { T(t.title, Type.row, C.ink, 1); T(t.artist, Type.small, C.muted, 1) }
            Heart(t)
            PlayBtn(46.dp)
            IconBtn(Icons.next, "Следующий", tint = C.ink) { Player.next() }
        }
    }
}

@Composable
private fun Tabs() = Row(Modifier.fillMaxWidth().background(C.canvas).navigationBarsPadding().height(62.dp).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
    val home = Nav.stack.firstOrNull { it.name in Nav.tabs && it.name != "feed" }?.name ?: "feed"
    for ((name, label, icon) in listOf(Triple("feed", "Лента", Icons.feed), Triple("search", "Поиск", Icons.search), Triple("likes", "Лайки", Icons.heart), Triple("playlists", "Плейлисты", Icons.lists), Triple("more", "Ещё", Icons.settings))) {
        val on = home == name
        Column(Modifier.weight(1f).press(depth = 0.9f) { Nav.tab(name) }.semantics { selected = on }.padding(vertical = 6.dp), Arrangement.spacedBy(3.dp), Alignment.CenterHorizontally) {
            Box { Glyph(icon, 25.dp, if (on) C.ink else C.muted, width = if (on) 2.2f else 1.8f); if (name == "more" && Update.info != null) Box(Modifier.align(Alignment.TopEnd).size(8.dp).clip(box(4.dp)).background(C.signal)) }
            T(label, Type.tiny, if (on) C.ink else C.muted, 1)
        }
    }
}

// ---------------------------------------------------------------- links
/** Opens what a SoundCloud link points at; a track asks what to do with it. */
fun openLink(ctx: Context, text: String) {
    if (Account.me == null) return
    act {
        val o = Api.resolve(text)
        val t = trackOf(o); val p = playlistOf(o); val u = userOf(o)
        if (t != null) trackCard(ctx, t)
        else if (p != null) Nav.go("playlist", p.key)
        else if (u != null) Nav.go("user", u.id.toString())
        else return@act "Эту ссылку SoundClaude открыть не умеет."
        null
    }
}

fun trackCard(ctx: Context, t: app.soundclaude.android.core.Track) {
    lateinit var s: Sheets.Sheet
    s = Sheets.show {
        Row(Modifier.padding(bottom = 16.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
            Art(t.art("t300x300"), Modifier.size(84.dp), 16.dp)
            Column(Modifier.weight(1f)) { T(t.title, Type.section, C.ink, 2); T(t.artist, Type.strong, C.muted, 1) }
            Heart(t, 50.dp, C.ink)
        }
        Btn("Включить", Kind.Signal, Modifier.fillMaxWidth(), Icons.play) { Sheets.close(s); Player.playList(listOf(t), 0) }
        Spacer(Modifier.height(8.dp))
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
            Btn("В очередь", modifier = Modifier.weight(1f)) { Sheets.close(s); Player.enqueue(t) }
            Btn("Ещё", modifier = Modifier.weight(1f)) { Sheets.close(s); trackMenu(ctx, t) }
        }
    }
}

// ---------------------------------------------------------------- intro
/** Line → wave → word → the app opens as a circle. The desktop's timeline (ui/js/intro.js). */
object Intro {
    /** Where the bars land, if the next screen has a wave of its own. */
    var target: Rect? = null
    private const val N = 64
    private fun c01(x: Float) = x.coerceIn(0f, 1f)
    private fun expo(t: Float) = if (t >= 1) 1f else 1 - 2f.pow(-10 * t)
    private fun cubic(t: Float) = if (t < 0.5f) 4 * t * t * t else 1 - (-2 * t + 2).pow(3) / 2
    private fun quart(t: Float) = if (t < 0.5f) 8 * t.pow(4) else 1 - (-2 * t + 2).pow(4) / 2

    @Composable
    fun Play(done: () -> Unit) {
        if (Prefs.calm) { LaunchedEffect(Unit) { done() }; return }
        val k = remember { if (Prefs["introSeen"] == null) 1f else 1.35f }
        val peaks = remember { signature(N) }
        val x = remember { FloatArray(N) }; val v = remember { FloatArray(N) }; val hit = remember { BooleanArray(N) }
        var t by remember { mutableFloatStateOf(0f) }
        var skip by remember { mutableStateOf(false) }
        val words = rememberTextMeasurer()
        val style = Type.page.copy(color = Color.Black, fontSize = 34.sp)
        LaunchedEffect(Unit) {
            Prefs["introSeen"] = "1"
            var last = 0L
            while (t < 3800) withFrameNanos { now ->
                val dt = if (last == 0L) 0f else min(0.033f, (now - last) / 1e9f) * k
                last = now
                t += dt * 1000
                if (skip && t < 2850) t = 2850f
                val play = cubic(c01((t - 1500) / 1200))
                for (i in 0 until N) {
                    val dist = abs(i - (N - 1) / 2f) / ((N - 1) / 2f)
                    if (t < 560 + dist * 380) continue
                    if (!hit[i] && t > 1500 && (i + 0.5f) / N <= play) { hit[i] = true; v[i] += 2.4f * peaks[i] }
                    v[i] += (125 * (peaks[i] - x[i]) - 8.5f * v[i]) * dt; x[i] += v[i] * dt
                }
            }
            done()
        }
        Canvas(Modifier.fillMaxSize().pointerInput(Unit) { awaitPointerEventScope { while (true) { awaitPointerEvent().changes.forEach { it.consume() }; skip = true } } }) {
            val w = size.width; val h = size.height
            val ix = w * 0.07f; val iw = w * 0.86f; val ih = min(h * 0.3f, 300.dp.toPx()); val cy = h * 0.4f
            val step = iw / N; val bw = max(2f, step * 0.52f)
            // the app opens from the end of the wave
            val open = cubic(c01((t - 2910) / 820))
            val o = Offset(ix + iw, cy)
            val hole = Path().apply { if (open > 0) addOval(Rect(o, hypot(max(o.x, w - o.x), max(o.y, h - o.y)) * open)) }
            clipPath(hole, ClipOp.Difference) { drawRect(Color(0xFFFF5500)) }
            if (t < 680) {
                val half = expo(c01(t / 700)) * iw / 2
                drawRoundRect(Color.Black, Offset(ix + iw / 2 - half, cy - 2.dp.toPx() / 2), Size(half * 2, 2.dp.toPx()), CornerRadius(2f))
                if (t < 560) return@Canvas
            }
            val play = ix + iw * cubic(c01((t - 1500) / 1200)); val fly = c01((t - 2930) / 820); val land = target?.takeIf { Account.me == null }
            for (i in 0 until N) {
                var bx = ix + i * step + (step - bw) / 2; var b = bw; var bh = max(4f, max(0f, x[i]) * ih); var y = cy; var a = 1f
                var color = if (bx + bw / 2 <= play && t > 1500) Color.White else Color.Black
                if (fly > 0) {
                    val l = quart(c01((fly * 980 - i.toFloat() / N * 160) / 820))
                    if (land != null) {
                        val ts = land.width / N; val tb = min(3.dp.toPx(), ts * 0.6f)
                        bx += (land.left + i * ts + (ts - tb) / 2 - bx) * l; b += (tb - b) * l; bh += (max(2.dp.toPx(), peaks[i] * land.height) - bh) * l; y += (land.center.y - y) * l
                        color = lerp(Color.White, C.ink, c01(l * 1.4f - 0.2f))
                    } else { a = 1 - l; y += (h - y) * l }
                }
                drawRoundRect(color, Offset(bx, y - bh / 2), Size(b, bh), CornerRadius(b / 2), alpha = a)
            }
            if (t > 1500 && t < 2820) drawRect(Color.Black, Offset(play - 1.dp.toPx() / 2, cy - ih / 2 - 18.dp.toPx()), Size(1.dp.toPx(), ih + 36.dp.toPx()), alpha = 1 - c01((t - 2700) / 120))
            // the word rises out of a mask, letter by letter
            if (t > 950) {
                val text = "SoundClaude"; val all = words.measure(text, style); val top = cy + ih / 2 + 44.dp.toPx(); val left = (w - all.size.width) / 2
                clipRect(0f, top, w, top + all.size.height) {
                    for (i in text.indices) {
                        val up = 1 - expo(c01((t - 950 - i * 42) / 760)); val out = c01((t - 2850 - i * 22) / 420).let { it * it * it }
                        val box = all.getBoundingBox(i)
                        translate(left + box.left, top + (up * 1.1f - out * 1.15f) * all.size.height) { drawText(words, text[i].toString(), style = style) }
                    }
                }
            }
        }
    }
}
