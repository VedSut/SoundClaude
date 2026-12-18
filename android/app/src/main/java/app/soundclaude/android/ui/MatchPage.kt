package app.soundclaude.android.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import app.soundclaude.android.audio.Player
import app.soundclaude.android.core.Api
import app.soundclaude.android.core.ScError
import app.soundclaude.android.core.Track
import app.soundclaude.android.core.User
import app.soundclaude.android.core.art
import app.soundclaude.android.core.explain
import app.soundclaude.android.core.plural
import app.soundclaude.android.core.userOf
import app.soundclaude.android.features.Account
import app.soundclaude.android.features.Lists
import app.soundclaude.android.features.Match
import app.soundclaude.android.features.Say
import app.soundclaude.android.features.act
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay

private fun likesWord(n: Int) = "$n ${plural(n.toLong(), "лайк", "лайка", "лайков")}"

/** A profile link, typed or scanned, opens the comparison with its owner. */
fun openMatch(link: String) = act {
    val u = userOf(Api.resolve(link)) ?: return@act "Это ссылка не на профиль."
    if (u.id == Account.me?.id) return@act "Это ваш собственный профиль."
    Nav.go("match", u.id.toString()); null
}

@Composable
fun MatchPage(id: String) { if (id.isEmpty()) MatchAsk() else MatchShow(id) }

private class People(val q: String, val users: List<User>, val bad: String? = null)

@Composable
private fun MatchAsk() {
    val ctx = LocalContext.current
    val q = kept("q") { mutableStateOf("") }
    val found = kept("res") { mutableStateOf<People?>(null) }
    LaunchedEffect(q.value) {
        val s = q.value.trim()
        if (s.isEmpty()) { found.value = null; return@LaunchedEffect }
        if (found.value?.q == s) return@LaunchedEffect
        delay(320)
        if (Api.linkOf(s) != null) { q.value = ""; openMatch(s); return@LaunchedEffect }
        found.value = try { People(s, Api.page("/search/users", mapOf("q" to s, "limit" to "8")).items.mapNotNull(::userOf).filter { it.id != Account.me?.id }) }
            catch (e: ScError) { People(s, emptyList(), e.code) }
    }
    PageList {
        item("title") {
            BackRow(); PageTitle("Совпадение вкусов")
            Column(Modifier.padding(horizontal = 16.dp), Arrangement.spacedBy(14.dp)) {
                T("Введите имя друга, вставьте ссылку на его профиль или отсканируйте QR-код с его компьютера. Лайки на SoundCloud открыты всем, другу ничего включать не нужно.", color = C.muted)
                Field(q.value, "Имя или ссылка на профиль", icon = Icons.search) { q.value = it }
                Wrap {
                    Btn("Сканировать QR", Kind.Signal) { Scan.match = true; Scan.open = true }
                    Account.me?.permalink_url?.let { Btn("Отправить мою ссылку") { shareText(ctx, it) } }
                }
            }
        }
        if (q.value.isBlank()) return@PageList
        val f = found.value
        if (f == null) item("wait") { Waiting() }
        else if (f.users.isEmpty()) item("none") { Empty("Никого не нашлось", f.bad?.let(::explain) ?: "Попробуйте написать иначе или вставьте ссылку.") }
        else items(f.users.size, key = { "u:${f.users[it].id}" }) { i ->
            val u = f.users[i]
            Row(Modifier.fillMaxWidth().press(depth = 0.98f) { Nav.go("match", u.id.toString()) }.padding(horizontal = 16.dp).defaultMinSize(minHeight = 64.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Art(u.art("t120x120"), Modifier.size(48.dp), round = true)
                Column(Modifier.weight(1f)) { T(u.username, Type.row, C.ink, 1); u.likes_count?.let { T(likesWord(it.toInt()), Type.small, C.muted, 1) } }
            }
        }
    }
}

private class Compared(val friend: User, val a: List<Track>, val b: List<Track>) { val r = Match.compare(a, b); val mix = Match.blend(a, b, r).filter { it.playable } }

@Composable
private fun MatchShow(id: String) {
    val got = load("match") {
        val me = Account.me?.id?.toString() ?: throw ScError("not_logged_in")
        coroutineScope {
            val u = async { Api.obj<User>("/users/$id") }; val a = async { Match.likes(me) }; val b = async { Match.likes(id) }
            Compared(u.await(), a.await(), b.await())
        }
    }
    val saved = kept("saved") { mutableStateOf(false) }
    PageList {
        item("title") { BackRow(); PageTitle("Совпадение вкусов") }
        when (got) {
            is Got.Wait -> item("wait") { T("Сравниваю лайки…", color = C.muted, modifier = Modifier.padding(horizontal = 16.dp)); Waiting() }
            is Got.Bad -> item("bad") { Failed(got.code) }
            is Got.Ok -> {
                val x = got.v; val u = x.friend; val r = x.r; val me = Account.me
                if (x.a.isEmpty() || x.b.isEmpty()) { item("none") { Empty("Сравнивать пока нечего", if (x.a.isEmpty()) "У вас ещё нет лайков." else "У ${u.username} нет открытых лайков.") }; return@PageList }
                item("head") {
                    Column(Modifier.padding(horizontal = 16.dp), Arrangement.spacedBy(14.dp)) {
                        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
                            Art(me?.art() ?: "", Modifier.size(72.dp), round = true); T("${r.percent}%", Type.huge, C.ink, 1); Art(u.art(), Modifier.size(72.dp), round = true)
                        }
                        T("${me?.username} и ${u.username}", Type.section, C.ink)
                        T("Общих треков: ${r.tracks.size}, общих исполнителей: ${r.artists.size}. Сравнили ${likesWord(x.a.size)} и ${likesWord(x.b.size)}." +
                            if (minOf(x.a.size, x.b.size) < 20) " Лайков пока мало, поэтому процент очень приблизительный." else "", color = C.muted)
                        Wrap {
                            Btn("Слушать плейлист на двоих", Kind.Signal, icon = Icons.play, enabled = x.mix.isNotEmpty()) { Player.shuffle(false); Player.playList(x.mix, 0) }
                            Btn(if (saved.value) "Сохранён" else "Сохранить его", enabled = !saved.value && x.mix.isNotEmpty()) { Lists.create("На двоих с ${u.username}".take(100), x.mix); saved.value = true; Say("Сохранено в разделе «Плейлисты»") }
                        }
                    }
                }
                if (r.artists.isNotEmpty()) item("artists") {
                    val by = r.artists.associateBy { it.user.id }
                    Section("Общие исполнители"); Users(r.artists.take(12).map { it.user }) { s -> by[s.id]?.let { "лайков: ${it.mine} и ${it.theirs}" } ?: "" }
                }
                if (r.tracks.isNotEmpty()) { item("both") { Section("Нравится обоим") }; tracks(r.tracks.take(100), "both") }
                item("mix") { Section("Плейлист на двоих") }; tracks(x.mix, "mix")
            }
        }
    }
}
