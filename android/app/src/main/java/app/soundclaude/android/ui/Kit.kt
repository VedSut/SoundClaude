package app.soundclaude.android.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.scale
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import app.soundclaude.android.audio.Player
import app.soundclaude.android.core.Prefs
import app.soundclaude.android.features.Say
import coil3.compose.AsyncImage
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.max
import kotlin.math.roundToInt

val easeOut = CubicBezierEasing(0.16f, 1f, 0.3f, 1f)
fun box(r: Dp) = RoundedCornerShape(C.r(r))

// ---------------------------------------------------------------- text
@Composable
fun T(text: String, style: TextStyle = Type.body, color: Color = C.text, lines: Int = Int.MAX_VALUE, modifier: Modifier = Modifier, align: TextAlign = TextAlign.Unspecified) =
    BasicText(text, modifier, style.copy(color = color, textAlign = align), maxLines = lines, overflow = TextOverflow.Ellipsis)

/** A headline whose letters rise into place, the same move as the intro's word. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun Title(text: String, modifier: Modifier = Modifier, style: TextStyle = Type.page, color: Color = C.p.title, center: Boolean = false) {
    val rise = remember(text) { Animatable(if (Prefs.calm) 1f else 0f) }
    LaunchedEffect(text) { rise.animateTo(1f, tween(620, easing = LinearEasing)) }
    var i = 0
    FlowRow(modifier.semantics(mergeDescendants = true) { heading(); contentDescription = text }, horizontalArrangement = if (center) Arrangement.Center else Arrangement.Start) {
        for (w in text.split(" ").take(24)) Row(Modifier.clipToBounds()) {
            val first = i; i += w.length + 1
            // one text per word: letters laid out apart would lose kerning and joined scripts
            BasicText("$w ", Modifier.graphicsLayer {
                val k = ((rise.value * 620 - first.coerceAtMost(36) * 9) / 400f).coerceIn(0f, 1f)
                translationY = (1 - easeOut.transform(k)) * size.height * 1.1f
            }, style.copy(color = color), softWrap = w.length > 12)
        }
    }
}

@Composable
fun Section(text: String, modifier: Modifier = Modifier) = T(text, Type.section, C.ink, modifier = modifier.padding(start = 16.dp, end = 16.dp, top = 30.dp, bottom = 10.dp).semantics { heading() })

// ---------------------------------------------------------------- icons
class Icon(val strokes: List<String> = emptyList(), val fills: List<String> = emptyList())
private fun dot(x: Float, y: Float, r: Float) = "M${x - r},${y}a$r,$r 0 1,0 ${2 * r},0a$r,$r 0 1,0 ${-2 * r},0z"

/** The desktop's own icons, path for path. */
object Icons {
    private const val HEART = "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z"
    val feed = Icon(listOf("M4 12h3l2-6 4 12 2-6h5"))
    val heart = Icon(listOf(HEART)); val heartFull = Icon(listOf(HEART), listOf(HEART))
    val lists = Icon(listOf("M4 6h11M4 11h11M4 16h7", dot(17.5f, 16.5f, 2.5f), "M20 16.5V7l-2 .8"))
    val offline = Icon(listOf("M12 4v10m-4-4 4 4 4-4M5 19h14"))
    val search = Icon(listOf(dot(11f, 11f, 6.5f), "m16 16 4.5 4.5"))
    val dig = Icon(listOf(dot(12f, 12f, 8.5f), "m15.5 8.5-2 5-5 2 2-5z"))
    val stats = Icon(listOf("M5 19v-6M10 19V9M15 19v-8M20 19V5"))
    val settings = Icon(listOf("M5 7h8M17 7h2M5 17h2M11 17h8", dot(15f, 7f, 2f), dot(9f, 17f, 2f)))
    val more = Icon(fills = listOf(dot(5.5f, 12f, 1.6f), dot(12f, 12f, 1.6f), dot(18.5f, 12f, 1.6f)))
    val cross = Icon(listOf("m7 7 10 10M17 7 7 17"))
    val shuffle = Icon(listOf("M4 7h3.5c2 0 3.2 1 4.2 2.6l1.6 2.8c1 1.6 2.2 2.6 4.2 2.6H20", "M4 15h3.5c1 0 1.8-.3 2.4-.8M14.1 8.8c.6-.5 1.4-.8 2.4-.8H20", "m17.5 5 2.5 3-2.5 3M17.5 12l2.5 3-2.5 3"))
    val repeat = Icon(listOf("M5 11V9.5A2.5 2.5 0 0 1 7.5 7H19l-2.5-2.5M19 13v1.5a2.5 2.5 0 0 1-2.5 2.5H5l2.5 2.5"))
    val prev = Icon(listOf("M7 5v14"), listOf("M18 6 9.500 12 18 18Z"))
    val next = Icon(listOf("M17 5v14"), listOf("M6 6l8.5 6L6 18Z"))
    val play = Icon(fills = listOf("M8 5.5v13l10.500-6.500z"))
    val pause = Icon(fills = listOf("M7 5.5H10.6V18.5H7ZM13.4 5.5H17V18.5H13.4Z"))
    val down = Icon(listOf("m6 9 6 6 6-6")); val up = Icon(listOf("m6 14 6-6 6 6")); val back = Icon(listOf("m15 6-6 6 6 6"))
    val queue = Icon(listOf("M4 6h12M4 11h12M4 16h7"), listOf("m15 14 5 3-5 3Z"))
    val mini = Icon(listOf("M6 5h12a2.5 2.5 0 0 1 2.5 2.5v9a2.5 2.5 0 0 1-2.5 2.5H6a2.5 2.5 0 0 1-2.5-2.5v-9A2.5 2.5 0 0 1 6 5z"), listOf("M12.7 11.5h4.600a1.200 1.200 0 0 1 1.200 1.200v2.600a1.200 1.200 0 0 1-1.200 1.200h-4.600a1.200 1.200 0 0 1-1.200-1.200v-2.600a1.200 1.200 0 0 1 1.200-1.200z"))
    val expand = Icon(listOf("M14 5h5v5M19 5l-7 7M10 19H5v-5"))
    val bass = Icon(listOf("M8 3h8a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3z", dot(12f, 14.5f, 3.6f)), listOf(dot(12f, 7.3f, 1.3f)))
    val people = Icon(listOf(dot(9f, 8.5f, 3.2f), "M3.5 19c.6-3 2.8-4.6 5.500-4.600s4.900 1.600 5.500 4.600", "M15.5 5.600a3.200 3.200 0 0 1 0 5.800M17.300 14.700c1.800.6 2.900 2 3.300 4.300"))
    val moon = Icon(listOf("M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.500 9.500Z"))
    val plus = Icon(listOf("M12 6v12M6 12h12"))
    val check = Icon(listOf("m6 12.500 4 4 8-9"))
    val phone = Icon(listOf("M8.5 3h7A1.500 1.500 0 0 1 17 4.500v15a1.500 1.500 0 0 1-1.500 1.500h-7A1.500 1.500 0 0 1 7 19.500v-15A1.500 1.500 0 0 1 8.500 3zM11 18h2"))
    val radio = Icon(listOf(dot(12f, 12f, 2f), "M8 16a5.6 5.6 0 0 1 0-8M16 8a5.6 5.6 0 0 1 0 8M5 19a9.9 9.9 0 0 1 0-14M19 5a9.9 9.9 0 0 1 0 14"))
    val computer = Icon(listOf("M5 5h14a1.500 1.500 0 0 1 1.500 1.500v8A1.500 1.500 0 0 1 19 16H5a1.500 1.500 0 0 1-1.500-1.500v-8A1.500 1.500 0 0 1 5 5zM9 20h6M12 16v4"))
    val mail = Icon(listOf("M5 6h14a1.500 1.500 0 0 1 1.500 1.500v9A1.500 1.500 0 0 1 19 18H5a1.500 1.500 0 0 1-1.500-1.500v-9A1.500 1.500 0 0 1 5 6zM4 7.500l8 6 8-6"))
    val text = Icon(listOf("M5 6h14M5 10.500h14M5 15h9M5 19.500h6"))
    val ring = Icon(listOf(dot(12f, 12f, 3.500f), "M12 3v2.500M12 18.500V21M3 12h2.500M18.500 12H21M5.600 5.600l1.800 1.800M16.600 16.600l1.800 1.800M5.600 18.400l1.800-1.800M16.600 7.400l1.800-1.800"))
    val clip = Icon(listOf("M6 4h12a1.500 1.500 0 0 1 1.500 1.500v13A1.500 1.500 0 0 1 18 20H6a1.500 1.500 0 0 1-1.500-1.500v-13A1.500 1.500 0 0 1 6 4z"), listOf("M10 8.500v7l5.500-3.500z"))
    val drag = Icon(listOf("M6 9h12M6 15h12"))
    val verified = Icon(fills = listOf("M12 2.5 14.6 4.4l3.2-.1 1 3 2.6 1.9-1 3 1 3-2.6 1.9-1 3-3.2-.1L12 21.5l-2.6-1.9-3.2.1-1-3-2.6-1.9 1-3-1-3 2.6-1.9 1-3 3.2.1z"))
    val react = listOf(
        Icon(listOf("M12 21c-4 0-6.5-2.6-6.5-6 0-4.3 4-6 4.6-11 2.7 1.6 4 3.8 4.1 6.2.9-.5 1.5-1.4 1.8-2.4 1.6 1.8 2.5 4.3 2.5 7 0 3.6-2.500 6.200-6.500 6.200z")), heart,
        Icon(listOf("M13.5 2.5 5 13.5h6l-.5 8L19 10.5h-6z")),
        Icon(listOf(dot(12f, 12f, 9f), "M7.5 13.5c.8 2.4 2.5 3.6 4.5 3.6s3.700-1.200 4.500-3.600z", "M9 9h.01M15 9h.01")),
        Icon(listOf(dot(12f, 12f, 9f), "M8 16.5c1-1.700 2.400-2.500 4-2.500s3 .8 4 2.500", "M9 9h.01M15 9h.01")))
}

