import { invoke, appWindow, openExternal, page, get, trackOf, tid, pid, art, playable, fmtTime, fmtCount, plural, esc, explain } from "./api.js";
import { Wave, signaturePeaks, reduceMotion } from "./wave.js";
import { Player } from "./player.js";
import { playIntro } from "./intro.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const PLAY_D = "M8 5.5 L13.2 8.7 L13.2 15.3 L8 18.5 Z M13.2 8.7 L18.5 12 L18.5 12 L13.2 15.3 Z";
const PAUSE_D = "M7 5.5 L10.6 5.5 L10.6 18.5 L7 18.5 Z M13.4 5.5 L17 5.5 L17 18.5 L13.4 18.5 Z";
const HEART = '<svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z"/></svg>';
const PLAYS = '<svg viewBox="0 0 12 12"><path d="M3 1.8v8.4L10 6z"/></svg>';

const player = new Player();
const state = {
  me: null,
  liked: new Set(),
  lists: new Map(),   // list id -> tracks (for click-to-play)
  hero: null,         // track shown in the feed hero
  waves: new Map(),   // waveform_url -> peaks
};

// ---------------------------------------------------------------- window chrome
$$(".win button").forEach((b) => b.addEventListener("click", () => {
  const w = appWindow(); if (!w) return;
  ({ min: () => w.minimize(), max: () => w.toggleMaximize(), close: () => w.close() })[b.dataset.win]();
}));
$(".titlebar").addEventListener("dblclick", (e) => {
  if (e.target.closest("button, input, label")) return;
  appWindow()?.toggleMaximize();
});

// ---------------------------------------------------------------- toast
let toastTimer;
function toast(msg) {
  const t = $(".toast");
  t.textContent = msg; t.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 3200);
}

// ---------------------------------------------------------------- waves
const loginWave = new Wave($("#login-wave"), { bar: 5, gap: 4, minH: 4, interactive: true,
  colors: { base: "#2A2D33", played: "#FF5500", hover: "#FF9A66" } });
const dockWave = new Wave($("#dock-wave"), { bar: 2.5, gap: 1.6, interactive: true, onSeek: (p) => player.seek(p) });
const stageWave = new Wave($("#stage-wave"), { bar: 4, gap: 3, minH: 3, interactive: true, onSeek: (p) => player.seek(p),
  colors: { base: "rgba(0,0,0,.28)", played: "#FF5500", hover: "rgba(255,85,0,.45)" } });
let heroWave = null;

async function peaksFor(t) {
  const url = t?.waveform_url;
  if (!url) return null;
  if (state.waves.has(url)) return state.waves.get(url);
  try {
    const p = await invoke("waveform", { url, bars: 400 });
    state.waves.set(url, p);
    return p;
  } catch { return null; }
}

// ---------------------------------------------------------------- views / routing
const view = $("#view");
const routes = { feed: renderFeed, likes: renderLikes, playlists: renderPlaylists, playlist: renderPlaylist, search: renderSearch };
let routeToken = 0;

function parseRoute() {
  const h = location.hash.replace(/^#\/?/, "");
  const [path, qs] = h.split("?");
  const [name, ...rest] = path.split("/");
  return { name: routes[name] ? name : "feed", arg: decodeURIComponent(rest.join("/")), q: new URLSearchParams(qs || "") };
}

function navigate(first = false) {
  const r = parseRoute();
  const token = ++routeToken;
  const run = () => { view.scrollTop = 0; return routes[r.name](r, token); };
  setActive(r.name === "playlist" ? "playlists" : r.name);
  $(".search").hidden = false;
  if (!first && document.startViewTransition && !reduceMotion) document.startViewTransition(run);
  else run();
}
addEventListener("hashchange", () => { if (state.me) navigate(); });

function setActive(name) {
  const links = $$(".side a");
  let active = null;
  links.forEach((a) => { const on = a.dataset.route === name; a.classList.toggle("active", on); if (on) active = a; });
  const ind = $(".side-indicator");
  if (active) { ind.style.opacity = 1; ind.style.transform = `translateY(${active.offsetTop}px)`; }
  else ind.style.opacity = 0;
}

function skeleton(n = 8) { return `<ul class="skeleton">${"<li></li>".repeat(n)}</ul>`; }

function emptyState(title, text, action) {
  return `<div class="empty"><h3>${esc(title)}</h3><p>${esc(text)}</p>${action || ""}</div>`;
}

function failState(err, retry = true) {
  if (err === "not_logged_in" || err === "session_expired" || err === "http_401") { signedOut(explain(err)); return ""; }
  return emptyState("Не удалось загрузить", explain(err), retry ? '<button class="btn btn-ink" data-retry>Повторить</button>' : "");
}
view.addEventListener("click", (e) => { if (e.target.closest("[data-retry]")) navigate(); });

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? "Доброй ночи" : h < 12 ? "Доброе утро" : h < 18 ? "Добрый день" : h < 23 ? "Добрый вечер" : "Доброй ночи";
}
const firstName = (me) => (me?.first_name || me?.full_name?.split(" ")[0] || me?.username || "").trim();

