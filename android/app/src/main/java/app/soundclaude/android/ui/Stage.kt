package app.soundclaude.android.ui

import android.content.Context
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import app.soundclaude.android.audio.Player
import app.soundclaude.android.audio.QItem
import app.soundclaude.android.core.Prefs
import app.soundclaude.android.core.Track
import app.soundclaude.android.core.art
import app.soundclaude.android.core.codeOf
import app.soundclaude.android.core.countWord
import app.soundclaude.android.core.explain
import app.soundclaude.android.core.fmtTime
import app.soundclaude.android.features.Clip
import app.soundclaude.android.features.Comment
import app.soundclaude.android.features.Comments
import app.soundclaude.android.features.Lists
import app.soundclaude.android.features.Lyrics
import app.soundclaude.android.features.Pictures
import app.soundclaude.android.features.Recap
import app.soundclaude.android.features.Say
import app.soundclaude.android.features.Sleep
import app.soundclaude.android.core.ScError
import app.soundclaude.android.features.Account
import app.soundclaude.android.features.Stats
import app.soundclaude.android.features.Together
import app.soundclaude.android.features.Year
import app.soundclaude.android.features.Tones
import app.soundclaude.android.features.act
import app.soundclaude.android.service.Overlay
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.min
import kotlin.math.roundToInt

/** The player over the whole screen. */
@Composable
fun Stage() {
    val q = Player.current ?: return
    val t = q.track
    val ctx = LocalContext.current
    var extra by remember { mutableStateOf("") }             // "" | lyrics | ring
    var pull by remember { mutableFloatStateOf(0f) }
    val back = C.mix(C.ambient, C.canvas, if (Prefs.theme == "oled") 0f else 0.2f)
    BoxWithConstraints(Modifier.fillMaxSize().offset { IntOffset(0, pull.roundToInt()) }.background(back).pointerInput(Unit) {
        detectVerticalDragGestures(onDragEnd = { if (pull > 110.dp.toPx()) Nav.stage = false; pull = 0f }, onDragCancel = { pull = 0f }) { c, d -> c.consume(); pull = maxOf(0f, pull + d) }
    }.statusBarsPadding().navigationBarsPadding()) {
        val wide = maxWidth > maxHeight
        val cover: @Composable (Modifier) -> Unit = { m ->
            Box(m, contentAlignment = Alignment.Center) {
                when (extra) {
                    "lyrics" -> LyricsView(t)
                    "ring" -> Visualizer(Modifier.fillMaxSize())
                    else -> BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        val side = min(maxWidth.value, maxHeight.value).dp
                        Art(t.art(), Modifier.size(side), 28.dp)
                    }
                }
            }
        }
        val rest: @Composable (Modifier) -> Unit = { m ->
            Column(m, Arrangement.spacedBy(4.dp)) {
                Row(Modifier.padding(horizontal = 24.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        if (t.title.length > 30) T(t.title, Type.big, C.p.title, 2) else key(t.id) { Title(t.title, style = Type.big) }
                        T(t.artist, Type.strong, C.muted, 1, t.user?.let { u -> Modifier.press { Nav.go("user", u.id.toString()) } } ?: Modifier)
                        val likes = t.likes_count ?: t.favoritings_count
                        T(listOfNotNull(t.playback_count?.let { countWord(it, "прослушивание", "прослушивания", "прослушиваний") }, likes?.let { countWord(it, "лайк", "лайка", "лайков") }, t.genre?.ifBlank { null }).joinToString(" · "), Type.small, C.muted, 1)
                    }
                    Heart(t, 52.dp, C.ink)
                }
                WaveWithPeople(t)
                Controls()
                Tools(ctx, extra) { extra = if (extra == it) "" else it }
                if (Together.inRoom) Reactions()
            }
        }
        Column(Modifier.fillMaxSize()) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                IconBtn(Icons.down, "Свернуть плеер", tint = C.ink, glyph = 26.dp) { Nav.stage = false }
                T(if (Sleep.on) (if (Player.stopAfter) "Стоп в конце трека" else "Музыка затихнет через ${Sleep.left} мин") else if (Together.room.isNotEmpty()) "В комнате: ${Together.peers}" else "", Type.small, C.muted, 1, Modifier.weight(1f), TextAlign.Center)
                IconBtn(Icons.more, "Ещё", tint = C.ink, glyph = 26.dp) { trackMenu(ctx, t) }
            }
            if (wide) Row(Modifier.weight(1f)) { cover(Modifier.weight(0.8f).fillMaxHeight().padding(24.dp)); rest(Modifier.weight(1.2f).fillMaxHeight().verticalScroll(rememberScrollState())) }
            else { cover(Modifier.weight(1f).fillMaxWidth().padding(horizontal = 24.dp, vertical = 10.dp)); rest(Modifier.fillMaxWidth().padding(bottom = 10.dp)) }
        }
    }
}

