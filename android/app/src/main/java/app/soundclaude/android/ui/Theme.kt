@file:OptIn(ExperimentalTextApi::class)

package app.soundclaude.android.ui

import android.graphics.Bitmap
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.soundclaude.android.R
import app.soundclaude.android.audio.Player
import app.soundclaude.android.core.Prefs
import app.soundclaude.android.core.art
import app.soundclaude.android.features.Pictures
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

/** The desktop's colour tokens (ui/styles.css, ui/themes.css). */
data class Palette(
    val canvas: Color, val surface: Color, val raised: Color, val ink: Color, val text: Color, val muted: Color, val line: Color,
    val signal: Color, val wave: Color, val onInk: Color, val glass: Color, val shade: Color, val dark: Boolean,
    /** 0: square corners, 1: as designed. */
    val round: Float = 1f,
    val title: Color = ink,
)

private fun c(v: Long) = Color(0xFF000000 or v)

object Themes {
    val light = Palette(c(0xE6E8EB), c(0xF4F5F7), c(0xFFFFFF), c(0x000000), c(0x24272C), c(0x697079), c(0xD2D6DB), c(0xFF5500), c(0xAEB4BD), Color.White, Color(0x8CFFFFFF), Color(0x33000000), false)
    val dark = Palette(c(0x1A1C20), c(0x22252A), c(0x2A2D33), c(0xF5F6F7), c(0xD9DCE0), c(0x8C939C), c(0x3A3E45), c(0xFF5500), c(0x555B64), c(0x1A1C20), Color(0x0FFFFFFF), Color(0x40FFFFFF), true)
    private val oled = Palette(Color.Black, c(0x0B0B0B), c(0x141414), c(0xF5F6F7), c(0xD9DCE0), c(0x878E97), c(0x262626), c(0xFF5500), c(0x3D3D3D), Color.Black, Color(0x12FFFFFF), Color(0x40FFFFFF), true)
    private val xmas = Palette(c(0x0E2A20), c(0x133226), c(0x1A3F30), c(0xFFF5E1), c(0xEBDFC3), c(0x9FBBA9), c(0x30594A), c(0xD9343F), c(0x557F69), c(0x0E2A20), Color(0x12FFF5E1), Color(0x45FFF5E1), true, title = c(0xEBC15C))
    private val sakura = Palette(c(0xF5E1E6), c(0xFBEFF2), c(0xFFFAFB), c(0x3D1832), c(0x532A42), c(0x8F607B), c(0xE9CAD4), c(0xD23F76), c(0xD8AFC0), c(0xFFF5F8), Color(0xA6FFFAFB), Color(0x333D1832), false, 1.3f)
    private val term = Palette(c(0x11151B), c(0x161C24), c(0x1C232D), c(0xE4EAF1), c(0xCBD3DC), c(0x7F8B9A), c(0x35404E), c(0xF0B45A), c(0x3F4C5C), c(0x11151B), c(0x1C232D), Color(0x38CBD3DC), true, 0f)
    var cover by mutableStateOf(fromCover(null))

    class Pick(val id: String, val name: String, val a: Color, val b: Color, val c: Color)
    val picks = listOf(
        Pick("system", "Как в системе", c(0xE6E8EB), c(0x2A2D33), c(0xFF5500)), Pick("light", "Светлая", c(0xE6E8EB), Color.White, c(0xFF5500)),
        Pick("dark", "Тёмная", c(0x1A1C20), c(0x2A2D33), c(0xFF5500)), Pick("oled", "OLED", Color.Black, c(0x141414), c(0xFF5500)),
        Pick("xmas", "Merry Christmas", c(0x0E2A20), c(0x1A3F30), c(0xD9343F)), Pick("sakura", "Сакура", c(0xF5E1E6), c(0xFFFAFB), c(0xD23F76)),
        Pick("cover", "По обложке", c(0x1C1420), c(0x33213B), c(0xC2418F)), Pick("term", "Терминал", c(0x11151B), c(0x2A3441), c(0xF0B45A)))

    fun of(id: String, systemDark: Boolean) = when (id) {
        "light" -> light; "dark" -> dark; "oled" -> oled; "xmas" -> xmas; "sakura" -> sakura; "term" -> term; "cover" -> cover
        else -> if (systemDark) dark else light
    }

