package app.soundclaude.android.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import app.soundclaude.android.audio.Player
import app.soundclaude.android.audio.Source
import app.soundclaude.android.core.Api
import app.soundclaude.android.core.Page
import app.soundclaude.android.core.Playlist
import app.soundclaude.android.core.ScError
import app.soundclaude.android.core.Track
import app.soundclaude.android.core.User
import app.soundclaude.android.core.art
import app.soundclaude.android.core.codeOf
import app.soundclaude.android.core.countWord
import app.soundclaude.android.core.explain
import app.soundclaude.android.core.fmtCount
import app.soundclaude.android.core.fmtTime
import app.soundclaude.android.core.trackOf
import app.soundclaude.android.features.Account
import app.soundclaude.android.features.Blocked
import app.soundclaude.android.features.Cache
import app.soundclaude.android.features.Folders
import app.soundclaude.android.features.Lists
import app.soundclaude.android.features.Offline
import app.soundclaude.android.features.Playlists
import app.soundclaude.android.features.Say
import app.soundclaude.android.features.Together
import app.soundclaude.android.features.act
import app.soundclaude.android.features.openOutside
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred

// ---------------------------------------------------------------- where we are
/** One open page. [bag] keeps what it has loaded and where it was scrolled, so
    going back shows it as it was. */
class Route(val name: String, val arg: String = "") { val bag = HashMap<String, Any>() }

object Nav {
    private val kept = HashMap<String, Route>()
    private val home get() = kept.getOrPut("feed") { Route("feed") }
    val stack = mutableStateListOf(home)
    val now get() = stack.last()
    var stage by mutableStateOf(false)
    /** Grows when the same tab is pressed again: the page goes up. */
    var top by mutableIntStateOf(0)
    val tabs = setOf("feed", "search", "likes", "playlists", "more")

    fun tab(name: String) {
        if (now.name == name) { top++; return }
        stack.clear()
        if (name != "feed") stack.add(home)
        stack.add(kept.getOrPut(name) { Route(name) })
    }

    fun go(name: String, arg: String = "") {
        stage = false
        Sheets.closeAll()
        if (now.name == name && now.arg == arg) return
        stack.add(Route(name, arg))
    }
    fun back(): Boolean { if (stack.size < 2) return false; stack.removeAt(stack.lastIndex); return true }
    /** The page again, freshly loaded. */
    fun refresh() { val r = now; stack[stack.lastIndex] = Route(r.name, r.arg).also { if (r.name in tabs) kept[r.name] = it } }
    fun reset() { kept.clear(); stack.clear(); stack.add(home); stage = false; Sheets.closeAll() }
}

val LocalRoute = compositionLocalOf { Route("") }

// ---------------------------------------------------------------- loading
sealed interface Got<out T> { object Wait : Got<Nothing>; class Ok<T>(val v: T) : Got<T>; class Bad(val code: String) : Got<Nothing> }
val <T> Got<T>.ok: T? get() = (this as? Got.Ok<T>)?.v

/** Loads something once for the page that is open. */
@Suppress("UNCHECKED_CAST")
@Composable
fun <T> load(key: String, fn: suspend () -> T): Got<T> {
    val bag = LocalRoute.current.bag
    val s = remember(key, bag) { bag.getOrPut("load:$key") { mutableStateOf<Got<T>>(Got.Wait) } as MutableState<Got<T>> }
    LaunchedEffect(s) {
        if (s.value is Got.Ok) return@LaunchedEffect
        s.value = Got.Wait
        s.value = try { Got.Ok(fn()) } catch (e: CancellationException) { throw e } catch (e: Throwable) { Got.Bad(codeOf(e)) }
    }
    return s.value
}

@Suppress("UNCHECKED_CAST")
@Composable
fun <T : Any> kept(key: String, make: () -> T): T { val bag = LocalRoute.current.bag; return remember(key, bag) { bag.getOrPut(key, make) as T } }

/** A list of tracks that loads further as it is scrolled, or as it plays. */
class Feed(first: Page, private val only: (List<Track>) -> List<Track> = { it }) : Source {
    val tracks = mutableStateListOf<Track>().apply { addAll(only(first.items.mapNotNull(::trackOf)).distinctBy { it.id }) }
    var next by mutableStateOf(first.next); private set
    private var busy: CompletableDeferred<Boolean>? = null

    override suspend fun loadMore(): Boolean {
        busy?.let { return it.await() }
        val from = next ?: return false
        val mine = CompletableDeferred<Boolean>(); busy = mine
        try {
            val p = Api.page(from)
            val have = tracks.mapTo(HashSet()) { it.id }
            val more = only(p.items.mapNotNull(::trackOf)).filter { have.add(it.id) }
            tracks.addAll(more); next = p.next
            Player.extend(this, more)
        } catch (_: ScError) { next = null }
        finally { busy = null; mine.complete(true) }
        return true
    }
    suspend fun whole(): List<Track> { while (loadMore()); return tracks.toList() }
}