// Track rows ---------------------------------------------------------------
let listSeq = 0;
function trackRows(tracks, listId) {
  return tracks.map((t, i) => {
    const liked = state.liked.has(tid(t)) || t.user_favorite;
    const cur = player.current && tid(player.current) === tid(t);
    return `<li class="track${cur ? " playing" : ""}${playable(t) ? "" : " unplayable"}" data-list="${listId}" data-i="${i}" data-id="${esc(tid(t))}">
      <div class="t-art">${art(t, "t67x67") ? `<img loading="lazy" src="${esc(art(t, "t67x67"))}" alt="">` : ""}<span class="eq"><i></i><i></i><i></i></span></div>
      <div class="t-main"><span class="t-title">${esc(t.title)}</span><span class="t-artist">${esc(t.user?.username)}</span></div>
      <span class="t-plays">${t.playback_count != null ? PLAYS + fmtCount(t.playback_count) : ""}</span>
      <span class="t-dur">${fmtTime((t.duration || 0) / 1000)}</span>
      <button class="icon-btn like-btn t-like" type="button" aria-label="Нравится" aria-pressed="${liked}">${HEART}</button>
    </li>`;
  }).join("");
}

function registerList(tracks) {
  const id = "l" + ++listSeq;
  state.lists.set(id, tracks);
  return id;
}

view.addEventListener("click", (e) => {
  const row = e.target.closest(".track");
  if (!row) return;
  const tracks = state.lists.get(row.dataset.list);
  const t = tracks?.[+row.dataset.i];
  if (!t) return;
  if (e.target.closest(".t-like")) { toggleLike(t, e.target.closest(".t-like")); return; }
  if (player.current && tid(player.current) === tid(t)) { player.toggle(); return; }
  player.playList(tracks, +row.dataset.i);
});

/** A paginated track list with infinite scroll. */
async function mountTrackList(container, first, token) {
  const tracks = first.items.map(trackOf).filter(Boolean);
  const id = registerList(tracks);
  container.innerHTML = `<ul class="tracks">${trackRows(tracks, id)}</ul><div class="sentinel"></div>`;
  let next = first.next, busy = false;
  const ul = $(".tracks", container);
  const io = new IntersectionObserver(async ([en]) => {
    if (!en.isIntersecting || !next || busy || token !== routeToken) return;
    busy = true;
    try {
      const p = await page(next);
      const more = p.items.map(trackOf).filter(Boolean);
      const start = tracks.length;
      tracks.push(...more);
      ul.insertAdjacentHTML("beforeend", trackRows(more, id).replace(/data-i="(\d+)"/g, (_, i) => `data-i="${start + +i}"`));
      next = p.next;
      if (player.queue === tracks || (player.queue.length && player.queue[0] === tracks[0])) player.queue = tracks.slice();
    } catch { next = null; }
    busy = false;
    if (!next) io.disconnect();
  }, { root: view, rootMargin: "600px" });
  io.observe($(".sentinel", container));
  return tracks;
}

// Feed ---------------------------------------------------------------------
async function renderFeed(r, token) {
  const name = firstName(state.me);
  view.innerHTML = `
    <div class="page-head"><h1 class="page-title">${esc(greeting())}${name ? ", " + esc(name) : ""}</h1></div>
    <div id="hero-slot"></div>
    <h2 class="section-title">Новое от тех, на кого вы подписаны</h2>
    <div id="feed-list">${skeleton()}</div>`;
  let first;
  try {
    first = await page("/me/feed/tracks", { linked_partitioning: "true", limit: "40" })
      .catch(() => page("/me/activities/tracks", { linked_partitioning: "true", limit: "40" }));
  } catch (e) {
    if (token === routeToken) $("#feed-list").innerHTML = failState(e);
    return;
  }
  if (token !== routeToken) return;
  const tracks = first.items.map(trackOf).filter(Boolean);
  if (!tracks.length) {
    $("#feed-list").innerHTML = emptyState("Лента пока пустая", "Подпишитесь на исполнителей на SoundCloud, и их новые треки появятся здесь.",
      '<button class="btn btn-ink" data-open="https://soundcloud.com/discover">Найти исполнителей</button>');
  } else {
    await mountTrackList($("#feed-list"), first, token);
  }
  renderHero(player.current || tracks[0], tracks);
}

