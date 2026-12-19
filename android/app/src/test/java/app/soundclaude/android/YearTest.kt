package app.soundclaude.android

import app.soundclaude.android.core.Track
import app.soundclaude.android.core.User
import app.soundclaude.android.features.Stats
import app.soundclaude.android.features.Year
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.LocalDate

class YearTest {
    private fun t(id: Long, user: Long) = Track(id = id, title = "t$id", user = User(id = user, username = "u$user"))

    /** The same numbers stand in tests/ui.test.mjs. */
    @Test fun sameAsDesktop() {
        val stats = Stats.Data(mapOf("2025-12-31" to mapOf("1" to 999.0), "2026-03-05" to mapOf("1" to 100.0, "2" to 50.0), "2026-12-14" to mapOf("2" to 300.0, "9" to 70.0)), mapOf("1" to t(1, 1), "2" to t(2, 2)))
        val y = Year.count(stats, listOf(Year.Like(2026, t(5, 7)), Year.Like(2026, t(6, 7)), Year.Like(2026, null), Year.Like(2025, t(8, 8))), 2026)
        assertEquals(listOf<Any?>(450.0, 150.0, 300.0, "2026-03-05", "2026-12-14", 3, 7L, 2), listOf(y.sec, y.months[2], y.months[11], y.since, y.best?.first, y.liked, y.loved?.first?.id, y.loved?.second))
        assertEquals(listOf(2L, 1L), y.tracks.map { it.first.id }); assertEquals(listOf(2L, 1L), y.artists.map { it.first.id })
        assertEquals(2026, Year.of(LocalDate.of(2027, 1, 5))); assertEquals(2026, Year.of(LocalDate.of(2026, 12, 18)))
    }
}