// ---------------------------------------------------------------- page
val pageBottom get() = 176.dp

@Composable
fun PageList(content: LazyListScope.() -> Unit) {
    val state = kept("scroll") { LazyListState() }
    val seen = remember { Nav.top }
    LaunchedEffect(Nav.top) { if (Nav.top != seen) state.animateScrollToItem(0) }
    val top = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    val bottom = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    LazyColumn(Modifier.fillMaxSize(), state, PaddingValues(top = top + 12.dp, bottom = pageBottom + bottom)) { content() }
}

@Composable
fun PageTitle(text: String, back: Boolean = false, after: @Composable () -> Unit = {}) {
    if (back) BackRow()
    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 12.dp, top = 12.dp, bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) { Title(text, Modifier.weight(1f)); after() }
}
@Composable
fun BackRow(text: String = "Назад") = Row(Modifier.padding(start = 8.dp).press { Nav.back() }.defaultMinSize(minHeight = 44.dp).padding(end = 16.dp), verticalAlignment = Alignment.CenterVertically) { Glyph(Icons.back, 22.dp, C.muted); T(text, Type.strong, C.muted) }

@Composable
fun Failed(code: String) {
    Empty("Не получилось загрузить", explain(code), "Попробовать ещё раз") { Cache.drop(""); Nav.refresh() }
    if (code == "network" && Offline.tracks.isNotEmpty()) Box(Modifier.padding(horizontal = 16.dp)) { Btn("Открыть сохранённое", icon = Icons.offline) { Nav.go("offline") } }
}

// ---------------------------------------------------------------- tracks
@Composable
fun TrackRow(t: Track, modifier: Modifier = Modifier, ownList: String? = null, onClick: () -> Unit) {
    val ctx = LocalContext.current
    val current = Player.current?.track?.id == t.id
    val menu = { trackMenu(ctx, t, ownList) }
    Row(modifier.fillMaxWidth().graphicsLayer { alpha = if (t.playable) 1f else 0.45f }.press(depth = 0.98f, onLong = menu, onClick = { if (current) Player.toggle() else onClick() })
        .then(if (current) Modifier.padding(horizontal = 8.dp).clip(box(14.dp)).background(C.surface).padding(horizontal = 8.dp) else Modifier.padding(horizontal = 16.dp))
        .defaultMinSize(minHeight = 64.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(48.dp)) {
            Art(t.art("t120x120"), Modifier.fillMaxSize())
            if (current) Box(Modifier.fillMaxSize().clip(box(8.dp)).background(Color(0x73000000)), contentAlignment = Alignment.Center) { Eq() }
        }
        Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
            T(t.title, Type.row, if (current) C.signal else C.ink, 1)
            T(listOfNotNull(t.artist.ifEmpty { null }, fmtTime(t.seconds)).joinToString(" · "), Type.small, C.muted, 1)
        }
        if (Offline.has(t)) Glyph(Icons.offline, 16.dp, C.muted, Modifier.padding(end = 4.dp))
        Heart(t)
        IconBtn(Icons.more, "Ещё: ${t.title}", tint = C.muted, size = 40.dp, onClick = menu)
    }
}

/** Swells when it fills; the tap itself never waits for SoundCloud. */
@Composable
fun Heart(t: Track, size: androidx.compose.ui.unit.Dp = 44.dp, tint: Color = C.muted) {
    val on = Account.isLiked(t)
    val k = remember { androidx.compose.animation.core.Animatable(1f) }
    var was by remember(t.id) { mutableStateOf(on) }
    LaunchedEffect(on) {
        if (on && !was && !app.soundclaude.android.core.Prefs.calm) { k.snapTo(0.6f); k.animateTo(1f, androidx.compose.animation.core.spring(0.35f, 500f)) }
        was = on
    }
    IconBtn(if (on) Icons.heartFull else Icons.heart, if (on) "Убрать из лайков" else "Нравится", Modifier.graphicsLayer { scaleX = k.value; scaleY = k.value }, if (on) C.signal else tint, size) { Account.toggleLike(t) }
}

