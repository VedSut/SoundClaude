package app.soundclaude.mobile

import android.app.Dialog
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.enableEdgeToEdge
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject

class MainActivity : TauriActivity() {
    private var site: Dialog? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
    }

    override fun onDestroy() {
        site?.dismiss()
        super.onDestroy()
    }

    override fun onWebViewCreate(webView: WebView) {
        super.onWebViewCreate(webView)
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
        WebViewCompat.addWebMessageListener(
            webView, "AccountBrowser", setOf("http://tauri.localhost", "https://tauri.localhost")
        ) { _, message, _, mainFrame, reply ->
            if (mainFrame && site == null) {
                val path = when (message.data) {
                    "likes" -> "you/likes"
                    "playlists" -> "you/sets"
                    "settings" -> "settings"
                    else -> "you/library"
                }
                showSite(path) { result -> reply.postMessage(result) }
            }
        }
    }

    private fun showSite(path: String, onLibrary: (String) -> Unit) {
        val dialog = Dialog(this, android.R.style.Theme_Material_NoActionBar)
        site = dialog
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
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val uri = request.url
                if (uri.scheme != "https") return true
                if (!request.isForMainFrame) return false
                val host = uri.host ?: return true
                if (host == "soundcloud.com" || host.endsWith(".soundcloud.com")) return false
                hint.text = "Внешний вход недоступен. Используйте электронную почту на сайте SoundCloud."
                return true
            }
            override fun onPageStarted(view: WebView, url: String, icon: android.graphics.Bitmap?) {
                label.text = Uri.parse(url).host
            }
        }
        dialog.setContentView(root)
        dialog.setOnDismissListener {
            site = null
            root.removeView(browser)
            browser.destroy()
        }
        dialog.show()
        browser.loadUrl("https://m.soundcloud.com/$path")
        if (sync) LibraryReader(browser, dialog, hint, library, onLibrary).start()
    }
}

// Read only rendered library links. The sign-in page has no JS bridge and is
// never queried. The local player resolves public web links independently.
private class LibraryReader(
    val web: WebView,
    val dialog: Dialog,
    val hint: TextView,
    val button: Button,
    val deliver: (String) -> Unit
) {
    private var expected = "/you/library"
    private val result = JSONObject()
    private var ticks = 0

    fun start() {
        button.setOnClickListener {
            expected = "/you/library"
            ticks = 0
            web.loadUrl("https://m.soundcloud.com/you/library")
        }
        schedule()
    }

    private fun schedule() {
        web.postDelayed({ if (dialog.isShowing) checkPage() }, 500)
    }

    private fun advance(path: String, text: String) {
        expected = path
        ticks = 0
        hint.text = text
        web.loadUrl("https://m.soundcloud.com$path")
        schedule()
    }

    private fun checkPage() {
        val uri = Uri.parse(web.url.orEmpty())
        if (uri.scheme != "https" || uri.host != "m.soundcloud.com" || uri.path != expected) {
            if (++ticks == 24) hint.text = "Войдите на сайте, затем нажмите «Открыть Library»."
            schedule()
            return
        }
        val page = expected
        val js = """
            (() => {
              if(location.origin !== 'https://m.soundcloud.com' || location.pathname !== '$page') return null;
              const visible = el => el && el.getClientRects().length > 0;
              if(location.pathname === '/you/library') {
                const avatar = document.querySelector('a[href="/settings"] img');
                if(!visible(avatar) || !visible(document.querySelector('a[href="/you/likes"]'))) return null;
                const photo = new URL(avatar.currentSrc || avatar.src || '/', location.origin);
                return {name:avatar.alt.slice(0,100) || 'SoundCloud',
                        avatar:photo.protocol === 'https:' && photo.hostname.endsWith('.sndcdn.com')
                            ? photo.origin + photo.pathname : ''};
              }
              if(!visible(document.querySelector('a[href="/you/library"]'))) return null;
              const paths = [...document.links].filter(a => visible(a) && a.origin === location.origin
                && a.className.includes('CellLink')).map(a => a.pathname);
              if(!paths.length && !document.querySelector('[class*="Empty"]')) return null;
              return {paths: [...new Set(paths)].slice(0,200)};
            })()
        """.trimIndent()
        web.evaluateJavascript(js) { value ->
            if (!dialog.isShowing) return@evaluateJavascript
            val data = runCatching { JSONObject(value) }.getOrNull()
            if (page != expected || data == null) {
                if (++ticks == 24) hint.text = "Список не загрузился. Повторите через «Открыть Library»."
                schedule()
            } else when (page) {
                "/you/library" -> {
                    result.put("name", data.optString("name"))
                    result.put("avatar", data.optString("avatar"))
                    advance("/you/likes", "Загружаем лайки…")
                }
                "/you/likes" -> {
                    result.put("likes", data.optJSONArray("paths") ?: JSONArray())
                    advance("/you/sets", "Загружаем плейлисты…")
                }
                "/you/sets" -> {
                    result.put("playlists", data.optJSONArray("paths") ?: JSONArray())
                    dialog.dismiss()
                    deliver(result.toString())
                }
            }
        }
    }
}