function renderHero(t, list) {
  const slot = $("#hero-slot");
  if (!slot) return;
  if (!t) { slot.innerHTML = ""; heroWave = null; return; }
  state.hero = { track: t, list: list || [t] };
  slot.innerHTML = `
    <article class="hero">
      <img class="hero-art" src="${esc(art(t))}" alt="">
      <div class="hero-body">
        <div class="hero-top">
          <button class="play-btn play-btn-xl hero-play" type="button" aria-label="Слушать"><svg viewBox="0 0 24 24"><path class="pp"/></svg></button>
          <div class="hero-text">
            <h2 class="hero-title">${esc(t.title)}</h2>
            <div class="hero-artist">${esc(t.user?.username)}</div>
          </div>
        </div>
        <canvas class="hero-wave"></canvas>
      </div>
    </article>`;
  const isCur = () => player.current && tid(player.current) === tid(t);
  heroWave = new Wave($(".hero-wave", slot), { bar: 3, gap: 2.2, minH: 3, interactive: true,
    onSeek: (p) => {
      if (isCur()) player.seek(p);
      else { const l = state.hero.list; const i = Math.max(0, l.findIndex((x) => tid(x) === tid(t))); player.playList(l, i, p); }
    } });
  heroWave.track = t;
  heroWave.setPeaks(new Array(60).fill(0.05), false);
  peaksFor(t).then((p) => { if (heroWave && heroWave.track === t && p) heroWave.setPeaks(p, true); });
  if (isCur()) heroWave.setProgress(player.progress);
  $(".hero-play", slot).addEventListener("click", () => {
    if (isCur()) player.toggle();
    else { const l = state.hero.list; const i = Math.max(0, l.findIndex((x) => tid(x) === tid(t))); player.playList(l, i); }
  });
  syncPlayButtons();
}

// Likes --------------------------------------------------------------------
async function renderLikes(r, token) {
  const n = state.me?.public_favorites_count;
  view.innerHTML = `
    <div class="page-head"><div><h1 class="page-title">Лайки</h1>${n ? `<p class="page-sub">${n} ${plural(n, ["трек", "трека", "треков"])}</p>` : ""}</div></div>
    <div id="likes-list">${skeleton()}</div>`;
  try {
    const first = await page("/me/likes/tracks", { linked_partitioning: "true", limit: "50" });
    if (token !== routeToken) return;
    if (!first.items.length) {
      $("#likes-list").innerHTML = emptyState("Здесь будут треки, которые вам понравились", "Нажмите на сердце рядом с треком, и он сохранится в этом списке.");
      return;
    }
    first.items.forEach((t) => state.liked.add(tid(trackOf(t) || t)));
    await mountTrackList($("#likes-list"), first, token);
  } catch (e) { if (token === routeToken) $("#likes-list").innerHTML = failState(e); }
}

// Playlists ----------------------------------------------------------------
async function renderPlaylists(r, token) {
  view.innerHTML = `<div class="page-head"><h1 class="page-title">Плейлисты</h1></div><div id="pl-grid">${skeleton(4)}</div>`;
  try {
    const p = await page("/me/playlists", { linked_partitioning: "true", limit: "50", show_tracks: "false" });
    if (token !== routeToken) return;
    if (!p.items.length) {
      $("#pl-grid").innerHTML = emptyState("Плейлистов пока нет", "Создайте плейлист на SoundCloud, и он появится здесь.");
      return;
    }
    $("#pl-grid").innerHTML = `<div class="shelf">${p.items.map((pl) => `
      <a class="pl" href="#/playlist/${encodeURIComponent(pid(pl))}">
        <img class="pl-art" loading="lazy" src="${esc(art(pl, "t300x300"))}" alt="">
        <span class="pl-title">${esc(pl.title)}</span>
        <span class="pl-sub">${pl.track_count ?? 0} ${plural(pl.track_count ?? 0, ["трек", "трека", "треков"])}</span>
      </a>`).join("")}</div>`;
  } catch (e) { if (token === routeToken) $("#pl-grid").innerHTML = failState(e); }
}