@Composable
private fun Controls() = Row(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 4.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) {
    IconBtn(Icons.shuffle, if (Player.shuffle) "Перемешивание включено" else "Перемешать", tint = if (Player.shuffle) C.signal else C.text, size = 50.dp, glyph = 25.dp) { Player.shuffle(!Player.shuffle) }
    IconBtn(Icons.prev, "Предыдущий", tint = C.ink, size = 58.dp, glyph = 32.dp) { Player.prev() }
    PlayBtn(74.dp)
    IconBtn(Icons.next, "Следующий", tint = C.ink, size = 58.dp, glyph = 32.dp) { Player.next() }
    Box {
        IconBtn(Icons.repeat, when (Player.repeat) { "all" -> "Повтор списка"; "one" -> "Повтор трека"; else -> "Повтор выключен" }, tint = if (Player.repeat != "off") C.signal else C.text, size = 50.dp, glyph = 25.dp) { Player.cycleRepeat() }
        if (Player.repeat == "one") T("1", Type.tiny, C.signal, modifier = Modifier.align(Alignment.TopEnd).padding(end = 8.dp, top = 6.dp))
    }
}

@Composable
private fun Tools(ctx: Context, extra: String, set: (String) -> Unit) = Chips(Modifier.padding(top = 6.dp)) {
    @Composable fun tool(icon: Icon, label: String, on: Boolean = false, run: () -> Unit) = Row(Modifier.press(onClick = run).clip(box(21.dp)).background(if (on) C.ink else C.glass).height(42.dp).padding(horizontal = 14.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        val c = if (on) C.onInk else C.text; Glyph(icon, 19.dp, c); T(label, Type.chip, c, 1)
    }
    tool(Icons.queue, "Очередь") { queueSheet() }
    tool(Icons.check, "Сохранить момент") { app.soundclaude.android.features.Moments.add() }
    tool(Icons.text, "Мои моменты") { momentsMenu() }
    tool(Icons.offline, "Микс в дорогу") { journeyMenu() }
    tool(Icons.text, "Текст", extra == "lyrics") { set("lyrics") }
    tool(Icons.settings, if (Player.tone.rate == 1f) "Звук" else rateText(Player.tone.rate), Player.tone != Tones.plain) { toneSheet() }
    tool(Icons.bass, "Бас", Prefs.bass) { val on = !Prefs.bass; Prefs.set("bass", on); Player.applySound(); Say(if (on) "Бас усилен" else "Бас обычный") }
    val l = Player.loop
    tool(Icons.repeat, if (l != null && l.b == null) "A–…" else "A–B", l != null) { loopPress() }
    tool(Icons.ring, "Визуализатор", extra == "ring") { set("ring") }
    tool(Icons.moon, "Таймер сна", Sleep.on) { sleepMenu() }
    tool(Icons.clip, "Клип") { clipSheet(ctx) }
    tool(Icons.people, "Вместе", Together.room.isNotEmpty()) { togetherSheet() }
    tool(Icons.mini, "Мини-плеер") {
        if (Overlay.allowed(ctx)) { Nav.stage = false; Overlay.showMini(); (ctx as? android.app.Activity)?.moveTaskToBack(true) }
        else confirm("Нужно разрешение Android", "Чтобы плеер был поверх других приложений, включите для SoundClaude «Показывать поверх других приложений».", "Открыть настройки") { Overlay.ask(ctx) }
    }
}

// A-B: the first press marks the start, the second the end, the third switches it off
private fun loopPress() {
    if (!Player.attached || Player.startAt != null) return Say("Трек ещё не играет")
    val l = Player.loop; val now = Player.time
    if (l == null) { Player.setLoop(now); Say("Начало отмечено. Нажмите A–B ещё раз там, где кусок заканчивается") }
    else if (l.b != null) { Player.clearLoop(); Say("Повтор куска выключен") }
    else if (abs(now - l.a) < 1) { Player.clearLoop(); Say("Отметка снята") }
    else { Player.setLoop(l.a, now); Player.loop?.b?.let { b -> Say("Повторяю ${fmtTime(Player.loop!!.a)} – ${fmtTime(b)}") } }
}

fun sleepMenu() = menu("Таймер сна", listOf(15, 30, 60).map { m -> Item("Через $m минут") { Sleep.set(m); Say("Музыка затихнет через $m минут") } } + listOfNotNull(
    if (Player.current != null) Item("В конце трека", Player.stopAfter) { Sleep.endOfTrack(); Say("Музыка остановится, когда трек закончится") } else null,
    if (Sleep.on) Item("Выключить таймер", sep = true) { Sleep.set(0) } else null))

// ---------------------------------------------------------------- wave, comments, reactions
@Composable
private fun WaveWithPeople(t: Track) {
    var list by remember(t.id) { mutableStateOf<List<Comment>>(emptyList()) }
    val on = Prefs.comments
    LaunchedEffect(t.id, on) { list = if (on) try { Comments.of(t) } catch (e: CancellationException) { throw e } catch (_: Throwable) { emptyList() } else emptyList() }
    val time = playerTime(200)
    var shown by remember(t.id) { mutableStateOf<Comment?>(null) }
    var last by remember(t.id) { mutableStateOf(0.0) }
    LaunchedEffect(time) {
        if (time > last && time - last < 2) list.lastOrNull { it.timestamp!! / 1000.0 > last && it.timestamp / 1000.0 <= time }?.let { shown = it }
        last = time
    }
    LaunchedEffect(shown) { if (shown != null) { delay(4200); shown = null } }
    val len = Player.duration.coerceAtLeast(1.0)
    Column(Modifier.padding(horizontal = 24.dp)) {
        Box(Modifier.fillMaxWidth().height(34.dp), contentAlignment = Alignment.BottomCenter) {
            shown?.let { c -> T("${c.user?.username}: ${c.body.trim().take(160)}", Type.small, C.text, 1, Modifier.clip(box(14.dp)).background(C.glass).padding(horizontal = 12.dp, vertical = 5.dp)) }
        }
        Box(Modifier.fillMaxWidth().padding(top = 4.dp)) { PlayerWave(Modifier.fillMaxWidth().height(70.dp), 3.2f, 2.4f, regions = true); ReactionPop(len) }
        val marks = Together.marks.filter { it.id == t.key }
        if (list.isNotEmpty() || marks.isNotEmpty()) BoxWithConstraints(Modifier.fillMaxWidth().height(22.dp).padding(top = 2.dp)) {
            val w = maxWidth - 18.dp
            for (c in list) Box(Modifier.offset(x = w * (c.timestamp!! / 1000.0 / len).toFloat().coerceIn(0f, 1f)).press("${c.user?.username}, ${fmtTime(c.timestamp / 1000.0)}") { shown = c }) { Art(c.user?.art("t67x67") ?: "", Modifier.size(18.dp), round = true) }
            for (m in marks) Box(Modifier.offset(x = w * (m.at / len).toFloat().coerceIn(0f, 1f)).size(18.dp).clip(box(9.dp)).background(C.raised), contentAlignment = Alignment.Center) { Glyph(Icons.react[m.kind], 13.dp, C.signal) }
        }
        Row(Modifier.fillMaxWidth().padding(top = 2.dp), Arrangement.SpaceBetween) { T(fmtTime(time), Type.small, C.muted); T(fmtTime(Player.duration), Type.small, C.muted) }
    }
}

@Composable
private fun ReactionPop(len: Double) {
    val m = Together.pop ?: return
    val k = remember(Together.popCount) { Animatable(0f) }
    LaunchedEffect(Together.popCount) { k.animateTo(1f, tween(2200)) }
    if (k.value >= 1f || Prefs.calm) return
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        Row(Modifier.offset(x = (maxWidth - 60.dp) * (m.at / len).toFloat().coerceIn(0f, 1f), y = (-14 * k.value).dp).graphicsLayer { alpha = min(1f, min(k.value * 8, (1 - k.value) * 5)) }.clip(box(18.dp)).background(C.raised).padding(5.dp), Arrangement.spacedBy(5.dp)) {
            Art(Together.faces[m.user]?.art("t67x67") ?: "", Modifier.size(24.dp), round = true); Glyph(Icons.react[m.kind], 24.dp, C.signal)
        }
    }
}

