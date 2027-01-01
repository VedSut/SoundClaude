package app.soundclaude.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import app.soundclaude.android.audio.Player
import app.soundclaude.android.core.Api
import app.soundclaude.android.core.Page
import app.soundclaude.android.core.Playlist
import app.soundclaude.android.core.Prefs
import app.soundclaude.android.core.ScError
import app.soundclaude.android.core.Track
import app.soundclaude.android.core.User
import app.soundclaude.android.core.art
import app.soundclaude.android.core.countWord
import app.soundclaude.android.core.fmtCount
import app.soundclaude.android.core.fmtLong
import app.soundclaude.android.core.fmtTime
import app.soundclaude.android.core.json
import app.soundclaude.android.core.playlistOf
import app.soundclaude.android.core.plural
import app.soundclaude.android.core.ru
import app.soundclaude.android.core.trackOf
import app.soundclaude.android.core.tracksWord
import app.soundclaude.android.core.userOf
import app.soundclaude.android.features.Account
import app.soundclaude.android.features.Blocked
import app.soundclaude.android.features.Cache
import app.soundclaude.android.features.Dig
import app.soundclaude.android.features.Folders
import app.soundclaude.android.features.Lists
import app.soundclaude.android.features.Mine
import app.soundclaude.android.features.Offline
import app.soundclaude.android.features.Remote
import app.soundclaude.android.features.Pictures
import app.soundclaude.android.features.Playlists
import app.soundclaude.android.features.Rescue
import app.soundclaude.android.features.Say
import app.soundclaude.android.features.Stats
import app.soundclaude.android.features.Taste
import app.soundclaude.android.features.act
import app.soundclaude.android.features.openOutside
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private val PAGED = mapOf("linked_partitioning" to "1")

// ---------------------------------------------------------------- feed
private val SELECTIONS = mapOf(
    "personalized-tracks" to "Похоже на то, что вам нравится", "recently-played" to "Возвращайтесь к этому", "your-moods" to "Миксы для вас",
    "personalized-albums" to "Альбомы для вас", "artist-stations" to "Станции исполнителей", "made-for-you" to "Сделано для вас",
    "personalised-curated-global" to "Подборки SoundCloud", "your-playback" to "Ваш год в SoundCloud",
    "trending-by-genre-playlists" to "В тренде по жанрам", "buzzing" to "Исполнители на подъёме")

private class Pile(val key: String, val title: String, val items: List<Playlist>)
private suspend fun mixed(): List<Pile> = Cache.get("mixed", 600_000) {
    Api.page("/mixed-selections", mapOf("limit" to "10")).items.mapNotNull { sel ->
        val key = sel["id"]?.jsonPrimitive?.contentOrNull?.split(":")?.getOrNull(2) ?: ""
        val title = SELECTIONS[key] ?: sel["title"]?.jsonPrimitive?.contentOrNull ?: ""
        val seen = HashSet<String>()                                  // SoundCloud sometimes repeats a card inside a selection
        val items = (((sel["items"] as? JsonObject)?.get("collection") as? JsonArray) ?: JsonArray(emptyList())).filterIsInstance<JsonObject>().mapNotNull(::playlistOf)
            .filter { it.key.isNotEmpty() && !Blocked.hasUser(it.user?.id) && seen.add(it.name.lowercase()) }
        if (title.isEmpty() || items.isEmpty()) null else Pile(key, title, items.distinctBy { it.key }.take(14))
    }
}

private fun greeting(): String { val h = LocalTime.now().hour; return if (h < 5) "Доброй ночи" else if (h < 12) "Доброе утро" else if (h < 18) "Добрый день" else if (h < 23) "Добрый вечер" else "Доброй ночи" }
private fun firstName(u: User?) = (u?.first_name?.ifBlank { null } ?: u?.full_name?.split(" ")?.first()?.ifBlank { null } ?: u?.username ?: "").trim()

@Composable
fun FeedPage() {
    val stream = load("stream") { Cache.get("stream", 60_000) { Feed(Api.page("/stream", PAGED + ("limit" to "40")), Blocked::keep) } }
    val recent = load("recent") { Cache.get("recent", 30_000) { Api.page("/me/play-history/tracks", PAGED + ("limit" to "12")).items.mapNotNull(::trackOf) } }
    val mix = load("mixed") { mixed() }
    val rec = (recent.ok ?: emptyList()).filter { !Blocked.has(it) }.distinctBy { it.id }.take(6)
    val news = stream.ok
    val cur = Player.current?.track
    val heroList = if (news != null && news.tracks.isNotEmpty()) news.tracks else rec
    val hero = cur ?: heroList.firstOrNull()
    PageList {
        item("title") { PageTitle(greeting() + firstName(Account.me).let { if (it.isEmpty()) "" else ", $it" }) }
        if (hero != null) item("hero") {
            Hero(hero, if (cur != null) "Сейчас играет" else if (heroList !== rec) "Свежее в ленте" else "Продолжить слушать") { p ->
                if (cur != null) { if (p != null) Player.seek(p) else Player.toggle() }
                else Player.playList(heroList.toList(), 0, p, if (heroList !== rec) news else null)
            }
        }
        if (listOf(stream, recent, mix).all { it is Got.Bad }) { item("bad") { Failed((stream as Got.Bad).code) }; return@PageList }
        if (rec.isNotEmpty()) { item("recent") { Section("Недавно слушали") }; tracks(rec, "r") }
        when (mix) { is Got.Wait -> item("wait") { Waiting() }; is Got.Ok -> for (s in mix.v) item("s:" + s.key + s.title) { Shelf(s.title, s.items) }; else -> {} }
        if (news != null) {
            if (news.tracks.isNotEmpty()) { item("news") { Section("Новое от тех, на кого вы подписаны") }; feed(news, "n") }
            else item("nonews") { val ctx = LocalContext.current
                Empty("Здесь появятся новинки от ваших подписок", "Подпишитесь на исполнителей на SoundCloud, и их новые треки будут приходить сюда.", "Найти исполнителей") { openOutside(ctx, "https://soundcloud.com/discover") } }
        }
    }
}