async function renderPlaylist(r, token) {
  const id = r.arg;
  view.innerHTML = `<a class="back" href="#/playlists"><svg viewBox="0 0 24 24"><path d="m15 6-6 6 6 6"/></svg>Плейлисты</a>
    <div id="pl-head" class="pl-head"></div><div id="pl-tracks">${skeleton()}</div>`;
  try {
    const pl = await get(`/playlists/${id}`, { show_tracks: "false" });
    if (token !== routeToken) return;
    const count = pl.track_count ?? 0;
    $("#pl-head").innerHTML = `<img src="${esc(art(pl))}" alt="">
      <div><h1 class="page-title">${esc(pl.title)}</h1>
      <p class="page-sub">${count} ${plural(count, ["трек", "трека", "треков"])}, ${fmtTime((pl.duration || 0) / 1000)}</p></div>`;
    let first;
    try { first = await page(`/playlists/${id}/tracks`, { linked_partitioning: "true", limit: "100" }); }
    catch { const full = await get(`/playlists/${id}`); first = { items: full.tracks || [], next: null }; }
    if (token !== routeToken) return;
    if (!first.items.length) { $("#pl-tracks").innerHTML = emptyState("В плейлисте нет треков", "Добавьте треки в плейлист на SoundCloud."); return; }
    await mountTrackList($("#pl-tracks"), first, token);
  } catch (e) { if (token === routeToken) $("#pl-tracks").innerHTML = failState(e); }
}

// Search -------------------------------------------------------------------
const searchInput = $("#search-input");
async function renderSearch(r, token) {
  const q = r.q.get("q") || "";
  if (searchInput.value !== q && document.activeElement !== searchInput) searchInput.value = q;
  view.innerHTML = `<div class="page-head"><h1 class="page-title">${q ? esc(q) : "Поиск"}</h1></div><div id="search-list"></div>`;
  await runSearch(q, token);
}
async function runSearch(q, token) {
  const box = $("#search-list");
  if (!box) return;
  if (!q.trim()) {
    box.innerHTML = emptyState("Что послушать?", "Введите название трека или имя исполнителя в поле поиска вверху.");
    return;
  }
  box.innerHTML = skeleton();
  try {
    const first = await page("/tracks", { q, linked_partitioning: "true", limit: "40", access: "playable,preview" });
    if (token !== routeToken) return;
    if (!first.items.length) { box.innerHTML = emptyState("Ничего не нашлось", `По запросу «${q}» треков нет. Попробуйте написать иначе.`); return; }
    await mountTrackList(box, first, token);
  } catch (e) { if (token === routeToken) box.innerHTML = failState(e); }
}
let searchTimer;
searchInput.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    const q = searchInput.value.trim();
    const target = "#/search" + (q ? "?q=" + encodeURIComponent(q) : "");
    if (parseRoute().name === "search") {
      history.replaceState(null, "", target);
      const token = ++routeToken;
      const h = $(".page-title", view); if (h) h.textContent = q || "Поиск";
      runSearch(q, token);
    } else location.hash = target;
  }, 320);
});

// ---------------------------------------------------------------- likes
async function toggleLike(t, btn) {
  const id = tid(t);
  const on = !(state.liked.has(id) || t.user_favorite);
  setLiked(t, on);
  if (btn) { btn.classList.remove("pop"); void btn.offsetWidth; if (on) btn.classList.add("pop"); }
  try {
    await invoke("api_send", { method: on ? "POST" : "DELETE", path: `/likes/tracks/${id}` });
    toast(on ? "Добавлено в лайки" : "Убрано из лайков");
  } catch (e) {
    setLiked(t, !on);
    toast(explain(e));
  }
}
function setLiked(t, on) {
  const id = tid(t);
  t.user_favorite = on;
  if (on) state.liked.add(id); else state.liked.delete(id);
  $$(`.track[data-id="${CSS.escape(id)}"] .t-like`).forEach((b) => b.setAttribute("aria-pressed", on));
  if (player.current && tid(player.current) === id) $(".dock .like-btn").setAttribute("aria-pressed", on);
}

