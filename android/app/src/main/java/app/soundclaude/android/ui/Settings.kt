package app.soundclaude.android.ui

import android.Manifest
import android.content.Context
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.soundclaude.android.BuildConfig
import app.soundclaude.android.audio.Eq
import app.soundclaude.android.audio.Player
import app.soundclaude.android.core.Prefs
import app.soundclaude.android.core.ScError
import app.soundclaude.android.core.art
import app.soundclaude.android.features.Account
import app.soundclaude.android.features.Blocked
import app.soundclaude.android.features.Cache
import app.soundclaude.android.features.LastFm
import app.soundclaude.android.features.Say
import app.soundclaude.android.features.Update
import app.soundclaude.android.features.openOutside
import app.soundclaude.android.service.Overlay
import kotlinx.coroutines.launch
import kotlin.math.roundToInt
import androidx.compose.ui.graphics.Color

@Composable
private fun Group(head: String, content: @Composable ColumnScope.() -> Unit) =
    Column(Modifier.padding(horizontal = 12.dp, vertical = 6.dp).fillMaxWidth().clip(box(26.dp)).background(C.surface).padding(horizontal = 18.dp, vertical = 16.dp)) { T(head, Type.group, C.p.title, modifier = Modifier.padding(bottom = 6.dp)); content() }

@Composable
private fun Line(head: String, text: String, onClick: (() -> Unit)? = null, right: @Composable () -> Unit = {}) =
    Row(Modifier.fillMaxWidth().then(if (onClick != null) Modifier.press(depth = 0.985f, onClick = onClick) else Modifier).defaultMinSize(minHeight = 56.dp).padding(vertical = 9.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) { T(head, Type.strong, C.ink); if (text.isNotEmpty()) T(text, Type.small, C.muted) }
        right()
    }

@Composable
private fun Toggle(key: String, default: Boolean, head: String, text: String, set: (Boolean) -> Unit = {}) { val on = Prefs.on(key, default); Line(head, text, { Prefs.set(key, !on); set(!on) }) { Switch(on) } }

/** Asks for Android's permission to draw over other apps before switching something on. */
private fun needOverlay(ctx: Context, key: String, on: Boolean) {
    if (!on || Overlay.allowed(ctx)) return
    Prefs.set(key, false)
    confirm("Нужно разрешение Android", "Чтобы показывать плеер поверх других приложений, включите для SoundClaude «Показывать поверх других приложений». Потом вернитесь сюда и включите настройку ещё раз.", "Открыть настройки") { Overlay.ask(ctx) }
}

