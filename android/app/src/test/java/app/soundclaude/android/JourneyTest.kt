package app.soundclaude.android

import app.soundclaude.android.core.Track
import app.soundclaude.android.core.User
import app.soundclaude.android.features.Journey
import org.junit.Assert.*
import org.junit.Test
import kotlin.random.Random

class JourneyTest {
    private fun track(id: Long, artist: String = "artist$id", seconds: Long = 180) =
        Track(id = id, title = "track$id", duration = seconds * 1000, user = User(id = id, username = artist))

    @Test fun staysWithinTimeAndDoesNotRepeatTracks() {
        val source = (1L..40L).map { track(it) }
        val result = Journey.plan(source + source, 30, Random(42))
        assertEquals(10, result.size)
        assertEquals(result.size, result.distinctBy { it.key }.size)
        assertTrue(result.sumOf { it.seconds } <= 1800)
    }

    @Test fun separatesArtistsWhenAlternativesFit() {
        val source = (1L..6L).map { track(it, if (it <= 3) "A" else "B") }
        val result = Journey.plan(source, 30, Random(2))
        assertEquals(6, result.size)
        assertTrue(result.zipWithNext().all { (a, b) -> a.artist != b.artist })
    }

    @Test fun ignoresUnavailableUnknownLengthAndOverlongTracks() {
        val source = listOf(track(1, seconds = 0), track(2, seconds = 1000),
            track(3).copy(streamable = false), track(4).copy(policy = "BLOCK"), track(5))
        assertEquals(listOf("5"), Journey.plan(source, 15, Random(1)).map { it.key })
        assertTrue(Journey.plan(emptyList(), 15).isEmpty())
    }

    @Test fun shortLibraryRemainsShortInsteadOfRepeating() {
        val result = Journey.plan(listOf(track(1), track(2)), 60)
        assertEquals(2, result.size)
        assertEquals(360.0, result.sumOf { it.seconds }, 0.01)
    }
}
