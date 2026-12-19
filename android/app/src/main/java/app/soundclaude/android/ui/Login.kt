package app.soundclaude.android.ui

import android.Manifest
import android.annotation.SuppressLint
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import app.soundclaude.android.audio.Player
import app.soundclaude.android.core.Api
import app.soundclaude.android.core.Prefs
import app.soundclaude.android.core.ScError
import app.soundclaude.android.core.explain
import app.soundclaude.android.features.Account
import app.soundclaude.android.features.PairQr
import app.soundclaude.android.features.Pairing
import app.soundclaude.android.features.Radio
import app.soundclaude.android.features.Remote
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.NotFoundException
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.common.HybridBinarizer
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.concurrent.Executors

/** The QR screen, above everything else. */
object Scan {
    var open by mutableStateOf(false)
    /** Opened to become the computer's remote, not to sign in. */
    var remote by mutableStateOf(false)
    /** Opened to read a friend's profile link. */
    var match by mutableStateOf(false)
    /** Opened to read a friend's radio code. */
    var radio by mutableStateOf(false)
}

private val welcome = signature(64)

@Composable
fun LoginPage() {
    var mail by remember { mutableStateOf(false) }
    var help by remember { mutableStateOf(false) }
    var code by remember { mutableStateOf(false) }
    var token by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val sweep = remember { Animatable(0f) }
    // the wave plays through once, then the app opens
    LaunchedEffect(Unit) { if (!Prefs.calm) { delay(500); sweep.animateTo(0.36f, tween(1400, easing = easeOut)) } else sweep.snapTo(0.36f) }

    Column(Modifier.fillMaxSize().background(C.canvas).statusBarsPadding().navigationBarsPadding().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Column(Modifier.widthIn(max = 480.dp)) {
            Gap(28)
            Wave(welcome, Modifier.fillMaxWidth().height(150.dp).onGloballyPositioned { Intro.target = it.boundsInRoot() }, 3f, 2.4f, base = C.ink, rev = sweep.value) { sweep.value }
            Gap(26)
            Title("Весь SoundCloud в вашем телефоне")
            if (Account.notice.isNotEmpty()) T(Account.notice, Type.strong, C.signal, modifier = Modifier.padding(top = 12.dp))
            Gap(22)
            Way(Icons.computer, "Войти через компьютер", "Подходит для Google, Apple и почты. Нужен SoundClaude на компьютере, где вы уже вошли.", true) { Scan.open = true }
            Gap(10)
            Way(Icons.mail, "Войти по почте", "Почта и пароль SoundCloud, на его же странице.", false) { mail = true }
            Link(if (help) "Скрыть подсказку" else "Аккаунт создан через Google или Apple?") { help = !help }
            if (help) Column(Modifier.clip(box(22.dp)).background(C.surface).padding(18.dp), Arrangement.spacedBy(10.dp)) {
                T("Google не пускает во встроенные окна приложений, поэтому кнопка «Continue with Google» на телефоне не сработает. Есть два пути:", color = C.text)
                T("1. Войти через компьютер по QR-коду. Пароль не нужен.", color = C.ink)
                T("2. Задать пароль: нажмите «Войти по почте», введите почту от Google-аккаунта и на шаге с паролем выберите «Forgot your password?». SoundCloud пришлёт письмо, в нём задаётся пароль. С ним можно входить и на телефоне, а вход через Google продолжит работать.", color = C.ink)
            }
            Link("У меня есть код сессии") { code = !code }
            if (code) Column(Modifier.padding(bottom = 10.dp), Arrangement.spacedBy(10.dp)) {
                T("Это значение cookie oauth_token с сайта soundcloud.com, где вы уже вошли. Никому его не показывайте: с ним можно войти в ваш аккаунт.", Type.small, C.muted)
                fun go() { if (token.isBlank() || busy) return; busy = true; signIn(token) { busy = false } }
                Field(token, "Код сессии", secret = true, onDone = ::go) { token = it }
                Btn(if (busy) "Проверяю…" else "Войти", Kind.Ink, Modifier.fillMaxWidth(), enabled = token.isNotBlank() && !busy, onClick = ::go)
            }
            Gap(24)
        }
    }
    if (mail) MailLogin { mail = false }
}

