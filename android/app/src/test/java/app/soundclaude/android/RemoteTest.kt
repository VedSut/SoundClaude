package app.soundclaude.android

import app.soundclaude.android.features.RemoteSeal
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import java.util.Base64

class RemoteTest {
    /** The same text stands in tests/ui.test.mjs: the two apps must not drift apart. */
    @Test fun sameAsDesktop() {
        val s = RemoteSeal(ByteArray(32) { 1 })
        val raw = s.seal("pc", "\"привет\"", ByteArray(12) { 2 })
        assertEquals("AgICAgICAgICAgICJQZ2mMqHeS1hHAkZ3oXCccllJcxP4SuUNfXZnaoV", Base64.getUrlEncoder().withoutPadding().encodeToString(raw))
        assertEquals("\"привет\"", s.open("pc", raw))
        assertThrows(Exception::class.java) { s.open("phone", raw) }
        raw[14] = (raw[14] + 1).toByte()
        assertThrows(Exception::class.java) { s.open("pc", raw) }
    }
}
