package app.soundclaude.mobile

import android.app.Dialog
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject

class MainActivity : TauriActivity() {
    private var site: Dialog? = null
    private var backgroundReader: Dialog? = null
    private var player: WebView? = null
    private var retryLibrary: (() -> Unit)? = null

    override fun onResume() {
        super.onResume()
        retryLibrary?.invoke()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val w = player
                if (w == null) {
                    moveTaskToBack(true)
                    return
                }
                w.evaluateJavascript("Boolean(window.__scBack && window.__scBack())") { handled ->
                    if (handled != "true") moveTaskToBack(true)
                }
            }
        })
    }

    private fun keepPlaybackAlive() {
        if (PlaybackService.active != null) {
            player?.onResume()
            player?.resumeTimers()
        }
    }

    override fun onPause() {
        super.onPause()
        keepPlaybackAlive()
    }

    override fun onStop() {
        backgroundReader?.dismiss()
        super.onStop()
        keepPlaybackAlive()
    }

    override fun onDestroy() {
        PlaybackService.send = null
        PlaybackService.active?.stopSelf()
        player = null
        backgroundReader?.dismiss()
        site?.dismiss()
        super.onDestroy()
    }

    override fun onWebViewCreate(webView: WebView) {
        super.onWebViewCreate(webView)
        webView.settings.mediaPlaybackRequiresUserGesture = false
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
        player = webView
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            val glass = GlassLens(webView)
            WebViewCompat.addWebMessageListener(webView, "GlassBridge",
                setOf("http://tauri.localhost", "https://tauri.localhost")) { _, message, _, main, _ ->
                if (main) runCatching { glass.apply(message.data ?: "off") }
                    .onFailure { android.util.Log.w("SoundClaudeGlass", "Using CSS fallback", it) }
            }
        }
        WebViewCompat.addWebMessageListener(
            webView,
            "NowPlaying",
            setOf("http://tauri.localhost", "https://tauri.localhost")
        ) { _, msg, _, main, reply ->
            if (main) {
                val data = runCatching { JSONObject(msg.data ?: "") }.getOrNull()
                if (data != null) {
                    PlaybackService.send = { reply.postMessage(it) }
                    val service = PlaybackService.active
                    if (!data.has("title")) service?.stopSelf()
                    else if (service != null) service.update(data)
                    else if (data.optBoolean("playing")) {
                        val intent = android.content.Intent(this, PlaybackService::class.java)
                            .putExtra("data", data.toString())
                        runCatching { androidx.core.content.ContextCompat.startForegroundService(this, intent) }
                    }
                }
            }
        }
        WebViewCompat.addWebMessageListener(
            webView,
            "AccountBrowser",
            setOf("http://tauri.localhost", "https://tauri.localhost")
        ) { _, message, _, mainFrame, reply ->
            if (!mainFrame) return@addWebMessageListener
            val request = message.data.orEmpty()
            if (request == "logout") {
                backgroundReader?.dismiss()
                site?.dismiss()
                CookieManager.getInstance().apply {
                    removeAllCookies(null)
                    flush()
                }
                // Keep the app's own offline library and preferences.
                for (origin in listOf("https://m.soundcloud.com", "https://soundcloud.com", "https://secure.soundcloud.com")) {
                    WebStorage.getInstance().deleteOrigin(origin)
                }
                return@addWebMessageListener
            }
            if (site == null) {
                val automatic = request == "refresh"
                if (!automatic) backgroundReader?.dismiss()
                if (automatic && (backgroundReader != null || !hasWindowFocus())) return@addWebMessageListener
                val path = when (request) {
                    "likes" -> "you/likes"
                    "playlists" -> "you/sets"
                    "settings" -> "settings"
                    else -> if (request.matches(Regex("[a-zA-Z0-9_-]+/(sets/)?[a-zA-Z0-9_-]+"))) request else "you/library"
                }
                showSite(path, automatic, request == "signin") { result -> reply.postMessage(result) }
            }
        }
    }

    private fun showSite(path: String, automatic: Boolean, signIn: Boolean, onLibrary: (String) -> Unit) {
        val dialog = Dialog(this, android.R.style.Theme_Material_NoActionBar)
        if (automatic) {
            backgroundReader = dialog
            val window = dialog.window!!
            window.addFlags(
                android.view.WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                    android.view.WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
            )
            window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_DIM_BEHIND)
            window.attributes = window.attributes.apply { alpha = 0f; windowAnimations = 0 }
        } else site = dialog
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.rgb(28, 30, 34))
            fitsSystemWindows = true
        }
        val bar = LinearLayout(this)
        val label = TextView(this).apply {
            text = "m.soundcloud.com"
            setTextColor(Color.WHITE)
            textSize = 14f
        }
        bar.addView(Button(this).apply {
            text = "Закрыть"
            setOnClickListener { dialog.dismiss() }
        })
        bar.addView(label, LinearLayout.LayoutParams(0, -2, 1f))
        root.addView(bar)
        val browser = WebView(this)
        root.addView(browser, LinearLayout.LayoutParams(-1, 0, 1f))
        val hint = TextView(this).apply {
            setPadding(30, 16, 30, 16)
            setTextColor(Color.LTGRAY)
            text = "После входа откройте Library. Загрузятся доступные лайки и плейлисты."
        }
        val sync = path == "you/library"
        val library = Button(this).apply {
            text = "Открыть Library"
            setOnClickListener { browser.loadUrl("https://m.soundcloud.com/you/library") }
        }
        if (sync) {
            root.addView(hint)
            val actions = LinearLayout(this)
            actions.addView(Button(this).apply {
                text = "Войти"
                setOnClickListener { browser.loadUrl("https://soundcloud.com/signin") }
            }, LinearLayout.LayoutParams(0, -2, 1f))
            actions.addView(library, LinearLayout.LayoutParams(0, -2, 2f))
            root.addView(actions)
        }
        browser.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            useWideViewPort = true
            loadWithOverviewMode = true
        }
        browser.webViewClient = object : WebViewClient() {
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: android.webkit.WebResourceError) {
                if (!request.isForMainFrame || automatic || !sync || request.method != "GET") return
                if (request.url.toString() != "https://m.soundcloud.com/you/library") return
                if (error.errorCode !in setOf(ERROR_HOST_LOOKUP, ERROR_CONNECT, ERROR_TIMEOUT)) return
                hint.text = "Нет связи с SoundCloud. Проверьте сеть и нажмите «Открыть Library»."
                retryLibrary = {
                    retryLibrary = null
                    if (dialog.isShowing && view.url == request.url.toString()) view.reload()
                }
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val uri = request.url
                if (uri.scheme != "https") return true
                if (!request.isForMainFrame) return false
                val host = uri.host ?: return true
                if (host == "soundcloud.com" || host.endsWith(".soundcloud.com")) return false
                hint.text = "Вход через Google во встроенном окне блокируется самим Google. Закройте окно и выберите «Войти по коду сессии»."
                return true
            }

            override fun onPageStarted(view: WebView, url: String, icon: android.graphics.Bitmap?) {
                if (!automatic) retryLibrary = null
                label.text = Uri.parse(url).host
            }
        }
        dialog.setContentView(root)
        dialog.setOnDismissListener {
            if (!automatic) retryLibrary = null
            if (automatic) backgroundReader = null else site = null
            if (!sync) onLibrary("{\"closed\":true}")
            root.removeView(browser)
            browser.destroy()
        }
        dialog.show()
        if (automatic) browser.postDelayed({ if (dialog.isShowing) dialog.dismiss() }, 60000)
        browser.loadUrl("https://m.soundcloud.com/$path")
        if (sync) LibraryReader(browser, dialog, hint, library, automatic, signIn) { result ->
            onLibrary(JSONObject(result).put("automatic", automatic).toString())
        }.start()
    }
}