// ---------------------------------------------------------------- dock & stage
function syncPlayButtons() {
  const playing = player.playing;
  $$(".play-btn").forEach((b) => {
    const isHero = b.classList.contains("hero-play");
    const mine = !isHero || (player.current && state.hero && tid(player.current) === tid(state.hero.track));
    const on = mine && playing;
    const path = $(".pp", b);
    if (path) path.style.d = `path("${on ? PAUSE_D : PLAY_D}")`;
    b.setAttribute("aria-label", on ? "Пауза" : "Слушать");
    b.classList.toggle("loading", mine && player.loading && !!player.current);
  });
  document.body.classList.toggle("paused", !playing);
}

player.addEventListener("state", syncPlayButtons);

player.addEventListener("track", async (e) => {
  const t = e.detail;
  $$(".track.playing").forEach((r) => r.classList.remove("playing"));
  if (!t) {
    $(".dock-title").textContent = "Ничего не играет";
    $(".dock-artist").textContent = "Выберите трек в ленте";
    $(".dock-art img").removeAttribute("src");
    dockWave.setPeaks(null, false); stageWave.setPeaks(null, false);
    return;
  }
  $$(`.track[data-id="${CSS.escape(tid(t))}"]`).forEach((r) => r.classList.add("playing"));
  $(".dock-title").textContent = t.title;
  $(".dock-artist").textContent = t.user?.username || "";
  const img = $(".dock-art img");
  img.src = art(t, "t300x300");
  img.animate([{ opacity: 0, transform: "scale(.85)" }, { opacity: 1, transform: "scale(1)" }], { duration: 500, easing: "cubic-bezier(.34,1.56,.64,1)" });
  $(".dock .like-btn").setAttribute("aria-pressed", state.liked.has(tid(t)) || !!t.user_favorite);
  $(".stage-art").src = art(t);
  $(".stage-title").textContent = t.title;
  $(".stage-artist").textContent = t.user?.username || "";
  $(".stage-artist").dataset.url = t.user?.permalink_url || "";
  $(".stage-stats").innerHTML = [
    t.playback_count != null ? `<span>${fmtCount(t.playback_count)} ${plural(t.playback_count, ["прослушивание", "прослушивания", "прослушиваний"])}</span>` : "",
    (t.likes_count ?? t.favoritings_count) != null ? `<span>${fmtCount(t.likes_count ?? t.favoritings_count)} ${plural(t.likes_count ?? t.favoritings_count, ["лайк", "лайка", "лайков"])}</span>` : "",
    t.genre ? `<span>${esc(t.genre)}</span>` : "",
  ].join("");
  $(".dock .dur").textContent = fmtTime((t.duration || 0) / 1000);
  dockWave.setProgress(0); stageWave.setProgress(0);
  dockWave.setPeaks(new Array(40).fill(0.06), false);
  stageWave.setPeaks(new Array(40).fill(0.06), false);
  ambientFrom(art(t, "t67x67"));

  // keep the feed hero on what is playing
  if (heroWave && state.hero && tid(state.hero.track) !== tid(t) && $("#hero-slot")) renderHero(t, player.queue);

  const peaks = await peaksFor(t);
  if (player.current !== t) return;
  if (peaks) { dockWave.setPeaks(peaks, true); stageWave.setPeaks(peaks, true); }
});

player.addEventListener("time", () => {
  const p = player.progress;
  if (!dockWave.dragging) dockWave.setProgress(p);
  if (!stageWave.dragging) stageWave.setProgress(p);
  if (heroWave && !heroWave.dragging && player.current && state.hero && tid(player.current) === tid(state.hero.track)) heroWave.setProgress(p);
  const cur = fmtTime(player.time), dur = fmtTime(player.duration);
  $$(".time.cur").forEach((el) => { if (el.textContent !== cur) el.textContent = cur; });
  $$(".time.dur").forEach((el) => { if (el.textContent !== dur) el.textContent = dur; });
});

player.addEventListener("error", (e) => toast(explain(e.detail)));

document.addEventListener("click", (e) => {
  const act = e.target.closest("[data-act]")?.dataset.act;
  if (act === "toggle") {
    if (!player.current && state.hero) {
      const l = state.hero.list; player.playList(l, Math.max(0, l.findIndex((x) => tid(x) === tid(state.hero.track))));
    } else player.toggle();
  }
  else if (act === "next") player.next();
  else if (act === "prev") player.prev();
  else if (act === "like" && player.current) toggleLike(player.current, e.target.closest("[data-act]"));
  else if (act === "mute") { player.toggleMute(); syncVolume(); }
  const open = e.target.closest("[data-open]")?.dataset.open;
  if (open) openExternal(open);
});