@Composable
private fun Reactions() = Row(Modifier.fillMaxWidth().padding(top = 6.dp), Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally)) {
    Together.kinds.forEachIndexed { i, n -> Box(Modifier.size(46.dp).press(n, depth = 0.8f) { Together.react(i) }.clip(box(23.dp)).background(C.glass), contentAlignment = Alignment.Center) { Glyph(Icons.react[i], 24.dp, C.ink) } }
}

// ---------------------------------------------------------------- lyrics
@Composable
private fun LyricsView(t: Track) {
    var got by remember(t.id) { mutableStateOf<Got<Lyrics.Found?>>(Got.Wait) }
    LaunchedEffect(t.id) { got = try { Got.Ok(Lyrics.find(t)) } catch (e: CancellationException) { throw e } catch (e: Throwable) { Got.Bad(codeOf(e)) } }
    val scroll = remember(t.id) { androidx.compose.foundation.ScrollState(0) }
    when (val g = got) {
        is Got.Wait -> Waiting(); is Got.Bad -> T("Не получилось найти текст. ${explain(g.code)}", color = C.muted, align = TextAlign.Center)
        is Got.Ok -> {
            val f = g.v ?: return T("Текста этого трека не нашлось.", color = C.muted, align = TextAlign.Center)
            val now = playerTime(150)
            val at = f.lines.indexOfLast { it.at <= now + 0.25 }
            val tops = remember(f) { IntArray(f.lines.size) }
            var h by remember { mutableIntStateOf(0) }
            LaunchedEffect(at) { if (at >= 0 && !scroll.isScrollInProgress) { if (Prefs.calm) scroll.scrollTo(tops[at] - h / 3) else scroll.animateScrollTo(tops[at] - h / 3, tween(420, easing = easeOut)) } }
            Column(Modifier.fillMaxSize().onSizeChanged { h = it.height }.verticalScroll(scroll)) {
                if (f.lines.isEmpty()) T(f.text, Type.size(androidx.compose.ui.unit.TextUnit(17f, androidx.compose.ui.unit.TextUnitType.Sp), Type.body), C.ink)
                else f.lines.forEachIndexed { i, l ->
                    Box(Modifier.fillMaxWidth().onGloballyPositioned { tops[i] = it.positionInParent().y.toInt() }.press(depth = 0.98f) { Player.setTime(l.at) }.padding(vertical = 5.dp)) { T(l.words.ifEmpty { "♪" }, Type.lyric(i == at), if (i == at) C.ink else C.muted) }
                }
                T(f.source, Type.small, C.muted, modifier = Modifier.padding(vertical = 20.dp))
            }
        }
    }
}
// ---------------------------------------------------------------- queue
fun queueSheet() = Sheets.show {
    Player.queueRev
    val up = Player.upcoming(60)
    var similarFrom = up.size
    while (similarFrom > 0 && Player.queue[up[similarFrom - 1]].similar) similarFrom--
    Row(Modifier.fillMaxWidth().padding(bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        T(if (up.isEmpty()) "Это последний трек в списке" else if (similarFrom == 0) "Далее, похожее" else "Далее", Type.big, C.ink, modifier = Modifier.weight(1f))
    }
    if (up.isNotEmpty()) Wrap(Modifier.padding(bottom = 10.dp)) {
        Chip("Сохранить в плейлист", back = C.canvas) { newList("Сохранить") { n -> Lists.create(n, Player.queue.drop(Player.index).map { it.track }.distinctBy { it.id }); Say("Очередь сохранена в «$n»") } }
        Chip("Очистить", back = C.canvas) { Player.clearUpcoming() }
    }
    val drag = remember { Drag() }
    drag.items = up.map { Player.queue[it] }
    up.forEachIndexed { k, i ->
        if (k > 0 && k == similarFrom) T("Похожее", Type.group, C.ink, modifier = Modifier.padding(top = 14.dp, bottom = 4.dp))
        key(System.identityHashCode(Player.queue[i])) { QueueRow(Player.queue[i], k, drag) }
    }
}

private class Drag { var items: List<QItem> = emptyList(); var at by mutableIntStateOf(-1); var dy by mutableFloatStateOf(0f); var h = 1; val to get() = if (at < 0) -1 else (at + (dy / h).roundToInt()).coerceIn(0, items.lastIndex) }

@Composable
private fun QueueRow(q: QItem, k: Int, d: Drag) {
    val mine = d.at == k
    val haptic = LocalHapticFeedback.current
    val shift = if (d.at < 0 || mine) 0 else if (k in (d.at + 1)..d.to) -d.h else if (k in d.to until d.at) d.h else 0
    val y = if (Prefs.calm || d.at < 0) shift.toFloat() else androidx.compose.animation.core.animateFloatAsState(shift.toFloat(), tween(140), label = "move").value
    Row(Modifier.fillMaxWidth().zIndex(if (mine) 1f else 0f).graphicsLayer { translationY = if (mine) d.dy else y }.onSizeChanged { d.h = it.height }
        .clip(box(14.dp)).background(if (mine) C.surface else C.raised).press(depth = 0.98f) { val i = Player.queue.indexOf(q); if (i >= 0) Player.playIndex(i) }.defaultMinSize(minHeight = 58.dp), verticalAlignment = Alignment.CenterVertically) {
        Art(q.track.art("t120x120"), Modifier.size(44.dp), 10.dp)
        Column(Modifier.weight(1f).padding(horizontal = 12.dp)) { T(q.track.title, Type.row, C.ink, 1); T(q.track.artist, Type.small, C.muted, 1) }
        IconBtn(Icons.cross, "Убрать из очереди", tint = C.muted, size = 40.dp, glyph = 18.dp) { Player.remove(q) }
        Box(Modifier.size(40.dp, 48.dp).pointerInput(q) {
            detectVerticalDragGestures(onDragStart = { haptic.performHapticFeedback(HapticFeedbackType.LongPress); d.at = d.items.indexOf(q); d.dy = 0f }, onDragCancel = { d.at = -1; d.dy = 0f }, onDragEnd = {
                val from = Player.queue.indexOf(q); val to = Player.queue.indexOf(d.items.getOrNull(d.to))
                d.at = -1; d.dy = 0f
                if (from >= 0 && to >= 0) Player.move(from, to)
            }) { c, dy -> c.consume(); d.dy += dy }
        }, contentAlignment = Alignment.Center) { Glyph(Icons.drag, 22.dp, C.muted) }
    }
}

// ---------------------------------------------------------------- speed, reverb, pitch
private fun rateText(r: Float) = "%.2f".format(java.util.Locale.ROOT, r).trimEnd('0').trimEnd('.').replace('.', ',') + "×"
fun toneSheet() = Sheets.show {
    val t = Player.tone
    T("Как звучит трек", Type.big, C.ink, modifier = Modifier.padding(bottom = 12.dp))
    Wrap { for ((n, p) in Tones.presets) Chip(n, p == t, back = C.canvas) { Tones.set(p) } }
    Row(Modifier.fillMaxWidth().padding(top = 18.dp), Arrangement.SpaceBetween) { T("Скорость", Type.strong, C.ink); T(rateText(t.rate), Type.strong, C.muted) }
    Slider(t.rate, 0.5f, 2f, "Скорость", step = 0.01f) { Tones.set(Player.tone.copy(rate = it)) }
    Row(Modifier.fillMaxWidth().padding(top = 8.dp), Arrangement.SpaceBetween) { T("Реверб", Type.strong, C.ink); T("${(t.reverb * 100).roundToInt()} %", Type.strong, C.muted) }
    Slider(t.reverb, 0f, 1f, "Реверб", step = 0.01f) { Tones.set(Player.tone.copy(reverb = it)) }
    @Composable fun check(text: String, on: Boolean, set: (Boolean) -> Unit) = Row(Modifier.fillMaxWidth().press(depth = 0.98f) { set(!on) }.defaultMinSize(minHeight = 52.dp), verticalAlignment = Alignment.CenterVertically) { T(text, Type.strong, C.ink, modifier = Modifier.weight(1f)); Switch(on) }
    check("Менять тон вместе со скоростью", t.pitch) { Tones.set(Player.tone.copy(pitch = it)) }
    check("Запомнить для этого трека", Tones.remembered) { Tones.remember(it) }
}

// ---------------------------------------------------------------- together
fun togetherSheet() = Sheets.show {
    val ctx = LocalContext.current
    T("Слушать вместе", Type.big, C.ink, modifier = Modifier.padding(bottom = 8.dp))
    if (Together.tuned.isNotEmpty()) {
        T("Сейчас играет радио друга: ${Together.friend}. Чтобы создать комнату, сначала выключите его.", color = C.muted, modifier = Modifier.padding(bottom = 14.dp))
        Btn("Выключить радио", modifier = Modifier.fillMaxWidth()) { Together.untune() }
    } else if (Together.open) {
        T("Код комнаты. Отправьте его другу:", color = C.muted)
        T(Together.room, Type.page, C.ink, modifier = Modifier.padding(vertical = 10.dp).press { copy(ctx, Together.room, "Код скопирован") })
        T(if (Together.peers > 1) "Слушают: ${Together.peers}" else "Пока вы здесь одни", color = C.muted)
        T("Включайте, ставьте на паузу и перематывайте как обычно, у остальных будет то же самое.", color = C.muted, modifier = Modifier.padding(top = 4.dp, bottom = 14.dp))
        if (Together.ready) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                T("Дальше в комнате", Type.group, C.ink, modifier = Modifier.weight(1f))
                val s = Together.skip
                if (Together.skipId.isNotEmpty()) Chip("Пропустить трек" + if (s.need > 1) " · ${s.n} из ${s.need}" else "", s.mine, back = C.canvas) { Together.skipVote() }
            }
            val rows = Together.queue.sortedWith(compareByDescending<Together.Queued> { it.n }.thenBy { it.k })
            if (rows.isEmpty()) T("Пусто. Откройте меню у любого трека (три точки) и нажмите «В очередь комнаты».", Type.small, C.muted, modifier = Modifier.padding(vertical = 10.dp))
            for (r in rows) Row(Modifier.padding(vertical = 5.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                val t = Together.tracks[r.id]
                Art(t?.art("t120x120") ?: "", Modifier.size(44.dp), 10.dp)
                Column(Modifier.weight(1f)) { T(t?.title ?: "Загружаю…", Type.row, C.ink, 1); T(t?.artist ?: "", Type.small, C.muted, 1) }
                Chip("▲ ${r.n}", r.mine, back = C.canvas) { Together.vote(r) }
                IconBtn(Icons.cross, "Убрать из очереди", tint = C.muted, size = 40.dp, glyph = 18.dp) { Together.drop(r) }
            }
        }
        Row(Modifier.fillMaxWidth().padding(top = 14.dp), Arrangement.spacedBy(8.dp)) {
            Btn("Выйти", modifier = Modifier.weight(1f)) { Together.leave("Вы вышли из комнаты") }
            Btn("Отправить код", Kind.Signal, Modifier.weight(1f)) { shareText(ctx, "Слушаем вместе в SoundClaude. Код комнаты: ${Together.room}") }
        }
    } else {
        var code by remember { mutableStateOf("") }
        T("Вы с другом слышите один и тот же трек на одной секунде. У друга тоже должен быть SoundClaude, на компьютере или телефоне.", color = C.muted, modifier = Modifier.padding(bottom = 14.dp))
        Btn("Создать комнату", Kind.Signal, Modifier.fillMaxWidth()) { Together.create() }
        Row(Modifier.padding(top = 10.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            Field(code, "Код от друга", Modifier.weight(1f), onDone = { Together.join(code) }) { code = it.uppercase().filter(Char::isLetterOrDigit).take(8) }
            Btn("Войти", Kind.Ink) { Together.join(code) }
        }
        if (Together.status.isNotEmpty()) T(Together.status, color = C.muted, modifier = Modifier.padding(top = 10.dp))
    }
}

// ---------------------------------------------------------------- clip and recap
fun clipSheet(ctx: Context) {
    val t = Player.current?.track ?: return Say("Сначала включите трек")
    val l = Player.loop?.takeIf { it.b != null }; val len = Player.duration
    if (len < 3) return Say("Трек ещё не играет")
    val a = l?.a ?: Player.time.coerceIn(0.0, maxOf(0.0, len - 20)); val b = min(l?.b ?: (a + 20), min(a + Clip.MAX, len))
    var job: Job? = null
    Sheets.show(onClose = { job?.cancel() }) {
        var scene by remember { mutableStateOf<Clip.Scene?>(null) }
        var preview by remember { mutableStateOf<android.graphics.Bitmap?>(null) }
        var note by remember { mutableStateOf("") }
        var part by remember { mutableFloatStateOf(-1f) }
        var done by remember { mutableStateOf<android.net.Uri?>(null) }
        LaunchedEffect(Unit) {
            val s = Clip.scene(ctx, t, a, b)
            preview = android.graphics.Bitmap.createBitmap(Clip.W, Clip.H, android.graphics.Bitmap.Config.ARGB_8888).also { Clip.frame(android.graphics.Canvas(it), s, 0.35f) }
            scene = s
        }
        T("Клип для сторис", Type.big, C.ink)
        T("${fmtTime(a)} – ${fmtTime(b)}, ${(b - a).roundToInt()} с. Чтобы выбрать другой кусок, отметьте его кнопкой A–B или зажмите волну и проведите пальцем.", color = C.muted, modifier = Modifier.padding(top = 6.dp, bottom = 14.dp))
        Box(Modifier.align(Alignment.CenterHorizontally).height(300.dp).aspectRatio(9f / 16f).clip(box(18.dp)).background(Color(0xFF111318))) { preview?.let { Image(it.asImageBitmap(), "Кадр клипа", Modifier.fillMaxSize()) } }
        T(note.ifEmpty { if (part >= 0) "Готовлю видео: ${(part * 100).roundToInt()} %" else "Видео со звуком, как он играет сейчас: скорость, реверб и бас войдут в клип." }, Type.small, C.muted, modifier = Modifier.padding(vertical = 14.dp))
        val u = done
        if (u != null) Btn("Поделиться", Kind.Signal, Modifier.fillMaxWidth()) { Pictures.share(ctx, u, "video/mp4") }
        else Btn("Сделать клип", Kind.Signal, Modifier.fillMaxWidth(), enabled = scene != null && part < 0) {
            part = 0f; note = ""
            job = Player.main.launch {
                try { done = Clip.render(ctx, t, scene!!, a, b) { p -> Player.main.launch { if (part >= 0) part = p } }; note = "Готово. Видео лежит в галерее, в альбоме SoundClaude." }
                catch (e: CancellationException) { throw e }
                catch (e: Throwable) { android.util.Log.w("SoundClaude", "clip", e); note = "Не получилось сделать видео. ${if (codeOf(e) in setOf("network", "no_stream")) explain(codeOf(e)) else "Попробуйте другой кусок."}" }
                part = -1f
            }
        }
    }
}

private fun png(p: android.graphics.Bitmap): (java.io.OutputStream) -> Unit = { p.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }

fun yearSheet(ctx: Context) = Sheets.show {
    val year = Year.of(java.time.LocalDate.now())
    var pages by remember { mutableStateOf<List<android.graphics.Bitmap>?>(null) }
    var alone by remember { mutableStateOf(false) }          // the likes did not load
    LaunchedEffect(Unit) {
        val likes = try { Account.me?.let { Year.likes(it.id, year) } } catch (_: ScError) { null }
        alone = likes == null
        pages = Year.draw(ctx, Year.count(Stats.snapshot(), likes ?: emptyList(), year))
    }
    T("Итоги $year года", Type.big, C.ink, modifier = Modifier.padding(bottom = 12.dp))
    val p = pages
    if (p == null) { T("Собираю…", color = C.muted); Waiting() }
    else if (p.isEmpty()) T(if (alone) "Не удалось загрузить лайки. Проверьте интернет." else "Пока мало данных для итогов. Послушайте что-нибудь.", color = C.muted)
    else {
        if (alone) T("Лайки не загрузились, итоги собраны без них.", Type.small, C.muted, modifier = Modifier.padding(bottom = 8.dp))
        val at = rememberPagerState { p.size }
        HorizontalPager(at, Modifier.fillMaxWidth().height(440.dp), pageSpacing = 12.dp) { i ->
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Image(p[i].asImageBitmap(), "Итоги $year года, карточка ${i + 1} из ${p.size}", Modifier.fillMaxHeight().aspectRatio(9f / 16f).clip(box(20.dp))) }
        }
        T("${at.currentPage + 1} из ${p.size}", Type.small, C.muted, modifier = Modifier.align(Alignment.CenterHorizontally).padding(top = 10.dp))
        Row(Modifier.fillMaxWidth().padding(top = 14.dp), Arrangement.spacedBy(8.dp)) {
            Btn("Сохранить все", Kind.Ink, Modifier.weight(1f)) { act { p.forEachIndexed { i, b -> Pictures.save(ctx, "soundclaude-$year-${i + 1}.png", false, png(b)) }; "Сохранено в галерею, альбом SoundClaude" } }
            Btn("Поделиться", Kind.Signal, Modifier.weight(1f)) { act { val i = at.currentPage; Pictures.share(ctx, Pictures.save(ctx, "soundclaude-$year-${i + 1}.png", false, png(p[i])), "image/png"); null } }
        }
    }
}

