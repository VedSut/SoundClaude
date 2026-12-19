package app.soundclaude.android

import app.soundclaude.android.core.ScError
import app.soundclaude.android.core.Store
import app.soundclaude.android.core.decodeSessionUser
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import java.nio.file.Files

class StorageRegressionTest {
    @Test fun nonJsonProfileIsAHandledError() {
        val e = assertThrows(ScError::class.java) { decodeSessionUser("<html>sign in to Wi-Fi</html>") }
        assertEquals("bad_response", e.code)
        assertEquals(42L, decodeSessionUser("""{"id":42,"username":"test"}""").id)
    }

    @Test fun rapidUpdatesSeePendingWritesAndReachDisk() = runBlocking {
        val dir = Files.createTempDirectory("soundclaude-store").toFile()
        Store::class.java.getDeclaredField("dir").apply { isAccessible = true }.set(null, dir)
        try {
            repeat(200) { n ->
                val old = Store.load<List<Int>>("dig-seen") ?: emptyList()
                Store.save("dig-seen", old + n)
            }
            assertEquals((0 until 200).toList(), Store.load<List<Int>>("dig-seen"))
            var committed = false
            repeat(200) {
                val disk = runCatching { Store.file("dig-seen").readText() }.getOrNull()
                if (disk == (0 until 200).joinToString(",", "[", "]")) committed = true
                if (!committed) delay(10)
            }
            assertTrue("pending values must eventually reach disk", committed)
            Store.remove("dig-seen")
            assertNull(Store.load<List<Int>>("dig-seen"))
            repeat(200) { if (Store.file("dig-seen").exists()) delay(10) }
            assertFalse(Store.file("dig-seen").exists())
        } finally { dir.deleteRecursively() }
    }
}
