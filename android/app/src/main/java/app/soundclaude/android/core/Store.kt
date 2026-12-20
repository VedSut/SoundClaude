package app.soundclaude.android.core

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.compose.runtime.mutableStateMapOf
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Small JSON files in the app's private folder; names as on the desktop. */
object Store {
    private val pending = java.util.concurrent.ConcurrentHashMap<String, String>()
    lateinit var dir: File
        private set

    @OptIn(ExperimentalCoroutinesApi::class)
    private val disk = CoroutineScope(Dispatchers.IO.limitedParallelism(1))      // writes keep their order

    fun init(ctx: Context) { dir = ctx.filesDir }

    fun file(name: String) = File(dir, "$name.json")

    fun text(name: String): String? = pending[name] ?: runCatching { file(name).readText() }.getOrNull()

    inline fun <reified T> load(name: String): T? =
        text(name)?.let { runCatching { json.decodeFromString<T>(it) }.getOrNull() }

    inline fun <reified T> save(name: String, value: T) = write(name, json.encodeToString(value))

    fun write(name: String, text: String) {
        pending[name] = text
        disk.launch {
            runCatching {
                val tmp = File(dir, "$name.tmp")
                tmp.writeText(text)
                if (!tmp.renameTo(file(name))) { file(name).delete(); check(tmp.renameTo(file(name))) }
                pending.remove(name, text)
            }
        }
    }

    fun remove(name: String) {
        pending[name] = ""
        disk.launch { if (file(name).delete() || !file(name).exists()) pending.remove(name, "") }
    }
}

/** Settings. Reading one in a composable makes the composable follow it. */
object Prefs {
    private lateinit var sp: SharedPreferences
    private val live = mutableStateMapOf<String, String>()

    fun init(ctx: Context) {
        sp = ctx.getSharedPreferences("sc", Context.MODE_PRIVATE)
        for ((k, v) in sp.all) if (v is String) live[k] = v
    }

    operator fun get(key: String): String? = live[key]
    operator fun set(key: String, value: String?) {
        if (value == null) { live.remove(key); sp.edit().remove(key).apply() }
        else { live[key] = value; sp.edit().putString(key, value).apply() }
    }

    fun on(key: String, default: Boolean) = live[key]?.let { it == "1" } ?: default
    fun set(key: String, on: Boolean) { set(key, if (on) "1" else "0") }

    val calm get() = on("calm", false)
    val autoplay get() = on("autoplay", true)
    val even get() = on("even", true)
    val crossfade get() = get("crossfade")?.toIntOrNull() ?: 0
    val dj get() = on("dj", false)
    val smart get() = on("smart", true)
    val comments get() = on("comments", true)
    val releases get() = on("releases", true)
    val duck get() = on("duck", false)
    val clipLinks get() = on("clipLinks", true)
    val intro get() = on("intro", true)
    val keepPlaying get() = on("tray", true)
    val overlay get() = on("overlay", false)
    val autoMini get() = on("startMini", false)
    val bass get() = on("bass", false)
    val theme get() = get("theme") ?: "system"
}

/** Text that only this app on this phone can read back (Android Keystore). */
object Vault {
    private const val ALIAS = "soundclaude-session"

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply { init(spec) }.generateKey()
    }

    fun seal(text: String): String {
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        return Base64.encodeToString(c.iv + c.doFinal(text.toByteArray()), Base64.NO_WRAP)
    }

    fun open(sealed: String): String? = runCatching {
        val raw = Base64.decode(sealed, Base64.NO_WRAP)
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, raw, 0, 12))
        String(c.doFinal(raw, 12, raw.size - 12))
    }.getOrNull()
}