// Read only rendered library links, scrolling through lazy-loaded lists.
// The sign-in page has no JS bridge and is never queried.
private class LibraryReader(
    val web: WebView,
    val dialog: Dialog,
    val hint: TextView,
    val button: Button,
    val automatic: Boolean,
    val signIn: Boolean,
    val deliver: (String) -> Unit
) {
    private var expected = "/you/library"
    private val result = JSONObject()
    private val collected = LinkedHashSet<String>()
    private var ticks = 0
    private var stagnant = 0
    private var emptyChecks = 0
    private var lastMaxScroll = -1
    private var listChecks = 0

    fun start() {
        button.setOnClickListener {
            resetPage("/you/library")
            web.loadUrl("https://m.soundcloud.com/you/library")
        }
        schedule()
    }

    private fun resetPage(path: String) {
        expected = path
        collected.clear()
        ticks = 0
        stagnant = 0
        emptyChecks = 0
        lastMaxScroll = -1
        listChecks = 0
    }

    private fun schedule() {
        web.postDelayed({ if (dialog.isShowing) checkPage() }, 450)
    }

    private fun advance(path: String, text: String) {
        resetPage(path)
        hint.text = text
        web.loadUrl("https://m.soundcloud.com$path")
        schedule()
    }

    private fun finishList(key: String, nextPath: String?, nextHint: String?) {
        val arr = JSONArray()
        for (p in collected) arr.put(p)
        result.put(key, arr)
        if (nextPath != null && nextHint != null) {
            advance(nextPath, nextHint)
        } else {
            dialog.dismiss()
            deliver(result.toString())
        }
    }

    private fun checkPage() {
        if (expected != "/you/library" && ++listChecks >= 70) {
            finishPartial()
            return
        }
        val uri = Uri.parse(web.url.orEmpty())
        if (uri.scheme != "https" || uri.host != "m.soundcloud.com" || uri.path != expected) {
            if (++ticks >= 24) {
                if (automatic) {
                    dialog.dismiss()
                    if (uri.scheme == "https" && uri.host in setOf("m.soundcloud.com", "soundcloud.com", "secure.soundcloud.com")
                        && uri.path?.trimEnd('/') in setOf("/signin", "/sign-in", "/login", "/connect")) {
                        deliver("""{"requiresLogin":true}""")
                    }
                    return
                }
                hint.text = "Войдите на сайте, затем нажмите «Открыть Library»."
            }
            schedule()
            return
        }
        val page = expected
        val js = """
            (() => {
              if (location.origin !== 'https://m.soundcloud.com' || location.pathname !== '$page') return null;
              if (document.readyState !== 'complete') return null;
              const visible = el => el && el.getClientRects().length > 0;
              if (location.pathname === '/you/library') {
                const avatar = document.querySelector('a[href="/settings"] img');
                if (!visible(avatar) || !visible(document.querySelector('a[href="/you/likes"]'))) return null;
                const photo = new URL(avatar.currentSrc || avatar.src || '/', location.origin);
                return {
                  name: avatar.alt.slice(0, 100) || 'SoundCloud',
                  avatar: photo.protocol === 'https:' && photo.hostname.endsWith('.sndcdn.com')
                    ? photo.origin + photo.pathname : ''
                };
              }
              if (!visible(document.querySelector('a[href="/you/library"]'))) return null;
              const re = location.pathname === '/you/sets'
                ? /^\/[\w-]+\/sets\/[\w-]+$/
                : /^\/(?!you\/|settings\/|discover\/|search\/|stream\/|pages\/)[\w-]+\/[\w-]+$/;
              const paths = [...document.links]
                .filter(a => a.origin === location.origin && a.className.includes('CellLink') && re.test(a.pathname))
                .map(a => a.pathname);
              const busy = [...document.querySelectorAll('[aria-busy="true"], [role="progressbar"], [class*="Spinner"], [class*="Loading"], [class*="Skeleton"]')].some(visible);
              const emptyEl = [...document.querySelectorAll('[class*="EmptyState"], [class*="emptyState"], main [class*="Empty"]')].find(visible);
              const root = document.scrollingElement || document.documentElement;
              let scroller = document.querySelector('a[class*="CellLink"]')?.parentElement;
              while (scroller && scroller !== root && !(scroller.scrollHeight > scroller.clientHeight &&
                     /auto|scroll/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement;
              scroller ||= root;
              const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
              const atBottom = scroller.scrollTop >= maxScroll - 48;
              if (paths.length) scroller.scrollTop += Math.max(scroller.clientHeight * 0.9, 300);
              return { paths, busy, empty: Boolean(emptyEl) && !busy, maxScroll, atBottom };
            })()
        """.trimIndent()
        web.evaluateJavascript(js) { value ->
            if (!dialog.isShowing) return@evaluateJavascript
            val data = runCatching { JSONObject(value) }.getOrNull()
            if (page != expected || data == null) {
                if (++ticks >= 28) {
                    if (automatic) { dialog.dismiss(); return@evaluateJavascript }
                    hint.text = "Список не загрузился. Повторите через «Открыть Library»."
                }
                schedule()
                return@evaluateJavascript
            }
            if (page == "/you/library") {
                result.put("name", data.optString("name"))
                result.put("avatar", data.optString("avatar"))
                if (signIn) {
                    CookieManager.getInstance().flush()
                    dialog.dismiss()
                    deliver(result.put("signedIn", true).toString())
                    return@evaluateJavascript
                }
                advance("/you/likes", "Загружаем лайки…")
                return@evaluateJavascript
            }

            val isLikes = page == "/you/likes"
            val limit = if (isLikes) 500 else 200
            val key = if (isLikes) "likes" else "playlists"
            val nextPath = if (isLikes) "/you/sets" else null
            val nextHint = if (isLikes) "Загружаем плейлисты…" else null
            val labelPrefix = if (isLikes) "Загружаем лайки" else "Загружаем плейлисты"

            val found = data.optJSONArray("paths") ?: JSONArray()
            val before = collected.size
            for (i in 0 until found.length()) {
                if (collected.size >= limit) break
                val p = found.optString(i)
                if (p.isNotEmpty()) collected.add(p)
            }

            if (collected.isNotEmpty()) {
                emptyChecks = 0
                if (!automatic) hint.text = "$labelPrefix… (${collected.size})"
                if (collected.size >= limit) {
                    finishList(key, nextPath, nextHint)
                    return@evaluateJavascript
                }
                val maxScroll = data.optInt("maxScroll", 0)
                val busy = data.optBoolean("busy", false)
                val atBottom = data.optBoolean("atBottom", true)
                if (collected.size > before || maxScroll > lastMaxScroll) {
                    stagnant = 0
                    lastMaxScroll = maxScroll
                } else {
                    stagnant++
                }
                if (atBottom && !busy && stagnant >= 3) {
                    finishList(key, nextPath, nextHint)
                } else {
                    if (stagnant >= 9) {
                        finishPartial()
                        return@evaluateJavascript
                    }
                    schedule()
                }
            } else {
                if (data.optBoolean("empty", false)) {
                    if (++emptyChecks >= 3) {
                        finishList(key, nextPath, nextHint)
                        return@evaluateJavascript
                    }
                } else {
                    emptyChecks = 0
                }
                if (++ticks >= 28) {
                    finishPartial()
                    return@evaluateJavascript
                }
                schedule()
            }
        }
    }

    private fun finishPartial() {
        result.put("partial", true)
        if (expected == "/you/likes") {
            finishList("likes", "/you/sets", "Загружаем плейлисты…")
        } else {
            finishList("playlists", null, null)
        }
    }
}
