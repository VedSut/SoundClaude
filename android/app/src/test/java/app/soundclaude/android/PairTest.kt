package app.soundclaude.android

import app.soundclaude.android.features.PairKeys
import app.soundclaude.android.features.Pieces
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class PairTest {
    private fun hex(b: ByteArray) = b.joinToString("") { "%02x".format(it) }

    @Test fun bothSidesAgree() {
        val a = PairKeys.pair(); val b = PairKeys.pair(); val pa = PairKeys.encode(a); val pb = PairKeys.encode(b); val secret = ByteArray(16) { it.toByte() }
        val pc = PairKeys(PairKeys.agree(a, pb), secret, pa, pb, phone = false); val ph = PairKeys(PairKeys.agree(b, pa), secret, pa, pb, phone = true)
        assertEquals(pc.code, ph.code)
        for (i in 0..2) { assertEquals("привет $i", String(pc.open(ph.seal("привет $i".toByteArray())))); assertEquals("ok $i", String(ph.open(pc.seal("ok $i".toByteArray())))) }
        val m = ph.seal(byteArrayOf(1)); m[0] = (m[0] + 1).toByte()
        assertThrows(Exception::class.java) { pc.open(m) }
        assertThrows(Exception::class.java) { PairKeys.agree(a, ByteArray(65) { if (it == 0) 4 else 7 }) }
    }

    /** The same numbers stand in src-tauri/src/pair.rs: the two apps must not drift apart. */
    @Test fun sameAsDesktop() {
        val k = PairKeys(ByteArray(32) { 1 }, ByteArray(16) { 2 }, ByteArray(65) { 3 }, ByteArray(65) { 4 }, phone = true)
        assertEquals("2353", k.code)
        assertEquals("cfcb8739f2dfefdcc7dffde6f1a1a72105aed134e6", hex(k.seal("hello".toByteArray())))
        assertEquals("16ff0effb089bf5ecd9a41a09e953c158c128551f1", hex(k.seal("hello".toByteArray())))
    }

    @Test fun longTextGoesInPieces() {
        val text = (0..20_000).joinToString(",") { (it * 7919 % 10007).toString() }
        val parts = Pieces.split(text); val j = Pieces.Joiner()
        parts.dropLast(1).forEach { assertNull(j.add(it)) }
        assertEquals(text, j.add(parts.last())); assertEquals("a", j.add(Pieces.split("a")[0]))
        assertArrayEquals(byteArrayOf(0), Pieces.split("x")[0].copyOf(1))
    }
}