@Composable
fun Glyph(icon: Icon, size: Dp = 22.dp, color: Color = C.text, modifier: Modifier = Modifier, width: Float = 1.8f) {
    val strokes = remember(icon) { icon.strokes.map { PathParser().parsePathString(it).toPath() } }
    val fills = remember(icon) { icon.fills.map { PathParser().parsePathString(it).toPath() } }
    Canvas(modifier.size(size)) {
        scale(this.size.width / 24f, pivot = Offset.Zero) {
            fills.forEach { drawPath(it, color) }
            strokes.forEach { drawPath(it, color, style = Stroke(width, cap = StrokeCap.Round, join = StrokeJoin.Round)) }
        }
    }
}

// ---------------------------------------------------------------- touch
/** Presses in under the finger, springs back; never waits before acting. */
@Composable
fun Modifier.press(label: String? = null, enabled: Boolean = true, depth: Float = 0.94f, onLong: (() -> Unit)? = null, onClick: () -> Unit): Modifier {
    val src = remember { MutableInteractionSource() }
    val down by src.collectIsPressedAsState()
    val k by animateFloatAsState(if (down && !Prefs.calm) depth else 1f, spring(dampingRatio = 0.5f, stiffness = 900f), label = "press")
    val haptic = LocalHapticFeedback.current
    return this.graphicsLayer { scaleX = k; scaleY = k }
        .then(if (label != null) Modifier.semantics { contentDescription = label } else Modifier)
        .then(if (onLong == null) Modifier.clickable(src, null, enabled, role = Role.Button, onClick = onClick)
        else Modifier.combinedClickable(src, null, enabled, role = Role.Button, onLongClick = { haptic.performHapticFeedback(HapticFeedbackType.LongPress); onLong() }, onClick = onClick))
}