@Composable
private fun Way(icon: Icon, head: String, text: String, main: Boolean, onClick: () -> Unit) =
    Row(Modifier.fillMaxWidth().press(depth = 0.97f, onClick = onClick).clip(box(26.dp)).background(if (main) C.signal else C.raised).defaultMinSize(minHeight = 84.dp).padding(horizontal = 20.dp, vertical = 14.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
        // black on the orange: white small print there is too pale to read
        val ink = if (main) Color.Black else C.ink
        Glyph(icon, 30.dp, ink)
        Column(Modifier.weight(1f)) { T(head, Type.section, ink); T(text, Type.small, if (main) Color.Black else C.muted, modifier = Modifier.padding(top = 3.dp)) }
    }

/** Checks a session and opens the app with it. */
private fun signIn(token: String, done: (String?) -> Unit) = Player.main.launch {
    try { val u = Api.login(token); Account.signedIn(u); Nav.reset(); done(null) }
    catch (e: ScError) { Account.notice = explain(e.code); done(e.code) }
}

// ---------------------------------------------------------------- e-mail: SoundCloud's own page
@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun MailLogin(close: () -> Unit) {
    var web by remember { mutableStateOf<WebView?>(null) }
    var note by remember { mutableStateOf("") }
    fun shut() { CookieManager.getInstance().removeAllCookies(null); close() }
    BackHandler { if (web?.canGoBack() == true) web?.goBack() else shut() }
    LaunchedEffect(Unit) {
        val tried = HashSet<String>()
        while (true) {
            delay(900)
            // the phone gets the mobile site: its cookie may sit on m.soundcloud.com only
            val t = listOf("https://soundcloud.com", "https://m.soundcloud.com").firstNotNullOfOrNull { u ->
                CookieManager.getInstance().getCookie(u)?.split(";")?.map { it.trim() }?.firstOrNull { it.startsWith("oauth_token=") }?.substringAfter("=")?.takeIf { it.isNotBlank() }
            } ?: continue
            if (!tried.add(t)) continue
            note = "Вхожу…"
            signIn(t) { bad -> if (bad == null) shut() else note = explain(bad) }
        }
    }
    Column(Modifier.fillMaxSize().background(C.canvas).statusBarsPadding().navigationBarsPadding().imePadding()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconBtn(Icons.cross, "Закрыть", tint = C.ink) { shut() }
            Column(Modifier.weight(1f)) { T("Вход на soundcloud.com", Type.strong, C.ink, 1); T(note.ifEmpty { "Это страница SoundCloud. Пароль приложение не видит и не хранит." }, Type.small, C.muted, 2) }
        }
        AndroidView({ ctx ->
            WebView(ctx).apply {
                settings.javaScriptEnabled = true; settings.domStorageEnabled = true
                // "Continue with Google/Apple/Facebook" opens a popup; without multi-window support the WebView
                // loaded it in place of the sign-in page, so the e-mail form was gone after one tap on Google
                settings.setSupportMultipleWindows(true); settings.javaScriptCanOpenWindowsAutomatically = true
                webChromeClient = object : WebChromeClient() {
                    override fun onCreateWindow(view: WebView, dialog: Boolean, user: Boolean, msg: android.os.Message): Boolean {
                        note = "Google и Apple не пускают во встроенные окна. Введите почту и пароль SoundCloud или войдите через компьютер."
                        return false
                    }
                }
                webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(view: WebView, r: WebResourceRequest): Boolean {
                        val host = r.url.host ?: ""
                        if (r.url.scheme != "https") return true
                        if ((host.endsWith("google.com") && "recaptcha" !in (r.url.path ?: "")) || host.endsWith("apple.com") || host.endsWith("facebook.com")) {
                            note = "Google и Apple не пускают во встроенные окна. Введите почту и пароль SoundCloud или войдите через компьютер."
                            // a blocked redirect can leave the form half-way: start the page again
                            if (r.isForMainFrame && view.url?.contains("soundcloud.com") != true) view.loadUrl("https://soundcloud.com/signin")
                            return true
                        }
                        return false
                    }
                    override fun onPageStarted(view: WebView, url: String, icon: Bitmap?) { if (note.startsWith("Нет")) note = "" }
                    override fun onReceivedError(view: WebView, r: WebResourceRequest, e: android.webkit.WebResourceError) { if (r.isForMainFrame) note = "Нет соединения с SoundCloud. Проверьте интернет." }
                }
                loadUrl("https://soundcloud.com/signin")
                web = this
            }
        }, Modifier.fillMaxWidth().weight(1f), onRelease = { it.destroy() })
    }
}

