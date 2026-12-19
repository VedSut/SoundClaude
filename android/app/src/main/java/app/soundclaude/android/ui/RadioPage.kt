package app.soundclaude.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleStartEffect
import app.soundclaude.android.core.art
import app.soundclaude.android.features.Radio
import app.soundclaude.android.features.Say
import app.soundclaude.android.features.Together

/** A friend's radio code, typed or scanned. */
fun addRadio(code: String) { Say(Radio.add(code) ?: "Друг добавлен"); Nav.go("radio") }

@Composable
fun RadioPage() {
    LifecycleStartEffect(Unit) { Radio.watch(); onStopOrDispose { Radio.rest() } }
    val ctx = LocalContext.current
    val text = kept("code") { mutableStateOf("") }
    val friends = Radio.conf.friends
    fun add() { val bad = Radio.add(text.value); if (bad == null) text.value = "" else Say(bad) }

    PageList {
        item("title") { BackRow(); PageTitle("Радио друзей") }
        if (friends.isEmpty()) item("none") { Empty("Здесь будет видно, что слушают друзья", "Попросите друга включить своё радио и прислать код. Когда он слушает музыку, вы сможете подключиться в одно нажатие.") }
        items(friends.size, key = { "r:${friends[it].room}" }) { i ->
            val f = friends[i]; val u = Radio.people[f.user]; val now = Radio.live(f); val t = now?.track
            val name = u?.username ?: "Друг"
            Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 6.dp, top = 8.dp, bottom = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Art(u?.art("t120x120") ?: "", Modifier.size(48.dp), round = true)
                Column(Modifier.weight(1f)) {
                    T(name, Type.row, C.ink, 1)
                    T(if (now == null) "Не в сети" else if (t == null) "Ничего не играет" else "${if (now.playing) "Слушает" else "На паузе"}: ${t.title} · ${t.artist}", Type.small, C.muted, 2)
                }
                if (Together.tuned == f.room) Btn("Выключить", Kind.Ink) { Together.untune() }
                else Btn("Слушать", Kind.Signal, enabled = t != null) { Radio.listen(f) }
                IconBtn(Icons.cross, "Убрать $name", tint = C.muted, size = 40.dp, glyph = 18.dp) { confirm("Убрать $name?", "Чтобы вернуть это радио, понадобится код.", "Убрать", true) { Radio.remove(f) } }
            }
        }
        item("add") {
            Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), Arrangement.spacedBy(10.dp)) {
                Field(text.value, "Код радио от друга", onDone = { add() }) { text.value = it }
                Wrap {
                    Btn("Добавить", Kind.Ink, enabled = text.value.isNotBlank()) { add() }
                    Btn("Сканировать QR") { Scan.radio = true; Scan.open = true }
                }
            }
        }
        item("mine") {
            Column(Modifier.padding(12.dp).fillMaxWidth().clip(box(26.dp)).background(C.surface).padding(18.dp), Arrangement.spacedBy(12.dp)) {
                T("Моё радио", Type.group, C.p.title)
                Row(Modifier.fillMaxWidth().press(depth = 0.985f) { Radio.switch() }, Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) { T("Делиться тем, что я слушаю", Type.strong, C.ink); T("Друзья с вашим кодом увидят трек, который у вас играет, и смогут слушать вместе с вами. Без кода этого не видит никто, даже сервер.", Type.small, C.muted) }
                    Switch(Radio.conf.on)
                }
                if (Radio.conf.on) {
                    T(if (Radio.listeners > 0) "Друзья на связи" else "Пока никто не подключён", Type.small, C.muted)
                    Wrap {
                        Btn("Отправить код", Kind.Signal) { shareText(ctx, Radio.code) }
                        Btn("Скопировать") { copy(ctx, Radio.code, "Код скопирован, отправьте его другу") }
                        Btn("Новый код") { confirm("Сменить код?", "Старый код перестанет работать у всех друзей. Новый нужно будет отправить заново.", "Сменить", true) { Radio.renew() } }
                    }
                }
            }
        }
    }
}