@Composable
fun IconBtn(icon: Icon, label: String, modifier: Modifier = Modifier, tint: Color = C.text, size: Dp = 44.dp, glyph: Dp = 22.dp, onLong: (() -> Unit)? = null, onClick: () -> Unit) =
    Box(modifier.size(size).press(label, depth = 0.85f, onLong = onLong, onClick = onClick), contentAlignment = Alignment.Center) { Glyph(icon, glyph, tint) }

enum class Kind { Signal, Ink, Ghost }
@Composable
fun Btn(text: String, kind: Kind = Kind.Ghost, modifier: Modifier = Modifier, icon: Icon? = null, enabled: Boolean = true, onClick: () -> Unit) {
    val back = when (kind) { Kind.Signal -> C.signal; Kind.Ink -> C.ink; Kind.Ghost -> C.glass.let { if (it.alpha < 0.3f) it else C.surface } }
    val front = when (kind) { Kind.Signal -> Color.White; Kind.Ink -> C.onInk; Kind.Ghost -> C.ink }
    Row(modifier.graphicsLayer { alpha = if (enabled) 1f else 0.45f }.press(enabled = enabled, onClick = onClick).clip(box(24.dp)).background(back).defaultMinSize(minHeight = 46.dp).padding(horizontal = 20.dp, vertical = 8.dp),
        Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
        if (icon != null) Glyph(icon, 18.dp, front, width = 2f)
        T(text, Type.button, front, 2, align = TextAlign.Center)
    }
}