// ---------------------------------------------------------------- QR
@Composable
fun ScanPage() {
    val ctx = LocalContext.current
    fun close() { Pairing.cancel(); Scan.open = false; Scan.remote = false; Scan.match = false; Scan.radio = false }
    BackHandler { close() }
    var ok by remember { mutableStateOf(ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) }
    var refused by remember { mutableStateOf(false) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok = it; refused = !it }
    LaunchedEffect(Unit) { if (!ok) ask.launch(Manifest.permission.CAMERA) }
    val step = Pairing.step

    Box(Modifier.fillMaxSize().background(C.canvas).clickable(remember { MutableInteractionSource() }, null) {}) {
        Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().padding(horizontal = 20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Row(Modifier.fillMaxWidth()) { IconBtn(Icons.cross, "Закрыть", tint = C.ink) { close() } }
            Column(Modifier.widthIn(max = 480.dp).weight(1f).verticalScroll(rememberScrollState()), Arrangement.spacedBy(14.dp)) {
                when (step) {
                    Pairing.Step.Off -> {
                        Title(if (Api.loggedIn) "Наведите на QR-код" else "Войти через компьютер")
                        T(if (Scan.radio) "У друга на компьютере: SoundClaude → «Радио друзей» → «Моё радио»." else if (Scan.match) "У друга на компьютере: SoundClaude → «Статистика» → «Сравнить вкус с другом»." else if (Scan.remote) "На компьютере откройте SoundClaude, потом «Настройки» → «Подключить пульт». На экране появится QR-код." else if (Api.loggedIn) "На компьютере откройте SoundClaude. На экране входа выберите «Войти через телефон»." else "На компьютере откройте SoundClaude, потом «Настройки» → «Подключить телефон». На экране появится QR-код.", color = C.muted)
                        Box(Modifier.fillMaxWidth().height(380.dp).clip(box(28.dp)).background(Color(0xFF111318)), contentAlignment = Alignment.Center) {
                            if (ok) { Camera {
                                if (Scan.radio) { if (Radio.isCode(it)) { close(); addRadio(it) } }
                                else if (Scan.match) { if (Api.linkOf(it) != null) { close(); openMatch(it) } }
                                else if (Api.loggedIn && Remote.take(it)) { close(); Nav.go("remote") }
                                else if (PairQr.parse(it) != null) Pairing.start(it)
                            }; Frame() }
                            else if (refused) Column(Modifier.padding(24.dp), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
                                T("Без камеры QR-код не прочитать. Разрешите её для SoundClaude.", color = Color.White, align = TextAlign.Center)
                                Btn("Разрешить", Kind.Signal) {
                                    val a = ctx as? android.app.Activity
                                    if (a != null && a.shouldShowRequestPermissionRationale(Manifest.permission.CAMERA)) ask.launch(Manifest.permission.CAMERA)
                                    else ctx.startActivity(android.content.Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.fromParts("package", ctx.packageName, null)))
                                }
                            }
                        }
                        T("Камера нужна только для кода, снимки не сохраняются.", Type.small, C.muted)
                    }
                    Pairing.Step.Connecting, Pairing.Step.Working -> { Title("Соединяю"); T(Pairing.text, color = C.muted); Waiting() }
                    Pairing.Step.WaitComputer -> { Title(Pairing.computer.ifEmpty { "Компьютер" }); T(Pairing.text + ". Код на нём должен быть таким же:", color = C.muted); Code() }
                    Pairing.Step.Confirm -> {
                        var lib by remember { mutableStateOf(true) }
                        Title("Войти на компьютере «${Pairing.computer}»?")
                        T("На его экране должен быть этот код:", color = C.muted); Code()
                        T("Разрешайте, только если QR-код показывает ваш собственный компьютер. Тот, кто его показал, получит полный доступ к вашему аккаунту SoundCloud.", Type.strong, C.signal)
                        Row(Modifier.fillMaxWidth().press(depth = 0.98f) { lib = !lib }.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) { T("Перенести мою музыку", Type.strong, C.ink); T("Плейлисты, папки, статистика и скрытые треки с этого телефона.", Type.small, C.muted) }; Switch(lib)
                        }
                        Btn("Разрешить", Kind.Signal, Modifier.fillMaxWidth()) { Pairing.allow(lib) }
                        Btn("Отмена", modifier = Modifier.fillMaxWidth()) { Pairing.deny(); Scan.open = false }
                    }
                    Pairing.Step.Done -> {
                        Title("Готово"); T(Pairing.text, color = C.ink)
                        Btn("Слушать музыку", Kind.Signal, Modifier.fillMaxWidth()) { Scan.open = false }
                    }
                    Pairing.Step.Failed -> { Title("Не получилось"); T(Pairing.text, color = C.ink); Btn("Сканировать ещё раз", Kind.Signal, Modifier.fillMaxWidth()) { Pairing.cancel() } }
                }
                Spacer(Modifier.height(16.dp))
            }
        }
    }
}