@Composable
private fun Hero(t: Track, kicker: String, run: (Float?) -> Unit) {
    val isCur = Player.current?.track?.id == t.id
    val tint by produceState(C.surface, t.id) { Pictures.load(t.art("t67x67"))?.let { value = Color(Pictures.average(it)) } }
    Column(Modifier.padding(horizontal = 12.dp).fillMaxWidth().clip(box(26.dp)).background(C.mix(tint, C.surface, 0.24f)).padding(16.dp), Arrangement.spacedBy(14.dp)) {
        Row(Modifier.then(if (isCur) Modifier.clickable { Nav.stage = true } else Modifier), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
            Art(t.art("t300x300"), Modifier.size(92.dp), 16.dp)
            Column(Modifier.weight(1f)) {
                T(kicker, Type.small, C.muted); T(t.title, Type.section, C.ink, 2, Modifier.padding(vertical = 3.dp))
                T(t.artist, Type.small, C.text, 1, t.user?.let { u -> Modifier.press { Nav.go("user", u.id.toString()) } } ?: Modifier)
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            PlayBtn(52.dp, isCur && Player.playing, isCur && Player.loading) { run(null) }
            Wave(peaksOf(t), Modifier.weight(1f).height(54.dp), 3f, 2.2f, 3f, live = isCur && Player.playing, rev = if (isCur) Player.seeks else null, onSeek = { run(it) }) { if (isCur) Player.progress else 0f }
        }
    }
}

// ---------------------------------------------------------------- likes
private suspend fun likesFeed() = Cache.get("likes", 60_000) { Feed(Api.page("/users/${Account.me?.id}/track_likes", PAGED + ("limit" to "50"))) }

@Composable
private fun LikeTabs(now: String, set: (String) -> Unit) = Chips(Modifier.padding(bottom = 10.dp)) {
    Chip("Все", now == "") { set("") }; Chip("Забытые", now == "old") { set("old") }
    Chip(if (Rescue.gone.isEmpty()) "Пропали" else "Пропали ${Rescue.gone.size}", now == "gone") { set("gone") }
    for (f in Folders.all) Chip(f.name, now == f.id, onLong = { editFolder(f, set) }) { set(f.id) }
    Chip("Новая папка") { newFolder { set(it) } }
}
private fun editFolder(f: Folders.Folder, set: (String) -> Unit) = menu(f.name, listOf(
    Item("Переименовать") { askText("Переименовать папку", f.name, "Название", "Сохранить") { Folders.rename(f.id, it) } },
    Item("Удалить папку (треки останутся в лайках)") { set(""); Folders.remove(f.id); Say("Папка «${f.name}» удалена") }))

@Composable
fun LikesPage() {
    val tab = kept("tab") { mutableStateOf(LocalRouteArg.value) }
    val set = { x: String -> tab.value = x }
    when (val f = tab.value) {
        "" -> AllLikes(set)
        "old" -> OldLikes(set)
        "gone" -> GoneLikes(set)
        else -> FolderPage(Folders.get(f), set)
    }
}
private object LocalRouteArg { val value get() = Nav.now.takeIf { it.name == "likes" }?.arg ?: "" }

@Composable
private fun AllLikes(set: (String) -> Unit) {
    val got = load("likes") { likesFeed() }
    val q = kept("q") { mutableStateOf("") }; val sort = kept("sort") { mutableStateOf("new") }
    val found = kept("found") { mutableStateOf<List<Track>?>(null) }
    val f = got.ok
    LaunchedEffect(q.value, sort.value, f) {
        if (f == null) return@LaunchedEffect
        if (q.value.isBlank() && sort.value == "new") { found.value = null; return@LaunchedEffect }
        delay(220)
        val all = f.whole()                        // searching needs the whole list, not only what has been scrolled to
        found.value = Lists.arrange(all, q.value.trim(), sort.value)
    }
    PageList {
        if (f == null || f.tracks.isEmpty()) {
            item("title") { PageTitle("Лайки"); LikeTabs("", set) }
            when (got) { is Got.Wait -> item { Waiting() }; is Got.Bad -> item { Failed(got.code) }
                else -> item { Empty("Здесь будут треки, которые вам понравились", "Нажмите на сердце рядом с треком, и он сохранится в этом списке.") } }
            return@PageList
        }
        item("head") {
            BigHead(f.tracks.map { it.art("t300x300") }.filter { it.isNotEmpty() }.take(4), "Лайки", tracksWord((Account.me?.likes_count ?: f.tracks.size.toLong()).toInt()),
                save = { Say("Загружаю список лайков…"); f.whole() }) { found.value ?: f.tracks.toList() }
            if (Account.waiting > 0) T("Ждут отправки в SoundCloud: ${Account.waiting}. Приложение отправит их само.", Type.small, C.muted, modifier = Modifier.padding(start = 16.dp, end = 16.dp, bottom = 10.dp))
            LikeTabs("", set)
            Row(Modifier.padding(horizontal = 16.dp).padding(bottom = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                Field(q.value, "Найти в лайках", Modifier.weight(1f), icon = Icons.search) { q.value = it }
                Box(Modifier.size(48.dp).press("Порядок") { menu("Порядок", Lists.sorts.map { (id, n) -> Item(n, id == sort.value) { sort.value = id } }) }.clip(box(24.dp)).background(if (sort.value == "new") C.surface else C.ink), contentAlignment = Alignment.Center) {
                    Glyph(Icons.settings, 22.dp, if (sort.value == "new") C.text else C.onInk)
                }
            }
        }
        val l = found.value
        if (q.value.isBlank() && sort.value == "new") feed(f, "l")
        else if (l == null) item { Waiting() }
        else if (l.isEmpty()) item { Empty("В лайках такого нет", "По запросу «${q.value}» ничего не нашлось.") }
        else tracks(l, "lf")
    }
}

@Composable
private fun OldLikes(set: (String) -> Unit) {
    val got = load("old") { val recent = Stats.recent(60); Taste.shuffle(likesFeed().whole().filter { it.playable && it.key !in recent }).take(40) }
    PageList {
        item("title") { PageTitle("Лайки"); LikeTabs("old", set) }
        when (got) {
            is Got.Wait -> item { Waiting() }; is Got.Bad -> item { Failed(got.code) }
            is Got.Ok -> if (got.v.isEmpty()) item { Empty("Забытых треков нет", "Все ваши лайки звучали за последние два месяца.") } else {
                item("head") { BigHead(got.v.map { it.art("t300x300") }.filter { it.isNotEmpty() }.take(4), "Забытые", "Лайкнуты, но не включались в SoundClaude последние два месяца", save = { got.v }) { got.v } }
                tracks(got.v, "o")
            }
        }
    }
}

@Composable
private fun FolderPage(f: Folders.Folder?, set: (String) -> Unit) {
    if (f == null) { LaunchedEffect(Unit) { set("") }; return }
    PageList {
        item("title") { PageTitle("Лайки"); LikeTabs(f.id, set) }
        if (f.tracks.isEmpty()) item { Empty("В папке «${f.name}» пока пусто", "Откройте меню у трека (три точки), нажмите «В папку» и выберите эту папку.", "Переименовать или удалить") { editFolder(f, set) } }
        else {
            item("head") { BigHead(f.tracks.map { it.art("t300x300") }.filter { it.isNotEmpty() }.take(4), f.name, tracksWord(f.tracks.size), save = { f.tracks }, extra = { Btn("Изменить") { editFolder(f, set) } }) { f.tracks } }
            tracks(f.tracks, "f")
        }
    }
}

@Composable
private fun GoneLikes(set: (String) -> Unit) {
    val me = Account.me ?: return
    var busy by remember { mutableStateOf(false) }
    val found = remember { mutableStateMapOf<String, Got<List<Track>>>() }
    val day = remember { DateTimeFormatter.ofPattern("d MMMM", ru).withZone(ZoneId.systemDefault()) }
    PageList {
        item("title") {
            PageTitle("Лайки"); LikeTabs("gone", set)
            Column(Modifier.padding(16.dp), Arrangement.spacedBy(12.dp)) {
                T(if (Rescue.gone.isEmpty()) "Пока всё на месте. SoundClaude запоминает ваши лайки, и если трек удалят или закроют, он появится здесь." else "Эти треки были у вас в лайках, но на SoundCloud их больше не послушать.", color = C.muted)
                Btn(if (busy) "Проверяю…" else "Проверить сейчас", enabled = !busy) {
                    busy = true
                    Player.main.launch {
                        try { if (Rescue.scan(me.id, true) == 0) Say("Новых пропаж нет") } catch (_: ScError) { Say("Не получилось проверить. Попробуйте позже") }
                        busy = false
                    }
                }
            }
        }
        for (g in Rescue.gone) {
            item("g:" + g.id) {
                Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(8.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Art(g.art, Modifier.size(48.dp))
                        Column { T(g.title, Type.row, C.ink, 1); T(listOf(g.artist, Rescue.why[g.why] ?: "удалён", "замечено " + day.format(Instant.ofEpochMilli(g.found))).filter { it.isNotEmpty() }.joinToString(", "), Type.small, C.muted, 2) }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Btn("Найти перезалив", Kind.Ink, enabled = found[g.id] !is Got.Wait) {
                            found[g.id] = Got.Wait
                            Player.main.launch { found[g.id] = try { Got.Ok(Rescue.search(g)) } catch (e: ScError) { Got.Bad(e.code) } }
                        }
                        Btn("Убрать") { Rescue.hide(g) }
                    }
                    when (val r = found[g.id]) {
                        is Got.Wait -> T("Ищу…", Type.small, C.muted); is Got.Bad -> T("Поиск не ответил. Попробуйте ещё раз.", Type.small, C.muted)
                        is Got.Ok -> if (r.v.isEmpty()) T("Перезалива не нашлось. Можно проверить ещё раз позже.", Type.small, C.muted); else -> {}
                    }
                }
            }
            found[g.id]?.ok?.let { tracks(it, "gf" + g.id) }
        }
    }
}

// ---------------------------------------------------------------- playlists
@Composable
fun PlaylistsPage() {
    val me = Account.me ?: return
    val local = Lists.all
    val own = load("own") { Cache.get("own", 120_000) { Api.page("/users/${me.id}/playlists_without_albums", PAGED + ("limit" to "50")).items.mapNotNull(::playlistOf) } }
    val lib = load("library") { Cache.get("library", 120_000) { Api.page("/me/library/all", PAGED + ("limit" to "50")).items.mapNotNull(::playlistOf) } }
    val mix = load("mixed") { mixed() }
    val mine = own.ok ?: emptyList(); val ids = mine.mapTo(HashSet()) { it.key }
    val saved = (lib.ok ?: emptyList()).filter { it.key !in ids && it.user?.id != me.id }.distinctBy { it.key }
    PageList {
        item("title") { PageTitle("Плейлисты") { Btn("Новый", Kind.Ink, icon = Icons.plus) { newList("Создать") { Lists.create(it); Say("Создан плейлист «$it»") } } } }
        if (local.isEmpty() && own is Got.Bad && lib is Got.Bad) { item { Failed(own.code) }; return@PageList }
        grid("Ваши", local); grid("Ваши на SoundCloud", mine); grid("Сохранённые", saved)
        if (own is Got.Wait || lib is Got.Wait) item { Waiting() }
        else if (local.isEmpty() && mine.isEmpty() && saved.isEmpty()) item { Empty("Своих плейлистов пока нет", "Создайте первый кнопкой выше или поставьте лайк чужому на SoundCloud, и он появится здесь. А пока послушайте миксы, которые SoundCloud собрал для вас.") }
        for (s in mix.ok ?: emptyList()) if (s.key in setOf("your-moods", "made-for-you", "artist-stations", "personalized-albums")) item("s:" + s.key) { Shelf(s.title, s.items) }
    }
}
private fun LazyListScope.grid(title: String, list: List<Playlist>) {
    if (list.isEmpty()) return
    item("h:$title") { Section(title) }
    items(count = (list.size + 1) / 2, key = { "g:$title:${list[it * 2].key}" }) { r ->
        Row(Modifier.padding(horizontal = 16.dp, vertical = 7.dp), Arrangement.spacedBy(14.dp)) { for (i in r * 2..r * 2 + 1) Box(Modifier.weight(1f)) { list.getOrNull(i)?.let { PlCard(it) } } }
    }
}

@Composable
fun PlaylistPage(id: String) {
    val local = Lists.isLocal(id)
    val got = if (local) try { Lists.open(id).let { Got.Ok(Playlists.Full(it, it.tracks ?: emptyList())) } } catch (e: ScError) { Got.Bad(e.code) } else load("pl") { Playlists.load(id) }
    PageList {
        item("back") { BackRow() }
        when (got) {
            is Got.Wait -> item { Waiting() }; is Got.Bad -> item { Failed(got.code) }
            is Got.Ok -> {
                val pl = got.v.pl; val list = got.v.tracks
                item("head") {
                    BigHead(listOf(pl.art()).filter { it.isNotEmpty() }, pl.name, tracksWord(pl.track_count ?: list.size) + (pl.duration?.takeIf { it > 0 }?.let { ", " + fmtLong(it / 1000.0) } ?: ""),
                        if (pl.system) pl.sub else pl.user?.username ?: "", pl.user?.takeIf { !pl.system }?.let { u -> { Nav.go("user", u.id.toString()) } }, save = { list }, extra = {
                            if (local) {
                                Btn("Переименовать") { askText("Переименовать плейлист", pl.title, "Название", "Сохранить") { Lists.rename(id, it); Say("Плейлист переименован") } }
                                Btn("Удалить") { confirm("Удалить плейлист?", "«${pl.title}» исчезнет насовсем. Сами треки на SoundCloud останутся.", "Удалить", true) { Nav.back(); Lists.remove(id); Say("Плейлист удалён") } }
                            }
                        }) { list }
                }
                if (list.isEmpty()) item { Empty("В плейлисте нет треков", if (local) "Откройте меню «Ещё» у любого трека и выберите «Добавить в плейлист»." else "Автор пока ничего сюда не добавил.") }
                tracks(list, "p", ownList = if (local) id else null)
            }
        }
    }
}

// ---------------------------------------------------------------- artist
@Composable
fun UserPage(id: String) {
    val got = load("user") { Cache.get("user:$id", 300_000) { Api.obj<User>("/users/$id") } }
    val top = load("top") { Api.page("/users/$id/toptracks", PAGED + ("limit" to "10")).items.mapNotNull(::trackOf) }
    val all = load("all") { Feed(Api.page("/users/$id/tracks", PAGED + ("limit" to "30"))) }
    val sets = load("sets") { Api.page("/users/$id/playlists_without_albums", PAGED + ("limit" to "20")).items.mapNotNull(::playlistOf).distinctBy { it.key } }
    val albums = load("albums") { Api.page("/users/$id/albums", PAGED + ("limit" to "20")).items.mapNotNull(::playlistOf).distinctBy { it.key } }
    val ctx = LocalContext.current
    PageList {
        item("back") { BackRow() }
        when (got) {
            is Got.Wait -> item { Waiting() }; is Got.Bad -> item { Failed(got.code) }
            is Got.Ok -> {
                val u = got.v; val best = top.ok?.ifEmpty { null } ?: all.ok?.tracks ?: emptyList()
                item("head") {
                    val banner = u.visuals?.visuals?.firstOrNull()?.visual_url
                    Box(Modifier.fillMaxWidth().padding(horizontal = 12.dp)) {
                        if (banner != null) Art(banner, Modifier.fillMaxWidth().height(130.dp), 22.dp) else Box(Modifier.fillMaxWidth().height(84.dp).clip(box(22.dp)).background(C.surface))
                        Art(u.art("t500x500"), Modifier.align(Alignment.BottomStart).offset(x = 14.dp, y = 44.dp).size(104.dp), round = true)
                    }
                    Column(Modifier.padding(horizontal = 16.dp).padding(top = 56.dp), Arrangement.spacedBy(14.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) { Title(u.username, Modifier.weight(1f, false)); if (u.verified) Glyph(Icons.verified, 24.dp, C.signal) }
                        Row(horizontalArrangement = Arrangement.spacedBy(24.dp)) {
                            u.followers_count?.let { Stat(fmtCount(it), countWord(it, "подписчик", "подписчика", "подписчиков", false)) }
                            u.track_count?.takeIf { it > 0 }?.let { Stat(fmtCount(it), countWord(it, "трек", "трека", "треков", false)) }
                        }
                        listOfNotNull(u.city, u.country_code).filter { it.isNotBlank() }.joinToString(", ").let { if (it.isNotEmpty()) T(it, Type.small, C.muted) }
                        Wrap {
                            Btn("Слушать", Kind.Signal, icon = Icons.play) { val i = best.indexOfFirst { it.playable }; if (i >= 0) { Player.shuffle(false); Player.playList(best.toList(), i) } }
                            Btn("Перемешать", icon = Icons.shuffle) { Player.playShuffled(best.toList()) }
                            if (u.id != Account.me?.id) { Follow(u); Btn("Сравнить вкусы") { Nav.go("match", u.id.toString()) } }
                            Btn("На SoundCloud") { openOutside(ctx, u.permalink_url) }
                        }
                    }
                }
                top.ok?.let { l -> if (l.isNotEmpty()) { item("t") { Section("Популярное") }; tracks(l, "t") } else if (all.ok?.tracks?.isEmpty() == true) item("none") { Empty("Треков пока нет", "Этот исполнитель ещё ничего не выложил или скрыл треки.") } }
                albums.ok?.let { item("al") { Shelf("Альбомы", it) } }
                sets.ok?.let { item("st") { Shelf("Плейлисты", it) } }
                all.ok?.let { if (it.tracks.isNotEmpty()) { item("a") { Section("Все треки") }; feed(it, "a") } }
            }
        }
    }
}

@Composable
private fun Follow(u: User) {
    val ctx = LocalContext.current
    var on by remember { mutableStateOf<Boolean?>(null) }
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(u.id) { on = try { Account.follows(u.id) } catch (_: ScError) { null } }
    Btn(if (on == true) "Вы подписаны" else "Подписаться", if (on == true) Kind.Ink else Kind.Ghost, enabled = on != null && !busy) {
        val to = on != true; on = to; busy = true
        Player.main.launch {
            try { Account.follow(u, to); Say(if (to) "Вы подписались на ${u.username}" else "Вы отписались от ${u.username}") }
            catch (e: ScError) { on = !to; Say(app.soundclaude.android.core.explain(e.code)); if (e.code == "needs_site") openOutside(ctx, u.permalink_url) }
            busy = false
        }
    }
}

// ---------------------------------------------------------------- search
private val GENRES = listOf(
    Triple("Хип-хоп", "hip hop", 0xFFFF5500), Triple("Электроника", "electronic", 0xFF2F6BFF), Triple("Метал", "metal", 0xFF8A93A0), Triple("Лоу-фай", "lofi", 0xFFF2B705),
    Triple("Фонк", "phonk", 0xFFE0245E), Triple("Хаус", "house", 0xFF00A37A), Triple("Техно", "techno", 0xFF5B6470), Triple("Рок", "rock", 0xFFC0392B),
    Triple("Инди", "indie", 0xFF14B8A6), Triple("Драм-н-бейс", "drum and bass", 0xFFFF8A00), Triple("Джаз", "jazz", 0xFF1F4E79), Triple("Эмбиент", "ambient", 0xFF8FB8DE))
private fun recentQ(): List<String> = Prefs["recentQ"]?.let { runCatching { json.decodeFromString<List<String>>(it) }.getOrNull() } ?: emptyList()
private fun rememberQ(q: String) { Prefs["recentQ"] = json.encodeToString((listOf(q) + recentQ().filter { !it.equals(q, true) }).take(8)) }

private class Found(val q: String, val users: List<User>, val tracks: Feed?, val bad: String? = null)

@Composable
fun SearchPage() {
    val q = kept("q") { mutableStateOf("") }
    val found = kept("res") { mutableStateOf<Found?>(null) }
    val mine = kept("mine") { mutableStateOf<List<Track>>(emptyList()) }
    val ctx = LocalContext.current; val focus = LocalFocusManager.current
    LaunchedEffect(q.value) {
        val s = q.value.trim()
        if (s.isEmpty()) { found.value = null; mine.value = emptyList(); return@LaunchedEffect }
        if (found.value?.q == s) return@LaunchedEffect
        delay(320)
        // a pasted link opens what it points at
        if (Api.linkOf(s) != null) { q.value = ""; openLink(ctx, s); return@LaunchedEffect }
        launch { mine.value = try { Account.me?.let { Mine.find(it, s) } ?: emptyList() } catch (_: ScError) { emptyList() } }
        val us = try { Api.page("/search/users", mapOf("q" to s, "limit" to "8")).items.mapNotNull(::userOf) } catch (_: ScError) { emptyList() }
        found.value = try { Found(s, us, Feed(Api.page("/search/tracks", PAGED + mapOf("q" to s, "limit" to "40")))) } catch (e: ScError) { Found(s, us, null, e.code) }
        delay(1500); if (found.value?.bad == null) rememberQ(s)
    }
    PageList {
        item("title") {
            PageTitle("Поиск")
            Field(q.value, "Трек, исполнитель или ссылка", Modifier.padding(horizontal = 16.dp), icon = Icons.search, action = ImeAction.Search, onDone = { focus.clearFocus() }) { q.value = it }
        }
        if (q.value.isBlank()) {
            val rec = recentQ()
            if (rec.isNotEmpty()) item("rec") { Section("Вы искали"); Wrap(Modifier.padding(horizontal = 16.dp)) { rec.forEach { x -> Chip(x) { q.value = x } } } }
            item("genres") {
                Section("Жанры")
                Column(Modifier.padding(horizontal = 16.dp), Arrangement.spacedBy(8.dp)) {
                    GENRES.chunked(2).forEach { pair -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { pair.forEach { (n, query, c) ->
                        Row(Modifier.weight(1f).press { q.value = query }.clip(box(18.dp)).background(C.surface).height(62.dp).padding(14.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                            Box(Modifier.size(6.dp, 30.dp).clip(box(3.dp)).background(Color(c))); T(n, Type.strong, C.ink, 1)
                        }
                    } } }
                }
            }
            return@PageList
        }
        if (mine.value.isNotEmpty()) { item("mine") { Section("В лайках и истории") }; tracks(mine.value, "m") }
        val f = found.value
        if (f == null) { item { Waiting() }; return@PageList }
        if (f.users.isNotEmpty()) item("users") { Section("Исполнители"); Users(f.users) }
        if (f.tracks == null) item { Failed(f.bad ?: "network") }
        else if (f.tracks.tracks.isEmpty()) item { Empty("Ничего не нашлось", "По запросу «${f.q}» треков нет. Попробуйте написать иначе.") }
        else { item("tracks") { Section("Треки") }; feed(f.tracks, "st") }
    }
}

// ---------------------------------------------------------------- more
@Composable
fun MorePage() = PageList {
    item("me") {
        PageTitle("Ещё")
        Account.me?.let { u ->
            Row(Modifier.padding(horizontal = 12.dp).fillMaxWidth().press(depth = 0.98f) { Nav.go("user", u.id.toString()) }.clip(box(26.dp)).background(C.surface).padding(14.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
                Art(u.art(), Modifier.size(60.dp), round = true); Column(Modifier.weight(1f)) { T(u.username, Type.section, C.ink, 1); T("Моя страница", Type.small, C.muted) }
            }
        }
        Column(Modifier.padding(12.dp).clip(box(26.dp)).background(C.surface).padding(vertical = 6.dp)) {
            Door(Icons.dig, "Раскопки", "Треки, которые почти никто не слышал") { Nav.go("dig") }
            Door(Icons.offline, "Офлайн", if (Offline.tracks.isEmpty()) "Музыка без интернета" else tracksWord(Offline.tracks.size)) { Nav.go("offline") }
            Door(Icons.shuffle, "Микс в дорогу", "15, 30 или 60 минут скачанной музыки") { journeyMenu() }
            Door(Icons.check, "Любимые моменты", "Вернуться к любимой секунде трека") { momentsMenu() }
            Door(Icons.stats, "Статистика", "Сколько и что вы слушали") { Nav.go("stats") }
            Door(Icons.heart, "Совпадение вкусов", "Сравнить лайки с другом") { Nav.go("match") }
            Door(Icons.radio, "Радио друзей", "Что друзья слушают прямо сейчас") { Nav.go("radio") }
            Door(Icons.people, "Слушать вместе", "Один трек на одной секунде с другом") { togetherSheet() }
            Door(Icons.phone, "Пульт", "Управлять музыкой на компьютере") { if (Remote.paired) Nav.go("remote") else { Scan.remote = true; Scan.open = true } }
            Door(Icons.computer, "Войти на компьютере", "Отсканировать QR-код с экрана SoundClaude") { Scan.open = true }
            Door(Icons.settings, "Настройки", "Звук, темы, мини-плеер, уведомления") { Nav.go("settings") }
        }
    }
}
@Composable
private fun Door(icon: Icon, head: String, text: String, onClick: () -> Unit) = Row(Modifier.fillMaxWidth().press(depth = 0.98f, onClick = onClick).defaultMinSize(minHeight = 64.dp).padding(horizontal = 18.dp, vertical = 8.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
    Glyph(icon, 24.dp, C.ink); Column(Modifier.weight(1f)) { T(head, Type.strong, C.ink); T(text, Type.small, C.muted, 2) }
}

// ---------------------------------------------------------------- offline
@Composable
fun OfflinePage() {
    val list = Offline.tracks
    PageList {
        item("back") { BackRow() }
        if (list.isNotEmpty()) item("journey") { Door(Icons.shuffle, "Микс в дорогу", "Подборка по времени из скачанных треков") { journeyMenu() } }
        if (list.isEmpty()) item("e") { PageTitle("Офлайн"); Empty("Здесь будут треки, которые играют без интернета", "Откройте меню у трека (три точки) и нажмите «Сохранить офлайн». Плейлист или лайки можно сохранить целиком кнопкой в их шапке.") }
        else { item("head") { BigHead(list.map { it.art("t300x300") }.filter { it.isNotEmpty() }.take(4), "Офлайн", "${tracksWord(list.size)}, ${maxOf(1, Offline.size / 1048576)} МБ") { list } }; tracks(list, "of") }
    }
}

// ---------------------------------------------------------------- statistics
@Composable
fun StatsPage() {
    val period = kept("period") { mutableStateOf("week") }
    val ctx = LocalContext.current
    val s = Stats.summary(period.value)
    PageList {
        item("title") {
            BackRow(); PageTitle("Статистика")
            Chips { for ((v, n) in listOf("week" to "Неделя", "month" to "Месяц", "all" to "Год")) Chip(n, period.value == v) { period.value = v } }
        }
        if (s.total < 30) { item { Empty("Здесь появится ваша музыка", "Слушайте как обычно. SoundClaude посчитает время, любимых исполнителей и треки. Всё хранится только на этом телефоне."); Box(Modifier.padding(horizontal = 16.dp)) { Btn("Итоги года", Kind.Signal) { yearSheet(ctx) } } }; return@PageList }
        item("sum") {
            Row(Modifier.padding(horizontal = 16.dp, vertical = 22.dp), Arrangement.spacedBy(26.dp)) {
                Stat(fmtLong(s.total), "слушали"); Stat("${s.tracks.size}", plural(s.tracks.size.toLong(), "трек", "трека", "треков")); Stat("${s.artists.size}", plural(s.artists.size.toLong(), "исполнитель", "исполнителя", "исполнителей"))
            }
            Wrap(Modifier.padding(horizontal = 16.dp)) { Btn("Итоги года", Kind.Signal) { yearSheet(ctx) }; Btn("Карточка месяца") { recapSheet(ctx) } }
            Section(if (period.value == "all") "Время по месяцам" else "Время по дням"); Chart(s.bars)
            Section("Любимые исполнители"); val sec = s.artists.associate { it.first.id to it.second }
            Users(s.artists.take(12).map { it.first }) { fmtLong(sec[it.id] ?: 0.0) }
            Section("Любимые треки")
        }
        val best = s.tracks.take(10).map { it.first }
        tracks(best, "b")
        item("foot") { Column(Modifier.padding(16.dp)) { T("Считается только на этом телефоне и никуда не отправляется.", Type.small, C.muted)
            Link("Очистить") { confirm("Очистить статистику?", "Вернуть её будет нельзя.", "Очистить", true) { Stats.clear() } } } }
    }
}

@Composable
private fun Chart(bars: List<Stats.Bar>) {
    var pick by remember(bars.size) { mutableStateOf<Int?>(null) }
    val top = bars.maxOf { it.sec }.coerceAtLeast(1.0)
    Column(Modifier.padding(horizontal = 12.dp).fillMaxWidth().clip(box(24.dp)).background(C.surface).padding(16.dp)) {
        val p = pick?.let { bars.getOrNull(it) }
        T(if (p == null) "Нажмите на столбик, чтобы увидеть время" else "${p.name}: ${if (p.sec < 1) "тишина" else fmtLong(p.sec)}", Type.small, if (p == null) C.muted else C.ink)
        Row(Modifier.padding(top = 12.dp).fillMaxWidth().height(130.dp), Arrangement.spacedBy(if (bars.size > 12) 2.dp else 7.dp), Alignment.Bottom) {
            bars.forEachIndexed { i, b ->
                Box(Modifier.weight(1f).fillMaxSize().press(b.name, depth = 1f) { pick = if (pick == i) null else i }, contentAlignment = Alignment.BottomCenter) {
                    Box(Modifier.fillMaxWidth().height((6 + 124 * (b.sec / top)).dp).clip(box(5.dp)).background(if (pick == i) C.ink else if (b.sec < 1) C.line else C.signal))
                }
            }
        }
        Row(Modifier.fillMaxWidth().padding(top = 6.dp), Arrangement.spacedBy(if (bars.size > 12) 2.dp else 7.dp)) {
            if (bars.size > 12) Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) { bars.filter { it.label.isNotEmpty() }.forEach { T(it.label, Type.tiny, C.muted) } }
            else bars.forEach { T(it.label, Type.tiny, C.muted, 1, Modifier.weight(1f), androidx.compose.ui.text.style.TextAlign.Center) }
        }
    }
}

// ---------------------------------------------------------------- dig
@Composable
fun DigPage() {
    val t = Dig.deck.getOrNull(Dig.at)
    LaunchedEffect(Unit) { if (Dig.deck.isEmpty()) Dig.more() }
    LaunchedEffect(Player.current) { Dig.followTrack() }
    PageList {
        item("title") { BackRow(); PageTitle("Раскопки") }
        if (Dig.loading) { item { Waiting(); T("Ищу треки, похожие на ваши лайки, которые почти никто не слышал.", color = C.muted, align = androidx.compose.ui.text.style.TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(horizontal = 32.dp)) }; return@PageList }
        if (t == null) { item { Empty("Ничего не откопалось", "Либо нет связи с SoundCloud, либо лайков пока слишком мало, чтобы искать похожее.", "Попробовать ещё") { act { Dig.more(); null } } }; return@PageList }
        item("card") {
            val cur = Player.current?.track?.id == t.id
            Column(Modifier.padding(horizontal = 24.dp), Arrangement.spacedBy(18.dp), Alignment.CenterHorizontally) {
                Throwable(t.id, { like -> act { Dig.move(like); null } }) {
                    Column(Modifier.fillMaxWidth().clip(box(30.dp)).background(C.raised).padding(14.dp)) {
                        Square(Modifier.fillMaxWidth()) { Art(t.art(), Modifier.fillMaxSize(), 20.dp) }
                        T(t.title, Type.section, C.ink, 2, Modifier.padding(top = 14.dp)); T(t.artist, Type.strong, C.muted, 1, Modifier.padding(top = 2.dp).then(t.user?.let { u -> Modifier.press { Nav.go("user", u.id.toString()) } } ?: Modifier))
                        val n = t.playback_count ?: 0
                        T(listOfNotNull("$n ${plural(n, "прослушивание", "прослушивания", "прослушиваний")}", t.genre?.ifBlank { null }, if (Dig.from > 2) "играет с ${fmtTime(Dig.from)}" else null).joinToString(" · "), Type.small, C.muted, 2, Modifier.padding(top = 6.dp))
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(22.dp), verticalAlignment = Alignment.CenterVertically) {
                    Round(Icons.cross, "Дальше") { act { Dig.move(false); null } }
                    PlayBtn(68.dp, cur && Player.playing, cur && Player.loading) { if (cur) Player.toggle() else act { Dig.play(Dig.at); null } }
                    Round(Icons.heart, "В лайки") { act { Dig.move(true); null } }
                }
                T("Карточку можно смахивать: вправо в лайки, влево дальше.", Type.small, C.muted)
            }
        }
    }
}
@Composable
private fun Round(icon: Icon, label: String, onClick: () -> Unit) = Box(Modifier.size(58.dp).press(label, onClick = onClick).clip(box(29.dp)).background(C.surface), contentAlignment = Alignment.Center) { Glyph(icon, 26.dp, C.ink) }