@Composable
fun Chip(text: String, on: Boolean = false, modifier: Modifier = Modifier, back: Color = C.surface, onLong: (() -> Unit)? = null, onClick: () -> Unit) {
    val b by animateColorAsState(if (on) C.ink else back, tween(160), label = "chip")
    Box(modifier.press(onLong = onLong, onClick = onClick).clip(box(20.dp)).background(b).defaultMinSize(minHeight = 38.dp).padding(horizontal = 15.dp), contentAlignment = Alignment.Center) {
        T(text, Type.chip, if (on) C.onInk else C.text, 1)
    }
}

@Composable
fun Chips(modifier: Modifier = Modifier, content: @Composable RowScope.() -> Unit) =
    Row(modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), Arrangement.spacedBy(7.dp), content = content)

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun Wrap(modifier: Modifier = Modifier, content: @Composable () -> Unit) = FlowRow(modifier, Arrangement.spacedBy(7.dp), Arrangement.spacedBy(7.dp)) { content() }

@Composable
fun Link(text: String, color: Color = C.muted, modifier: Modifier = Modifier, onClick: () -> Unit) =
    Box(modifier.press(onClick = onClick).defaultMinSize(minHeight = 44.dp).padding(vertical = 4.dp), contentAlignment = Alignment.CenterStart) { T(text, Type.strong, color) }

@Composable
fun Switch(on: Boolean, modifier: Modifier = Modifier) {
    val x by animateDpAsState(if (on) 20.dp else 0.dp, spring(0.55f, 500f), label = "switch")
    val b by animateColorAsState(if (on) C.signal else C.line, tween(200), label = "switch")
    Box(modifier.size(48.dp, 28.dp).clip(box(14.dp)).background(b).padding(3.dp)) { Box(Modifier.offset(x = x).size(22.dp).clip(if (C.p.round == 0f) box(1.dp) else CircleShape).background(Color.White)) }
}

@Composable
fun Slider(value: Float, from: Float, to: Float, label: String, modifier: Modifier = Modifier, step: Float = 0f, onChange: (Float) -> Unit) {
    var w by remember { mutableIntStateOf(1) }
    val change by rememberUpdatedState(onChange)
    fun at(x: Float): Float { val v = from + (x / w).coerceIn(0f, 1f) * (to - from); return if (step > 0) (v / step).roundToInt() * step else v }
    val ink = C.ink; val line = C.line; val signal = C.signal
    Canvas(modifier.fillMaxWidth().height(36.dp).onSizeChanged { w = max(1, it.width) }.semantics { contentDescription = label }
        .pointerInput(Unit) { detectTapGestures { change(at(it.x)) } }
        .pointerInput(Unit) { detectHorizontalDragGestures { ch, _ -> ch.consume(); change(at(ch.position.x)) } }) {
        val k = ((value - from) / (to - from)).coerceIn(0f, 1f); val r = 9.dp.toPx(); val x = r + k * (size.width - 2 * r); val h = 4.dp.toPx(); val y = size.height / 2
        drawRoundRect(line, Offset(0f, y - h / 2), Size(size.width, h), CornerRadius(h / 2))
        drawRoundRect(signal, Offset(0f, y - h / 2), Size(x, h), CornerRadius(h / 2))
        drawCircle(ink, r, Offset(x, y))
    }
}

