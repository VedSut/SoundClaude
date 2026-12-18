package app.soundclaude.android

import app.soundclaude.android.core.Track
import app.soundclaude.android.core.User
import app.soundclaude.android.features.Match
import org.junit.Assert.assertEquals
import org.junit.Test

class MatchTest {
    private fun t(id: Long, user: Long, genre: String) = Track(id = id, genre = genre, user = User(id = user, username = "u$user"))

    /** The same lists and the same 92 stand in tests/ui.test.mjs. */
    @Test fun sameAsDesktop() {
        val a = listOf(t(1, 1, "x"), t(2, 2, "x"), t(3, 3, "y")); val b = listOf(t(1, 1, "x"), t(4, 2, "x"), t(5, 4, "z"))
        assertEquals(100, Match.compare(a, a).percent)
        assertEquals(0, Match.compare(a, listOf(t(9, 9, "q"))).percent)
        assertEquals(0, Match.compare(emptyList(), b).percent)
        val r = Match.compare(a, b)
        assertEquals(92, r.percent)
        assertEquals(listOf(1L, 2L), r.artists.map { it.user.id })
        assertEquals(listOf(1L, 2L, 4L, 3L, 5L), Match.blend(a, b, r).map { it.id })
        assertEquals(3, Match.blend(a, b, r, 3).size)
    }
}