fun LazyListScope.tracks(list: List<Track>, key: String, from: Any? = null, ownList: String? = null, all: List<Track> = list) {
    items(list.size, key = { "$key:${list[it].id}:$it" }, contentType = { "track" }) { i ->
        val t = list.getOrNull(i) ?: return@items
        TrackRow(t, ownList = ownList) { Player.playList(all.toList(), i, from = from) }
    }
}
fun LazyListScope.feed(f: Feed, key: String) {
    items(f.tracks.size, key = { "$key:${f.tracks[it].id}" }, contentType = { "track" }) { i ->
        val t = f.tracks.getOrNull(i) ?: return@items
        if (i >= f.tracks.size - 10) LaunchedEffect(f.tracks.size) { f.loadMore() }
        TrackRow(t) { Player.playList(f.tracks.toList(), i, from = f) }
    }
    if (f.next != null) item("$key:more") { Waiting() }
}

fun copy(ctx: Context, text: String, said: String) {
    ctx.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("SoundClaude", text))
    Say(said)
}

fun trackMenu(ctx: Context, t: Track, ownList: String? = null) {
    val can = t.playable; val link = t.permalink_url
    menu(t.title, listOfNotNull(
        if (can) Item("Играть следующим") { if (Player.current != null) Say("Сыграет следующим"); Player.playNext(t) } else null,
        if (can) Item("В конец очереди") { if (Player.current != null) Say("Добавлено в очередь"); Player.enqueue(t) } else null,
        if (can && Together.inRoom) Item("В очередь комнаты") { Together.add(t) } else null,
        if (can) Item("Добавить в плейлист") { addToList(t) } else null,
        ownList?.let { id -> Item("Убрать из этого плейлиста") { Lists.drop(id, t); Nav.refresh(); Say("Убрано из плейлиста") } },
        t.user?.let { u -> Item("К исполнителю", sep = can) { Nav.go("user", u.id.toString()) } },
        if (Offline.has(t)) Item("Удалить из офлайна") { act { Offline.remove(t); "Удалено из офлайна" } } else if (can) Item("Сохранить офлайн") { Offline.save(listOf(t)) } else null,
        Item("В папку") { foldersMenu(t) },
        link?.let { Item("Поделиться") { shareText(ctx, it) } },
        link?.let { Item("Скопировать ссылку") { copy(ctx, it, "Ссылка скопирована") } },
        link?.let { Item("Открыть на SoundCloud") { openOutside(ctx, it) } },
        Item("Не показывать этот трек", sep = true) { hide("Трек больше не попадётся в подборках и похожих") { Blocked.add(t) } },
        t.user?.let { u -> Item("Не показывать исполнителя") { hide("${u.username} больше не попадётся в подборках и похожих") { Blocked.add(u) } } },
    ))
}