    // ------------------------------------------------------------ colours out of the artwork (cover.js)
    private fun hsl(p: Int): FloatArray {
        val r = (p shr 16 and 255) / 255f; val g = (p shr 8 and 255) / 255f; val b = (p and 255) / 255f
        val mx = max(r, max(g, b)); val mn = min(r, min(g, b)); val d = mx - mn; val l = (mx + mn) / 2
        if (d == 0f) return floatArrayOf(0f, 0f, l)
        val h = if (mx == r) (g - b) / d + (if (g < b) 6 else 0) else if (mx == g) (b - r) / d + 2 else (r - g) / d + 4
        return floatArrayOf(h * 60, d / (1 - abs(2 * l - 1)), l)
    }
    private fun luma(x: Color): Double {
        fun f(v: Float) = if (v <= 0.03928) v / 12.92 else ((v + 0.055) / 1.055).pow(2.4)
        return 0.2126 * f(x.red) + 0.7152 * f(x.green) + 0.0722 * f(x.blue)
    }
    /** The strongest colour of the picture as hue and saturation, or null for a grey one. */
    private fun dominant(b: Bitmap): FloatArray? {
        val s = Bitmap.createScaledBitmap(b, 32, 32, true); val px = IntArray(1024); s.getPixels(px, 0, 32, 0, 0, 32, 32)
        val bins = Array(24) { FloatArray(4) }
        for (p in px) {
            val (h, sat, l) = hsl(p)
            if (sat < 0.22f || l < 0.12f || l > 0.9f) continue
            val w = sat * (1 - abs(2 * l - 1)); val bin = bins[(h / 15).toInt() % 24]; val a = h * PI / 180
            bin[0] += w; bin[1] += (cos(a) * w).toFloat(); bin[2] += (sin(a) * w).toFloat(); bin[3] += sat * w
        }
        val best = bins.maxBy { it[0] }
        if (best[0] < 1024 * 0.012) return null
        return floatArrayOf(((atan2(best[2], best[1]) * 180 / PI + 360) % 360).toFloat(), best[3] / best[0])
    }
    fun fromCover(b: Bitmap?): Palette {
        val found = b?.let(::dominant)
        val h = found?.get(0) ?: 215f
        val s = found?.let { it[1].coerceIn(0.55f, 0.9f) } ?: 0.08f
        fun at(sat: Float, l: Float) = Color.hsl(h, sat, l)
        // as light as it can be while white text on it stays readable
        var l = 0.6f
        while (luma(at(s, l)) > 0.26 && l > 0.25f) l -= 0.02f
        val t = if (found != null) 0.28f else 0.06f
        return Palette(at(t, 0.075f), at(t, 0.115f), at(t, 0.155f), c(0xF4F5F7), c(0xDADDE2), at(t * 0.6f, 0.66f), at(t, 0.23f), at(s, l), at(t, 0.35f), c(0x111318), Color(0x0FFFFFFF), Color(0x40FFFFFF), true)
    }
}

/** The colours in use. Reading one in a composable makes it follow the theme. */
object C {
    var p by mutableStateOf(Themes.light)
    /** Average colour of the playing track's artwork. */
    var ambient by mutableStateOf(c(0x9AA1AA))
    val canvas get() = p.canvas; val surface get() = p.surface; val raised get() = p.raised
    val ink get() = p.ink; val text get() = p.text; val muted get() = p.muted; val line get() = p.line
    val signal get() = p.signal; val wave get() = p.wave; val onInk get() = p.onInk; val glass get() = p.glass; val shade get() = p.shade
    fun r(d: Dp): Dp = d * p.round
    /** [tint] laid over [base], as the desktop's color-mix. */
    fun mix(tint: Color, base: Color, k: Float) = Color(base.red + (tint.red - base.red) * k, base.green + (tint.green - base.green) * k, base.blue + (tint.blue - base.blue) * k)
}

private fun variable(id: Int) = FontFamily(listOf(300, 400, 500, 600, 700, 800).map { Font(id, FontWeight(it), variationSettings = FontVariation.Settings(FontVariation.weight(it))) })
private val unbounded = variable(R.font.unbounded)
private val onest = variable(R.font.onest)
private val mono = variable(R.font.jetbrains_mono)
private val lobster = FontFamily(Font(R.font.lobster))

object Type {
    private val id get() = Prefs.theme
    private fun display(size: Int, w: Int = 600, line: Float = 1.15f): TextStyle = when (id) {
        "term" -> TextStyle(fontFamily = mono, fontWeight = FontWeight(w), fontSize = (size * 0.9f).sp, lineHeight = (size * line).sp)
        "xmas" -> TextStyle(fontFamily = lobster, fontSize = (size * 1.25f).sp, lineHeight = (size * 1.25f * line).sp)
        else -> TextStyle(fontFamily = unbounded, fontWeight = FontWeight(if (id == "sakura" && w > 600) 300 else w), fontSize = size.sp, lineHeight = (size * line).sp, letterSpacing = (-0.03).em)
    }
    private fun ui(size: Float, w: Int, line: Float = 1.35f) = TextStyle(fontFamily = if (id == "term") mono else onest, fontWeight = FontWeight(w), fontSize = size.sp, lineHeight = (size * line).sp)
    val page get() = display(30, 800, 1.1f)
    val big get() = display(22, 600)
    val section get() = display(17, 600, 1.2f)
    val group get() = display(15, 600, 1.2f)
    val huge get() = display(40, 800, 1f)
    val row get() = ui(15.5f, 600)
    val body get() = ui(15f, 400, 1.45f)
    val strong get() = ui(15f, 600)
    val small get() = ui(13.5f, 400)
    val tiny get() = ui(11.5f, 500, 1.2f)
    val chip get() = ui(13.5f, 500)
    val button get() = ui(15f, 600)
    fun lyric(now: Boolean) = display(if (now) 22 else 21, 600, 1.35f)
    fun size(s: TextUnit, base: TextStyle) = base.copy(fontSize = s)
}

@Composable
fun ScTheme(content: @Composable () -> Unit) {
    val pick = Prefs.theme
    C.p = Themes.of(pick, isSystemInDarkTheme())
    val t = Player.current?.track
    LaunchedEffect(t?.id, pick) {
        val b = t?.let { Pictures.load(it.art("t67x67")) }
        if (b != null) C.ambient = Color(Pictures.average(b))
        if (pick == "cover" && (b != null || t == null)) Themes.cover = Themes.fromCover(b)
    }
    // the layout is made for ordinary sizes: very large system text would cut the player's controls
    val d = LocalDensity.current
    CompositionLocalProvider(LocalDensity provides Density(d.density, d.fontScale.coerceAtMost(1.3f)), content = content)
}

fun Color.hex() = "#%06X".format(toArgb() and 0xFFFFFF)
val Int.d: Dp get() = this.dp