const vol = $(".volume input");
function syncVolume() {
  vol.value = player.audio.muted ? 0 : player.audio.volume;
  $(".volume").classList.toggle("muted", player.audio.muted || player.audio.volume === 0);
}
vol.addEventListener("input", () => { player.setVolume(+vol.value); syncVolume(); });
syncVolume();

// Stage open/close with a shared-element morph of the artwork
const stage = $("#stage");
function setStage(open) {
  if (open === !stage.hidden) return;
  if (open && !player.current) return;
  const apply = () => { stage.hidden = !open; };
  if (document.startViewTransition && !reduceMotion) document.startViewTransition(apply); else apply();
}
$(".dock-art").addEventListener("click", () => setStage(true));
$(".stage-close").addEventListener("click", () => setStage(false));
$(".stage-artist").addEventListener("click", (e) => { const u = e.currentTarget.dataset.url; if (u) openExternal(u); });

// Ambient tint from the artwork (flat colour, no gradients)
function ambientFrom(src) {
  if (!src) return;
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.onload = () => {
    try {
      const c = document.createElement("canvas"); c.width = c.height = 16;
      const g = c.getContext("2d"); g.drawImage(img, 0, 0, 16, 16);
      const d = g.getImageData(0, 0, 16, 16).data;
      let r = 0, gg = 0, b = 0, w = 0;
      for (let i = 0; i < d.length; i += 4) {
        const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
        const weight = 1 + (mx - mn) / 32;   // favour saturated pixels
        r += d[i] * weight; gg += d[i + 1] * weight; b += d[i + 2] * weight; w += weight;
      }
      document.documentElement.style.setProperty("--ambient", `rgb(${Math.round(r / w)},${Math.round(gg / w)},${Math.round(b / w)})`);
    } catch {}
  };
  img.src = src;
}

// ---------------------------------------------------------------- keyboard
addEventListener("keydown", (e) => {
  const typing = e.target.closest?.("input, textarea");
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" || (e.ctrlKey && e.code === "KeyK")) {
    e.preventDefault(); if (state.me) { searchInput.focus(); searchInput.select(); } return;
  }
  if (e.key === "Escape") { if (!stage.hidden) setStage(false); else if (typing) e.target.blur(); return; }
  if (typing || !state.me) return;
  if (e.code === "Space") { e.preventDefault(); player.toggle(); }
  else if (e.key === "ArrowRight") { e.shiftKey ? player.next() : player.nudge(5); }
  else if (e.key === "ArrowLeft") { e.shiftKey ? player.prev() : player.nudge(-5); }
});

// ---------------------------------------------------------------- sign in / out
const loginBtn = $("#login-btn");
const loginErr = $(".login-error");
function showLoginError(msg) { loginErr.textContent = msg || ""; loginErr.hidden = !msg; }

function setWaiting(on) {
  loginBtn.hidden = on;
  $(".login-wait").hidden = !on;
}

loginBtn.addEventListener("click", async () => {
  showLoginError("");
  setWaiting(true);
  try {
    const me = await invoke("login", { browser: localStorage.getItem("sc.browser") || null });
    setWaiting(false);
    // the sign-in waveform plays itself through as confirmation
    if (!reduceMotion) await sweep(loginWave, 650);
    signedIn(me);
  } catch (e) {
    setWaiting(false);
    if (e === "cancelled") return;
    showLoginError(explain(e));
    if (e === "no_keys") $("#keys").open = true;
  }
});
$("#login-cancel").addEventListener("click", () => invoke("cancel_login"));

function renderBrowsers(list) {
  if (!list?.length) return;
  const box = $(".browser-pick .chips");
  let cur = localStorage.getItem("sc.browser") || "";
  if (cur && !list.some((b) => b.id === cur)) cur = "";
  const all = [{ id: "", name: "Браузер по умолчанию" }, ...list];
  box.innerHTML = all.map((b) => `<button type="button" class="chip" role="radio" data-id="${esc(b.id)}" aria-checked="${b.id === cur}">${esc(b.name)}</button>`).join("");
  box.addEventListener("click", (e) => {
    const c = e.target.closest(".chip"); if (!c) return;
    localStorage.setItem("sc.browser", c.dataset.id);
    $$(".chip", box).forEach((x) => x.setAttribute("aria-checked", x === c));
  });
  $(".browser-pick").hidden = false;
}