@Composable
fun SettingsPage() {
    val ctx = LocalContext.current
    val notify = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok -> if (!ok) Say("Без разрешения Android уведомления не появятся") }
    PageList {
        item("title") { BackRow(); PageTitle("Настройки") }
        item("account") {
            val me = Account.me
            Group("Аккаунт") {
                Row(Modifier.padding(vertical = 8.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
                    Art(me?.art() ?: "", Modifier.size(56.dp), round = true)
                    Column(Modifier.weight(1f)) { T(me?.username ?: "", Type.strong, C.ink, 1); T(me?.full_name?.ifBlank { null } ?: "SoundCloud", Type.small, C.muted, 1) }
                }
                Line("Войти на компьютере", "Откройте SoundClaude на компьютере и отсканируйте QR-код с экрана входа. Плейлисты, папки и статистика могут перейти вместе с вами.") { Btn("Сканировать", Kind.Ink) { Scan.open = true } }
                Wrap(Modifier.padding(top = 6.dp)) {
                    Btn("Профиль на SoundCloud") { openOutside(ctx, me?.permalink_url ?: "https://soundcloud.com") }
                    Btn("Выйти") { confirm("Выйти из аккаунта?", "На компьютере вход останется. Плейлисты, папки и офлайн-треки на телефоне не удалятся.", "Выйти") { Account.signedOut(""); Nav.reset() } }
                }
            }
        }
        item("music") {
            Group("Музыка") {
                Toggle("even", true, "Ровная громкость", "Тихие и громкие треки звучат одинаково, без скачков между ними.") { Player.setEven(it) }
                Line("Плавный переход", "Треки перетекают друг в друга. Без него следующий начинается сразу, без паузы.")
                Wrap { for ((v, n) in listOf(0 to "Нет", 3 to "3 с", 6 to "6 с", 12 to "12 с")) Chip(n, Prefs.crossfade == v, back = C.canvas) { Prefs["crossfade"] = "$v" } }
                Toggle("dj", false, "Диджейский переход", "Следующий трек подстраивается под темп и заходит в бит. Если темп не удалось определить или он слишком разный, переход будет обычным.")
                Toggle("smart", true, "Умное перемешивание", "Чаще ставит то, что вы дослушиваете, реже то, что пропускаете, и старается не ставить одного исполнителя подряд.")
                Toggle("autoplay", true, "Музыка не кончается", "Когда список доиграл, сами включаются похожие треки.")
                Toggle("duck", false, "Тише, когда говорят", "Голосовое сообщение приглушит музыку, а не поставит её на паузу. Звонок всегда ставит на паузу.")
                Toggle("tray", true, "Играть после закрытия", "Музыка продолжается, даже если смахнуть SoundClaude из списка недавних.")
                Toggle("comments", true, "Комментарии на волне", "В большом плеере видно, что и на какой секунде писали слушатели.")
            }
        }
        item("eq") { Equaliser() }
        item("mini") {
            Group("Поверх других приложений") {
                Toggle("startMini", false, "Мини-плеер при сворачивании", "Когда вы уходите в другое приложение, поверх него остаётся маленький плеер. Его можно двигать и закрыть.") { needOverlay(ctx, "startMini", it) }
                Toggle("overlay", false, "Показывать трек поверх игры", "При смене трека на три секунды появляются обложка и название, когда вы в другом приложении.") { needOverlay(ctx, "overlay", it) }
                Line("Виджет", "Долгое нажатие на пустом месте домашнего экрана → Виджеты → SoundClaude.")
            }
        }
        item("lastfm") { Group("Last.fm") { LastFmBody(ctx) } }
        item("links") {
            Group("Ссылки") {
                Toggle("clipLinks", true, "Карточка для скопированной ссылки", "Скопируйте ссылку на трек и откройте SoundClaude: он предложит включить её, поставить в очередь или лайкнуть. Пароли и другие личные копии не читаются.")
                Line("Поделиться в SoundClaude", "В любом приложении нажмите «Поделиться» у ссылки SoundCloud и выберите SoundClaude.")
            }
        }
        item("notices") {
            Group("Уведомления и скрытое") {
                Toggle("releases", true, "Новые треки подписок", "Уведомление, когда у исполнителя из ваших подписок выходит трек. Android проверяет примерно раз в полчаса.") { if (it && Build.VERSION.SDK_INT >= 33) notify.launch(Manifest.permission.POST_NOTIFICATIONS) }
                Line("Не показывать", if (Blocked.entries.isEmpty()) "Здесь появятся треки и исполнители, убранные через меню «Ещё»." else "Треки и исполнители, убранные из подборок и похожих через меню «Ещё».")
                for (e in Blocked.entries) Line(e.name, e.sub) { Btn("Вернуть") { Blocked.remove(e); Cache.drop("mixed") } }
            }
        }
        item("look") {
            Group("Интерфейс") {
                Line("Тема", "Бетон днём и вечером, чистый чёрный для OLED, одна из трёх тем со своим характером или цвет от обложки играющего трека.")
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Themes.picks.chunked(2).forEach { pair -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { pair.forEach { p ->
                        val on = Prefs.theme == p.id
                        Row(Modifier.weight(1f).press { Prefs["theme"] = p.id }.clip(box(16.dp)).background(C.canvas).border(2.dp, if (on) C.signal else Color.Transparent, box(16.dp)).padding(10.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                            Canvas(Modifier.size(36.dp, 28.dp)) {
                                drawRoundRect(p.a, cornerRadius = CornerRadius(7.dp.toPx())); drawRoundRect(p.b, Offset(5.dp.toPx(), 7.dp.toPx()), Size(size.width - 10.dp.toPx(), size.height - 7.dp.toPx()), CornerRadius(4.dp.toPx()))
                                drawRoundRect(p.c, Offset(9.dp.toPx(), 16.dp.toPx()), Size(12.dp.toPx(), 4.dp.toPx()), CornerRadius(2.dp.toPx()))
                            }
                            T(p.name, Type.chip, C.ink, 1)
                        }
                    } } }
                }
                Toggle("calm", false, "Сдержанные анимации", "Без движения букв, вспышек и переходов.")
                Toggle("intro", true, "Заставка при запуске", "Волна и логотип при открытии. Пропускается касанием.")
            }
        }
        item("update") {
            var asked by remember { mutableStateOf(false) }
            var checking by remember { mutableStateOf(false) }
            val u = Update.info
            Group("Обновления") {
                Line(if (u != null) "Вышла версия ${u.version}" else if (asked && Update.error.isEmpty()) "У вас последняя версия" else "SoundClaude ${BuildConfig.VERSION_NAME}",
                    if (Update.error.isNotEmpty()) "Не удалось проверить: ${Update.error}" else if (u != null) "SoundClaude скачает её, а Android попросит подтвердить установку." else "SoundClaude сам проверяет обновления при запуске.") {
                    Btn(Update.busy.ifEmpty { if (checking) "Проверяю…" else if (u != null) "Обновить" else "Проверить" }, if (u != null) Kind.Signal else Kind.Ink, enabled = !checking && Update.busy.isEmpty()) {
                        if (u != null) Update.install(ctx) else Player.main.launch { checking = true; Update.check(); checking = false; asked = true }
                    }
                }
            }
            T("SoundClaude ${BuildConfig.VERSION_NAME} · лицензия GPL-3.0. Музыка и данные — SoundCloud.", Type.small, C.muted, modifier = Modifier.padding(horizontal = 28.dp, vertical = 14.dp))
        }
    }
}