@Composable
private fun Code() = Box(Modifier.fillMaxWidth().clip(box(26.dp)).background(C.surface).padding(26.dp), contentAlignment = Alignment.Center) { T(Pairing.code, Type.huge, C.ink) }

/** Corners that show where to aim. */
@Composable
private fun Frame() = Canvas(Modifier.size(230.dp)) {
    val l = 44.dp.toPx(); val w = 5.dp.toPx()
    for (x in 0..1) for (y in 0..1) {
        val px = x * size.width; val py = y * size.height; val dx = if (x == 0) l else -l; val dy = if (y == 0) l else -l
        drawRoundRect(Color.White, Offset(minOf(px, px + dx), py - w / 2), Size(l, w), CornerRadius(w / 2)); drawRoundRect(Color.White, Offset(px - w / 2, minOf(py, py + dy)), Size(w, l), CornerRadius(w / 2))
    }
}

@Composable
private fun Camera(found: (String) -> Unit) {
    val ctx = LocalContext.current; val owner = LocalLifecycleOwner.current
    val view = remember { PreviewView(ctx).apply { implementationMode = PreviewView.ImplementationMode.COMPATIBLE } }
    DisposableEffect(owner) {
        val pool = Executors.newSingleThreadExecutor(); val main = ContextCompat.getMainExecutor(ctx)
        var provider: ProcessCameraProvider? = null; var gone = false
        val reader = MultiFormatReader().apply { setHints(mapOf(DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE), DecodeHintType.TRY_HARDER to true)) }
        val future = ProcessCameraProvider.getInstance(ctx)
        future.addListener({
            if (gone) return@addListener
            val p = future.get(); provider = p
            val preview = Preview.Builder().build().apply { surfaceProvider = view.surfaceProvider }
            val look = ImageAnalysis.Builder().setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build()
            look.setAnalyzer(pool) { img -> img.use { read(reader, it)?.let { s -> main.execute { if (!gone) found(s) } } } }
            runCatching { p.unbindAll(); p.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, preview, look) }
        }, main)
        onDispose { gone = true; provider?.unbindAll(); pool.shutdown() }
    }
    AndroidView({ view }, Modifier.fillMaxSize())
}

private fun read(reader: MultiFormatReader, img: ImageProxy): String? {
    val plane = img.planes[0]; val buf = plane.buffer; val data = ByteArray(buf.remaining()); buf.get(data)
    val src = PlanarYUVLuminanceSource(data, plane.rowStride, data.size / plane.rowStride, 0, 0, img.width, minOf(img.height, data.size / plane.rowStride), false)
    // light on dark as well: the desktop has dark themes
    for (s in listOf(src, src.invert())) try { return reader.decodeWithState(BinaryBitmap(HybridBinarizer(s))).text } catch (_: NotFoundException) {} finally { reader.reset() }
    return null
}