function sweep(wave, ms) {
  return new Promise((res) => {
    const t0 = performance.now();
    const f = (now) => {
      const k = Math.min(1, (now - t0) / ms);
      wave.setProgress(1 - Math.pow(1 - k, 3));
      if (k < 1) requestAnimationFrame(f); else setTimeout(res, 180);
    };
    requestAnimationFrame(f);
  });
}

$("#keys-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  try {
    await invoke("save_keys", { clientId: f.get("client_id"), clientSecret: f.get("client_secret") });
    e.target.client_secret.value = "";
    e.target.client_secret.placeholder = "Сохранён";
    const saved = $(".keys-saved"); saved.hidden = false; setTimeout(() => (saved.hidden = true), 2400);
    showLoginError("");
  } catch (err) { showLoginError(explain(err)); }
});
$("#copy-redirect").addEventListener("click", async (e) => {
  try { await navigator.clipboard.writeText($("#redirect-uri").textContent); e.target.textContent = "Скопировано"; }
  catch { e.target.textContent = "Выделите и скопируйте вручную"; }
  setTimeout(() => (e.target.textContent = "Скопировать"), 2000);
});

$("#logout").addEventListener("click", async () => {
  await invoke("logout").catch(() => {});
  signedOut("");
});

function showSignedInChrome(on) {
  $("#login").hidden = on;
  $(".side").hidden = !on;
  view.hidden = !on;
  $(".dock").hidden = !on;
  $(".search").hidden = !on;
}

function signedOut(msg) {
  state.me = null;
  player.stop();
  stage.hidden = true;
  showSignedInChrome(false);
  loginWave.setProgress(0);
  showLoginError(msg);
  history.replaceState(null, "", "#");
}

function signedIn(me) {
  state.me = me;
  showSignedInChrome(true);
  $(".me-name").textContent = me?.username || "";
  const av = $(".me-avatar");
  if (me?.avatar_url) av.src = me.avatar_url.replace("-large", "-t200x200"); else av.removeAttribute("src");
  // know what's liked without opening the Likes page
  page("/me/likes/tracks", { linked_partitioning: "true", limit: "200" })
    .then((p) => p.items.forEach((x) => { const t = trackOf(x); if (t) state.liked.add(tid(t)); }))
    .catch(() => {});
  if (!location.hash || location.hash === "#") history.replaceState(null, "", "#/feed");
  navigate(true);
}

// ---------------------------------------------------------------- boot
async function boot() {
  let st = { logged_in: false, client_id: "", has_secret: false, redirect_uri: "" };
  try { st = await invoke("status"); } catch {}
  $("#redirect-uri").textContent = st.redirect_uri || $("#redirect-uri").textContent;
  const form = $("#keys-form");
  form.client_id.value = st.client_id || "";
  if (st.has_secret) form.client_secret.placeholder = "Сохранён";
  if (!st.client_id || !st.has_secret) $("#keys").open = true;

  let me = null;
  if (st.logged_in) {
    try { me = await get("/me"); } catch (e) { showLoginError(explain(e)); }
  }
  showSignedInChrome(!!me);
  if (me) signedIn(me);

  invoke("browsers").then(renderBrowsers).catch(() => {});
  syncPlayButtons();
  const peaks = signaturePeaks(loginWave.count);
  loginWave.setPeaks(peaks, false);

  await document.fonts.ready;
  const firstRun = !localStorage.getItem("sc.introSeen") || new URLSearchParams(location.search).has("intro");
  if (firstRun) {
    localStorage.setItem("sc.introSeen", "1");
    const onLogin = !me;
    await playIntro({
      peaks,
      target: onLogin ? $("#login-wave") : $("#dock-wave"),
      targetWave: onLogin ? loginWave : dockWave,
      targetColor: onLogin ? "#2A2D33" : "#AEB4BD",
    });
  } else {
    $("#intro").remove(); $("#intro-canvas").remove(); $(".intro-skip").remove();
    document.body.classList.remove("booting");
    if (!reduceMotion) $("#app").animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: "ease-out" });
  }
}

boot();