@Composable
private fun Equaliser() {
    var g by remember { mutableStateOf(Eq.values()) }
    fun set(v: List<Int>) { g = v; Eq.set(v) }
    fun text(v: Int) = if (v > 0) "+$v" else "$v"
    Group("Эквалайзер") {
        Wrap { for ((n, v) in Eq.presets) Chip(n, v == g, back = C.canvas) { set(v) } }
        Row(Modifier.fillMaxWidth().padding(top = 18.dp)) {
            Eq.names.forEachIndexed { i, n ->
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                    T(text(g[i]), Type.tiny, C.ink)
                    Band(g[i], "$n Гц, ${text(g[i])} дБ") { v -> if (g[i] != v) set(g.toMutableList().also { it[i] = v }) }
                    T(n, Type.tiny, C.muted, align = TextAlign.Center)
                }
            }
        }
    }
}
@Composable
private fun Band(v: Int, label: String, onChange: (Int) -> Unit) {
    val change by rememberUpdatedState(onChange)
    val line = C.line; val signal = C.signal; val ink = C.ink
    Canvas(Modifier.padding(vertical = 8.dp).size(44.dp, 150.dp).semantics { contentDescription = label }
        .pointerInput(Unit) { detectTapGestures { change((12 - it.y / size.height * 24).roundToInt().coerceIn(-12, 12)) } }
        .pointerInput(Unit) { detectVerticalDragGestures { c, _ -> c.consume(); change((12 - c.position.y / size.height * 24).roundToInt().coerceIn(-12, 12)) } }) {
        val w = 5.dp.toPx(); val r = 10.dp.toPx(); val x = size.width / 2; val mid = size.height / 2; val y = r + (12 - v) / 24f * (size.height - 2 * r)
        drawRoundRect(line, Offset(x - w / 2, 0f), Size(w, size.height), CornerRadius(w / 2))
        drawRect(signal, Offset(x - w / 2, minOf(y, mid)), Size(w, kotlin.math.abs(y - mid)))
        drawCircle(ink, r, Offset(x, y))
    }
}

@Composable
private fun LastFmBody(ctx: Context) {
    var key by remember { mutableStateOf("") }; var secret by remember { mutableStateOf("") }
    fun go(fn: suspend () -> Unit) = Player.main.launch { try { fn() } catch (e: ScError) { Say(LastFm.why(e.code)) } }
    val u = LastFm.user
    if (u != null) Line("Подключено: $u", "Прослушанное записывается в ваш профиль Last.fm.") { Btn("Отключить") { LastFm.off() } }
    else if (LastFm.waiting) Line("Разрешите доступ на странице Last.fm", "Нажмите там «Yes, allow access», потом вернитесь сюда.") { Btn("Я разрешил", Kind.Signal) { go { LastFm.finish(); Say("Last.fm подключён") } } }
    else Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        T("Нужны свои ключи Last.fm, это бесплатно: откройте страницу ключей, заполните название и скопируйте API key и Shared secret.", Type.small, C.muted)
        Field(key, "API key") { key = it }; Field(secret, "Shared secret", secret = true) { secret = it }
        Wrap {
            Btn("Подключить", Kind.Ink) { go { openOutside(ctx, LastFm.start(key, secret).toString()) } }
            Btn("Страница ключей") { openOutside(ctx, "https://www.last.fm/api/account/create") }
        }
    }
}