fun shareText(ctx: Context, text: String) {
    ctx.startActivity(android.content.Intent.createChooser(android.content.Intent(android.content.Intent.ACTION_SEND).setType("text/plain").putExtra(android.content.Intent.EXTRA_TEXT, text), null).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
}

private fun hide(msg: String, add: () -> Unit) {
    add()
    Cache.drop("mixed")
    Player.drop(Blocked::has)
    Player.current?.let { if (Blocked.has(it.track)) Player.next() }
    if (Nav.now.name == "feed") Nav.refresh()
    Say(msg)
}

fun addToList(t: Track) {
    lateinit var s: Sheets.Sheet
    s = Sheets.show {
        T("Добавить в плейлист", Type.big, C.ink); T(t.title, color = C.muted, lines = 1, modifier = Modifier.padding(top = 4.dp, bottom = 10.dp))
        PickRow("Новый плейлист", "", null) { Sheets.close(s); newList("Создать") { Lists.create(it, listOf(t)); Say("Создан плейлист «$it»") } }
        for (p in Lists.all) PickRow(p.title, "${p.track_count ?: 0}", p.art("t120x120")) {
            Sheets.close(s); Say(if (Lists.add(p.key, t)) "Добавлено в «${p.title}»" else "Уже есть в «${p.title}»")
        }
    }
}
@Composable
private fun PickRow(name: String, note: String, art: String?, onClick: () -> Unit) = Row(Modifier.fillMaxWidth().press(depth = 0.98f, onClick = onClick).padding(vertical = 7.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
    if (art == null) Box(Modifier.size(44.dp).clip(box(10.dp)).background(C.canvas), contentAlignment = Alignment.Center) { Glyph(Icons.plus, 22.dp, C.ink) } else Art(art, Modifier.size(44.dp), 10.dp)
    T(name, Type.strong, C.ink, 1, Modifier.weight(1f)); T(note, Type.small, C.muted)
}
fun newList(ok: String, run: (String) -> Unit) = askText("Новый плейлист", "", "Название", ok, "Хранится на этом телефоне.", run)

private fun foldersMenu(t: Track) = menu("Папки", Folders.all.map { f ->
    Item(f.name, checked = f.tracks.any { it.id == t.id }) { val inside = Folders.flip(f.id, t); Say(if (inside) "Добавлено в «${f.name}»" else "Убрано из «${f.name}»") }
} + Item("Новая папка…", sep = Folders.all.isNotEmpty()) { newFolder(t) })
fun newFolder(t: Track? = null, after: (String) -> Unit = {}) = askText("Новая папка", "", "Название", "Создать", "Папки видны только на этом телефоне.") { n ->
    val id = Folders.create(n, t); Say(if (t != null) "Добавлено в «$n»" else "Папка «$n» создана"); after(id)
}

// ---------------------------------------------------------------- cards
@Composable
fun Shelf(title: String, items: List<Playlist>) {
    if (items.isEmpty()) return
    Section(title)
    LazyRow(contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) { items(items, key = { it.key }) { PlCard(it, Modifier.width(146.dp)) } }
}

@Composable
fun PlCard(p: Playlist, modifier: Modifier = Modifier) = Column(modifier.press(depth = 0.97f) { Nav.go("playlist", p.key) }) {
    Square(Modifier.fillMaxWidth()) {
        Art(p.art("t300x300"), Modifier.fillMaxSize(), 16.dp)
        Box(Modifier.fillMaxSize().padding(8.dp), contentAlignment = Alignment.BottomEnd) { CoverPlay(p) }
    }
    T(p.name, Type.strong, C.ink, 2, Modifier.padding(top = 8.dp)); T(p.sub, Type.small, C.muted, 1)
}

/** Plays a playlist straight from its cover. */
@Composable
private fun CoverPlay(p: Playlist) {
    var busy by remember { mutableStateOf(false) }
    PlayBtn(38.dp, playing = false, loading = busy) {
        if (!busy) act {
            busy = true
            try {
                val l = Playlists.load(p.key).tracks; val i = l.indexOfFirst { it.playable }
                if (i < 0) return@act "В этом плейлисте нечего воспроизвести."
                if (Player.shuffle) Player.playShuffled(l) else Player.playList(l, i)
                null
            } finally { busy = false }
        }
    }
}

@Composable
fun Users(list: List<User>, sub: (User) -> String = { u -> u.followers_count?.let { countWord(it, "подписчик", "подписчика", "подписчиков") } ?: "" }) =
    LazyRow(contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        items(list, key = { it.id }) { u ->
            Column(Modifier.width(104.dp).press(depth = 0.96f) { Nav.go("user", u.id.toString()) }, horizontalAlignment = Alignment.CenterHorizontally) {
                Art(u.art(), Modifier.size(104.dp), round = true)
                T(u.username, Type.strong, C.ink, 1, Modifier.padding(top = 8.dp)); T(sub(u), Type.small, C.muted, 1)
            }
        }
    }

/** Header with artwork, name and play / shuffle. */
@Composable
fun BigHead(art: List<String>, name: String, sub: String, kicker: String = "", onKicker: (() -> Unit)? = null, save: (suspend () -> List<Track>)? = null, extra: @Composable () -> Unit = {}, tracks: () -> List<Track>) =
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 12.dp), Arrangement.spacedBy(14.dp)) {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(16.dp), Alignment.Bottom) {
            if (art.isNotEmpty()) Box(Modifier.size(132.dp).clip(box(20.dp))) {
                if (art.size < 4) Art(art[0], Modifier.fillMaxSize(), 20.dp)
                else Column { for (r in 0..1) Row { for (c in 0..1) Art(art[r * 2 + c], Modifier.size(66.dp), 0.dp) } }
            }
            Column(Modifier.weight(1f)) {
                if (kicker.isNotEmpty()) T(kicker, Type.strong, C.muted, 1, if (onKicker != null) Modifier.press(onClick = onKicker) else Modifier)
                Title(name, style = if (name.length > 18) Type.big else Type.page)
                if (sub.isNotEmpty()) T(sub, Type.small, C.muted, 3, Modifier.padding(top = 4.dp))
            }
        }
        Wrap {
            Btn("Слушать", Kind.Signal, icon = Icons.play) { val l = tracks(); val i = l.indexOfFirst { it.playable }; if (i >= 0) { Player.shuffle(false); Player.playList(l, i) } }
            Btn("Перемешать", icon = Icons.shuffle) { Player.playShuffled(tracks()) }
            if (save != null) Btn("Сохранить офлайн", icon = Icons.offline) { act { Offline.save(save()); null } }
            extra()
        }
    }

@Composable
fun Stat(n: String, label: String) = Column { T(n, Type.big, C.ink); T(label, Type.small, C.muted) }
fun plays(n: Long?) = if (n == null) "" else fmtCount(n)
@Composable fun Gap(h: Int) = Spacer(Modifier.height(h.dp))
