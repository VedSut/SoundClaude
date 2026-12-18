package app.soundclaude.android.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleStartEffect
import app.soundclaude.android.core.art
import app.soundclaude.android.core.fmtTime
import app.soundclaude.android.features.Remote
import kotlinx.coroutines.delay

/** The computer's player in the hand. */
@Composable
fun RemotePage() {
    LifecycleStartEffect(Unit) { Remote.start(); onStopOrDispose { Remote.stop() } }
    val s = Remote.state
    val t = s?.track
    var now by remember { mutableDoubleStateOf(0.0) }
    LaunchedEffect(s) { while (true) { now = Remote.time(); delay(250) } }

    PageList {
        item("back") { BackRow() }
        if (s == null || !Remote.there) item("wait") {
            PageTitle("Пульт")
            Empty("Ищу компьютер", Remote.note)
        }
        else if (t == null) item("none") { PageTitle("Пульт"); Empty("На компьютере ничего не играет", "Включите там трек, и он появится здесь.") }
        else {
            item("now") {
                Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp), Arrangement.spacedBy(14.dp), Alignment.CenterHorizontally) {
                    Art(t.art, Modifier.widthIn(max = 300.dp).fillMaxWidth().aspectRatio(1f), 28.dp)
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) { T(t.title, Type.section, C.ink, 2); T(t.artist, Type.strong, C.muted, 1) }
                        IconBtn(if (t.liked) Icons.heartFull else Icons.heart, if (t.liked) "Убрать из лайков" else "Нравится", tint = if (t.liked) C.signal else C.muted, size = 50.dp) { Remote.like() }
                    }
                    Column {
                        Slider(now.toFloat(), 0f, s.dur.toFloat().coerceAtLeast(1f), "Место в треке") { now = it.toDouble(); Remote.seek(it.toDouble()) }
                        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) { T(fmtTime(now), Type.small, C.muted); T(fmtTime(s.dur), Type.small, C.muted) }
                    }
                    Row(Modifier, Arrangement.spacedBy(22.dp), Alignment.CenterVertically) {
                        IconBtn(Icons.prev, "Предыдущий", tint = C.ink, size = 56.dp, glyph = 28.dp) { Remote.prev() }
                        PlayBtn(72.dp, s.playing, s.loading) { Remote.toggle() }
                        IconBtn(Icons.next, "Следующий", tint = C.ink, size = 56.dp, glyph = 28.dp) { Remote.next() }
                    }
                    Column(Modifier.fillMaxWidth()) { T("Громкость на компьютере", Type.small, C.muted); Slider(s.vol, 0f, 1f, "Громкость на компьютере") { Remote.volume(it) } }
                    Btn("Продолжить на телефоне", Kind.Signal, Modifier.fillMaxWidth(), Icons.phone) { Remote.here() }
                }
            }
            if (s.next.isNotEmpty()) item("next") { Section("Далее") }
            items(s.next.size, key = { "q:${s.next[it].i}:${s.next[it].id}" }) { k ->
                val q = s.next[k]
                val x = Remote.tracks[q.id]
                Row(Modifier.fillMaxWidth().press(depth = 0.98f) { Remote.go(q) }.padding(horizontal = 16.dp).defaultMinSize(minHeight = 64.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    Art(x?.art("t120x120") ?: "", Modifier.size(48.dp))
                    Column(Modifier.weight(1f)) { T(x?.title ?: "Трек", Type.row, C.ink, 1); T(x?.artist ?: "", Type.small, C.muted, 1) }
                }
            }
        }
        item("forget") { Link("Отключить этот телефон от компьютера", modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) { Remote.forget(); Nav.back() } }
    }
}