fun recapSheet(ctx: Context) {
    val s = Stats.summary("month")
    if (s.total < 60) return Say("Пока мало данных для карточки. Послушайте что-нибудь.")
    Sheets.show {
        var pic by remember { mutableStateOf<android.graphics.Bitmap?>(null) }
        LaunchedEffect(Unit) { pic = Recap.draw(ctx, s) }
        Box(Modifier.align(Alignment.CenterHorizontally).widthIn(max = 340.dp).fillMaxWidth().aspectRatio(1080f / 1350f).clip(box(20.dp)).background(C.signal)) { pic?.let { Image(it.asImageBitmap(), "Ваши 30 дней в музыке", Modifier.fillMaxSize()) } }
        fun out(then: (android.net.Uri) -> String?) = act { pic?.let { p -> then(Pictures.save(ctx, "soundclaude-${java.time.LocalDate.now()}.png", false) { p.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }) } }
        Row(Modifier.fillMaxWidth().padding(top = 16.dp), Arrangement.spacedBy(8.dp)) {
            Btn("Сохранить", Kind.Ink, Modifier.weight(1f), enabled = pic != null) { out { "Сохранено в галерею, альбом SoundClaude" } }
            Btn("Поделиться", Kind.Signal, Modifier.weight(1f), enabled = pic != null) { out { Pictures.share(ctx, it, "image/png"); null } }
        }
    }
}