@Composable
fun Field(value: String, hint: String, modifier: Modifier = Modifier, secret: Boolean = false, focus: Boolean = false, action: ImeAction = ImeAction.Done, icon: Icon? = null, onDone: () -> Unit = {}, onChange: (String) -> Unit) {
    val f = remember { FocusRequester() }
    if (focus) LaunchedEffect(Unit) { delay(250); runCatching { f.requestFocus() } }
    Row(modifier.fillMaxWidth().clip(box(24.dp)).background(C.surface).border(1.dp, C.line, box(24.dp)).defaultMinSize(minHeight = 48.dp).padding(start = 18.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        if (icon != null) Glyph(icon, 18.dp, C.muted)
        Box(Modifier.weight(1f)) {
            if (value.isEmpty()) T(hint, Type.body, C.muted, 1)
            BasicTextField(value, onChange, Modifier.fillMaxWidth().focusRequester(f).semantics { contentDescription = hint }, textStyle = Type.body.copy(color = C.ink), singleLine = true, cursorBrush = SolidColor(C.signal),
                visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None,
                keyboardOptions = KeyboardOptions(autoCorrectEnabled = !secret, imeAction = action), keyboardActions = KeyboardActions(onAny = { onDone() }))
        }
        if (value.isNotEmpty()) IconBtn(Icons.cross, "Очистить", tint = C.muted, size = 40.dp, glyph = 18.dp) { onChange("") } else Spacer(Modifier.width(8.dp))
    }
}

// ---------------------------------------------------------------- pictures
@Composable
fun Art(url: String, modifier: Modifier, radius: Dp = 8.dp, round: Boolean = false) {
    val shape = if (round && C.p.round > 0) CircleShape else box(radius)
    Box(modifier.clip(shape).background(C.line)) { if (url.isNotEmpty()) AsyncImage(url, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
}

/** Play or pause; breathes while the sound is on its way. */
@Composable
fun PlayBtn(size: Dp = 56.dp, playing: Boolean = Player.playing, loading: Boolean = Player.loading, onClick: () -> Unit = { Player.toggle() }) {
    val breathe = if (loading) rememberInfiniteTransition(label = "wait").animateFloat(1f, 0.45f, infiniteRepeatable(tween(500), RepeatMode.Reverse), label = "wait").value else 1f
    Box(Modifier.size(size).press(if (playing) "Пауза" else "Слушать", depth = 0.88f, onClick = onClick).clip(if (C.p.round == 0f) box(1.dp) else CircleShape).background(C.signal), contentAlignment = Alignment.Center) {
        Glyph(if (playing) Icons.pause else Icons.play, size * 0.44f, if (C.p.round == 0f) C.onInk else Color.Black, Modifier.graphicsLayer { alpha = breathe })
    }
}

/** Three little bars on the cover of the row that plays. */
@Composable
fun Eq(modifier: Modifier = Modifier) {
    val still = !Player.playing || Prefs.calm
    val t = rememberInfiniteTransition(label = "eq")
    val a = listOf(900, 700, 1100).map { ms -> if (still) 0.45f else t.animateFloat(0.25f, 1f, infiniteRepeatable(tween(ms / 2), RepeatMode.Reverse), label = "eq").value }
    Canvas(modifier.size(18.dp, 20.dp)) { val w = 3.dp.toPx(); a.forEachIndexed { i, k -> val h = size.height * k; drawRoundRect(Color.White, Offset(i * 6.dp.toPx(), size.height - h), Size(w, h), CornerRadius(w / 2)) } }
}

@Composable
fun Waiting(modifier: Modifier = Modifier) {
    val t = rememberInfiniteTransition(label = "wait")
    Row(modifier.fillMaxWidth().padding(40.dp), Arrangement.spacedBy(5.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
        for (ms in listOf(420, 350, 510, 380, 460)) {
            val k by t.animateFloat(0.25f, 1f, infiniteRepeatable(tween(ms), RepeatMode.Reverse), label = "wait")
            Box(Modifier.size(6.dp, 40.dp).graphicsLayer { scaleY = if (Prefs.calm) 0.6f else k }.clip(box(3.dp)).background(C.signal))
        }
    }
}

@Composable
fun Empty(head: String, text: String, action: String? = null, onClick: () -> Unit = {}) = Column(Modifier.padding(horizontal = 16.dp, vertical = 36.dp), Arrangement.spacedBy(8.dp)) {
    T(head, Type.big, C.ink); T(text, color = C.muted)
    if (action != null) { Spacer(Modifier.height(6.dp)); Btn(action, Kind.Ink, onClick = onClick) }
}

// ---------------------------------------------------------------- sheets and dialogs
/** Everything that comes up from the bottom: menus, questions, panels. */
object Sheets {
    class Sheet(val content: @Composable ColumnScope.() -> Unit) { var open by mutableStateOf(false); var onClose: () -> Unit = {} }
    val stack = mutableStateListOf<Sheet>()
    fun show(onClose: () -> Unit = {}, content: @Composable ColumnScope.() -> Unit): Sheet = Sheet(content).also { it.onClose = onClose; stack.add(it) }
    fun close(s: Sheet? = stack.lastOrNull { it.open }) { s ?: return; if (s.open) { s.open = false; s.onClose() } }
    fun closeAll() = stack.toList().forEach(::close)
}

@Composable
fun SheetHost() {
    for (s in Sheets.stack.toList()) {
        LaunchedEffect(s) { s.open = true }
        LaunchedEffect(s.open) { if (!s.open) { delay(if (s.onClose === noop) 0 else 260); if (!s.open) Sheets.stack.remove(s) } }
        BackHandler(s.open) { Sheets.close(s) }
        val calm = Prefs.calm
        AnimatedVisibility(s.open, enter = fadeIn(tween(160)), exit = fadeOut(tween(180))) {
            Box(Modifier.fillMaxSize().background(Color(0x80000000)).clickable(remember { MutableInteractionSource() }, null) { Sheets.close(s) })
        }
        Box(Modifier.fillMaxSize().statusBarsPadding().imePadding(), contentAlignment = Alignment.BottomCenter) {
            AnimatedVisibility(s.open, enter = if (calm) fadeIn() else slideInVertically(spring(0.86f, Spring.StiffnessMediumLow)) { it }, exit = if (calm) fadeOut() else slideOutVertically(tween(200)) { it }) {
                var pull by remember { mutableStateOf(0f) }
                Column(Modifier.offset { IntOffset(0, pull.roundToInt()) }.widthIn(max = 560.dp).fillMaxWidth().padding(horizontal = 8.dp).navigationBarsPadding().padding(bottom = 8.dp)
                    .clip(box(28.dp)).background(C.raised).clickable(remember { MutableInteractionSource() }, null) {}) {
                    // the handle: pull down to close
                    Box(Modifier.fillMaxWidth().height(26.dp).pointerInput(Unit) {
                        detectVerticalDragGestures(onDragEnd = { if (pull > 90.dp.toPx()) Sheets.close(s) else pull = 0f }, onDragCancel = { pull = 0f }) { ch, d -> ch.consume(); pull = max(0f, pull + d) }
                    }, contentAlignment = Alignment.Center) { Box(Modifier.size(40.dp, 4.dp).clip(box(2.dp)).background(C.line)) }
                    Column(Modifier.heightIn(max = 640.dp).verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, bottom = 18.dp)) { s.content(this) }
                }
            }
        }
    }
}
private val noop: () -> Unit = {}

class Item(val label: String, val checked: Boolean = false, val sep: Boolean = false, val run: () -> Unit)

fun menu(title: String, items: List<Item>) {
    lateinit var s: Sheets.Sheet
    s = Sheets.show {
        T(title, Type.group, C.ink, 2, Modifier.padding(bottom = 8.dp))
        for (i in items) {
            if (i.sep) Box(Modifier.padding(vertical = 5.dp).fillMaxWidth().height(1.dp).background(C.line))
            Row(Modifier.fillMaxWidth().press(depth = 0.98f) { Sheets.close(s); i.run() }.defaultMinSize(minHeight = 48.dp), verticalAlignment = Alignment.CenterVertically) {
                T(i.label, Type.strong, if (i.checked) C.signal else C.text, modifier = Modifier.weight(1f))
                if (i.checked) Glyph(Icons.check, 20.dp, C.signal)
            }
        }
    }
}

fun confirm(head: String, text: String, ok: String, danger: Boolean = false, run: () -> Unit) {
    lateinit var s: Sheets.Sheet
    s = Sheets.show {
        T(head, Type.big, C.ink); T(text, color = C.muted, modifier = Modifier.padding(top = 8.dp, bottom = 18.dp))
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
            Btn("Отмена", modifier = Modifier.weight(1f)) { Sheets.close(s) }
            Btn(ok, if (danger) Kind.Ink else Kind.Signal, Modifier.weight(1f)) { Sheets.close(s); run() }
        }
    }
}

fun askText(head: String, value: String, hint: String, ok: String, note: String = "", run: (String) -> Unit) {
    lateinit var s: Sheets.Sheet
    s = Sheets.show {
        var v by remember { mutableStateOf(value) }
        fun done() { val x = v.trim(); if (x.isNotEmpty()) { Sheets.close(s); if (x != value) run(x) } }
        T(head, Type.big, C.ink)
        if (note.isNotEmpty()) T(note, color = C.muted, modifier = Modifier.padding(top = 6.dp))
        Field(v, hint, Modifier.padding(vertical = 16.dp), focus = true, onDone = ::done) { v = it.take(100) }
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
            Btn("Отмена", modifier = Modifier.weight(1f)) { Sheets.close(s) }
            Btn(ok, Kind.Signal, Modifier.weight(1f), enabled = v.isNotBlank(), onClick = ::done)
        }
    }
}

@Composable
fun Toast(modifier: Modifier) {
    var on by remember { mutableStateOf(false) }
    LaunchedEffect(Say.count) { if (Say.count > 0) { on = true; delay(3200); on = false } }
    AnimatedVisibility(on, modifier, enter = fadeIn(tween(140)) + slideInVertically { it / 2 }, exit = fadeOut(tween(200))) {
        Box(Modifier.padding(horizontal = 24.dp).clip(box(22.dp)).background(C.ink).padding(horizontal = 18.dp, vertical = 12.dp)) { T(Say.text, Type.chip, C.onInk, 4, align = TextAlign.Center) }
    }
}

/** A card that can be thrown left or right. */
@Composable
fun Throwable(key: Any?, onThrow: (Boolean) -> Unit, content: @Composable () -> Unit) {
    val x = remember(key) { Animatable(0f) }
    val go by rememberUpdatedState(onThrow)
    val haptic = LocalHapticFeedback.current
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    Box(Modifier.graphicsLayer { translationX = x.value; rotationZ = x.value / 45 }.pointerInput(key) {
        val far = 100.dp.toPx()
        detectHorizontalDragGestures(onDragCancel = { scope.launch { x.animateTo(0f, spring(0.6f)) } }, onDragEnd = {
            val v = x.value
            scope.launch {
                if (kotlin.math.abs(v) < far) x.animateTo(0f, spring(0.6f))
                else { haptic.performHapticFeedback(HapticFeedbackType.Confirm); x.animateTo(if (v > 0) size.width * 1.3f else -size.width * 1.3f, tween(150)); go(v > 0) }
            }
        }) { ch, d -> ch.consume(); scope.launch { x.snapTo(x.value + d) } }
    }) { content() }
}

@Composable
fun Square(modifier: Modifier = Modifier, content: @Composable () -> Unit) = Box(modifier.aspectRatio(1f)) { content() }
