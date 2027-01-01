import { libraryPage, bindPlayback, setupAndroid, website, forgetProfile } from "./android.js";
import { invoke, appWindow, openExternal, page, get, trackOf, playlistOf, tid, pid, art, playable, fmtTime, fmtCount, plural, countWord, esc, explain } from "./api.js";
import { Wave, signaturePeaks, reduceMotion } from "./wave.js";
import { Player } from "./player.js";
import { playIntro } from "./intro.js";
import { openMenu, closeMenu } from "./menu.js";
import * as resume from "./resume.js";
import * as sound from "./sound.js";
import * as hotkeys from "./hotkeys.js";
import * as lists from "./playlists.js";
import * as stats from "./stats.js";
import { Comments } from "./comments.js";
import * as motion from "./motion.js";
import { zoomPick, applyZoom, watchZoom } from "./scale.js";
import { playerBar, toggleMaximize } from "./playerbar.js";
import * as blocked from "./blocked.js";
import * as releases from "./releases.js";
import * as recap from "./recap.js";
import * as lastfm from "./lastfm.js";
import { Lyrics } from "./lyrics.js";
import { Visualizer } from "./visualizer.js";
import * as offline from "./offline.js";
import * as pending from "./pending.js";
import * as library from "./library.js";
import * as cover from "./cover.js";
import * as tone from "./tone.js";
import * as taste from "./taste.js";
import * as folders from "./folders.js";
import { Dj } from "./dj.js";
import * as clip from "./clip.js";
import * as together from "./together.js";
import * as rescue from "./rescue.js";
import * as dig from "./dig.js";
import * as phone from "./phone.js";
import * as capsule from "./capsule.js";
import * as wall from "./wall.js";
import * as remoteControl from "./remote.js";
import * as radio from "./radio.js";
import * as match from "./match.js";
import * as boss from "./boss.js";

const android = /Android/i.test(navigator.userAgent) && !!window.__TAURI__;
const localLikes = () => JSON.parse(localStorage.getItem("sc.android.likes") || "[]");
const onDevice = () => android && state.me?.id === "local";
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const PLAY_D = "M8 5.5 L13.2 8.7 L13.2 15.3 L8 18.5 Z M13.2 8.7 L18.5 12 L18.5 12 L13.2 15.3 Z";
const PAUSE_D = "M7 5.5 L10.6 5.5 L10.6 18.5 L7 18.5 Z M13.4 5.5 L17 5.5 L17 18.5 L13.4 18.5 Z";
const HEART = '<svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z"/></svg>';
const PLAYS = '<svg viewBox="0 0 12 12"><path d="M3 1.8v8.4L10 6z"/></svg>';
const PLAY_ICON = '<svg viewBox="0 0 24 24"><path class="fill" d="M8 5.5v13l10.5-6.5z"/></svg>';
const MORE = '<svg viewBox="0 0 24 24"><circle cx="5.5" cy="12" r="1.6" class="fill"/><circle cx="12" cy="12" r="1.6" class="fill"/><circle cx="18.5" cy="12" r="1.6" class="fill"/></svg>';
const CROSS = '<svg viewBox="0 0 24 24"><path d="m7 7 10 10M17 7 7 17"/></svg>';
const SHUFFLE_ICON = '<svg viewBox="0 0 24 24"><path d="M4 7h3.5c2 0 3.2 1 4.2 2.6l1.6 2.8c1 1.6 2.2 2.6 4.2 2.6H20"/><path d="M4 15h3.5c1 0 1.8-.3 2.4-.8M14.1 8.8c.6-.5 1.4-.8 2.4-.8H20"/><path d="m17.5 5 2.5 3-2.5 3M17.5 12l2.5 3-2.5 3"/></svg>';
const VERIFIED = '<svg class="verified" viewBox="0 0 24 24" aria-label="Подтверждённый аккаунт"><path d="M12 2.5 14.6 4.4l3.2-.1 1 3 2.6 1.9-1 3 1 3-2.6 1.9-1 3-3.2-.1L12 21.5l-2.6-1.9-3.2.1-1-3-2.6-1.9 1-3-1-3 2.6-1.9 1-3 3.2.1z"/><path d="m8.5 12 2.4 2.4 4.6-4.8" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const player = new Player();
if (android) bindPlayback(player);
const state = {
  me: null,
  liked: new Set(),
  lists: new Map(),   // list id -> tracks (for click-to-play)
  hero: null,         // track shown in the feed hero
  waves: new Map(),   // waveform_url -> peaks
  colors: new Map(),  // artwork url -> flat rgb
  mini: false,
};

// ---------------------------------------------------------------- settings
const pref = {
  get calm() { return localStorage.getItem("sc.calm") === "1"; },
  get rail() { if (android) return sessionStorage.getItem("rail") === "1"; return localStorage.getItem("sc.rail") !== "0"; },
  get pin() { return localStorage.getItem("sc.pin") !== "0"; },
  get startMini() { return localStorage.getItem("sc.startMini") === "1"; },
  get tray() { return localStorage.getItem("sc.tray") !== "0"; },
  get intro() { return localStorage.getItem("sc.intro") !== "0"; },
  get autoplay() { return localStorage.getItem("sc.autoplay") !== "0"; },
  get discord() { return localStorage.getItem("sc.discord") === "1"; },   // off until the user asks for it
  get duck() { return localStorage.getItem("sc.duck") === "1"; },
  get clip() { return localStorage.getItem("sc.clipLinks") !== "0"; },
  get dCover() { return localStorage.getItem("sc.discordCover") !== "0"; },
  get dButton() { return localStorage.getItem("sc.discordButton") !== "0"; },
  get dTimer() { return localStorage.getItem("sc.discordTimer") !== "0"; },
  set(k, on) { if (android && k === "rail") return sessionStorage.setItem("rail", on ? "1" : "0"); localStorage.setItem("sc." + k, on ? "1" : "0"); },
};
const calm = () => pref.calm;
document.body.classList.toggle("calm", pref.calm);

// ---------------------------------------------------------------- window chrome
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-win]"); if (!b) return;
  const w = appWindow(); if (!w) return;
  ({ min: () => w.minimize(), max: toggleMaximize, close: () => w.close() })[b.dataset.win]();
});
$(".titlebar").addEventListener("dblclick", (e) => {
  if (e.target.closest("button, input, label")) return;
  toggleMaximize();
});

// ---------------------------------------------------------------- toast
let toastTimer;
function toast(msg) {
  const t = $(".toast");
  t.textContent = msg; t.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 3200);
}

// ---------------------------------------------------------------- cache
// Pages render from cache at once; entries expire and are fetched again.
const cache = new Map();
function cached(key, fn, ttl = 120e3) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ttl) return hit.p;
  const p = fn();
  cache.set(key, { t: Date.now(), p });
  p.catch(() => { if (cache.get(key)?.p === p) cache.delete(key); });
  return p;
}
const dropCache = (prefix) => { for (const k of [...cache.keys()]) if (k.startsWith(prefix)) cache.delete(k); };

// ---------------------------------------------------------------- waves & colour
const loginWave = new Wave($("#login-wave"), { bar: 5, gap: 4, minH: 4, interactive: true,
  colors: { base: "#2A2D33", played: "#FF5500", hover: "#FF9A66" } });
const dockWave = new Wave($("#dock-wave"), { bar: 2.5, gap: 1.6, minH: 2, interactive: true, onSeek: (p) => player.seek(p) });
const stageWave = new Wave($("#stage-wave"), { bar: 4, gap: 3, minH: 3, interactive: true, onSeek: (p) => player.seek(p),
  colors: { base: "rgba(0,0,0,.28)", played: "#FF5500", hover: "rgba(255,85,0,.45)" } });
const playerWaves = [dockWave, stageWave];
let heroWave = null;

// Canvas waves can't read CSS, so they take their colours from the theme here.
function waveColors() {
  const css = getComputedStyle(document.documentElement);
  const v = (n) => css.getPropertyValue(n).trim();
  return { base: v("--wave"), shade: v("--shade"), login: v("--login-wave"), signal: v("--signal") };
}
function applyWaveTheme() {
  const c = waveColors();
  loginWave.colors.base = c.login;
  dockWave.colors.base = c.base;
  stageWave.colors.base = c.shade;
  if (heroWave) heroWave.colors.base = c.base;
  [loginWave, ...playerWaves, heroWave].forEach((w) => w && Object.assign(w.colors, { played: c.signal, hover: c.signal + "80" }));
  [loginWave, ...playerWaves, heroWave].forEach((w) => w?.draw());
}
document.addEventListener("themechange", applyWaveTheme);
applyWaveTheme();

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

/** Average colour of an artwork, favouring saturated pixels. Flat, never a gradient. */
function colorOf(src) {
  if (!src) return Promise.resolve(null);
  if (state.colors.has(src)) return state.colors.get(src);
  const p = new Promise((res) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const c = document.createElement("canvas"); c.width = c.height = 16;
        const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0, 16, 16);
        const d = g.getImageData(0, 0, 16, 16).data;
        let r = 0, gg = 0, b = 0, w = 0;
        for (let i = 0; i < d.length; i += 4) {
          const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
          const weight = 1 + (mx - mn) / 32;
          r += d[i] * weight; gg += d[i + 1] * weight; b += d[i + 2] * weight; w += weight;
        }
        res(`rgb(${Math.round(r / w)},${Math.round(gg / w)},${Math.round(b / w)})`);
      } catch { res(null); }
    };
    img.onerror = () => res(null);
    img.src = src;
  });
  state.colors.set(src, p);
  return p;
}

// ---------------------------------------------------------------- views / routing
const view = $("#view");
const routes = {
  feed: renderFeed, likes: renderLikes, playlists: renderPlaylists, playlist: renderPlaylist,
  search: renderSearch, offline: renderOffline, user: renderUser, stats: renderStats, settings: renderSettings, dig: renderDig, match: renderMatch, radio: renderRadio,
};
let routeToken = 0;

function parseRoute() {
  const h = location.hash.replace(/^#\/?/, "");
  const [path, qs] = h.split("?");
  const [name, ...rest] = path.split("/");
  return { name: routes[name] ? name : "feed", arg: decodeURIComponent(rest.join("/")), q: new URLSearchParams(qs || "") };
}

// The route renders its skeleton synchronously; data arrives afterwards. The
// view transition never waits for the network, so switching is immediate.
function navigate(first = false) {
  const r = parseRoute();
  const token = ++routeToken;
  setActive({ playlist: "playlists", user: "" }[r.name] ?? r.name);
  view.scrollTop = 0;
  routes[r.name](r, token);
  pageAnim?.cancel();
  if (!first && !calm()) pageAnim = view.animate([{ opacity: 0.2, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }],
    { duration: 200, easing: "cubic-bezier(.16, 1, .3, 1)" });
}
let pageAnim;
addEventListener("hashchange", () => { if (state.me) navigate(); });

function setActive(name) {
  let active = null;
  $$(".side a[data-route]").forEach((a) => { const on = a.dataset.route === name; a.classList.toggle("active", on); if (on) active = a; });
  $(".side-more")?.classList.toggle("active", ["dig", "stats", "settings"].includes(name));
  const ind = $(".side-indicator");
  if (active) { ind.style.opacity = 1; ind.style.transform = `translateY(${active.offsetTop}px)`; }
  else ind.style.opacity = 0;
}

$(".side-more")?.addEventListener("click", (e) => {
  const cur = parseRoute().name;
  openMenu([
    { label: "Раскопки", checked: cur === "dig", run: () => { location.hash = "#/dig"; } },
    { label: "Статистика", checked: cur === "stats", run: () => { location.hash = "#/stats"; } },
    { label: "Настройки", sep: true, checked: cur === "settings", run: () => { location.hash = "#/settings"; } },
  ], e.currentTarget, "Разделы");
});

/** A headline whose letters rise into place, the same move as the intro word. */
function title(text, tag = "h1", cls = "page-title") {
  let i = 0;
  const html = String(text ?? "").split(/(\s+)/).map((w) => /^\s*$/.test(w) ? w
    : `<span class="w">${[...w].map((c) => `<span class="ch" style="--i:${Math.min(i++, 36)}">${esc(c)}</span>`).join("")}</span>`).join("");
  return `<${tag} class="${cls}" aria-label="${esc(text)}">${html}</${tag}>`;
}

function skeleton(n = 8) { return `<ul class="skeleton">${"<li></li>".repeat(n)}</ul>`; }

function emptyState(head, text, action) {
  return `<div class="empty"><h3>${esc(head)}</h3><p>${esc(text)}</p>${action || ""}</div>`;
}

function failState(err, retry = true) {
  if (!state.me?.publicOnly && (err === "not_logged_in" || err === "session_expired" || err === "http_401")) { signedOut(explain(err)); return ""; }
  return emptyState("Не удалось загрузить", explain(err), retry ? '<button class="btn btn-ink" data-retry>Повторить</button>' : "");
}
view.addEventListener("click", (e) => { if (e.target.closest("[data-retry]")) { cache.clear(); navigate(); } });

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? "Доброй ночи" : h < 12 ? "Доброе утро" : h < 18 ? "Добрый день" : h < 23 ? "Добрый вечер" : "Доброй ночи";
}
const firstName = (me) => (me?.first_name || me?.full_name?.split(" ")[0] || me?.username || "").trim();
const tracksWord = (n) => `${n} ${plural(n, ["трек", "трека", "треков"])}`;

function fmtLong(sec) {
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  return h ? `${h} ч ${m} мин` : `${Math.max(1, m)} мин`;
}

// Track rows ---------------------------------------------------------------
let listSeq = 0;
function trackRows(tracks, listId, offset = 0) {
  return tracks.map((t, k) => {
    const i = k + offset;
    const liked = isLiked(t);
    const cur = player.current && tid(player.current) === tid(t);
    const u = t.user;
    return `<li class="track${cur ? " playing" : ""}${playable(t) ? "" : " unplayable"}" data-list="${listId}" data-i="${i}" data-id="${esc(tid(t))}">
      <div class="t-art">${art(t, "t67x67") ? `<img loading="lazy" src="${esc(art(t, "t67x67"))}" alt="">` : ""}<span class="eq"><i></i><i></i><i></i></span></div>
      <div class="t-main"><span class="t-title">${esc(t.title)}</span><span class="t-artist">${u ? `<span class="who" data-user="${esc(u.id)}">${esc(u.username)}</span>` : ""}</span></div>
      <span class="t-plays">${t.playback_count != null ? PLAYS + fmtCount(t.playback_count) : ""}</span>
      <span class="t-dur">${fmtTime((t.duration || 0) / 1000)}</span>
      <button class="icon-btn like-btn t-like" type="button" aria-label="Нравится" aria-pressed="${liked}">${HEART}</button>
      <button class="icon-btn t-more" type="button" aria-label="Ещё" aria-haspopup="menu">${MORE}</button>
    </li>`;
  }).join("");
}

function registerList(tracks) {
  const id = "l" + ++listSeq;
  state.lists.set(id, tracks);
  return id;
}

view.addEventListener("click", (e) => {
  const who = e.target.closest(".who");
  if (who) { location.hash = `#/user/${who.dataset.user}`; return; }
  const row = e.target.closest(".track");
  if (!row) return;
  const tracks = state.lists.get(row.dataset.list);
  const t = tracks?.[+row.dataset.i];
  if (!t) return;
  if (e.target.closest(".t-like")) { toggleLike(t, e.target.closest(".t-like")); return; }
  if (e.target.closest(".t-more")) { trackMenu(t, e.target.closest(".t-more")); return; }
  if (player.current && tid(player.current) === tid(t)) { player.toggle(); return; }
  player.playList(tracks, +row.dataset.i);
});

view.addEventListener("contextmenu", (e) => {
  const row = e.target.closest(".track");
  const t = row && state.lists.get(row.dataset.list)?.[+row.dataset.i];
  if (!t) return;
  e.preventDefault();
  trackMenu(t, { x: e.clientX, y: e.clientY });
});

/** Runs a change the user asked for and says what came of it. */
async function act(fn) {
  try { const msg = await fn(); if (msg) toast(msg); return true; }
  catch (e) { toast(explain(e)); return false; }
}

async function addToPlaylist(t) {
  // asked for anew: the playlist may have been made on the site a moment ago
  const msg = await lists.addDialog(t, async () => { const a = await accountLists(0); return { list: [...a.mine, ...a.saved].filter((p) => p.kind !== "system-playlist"), partly: a.partly }; },
    async (id) => (await loadPlaylist(id)).tracks);
  // the page behind the dialog may be showing the very list that has changed
  const r = parseRoute();
  if (msg && (r.name === "playlists" || (r.name === "playlist" && lists.isLocal(r.arg)))) navigate();
  return msg;
}

/** The account's playlists and albums, and the ones it has saved. `ttl`: how old
    a remembered answer may be, 0 to always ask SoundCloud. */
async function accountLists(ttl) {
  if (state.me.publicOnly) return { mine: [], saved: state.me.sets || [], partly: false };
  const all = (key, path) => cached(key, async () => {
    const fetchAll = async () => {
    let p = await page(path, { linked_partitioning: "1", limit: "50" });
    const items = [...p.items];
    for (let n = 0; n < 5 && p.next; n++) { p = await page(p.next); items.push(...p.items); }
    return { items, next: p.next };
    };
    const result = android ? await libraryPage(state.me.id, key, fetchAll) : await fetchAll();
    return result.items.map(playlistOf).filter(Boolean);
  }, ttl);
  const [own, lib] = await Promise.allSettled([all("own", `/users/${state.me.id}/playlists_without_albums`), all("library", "/me/library/all")]);
  if (own.status === "rejected" && lib.status === "rejected") throw own.reason;
  const seen = new Set(), fresh = (p) => !seen.has(pid(p)) && seen.add(pid(p));
  const list = [...(own.value || []), ...(lib.value || []).filter((p) => p.user?.id === state.me.id)].filter(fresh);
  return { mine: list, saved: (lib.value || []).filter(fresh), partly: own.status === "rejected" || lib.status === "rejected" };
}

function trackMenu(t, at) {
  const can = playable(t), link = t.permalink_url;
  const inList = state.ownList && parseRoute().name === "playlist" && parseRoute().arg === state.ownList ? state.ownList : null;
  openMenu([
    can && { label: "Играть следующим", run: () => { if (player.current) toast("Сыграет следующим"); player.playNext(t); } },
    can && { label: "В конец очереди", run: () => { if (player.current) toast("Добавлено в очередь"); player.enqueue(t); } },
    can && together.inRoom() && { label: "В очередь комнаты", run: () => together.addToRoom(t) },
    can && { label: "Добавить в плейлист", run: () => act(() => addToPlaylist(t)) },
    inList && { label: "Убрать из этого плейлиста", run: () => act(async () => {
      await lists.removeFrom(inList, t); navigate(); return "Убрано из плейлиста";
    }) },
    t.user && { label: "К исполнителю", sep: can, run: () => { location.hash = `#/user/${t.user.id}`; } },
    !offline.has(t) && can && { label: "Сохранить офлайн", run: () => offline.save([t], toast) },
    offline.has(t) && { label: "Удалить из офлайна", run: () => act(async () => { await offline.remove(t); return "Удалено из офлайна"; }) },
    { label: "В папку", run: () => folders.menu(t, at, toast, () => { if (parseRoute().name === "likes") navigate(); }) },
    link && { label: "Скопировать ссылку", run: () => navigator.clipboard.writeText(link)
      .then(() => toast("Ссылка скопирована"), () => toast("Не удалось скопировать ссылку")) },
    link && { label: "Открыть на SoundCloud", run: () => openExternal(link) },
    { label: "Не показывать этот трек", sep: true, run: () => hide(() => blocked.addTrack(t), "Трек больше не попадётся в подборках и похожих") },
    t.user && { label: "Не показывать исполнителя", run: () => hide(() => blocked.addUser(t.user), `${t.user.username} больше не попадётся в подборках и похожих`) },
  ].filter(Boolean), at, `Действия: ${t.title}`);
}

function hide(add, message) {
  add();
  dropCache("mixed");
  player.drop(blocked.has);
  if (player.current && blocked.has(player.current)) player.next();
  if (parseRoute().name === "feed") navigate();
  toast(message);
}

/** A paginated track list with infinite scroll. Returns the (growing) track array. */
function mountTrackList(container, first, token, only = (l) => l) {
  const tracks = only(first.items.map(trackOf).filter(Boolean));
  const id = registerList(tracks);
  container.innerHTML = `<ul class="tracks">${trackRows(tracks, id)}</ul><div class="sentinel"></div>`;
  let next = first.next, busy = null;
  const ul = $(".tracks", container);
  // Asked for by scrolling, and by the player when the list is about to run
  // out (even after the page itself is gone). Resolves to false at the end.
  tracks.loadMore = () => {
    if (!next) return Promise.resolve(false);
    return busy ||= (async () => {
      try {
        const p = await page(next);
        const more = only(p.items.map(trackOf).filter(Boolean));
        const start = tracks.length;
        tracks.push(...more);
        player.extend(tracks, more);
        ul.insertAdjacentHTML("beforeend", trackRows(more, id, start));
        next = p.next;
      } catch { next = null; }
      busy = null;
      if (!next) io.disconnect();
      return true;
    })();
  };
  const io = new IntersectionObserver(([en]) => {
    if (en.isIntersecting && token === routeToken) tracks.loadMore();
  }, { root: view, rootMargin: "600px" });
  io.observe($(".sentinel", container));
  return tracks;
}

// Cards ----------------------------------------------------------------------
const SELECTION_TITLES = {
  "personalized-tracks": "Похоже на то, что вам нравится",
  "recently-played": "Возвращайтесь к этому",
  "your-moods": "Миксы для вас",
  "personalized-albums": "Альбомы для вас",
  "artist-stations": "Станции исполнителей",
  "made-for-you": "Сделано для вас",
  "personalised-curated-global": "Подборки SoundCloud",
  "your-playback": "Ваш год в SoundCloud",
  "trending-by-genre-playlists": "В тренде по жанрам",
  "buzzing": "Исполнители на подъёме",
};
const selectionKey = (sel) => String(sel.id || "").split(":")[2] || "";
const selectionTitle = (sel) => SELECTION_TITLES[selectionKey(sel)] || sel.title || "";

function plSub(pl) {
  if (pl.kind === "system-playlist") {
    if (/^Related tracks:/i.test(pl.title || "")) return "Похожие треки";
    return pl.short_description || pl.description || "";
  }
  const n = pl.track_count ?? pl.tracks?.length;
  return [pl.user?.username, n != null ? tracksWord(n) : ""].filter(Boolean).join(", ");
}
const plTitle = (pl) => (pl.title || "").replace(/^Related tracks:\s*/i, "") || pl.short_title || "";

function plCards(list) {
  return list.map((pl) => `
    <a class="pl" href="#/playlist/${encodeURIComponent(pid(pl))}">
      <span class="pl-cover">
        <img class="pl-art" loading="lazy" src="${esc(art(pl, "t300x300"))}" alt="">
        <button class="pl-go" type="button" data-pl="${esc(pid(pl))}" aria-label="Слушать «${esc(plTitle(pl))}»">${PLAY_ICON}</button>
      </span>
      <span class="pl-title">${esc(plTitle(pl))}</span>
      <span class="pl-sub">${esc(plSub(pl))}</span>
    </a>`).join("");
}

function userCards(list) {
  return list.map((u) => `
    <a class="pl round" href="#/user/${esc(u.id)}">
      <span class="pl-cover"><img class="pl-art" loading="lazy" src="${esc((u.avatar_url || "").replace("-large", "-t300x300"))}" alt=""></span>
      <span class="pl-title">${esc(u.username)}</span>
      <span class="pl-sub">${u.followers_count != null ? countWord(u.followers_count, ["подписчик", "подписчика", "подписчиков"]) : ""}</span>
    </a>`).join("");
}

/** Playlist (or system playlist) with its tracks filled in. */
function loadPlaylist(id) {
  if (lists.isLocal(id)) return lists.open(id).then((pl) => ({ pl, tracks: pl.tracks.slice(), system: false }));
  // mixes and stations are SoundCloud's choice, so hidden tracks leave them;
  // the user's own and saved playlists stay whole
  const clean = (r) => (r.system ? { ...r, tracks: blocked.keep(r.tracks) } : r);
  return cached("pl:" + id, async () => {
    const system = id.startsWith("soundcloud:system-playlists:");
    const pl = await get(system ? `/system-playlists/${id}` : `/playlists/${id}`);
    const tracks = await hydrate((pl.tracks || []).filter((t) => t && t.id != null));
      if (android && !pl.artwork_url && !pl.calculated_artwork_url) {
        pl.calculated_artwork_url = tracks.find(t => t.artwork_url)?.artwork_url;
      }
      return { pl, tracks, system };
  }, 300e3).then(clean);
}

/** Playlist entries arrive as stubs (often just an id); fetch full tracks in order. */
async function hydrate(stubs) {
  const full = new Map();
  stubs.filter((t) => t.title).forEach((t) => full.set(t.id, t));
  const missing = stubs.filter((t) => !t.title).map((t) => t.id);
  const batches = [];
  for (let i = 0; i < missing.length; i += 50) batches.push(missing.slice(i, i + 50).join(","));
  await Promise.all(batches.map(async (ids) => {
    try {
      const got = await get("/tracks", { ids });
      (Array.isArray(got) ? got : got.collection || []).forEach((t) => t && full.set(t.id, t));
    } catch { /* skip this batch */ }
  }));
  return stubs.map((t) => full.get(t.id)).filter(Boolean);
}

// Play a playlist straight from its cover
view.addEventListener("click", async (e) => {
  const go = e.target.closest(".pl-go");
  if (!go) return;
  e.preventDefault(); e.stopPropagation();
  if (go.classList.contains("busy")) return;
  go.classList.add("busy");
  try {
    const { tracks } = await loadPlaylist(go.dataset.pl);
    const i = tracks.findIndex(playable);
    if (i < 0) toast("В этом плейлисте нечего воспроизвести.");
    else if (player.shuffle) player.playShuffled(tracks); else player.playList(tracks, i);
  } catch (err) { toast(explain(err)); }
  go.classList.remove("busy");
}, true);

// Feed ---------------------------------------------------------------------
const mixed = () => cached("mixed", () => get("/mixed-selections", { limit: "10" }), 600e3);

function shelves(sels) {
  return sels
    .map((sel) => {
      const seen = new Set();   // SoundCloud sometimes repeats a card inside a selection
      const items = (sel.items?.collection || []).map(playlistOf).filter((p) => {
        const k = p && plTitle(p).toLowerCase();
        return p && !blocked.hasUser(p.user?.id) && !seen.has(k) && seen.add(k);
      });
      return { title: selectionTitle(sel), items };
    })
    .filter((s) => s.title && s.items.length)
    .map((s) => `<h2 class="section-title">${esc(s.title)}</h2><div class="shelf shelf-row">${plCards(s.items.slice(0, 14))}</div>`)
    .join("");
}

async function renderFeed(r, token) {
  const name = onDevice() ? "" : firstName(state.me);
  view.innerHTML = `
    <div class="page-head">${title(greeting() + (name ? ", " + name : ""))}</div>
    <div id="hero-slot"></div>
    <div id="feed-recent"></div>
    <div id="feed-shelves">${skeleton(4)}</div>
    <div id="feed-stream"></div>`;
  if (player.current) renderHero(player.current, player.queue, "Сейчас играет");
  const [stream, recent, mix] = await Promise.allSettled([
    state.me.publicOnly ? page("/search/tracks", {q:"electronic",limit:"30"}) : cached("stream", () => page("/stream", { linked_partitioning: "1", limit: "40" }), 60e3),
    state.me.publicOnly ? {items:[]} : cached("recent", () => page("/me/play-history/tracks", { linked_partitioning: "1", limit: "12" }), 30e3),
    mixed(),
  ]);
  if (token !== routeToken) return;
  if (state.me.publicOnly && stream.status === "rejected") { $("#feed-shelves").innerHTML = failState(stream.reason); return; }
  if ([stream, recent, mix].every((x) => x.status === "rejected")) {
    $("#feed-shelves").innerHTML = failState(stream.reason);
    return;
  }

  const streamTracks = stream.status === "fulfilled" ? blocked.keep(stream.value.items.map(trackOf).filter(Boolean)) : [];
  const seen = new Set();
  const recentTracks = (recent.status === "fulfilled" ? recent.value.items.map(trackOf).filter(Boolean) : [])
    .filter((t) => !blocked.has(t) && !seen.has(tid(t)) && seen.add(tid(t))).slice(0, 6);

  if (recentTracks.length) {
    const id = registerList(recentTracks);
    $("#feed-recent").innerHTML = `<h2 class="section-title">Недавно слушали</h2><ul class="tracks">${trackRows(recentTracks, id)}</ul>`;
  }
  $("#feed-shelves").innerHTML = mix.status === "fulfilled" ? shelves(mix.value?.collection || []) : "";

  const box = $("#feed-stream");
  if (streamTracks.length) {
    box.innerHTML = `<h2 class="section-title">${state.me.publicOnly ? "Электроника" : "Новое от тех, на кого вы подписаны"}</h2><div id="feed-list"></div>`;
    mountTrackList($("#feed-list"), stream.value, token, blocked.keep);
  } else if (stream.status === "fulfilled") {
    box.innerHTML = emptyState("Здесь появятся новинки от ваших подписок", "Подпишитесь на исполнителей на SoundCloud, и их новые треки будут приходить сюда.",
      '<button class="btn btn-ink" data-open="https://soundcloud.com/discover">Найти исполнителей</button>');
  }
  if (!player.current) {
    const heroList = streamTracks.length ? streamTracks : recentTracks;
    renderHero(heroList[0], heroList, streamTracks.length ? (state.me.publicOnly ? "Электроника" : "Свежее в ленте") : "Продолжить слушать");
  }
}

function renderHero(t, list, kicker) {
  const slot = $("#hero-slot");
  if (!slot) return;
  if (!t) { slot.innerHTML = ""; heroWave = null; return; }
  state.hero = { track: t, list: list || [t] };
  if (!player.current) toMini.np();
  slot.innerHTML = `
    <article class="hero">
      <img class="hero-art" src="${esc(art(t))}" alt="">
      <div class="hero-body">
        <div class="hero-top">
          <button class="play-btn play-btn-xl hero-play" type="button" aria-label="Слушать"><svg viewBox="0 0 24 24"><path class="pp"/></svg></button>
          <div class="hero-text">
            <div class="hero-kicker">${esc(kicker || "")}</div>
            <h2 class="hero-title">${esc(t.title)}</h2>
            <div class="hero-artist">${t.user ? `<span class="who" data-user="${esc(t.user.id)}">${esc(t.user.username)}</span>` : ""}</div>
          </div>
        </div>
        <canvas class="hero-wave"></canvas>
      </div>
    </article>`;
  const hero = $(".hero", slot);
  colorOf(art(t, "t67x67")).then((c) => { if (c) hero.style.setProperty("--hero-tint", c); });
  const isCur = () => player.current && tid(player.current) === tid(t);
  const playHere = (p = null) => { const l = state.hero.list; const i = Math.max(0, l.findIndex((x) => tid(x) === tid(t))); player.playList(l, i, p); };
  heroWave = new Wave($(".hero-wave", slot), { bar: 3, gap: 2.2, minH: 3, interactive: true, colors: { base: waveColors().base, played: waveColors().signal, hover: waveColors().signal + "80" },
    onSeek: (p) => { if (isCur()) player.seek(p); else playHere(p); } });
  heroWave.track = t;
  heroWave.setPeaks(new Array(60).fill(0.05), false);
  peaksFor(t).then((p) => { if (heroWave && heroWave.track === t && p) heroWave.setPeaks(p, true); });
  if (isCur()) heroWave.setProgress(player.progress);
  $(".hero-play", slot).addEventListener("click", () => { if (isCur()) player.toggle(); else playHere(); });
  syncPlayButtons();
}

/** Header with artwork, title and play / shuffle; `getTracks` returns what to play. */
function bigHead({ img, collage, kicker, name, sub, getTracks, all, local }) {
  if (collage && collage.length < 4) { img = collage[0] || ""; collage = null; }   // too few for a grid
  const cover = collage
    ? `<div class="collage">${collage.slice(0, 4).map((u) => `<img src="${esc(u)}" alt="">`).join("")}</div>`
    : `<img src="${esc(img)}" alt="">`;
  const html = `<div class="big-head pl-head">${cover}
    <div>${kicker ? `<p class="pl-owner">${kicker}</p>` : ""}${title(name)}
      ${sub ? `<p class="page-sub">${esc(sub)}</p>` : ""}
      <div class="head-actions">
        <button class="btn btn-signal btn-sm" type="button" data-head="play">${PLAY_ICON}Слушать</button>
        <button class="btn btn-ghost" type="button" data-head="shuffle">${SHUFFLE_ICON}Перемешать</button>
        ${local ? "" : '<button class="btn btn-ghost" type="button" data-head="offline">Сохранить офлайн</button>'}
      </div></div></div>`;
  return { html, bind(root) {
    root.querySelector("[data-head=play]").addEventListener("click", () => {
      const l = getTracks(); const i = l.findIndex(playable);
      if (i >= 0) { player.setShuffle(false); player.playList(l, i); }
    });
    root.querySelector("[data-head=shuffle]").addEventListener("click", () => player.playShuffled(getTracks()));
    root.querySelector("[data-head=offline]")?.addEventListener("click", async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      try { offline.save((all ? await all() : getTracks()).slice(), toast); }
      catch (err) { toast(explain(err)); }
      finally { b.disabled = false; }
    });
  } };
}

/** Every like as SoundCloud lists it (with its date); stops when the page is left. */
async function allLikes(token) {
  const all = [];
  let p = await likesFirst();
  for (let n = 0; ; n++) {
    all.push(...p.items);
    if (!p.next || n > 60 || token !== routeToken) return all;
    p = await page(p.next);
  }
}

// Folders and forgotten likes ------------------------------------------------
async function renderLikesTab(tab, token) {
  if (tab === "gone") {
    view.innerHTML = `<div class="page-head">${title("Лайки")}</div>${folders.tabs(tab)}<div id="tab-body"></div>`;
    folders.ready.then(() => { if (token === routeToken) $(".like-tabs").outerHTML = folders.tabs(tab); });
    if (state.me.publicOnly) {
      $("#tab-body").innerHTML = emptyState("Нужен полный вход", "Поиск пропавших лайков работает при входе по коду сессии.");
      return;
    }
    rescue.render($("#tab-body"), state.me.id, (list) => trackRows(list, registerList(list)), () => token === routeToken);
    return;
  }
  if (tab === "then") return renderCapsule(token);
  const folder = tab !== "old";
  view.innerHTML = `<div class="page-head">${title("Лайки")}</div>${folders.tabs(tab)}<div id="tab-body">${skeleton()}</div>`;
  await folders.ready;
  if (token !== routeToken) return;
  let list, name, sub;
  if (folder) {
    const f = folders.get(tab);
    if (!f) { location.hash = "#/likes"; return; }
    list = f.tracks.slice(); name = f.name; sub = tracksWord(list.length);
  } else {
    let all;
    try { all = (await allLikes(token)).map(trackOf).filter(Boolean); }
    catch (e) { if (token === routeToken) $("#tab-body").innerHTML = failState(e); return; }
    const recent = await stats.recent(60);
    if (token !== routeToken) return;
    list = taste.shuffle(all.filter((t) => playable(t) && !recent.has(tid(t)))).slice(0, 40);
    name = "Забытые"; sub = "Лайкнуты, но не включались в SoundClaude последние два месяца";
  }
  $(".page-head").remove();
  const body = $("#tab-body");
  if (!list.length) {
    body.innerHTML = folder
      ? emptyState(`В папке «${name}» пока пусто`, "Откройте меню у трека (три точки), нажмите «В папку» и выберите эту папку.", '<button class="btn btn-ghost" type="button" data-folder-edit>Переименовать или удалить</button>')
      : emptyState("Забытых треков нет", "Все ваши лайки звучали за последние два месяца.");
  } else {
    const head = bigHead({ collage: list.map((t) => art(t, "t300x300")).filter(Boolean), name, sub, getTracks: () => list });
    body.innerHTML = head.html + (folder ? '<div class="tools"><button class="btn btn-ghost" type="button" data-folder-edit>Переименовать или удалить</button></div>' : "") + `<ul class="tracks">${trackRows(list, registerList(list))}</ul>`;
    head.bind(body);
  }
  $("[data-folder-edit]")?.addEventListener("click", (e) => folders.edit(tab, e.currentTarget, toast, (gone) => {
    if (gone) location.hash = "#/likes"; else navigate();
  }));
}

/** What sounded and what was liked around this day a month, half a year, a year ago… */
async function renderCapsule(token) {
  view.innerHTML = `<div class="page-head">${title("Лайки")}</div>${folders.tabs("then")}<div id="tab-body">${skeleton()}</div>`;
  let likes = [], failed = null;
  try { likes = await allLikes(token); } catch (e) { failed = e; }      // what was heard is known offline too
  const heard = await stats.raw();
  await folders.ready;
  if (token !== routeToken) return;
  $(".like-tabs").outerHTML = folders.tabs("then");
  const found = capsule.pick(heard, likes.map((x) => ({ at: x.created_at, track: trackOf(x) })), new Date())
    .map((s) => ({ ...s, tracks: s.tracks.filter((t) => playable(t) && !blocked.has(t)) })).filter((s) => s.tracks.length);
  const body = $("#tab-body");
  if (!found.length) {
    body.innerHTML = failed ? failState(failed) : emptyState("Капсула пока пустая", "Здесь появится то, что вы слушали и лайкали в эти же дни месяц, полгода или год назад.");
    return;
  }
  $(".page-head").remove();
  const seen = new Set(), all = found.flatMap((s) => s.tracks).filter((t) => !seen.has(tid(t)) && seen.add(tid(t)));
  const head = bigHead({ collage: all.map((t) => art(t, "t300x300")).filter(Boolean), name: "Капсула времени", sub: "Что вы слушали и лайкали в эти же дни раньше", getTracks: () => all });
  body.innerHTML = head.html + found.map((s) => {
    const note = [s.dates, s.heard >= 60 ? `слушали ${fmtLong(s.heard)}` : "", s.liked ? `в лайки попало: ${s.liked}` : ""].filter(Boolean).join(", ");
    return `<h2 class="section-title">${esc(s.name)}</h2><p class="capsule-note">${esc(note)}</p><ul class="tracks">${trackRows(s.tracks, registerList(s.tracks))}</ul>`;
  }).join("");
  head.bind(body);
}
view.addEventListener("click", (e) => {
  if (e.target.closest("[data-folder-new]")) folders.create(toast, (id) => { location.hash = `#/likes?f=${id}`; });
});

// Dig ----------------------------------------------------------------------
function renderDig() {
  view.innerHTML = `<div class="page-head">${title("Раскопки")}</div><div class="dig"></div>`;
  dig.render($(".dig"));
}
dig.init(player, {
  liked: () => [...state.liked], isLiked, like: (t) => toggleLike(t, null),
  blocked: (t) => blocked.has(t), peaks: peaksFor,
});

// Two people's tastes ------------------------------------------------------
function renderMatch(r, token) {
  view.innerHTML = `<div class="page-head">${title("Совпадение вкусов")}</div><div id="match"></div>`;
  const box = $("#match"), alive = () => token === routeToken;
  if (!r.arg) return match.ask(box, state.me, alive, toast);
  match.show(box, state.me, r.arg, alive, {
    say: toast, rows: (list) => trackRows(list, registerList(list)),
    play: (list) => { player.setShuffle(false); player.playList(list, 0); },
  }).catch((e) => { if (alive()) box.innerHTML = failState(e); });
}

function renderRadio(r, token) {
  view.innerHTML = `<div class="page-head">${title("Радио друзей")}</div><div id="radio"></div>`;
  radio.show($("#radio"), () => token === routeToken, setRow);
}

// Offline ------------------------------------------------------------------
function renderOffline(r, token) {
  view.innerHTML = `<div class="page-head">${title("Офлайн")}</div>`;
  offline.ready.then(() => {
    if (token !== routeToken) return;
    const list = offline.tracks();
    if (!list.length) {
      view.insertAdjacentHTML("beforeend", emptyState("Здесь будут треки, которые играют без интернета", "Откройте меню у трека (три точки) и нажмите «Сохранить офлайн». Плейлист или лайки можно сохранить целиком кнопкой в их шапке."));
      return;
    }
    const mb = Math.max(1, Math.round(offline.size() / 1048576));
    const head = bigHead({ ...(list.length < 4 ? { img: art(list[0]) } : { collage: list.map((t) => art(t)).filter(Boolean) }), name: "Офлайн", sub: `${tracksWord(list.length)}, ${mb} МБ`, getTracks: () => list, local: true });
    view.innerHTML = head.html + `<ul class="tracks">${trackRows(list, registerList(list))}</ul>`;
    head.bind(view);
  });
}
offline.onChange(() => { if (state.me && parseRoute().name === "offline") navigate(); });

// Likes --------------------------------------------------------------------
function firstPage(section, fetchPage, ttl) {
  if (!android) return cached(section, fetchPage, ttl);
  const user = state.me.id;
  return cached(section, () => libraryPage(user, section, fetchPage), ttl);
}
const likesFirst = () => state.me.publicOnly ? Promise.resolve({ items: state.me.songs || localLikes(), next: null }) : firstPage("likes", () => page(`/users/${state.me.id}/track_likes`, { linked_partitioning: "1", limit: "50" }), 60e3);

async function renderLikes(r, token) {
  const tab = r.q.get("f") || "";
  if (tab) return renderLikesTab(tab, token);
  view.innerHTML = `<div id="likes-head"><div class="page-head">${title("Лайки")}</div></div><div id="likes-list">${skeleton()}</div>`;
  folders.ready.then(() => {
    if (token === routeToken && $("#likes-head") && !$(".like-tabs")) $("#likes-head").insertAdjacentHTML("afterend", folders.tabs(""));
  });
  try {
    const first = await likesFirst();
    if (token !== routeToken) return;
    if (first.offline) toast("Нет связи. Показаны последние сохранённые лайки.");
    if (!first.items.length) {
      $("#likes-list").innerHTML = emptyState("Здесь будут треки, которые вам понравились", "Нажмите на сердце рядом с треком, и он сохранится в этом списке.");
      return;
    }
    first.items.forEach((t) => state.liked.add(tid(trackOf(t) || t)));
    let tracks = [];
    const n = state.me?.likes_count ?? first.items.length;
    const firstTracks = first.items.map(trackOf).filter(Boolean);
    const head = bigHead({
      collage: firstTracks.map((t) => art(t, "t300x300")).filter(Boolean),
      name: "Лайки", sub: tracksWord(n), getTracks: () => tracks,
      all: async () => { toast("Загружаю список лайков…"); while (await plain.loadMore()); return plain; },
    });
    $("#likes-head").innerHTML = head.html; head.bind($("#likes-head"));
    if (pending.count()) $("#likes-head").insertAdjacentHTML("beforeend", `<p class="pending-note">Ждут отправки в SoundCloud: ${pending.count()}. Приложение отправит их само.</p>`);
    const plain = tracks = mountTrackList($("#likes-list"), first, token);
    $("#likes-head").insertAdjacentHTML("beforeend", `<div class="tools">
      <label class="search tool-find"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg><input type="search" placeholder="Найти в лайках" aria-label="Найти в лайках" autocomplete="off" spellcheck="false"></label>
      <button class="btn btn-ghost" type="button" id="likes-sort" aria-haspopup="menu">${lists.SORTS[0][1]}</button><span class="tool-note" role="status"></span></div>`);
    const find = $(".tool-find input"), sortBtn = $("#likes-sort"), note = $(".tool-note");
    let sort = "new", run = 0, timer;
    const apply = async () => {
      const mine = ++run, q = find.value.trim();
      // searching needs the whole list, not only what has been scrolled to
      note.textContent = "Загружаю все лайки…";
      while (await plain.loadMore()) if (mine !== run || token !== routeToken) return;
      if (mine !== run || token !== routeToken) return;
      const list = lists.arrange(plain.slice(), q, sort);
      note.textContent = q ? (list.length ? tracksWord(list.length) : "") : "";
      tracks = list;
      if (!list.length) { $("#likes-list").innerHTML = emptyState("В лайках такого нет", `По запросу «${q}» ничего не нашлось.`); return; }
      $("#likes-list").innerHTML = `<ul class="tracks">${trackRows(list, registerList(list))}</ul>`;
    };
    find.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(apply, 220); });
    sortBtn.addEventListener("click", () => openMenu(lists.SORTS.map(([id, label]) => ({ label, checked: id === sort,
      run: () => { sort = id; sortBtn.textContent = label; apply(); } })), sortBtn, "Порядок"));
  } catch (e) { if (token === routeToken) $("#likes-list").innerHTML = failState(e); }
}

// Playlists ----------------------------------------------------------------
async function renderPlaylists(r, token) {
  view.innerHTML = `<div class="page-head page-row">${title("Плейлисты")}<button class="btn btn-ink" type="button" id="pl-new">Новый плейлист</button></div><div id="pl-grid">${skeleton(4)}</div><div id="pl-mixes"></div>`;
  $("#pl-new").addEventListener("click", () => act(async () => {
    const name = await lists.askCreate();
    if (!name) return null;
    await lists.create(name);
    if (token === routeToken) navigate();
    return `Создан плейлист «${name}»`;
  }));
  const local = await lists.own();
  if (token !== routeToken) return;
  // the lists kept here are shown at once, whatever the network does
  if (local.length) $("#pl-grid").innerHTML = `<h2 class="section-title first">Ваши</h2><div class="shelf">${plCards(local)}</div>${skeleton(2)}`;
  const [acc, mix] = await Promise.allSettled([accountLists(), mixed()]);
  if (token !== routeToken) return;
  if (!local.length && acc.status === "rejected") { $("#pl-grid").innerHTML = failState(acc.reason); return; }
  const { mine, saved, partly } = acc.value || { mine: [], saved: [], partly: true };

  $("#pl-grid").innerHTML = !local.length && !mine.length && !saved.length
    ? emptyState("Своих плейлистов пока нет", "Создайте первый кнопкой выше или поставьте лайк чужому на SoundCloud, и он появится здесь. А пока послушайте миксы, которые SoundCloud собрал для вас.")
    : (local.length ? `<h2 class="section-title first">Ваши</h2><div class="shelf">${plCards(local)}</div>` : "") +
      (mine.length ? `<h2 class="section-title${local.length ? "" : " first"}">Ваши на SoundCloud</h2><div class="shelf">${plCards(mine)}</div>` : "") +
      (saved.length ? `<h2 class="section-title${local.length || mine.length ? "" : " first"}">Сохранённые</h2><div class="shelf">${plCards(saved)}</div>` : "") +
      (partly ? `<p class="tool-note">Часть плейлистов с SoundCloud не загрузилась. Проверьте интернет и откройте раздел ещё раз.</p>` : "");
  if (mix.status === "fulfilled") {
    const keep = ["your-moods", "made-for-you", "artist-stations", "personalized-albums"];
    $("#pl-mixes").innerHTML = shelves((mix.value?.collection || []).filter((s) => keep.includes(selectionKey(s))));
  }
}

async function renderPlaylist(r, token) {
  const id = r.arg;
  const system = id.startsWith("soundcloud:system-playlists:");
  view.innerHTML = `<a class="back" href="${system ? "#/feed" : "#/playlists"}"><svg viewBox="0 0 24 24"><path d="m15 6-6 6 6 6"/></svg>${system ? "Лента" : "Плейлисты"}</a>
    <div id="pl-head"></div><div id="pl-tracks">${skeleton()}</div>`;
  try {
    const { pl, tracks } = await loadPlaylist(id);
    if (token !== routeToken) return;
    const count = pl.track_count ?? tracks.length;
    const head = bigHead({
      img: art(pl),
      kicker: system ? esc(plSub(pl)) : pl.user ? `<span class="who" data-user="${esc(pl.user.id)}">${esc(pl.user.username)}</span>` : "",
      name: plTitle(pl),
      sub: tracksWord(count) + (pl.duration ? ", " + fmtLong(pl.duration / 1000) : ""),
      getTracks: () => tracks,
    });
    $("#pl-head").innerHTML = head.html; head.bind($("#pl-head"));
    const mine = lists.isLocal(id);
    state.ownList = mine ? id : null;
    if (mine) {
      $("#pl-head .head-actions").insertAdjacentHTML("beforeend",
        '<button class="btn btn-ghost" type="button" data-pl-edit="rename">Переименовать</button><button class="btn btn-ghost" type="button" data-pl-edit="remove">Удалить</button>');
      $("[data-pl-edit=rename]").addEventListener("click", () => act(async () => {
        const name = await lists.askRename(pl.title);
        if (!name) return null;
        await lists.rename(id, name);
        if (token === routeToken) navigate();
        return "Плейлист переименован";
      }));
      $("[data-pl-edit=remove]").addEventListener("click", () => act(async () => {
        const yes = await lists.ask({ head: "Удалить плейлист?", text: `«${pl.title}» исчезнет насовсем. Сами треки на SoundCloud останутся.`, ok: "Удалить", danger: true });
        if (!yes) return null;
        await lists.remove(id);
        if (token === routeToken) location.hash = "#/playlists";
        return "Плейлист удалён";
      }));
    }
    if (!tracks.length) { $("#pl-tracks").innerHTML = emptyState("В плейлисте нет треков", mine ? "Откройте меню «Ещё» у любого трека и выберите «Добавить в плейлист»." : "Автор пока ничего сюда не добавил."); return; }
    $("#pl-tracks").innerHTML = `<ul class="tracks">${trackRows(tracks, registerList(tracks))}</ul>`;
  } catch (e) { if (token === routeToken) $("#pl-tracks").innerHTML = failState(e); }
}

// Artist -------------------------------------------------------------------
async function renderUser(r, token) {
  const id = r.arg;
  view.innerHTML = `<div id="artist">${skeleton(3)}</div>`;
  try {
    const u = await cached("user:" + id, () => get(`/users/${id}`), 300e3);
    if (token !== routeToken) return;
    const banner = u.visuals?.visuals?.[0]?.visual_url;
    const place = [u.city, u.country_code].filter(Boolean).join(", ");
    let top = [];
    $("#artist").innerHTML = `
      <div class="artist-banner${banner ? "" : " none"}"${banner ? ` style="background-image:url('${esc(banner)}')"` : ""}></div>
      <div class="artist-head">
        <img src="${esc((u.avatar_url || "").replace("-large", "-t500x500"))}" alt="">
        <div>${title(u.username)}</div>
      </div>
      <p class="stats">
        ${u.followers_count != null ? `<span><b>${fmtCount(u.followers_count)}</b> ${countWord(u.followers_count, ["подписчик", "подписчика", "подписчиков"], false)}</span>` : ""}
        ${u.track_count ? `<span><b>${fmtCount(u.track_count)}</b> ${countWord(u.track_count, ["трек", "трека", "треков"], false)}</span>` : ""}
        ${place ? `<span>${esc(place)}</span>` : ""}
      </p>
      <div class="head-actions">
        <button class="btn btn-signal btn-sm" type="button" data-artist="play">${PLAY_ICON}Слушать</button>
        <button class="btn btn-ghost" type="button" data-artist="shuffle">${SHUFFLE_ICON}Перемешать</button>
        ${state.me.publicOnly || u.id === state.me.id ? "" : '<button class="btn btn-ghost" type="button" id="follow" aria-pressed="false" disabled>Подписаться</button>' + `<a class="btn btn-ghost" href="#/match/${esc(u.id)}">Сравнить вкусы</a>`}

        <button class="btn btn-ghost" type="button" data-open="${esc(u.permalink_url)}">Открыть на SoundCloud</button>
      </div>
      <div id="a-top">${skeleton(5)}</div><div id="a-sets"></div><div id="a-all"></div>`;
    const fb = $("#follow");
    if (fb) {
      const show = (on) => { fb.setAttribute("aria-pressed", on); fb.textContent = on ? "Вы подписаны" : "Подписаться"; };
      lists.following(state.me).then((ids) => { show(ids.has(String(u.id))); fb.disabled = false; }).catch(() => {});
      fb.addEventListener("click", async () => {
        const on = fb.getAttribute("aria-pressed") !== "true";
        show(on); fb.disabled = true;
        try {
          await lists.follow(u.id, on);
          dropCache("stream");
          toast(on ? `Вы подписались на ${u.username}` : `Вы отписались от ${u.username}`);
        } catch (err) {
          show(!on); toast(explain(err));
          if (err === "needs_site") openExternal(u.permalink_url);
        }
        fb.disabled = false;
      });
    }
    if (u.verified) $(".artist-head .page-title").insertAdjacentHTML("beforeend", VERIFIED);
    $("[data-artist=play]").addEventListener("click", () => { const i = top.findIndex(playable); if (i >= 0) { player.setShuffle(false); player.playList(top, i); } });
    $("[data-artist=shuffle]").addEventListener("click", () => player.playShuffled(top));

    const [tt, all, sets, albums] = await Promise.allSettled([
      cached("top:" + id, () => page(`/users/${id}/toptracks`, { limit: "10", linked_partitioning: "1" })),
      cached("tracks:" + id, () => page(`/users/${id}/tracks`, { limit: "30", linked_partitioning: "1" })),
      cached("sets:" + id, () => page(`/users/${id}/playlists_without_albums`, { limit: "20", linked_partitioning: "1" })),
      cached("albums:" + id, () => page(`/users/${id}/albums`, { limit: "20", linked_partitioning: "1" })),
    ]);
    if (token !== routeToken) return;
    top = tt.status === "fulfilled" ? tt.value.items.map(trackOf).filter(Boolean) : [];
    $("#a-top").innerHTML = top.length
      ? `<h2 class="section-title">Популярное</h2><ul class="tracks">${trackRows(top, registerList(top))}</ul>`
      : emptyState("Треков пока нет", "Этот исполнитель ещё ничего не выложил или скрыл треки.");
    const al = albums.status === "fulfilled" ? albums.value.items.map(playlistOf).filter(Boolean) : [];
    const st = sets.status === "fulfilled" ? sets.value.items.map(playlistOf).filter(Boolean) : [];
    $("#a-sets").innerHTML =
      (al.length ? `<h2 class="section-title">Альбомы</h2><div class="shelf shelf-row">${plCards(al)}</div>` : "") +
      (st.length ? `<h2 class="section-title">Плейлисты</h2><div class="shelf shelf-row">${plCards(st)}</div>` : "");
    if (all.status === "fulfilled" && all.value.items.length) {
      $("#a-all").innerHTML = `<h2 class="section-title">Все треки</h2><div id="a-list"></div>`;
      const allTracks = mountTrackList($("#a-list"), all.value, token);
      if (!top.length) top = allTracks;
    }
  } catch (e) { if (token === routeToken) $("#artist").innerHTML = failState(e); }
}

// Search -------------------------------------------------------------------
const GENRES = [
  ["Хип-хоп", "hip hop", "#FF5500"], ["Электроника", "electronic", "#2F6BFF"], ["Метал", "metal", "#000000"],
  ["Лоу-фай", "lofi", "#F2B705"], ["Фонк", "phonk", "#E0245E"], ["Хаус", "house", "#00A37A"],
  ["Техно", "techno", "#5B6470"], ["Рок", "rock", "#C0392B"], ["Инди", "indie", "#14B8A6"],
  ["Драм-н-бейс", "drum and bass", "#FF8A00"], ["Джаз", "jazz", "#1F4E79"], ["Эмбиент", "ambient", "#8FB8DE"],
];
const recentQueries = () => { try { return JSON.parse(localStorage.getItem("sc.recentQ") || "[]"); } catch { return []; } };
function rememberQuery(q) {
  const list = [q, ...recentQueries().filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 8);
  localStorage.setItem("sc.recentQ", JSON.stringify(list));
}
const searchHash = (q) => "#/search" + (q ? "?q=" + encodeURIComponent(q) : "");

const searchInput = $("#search-input");
function renderSearch(r, token) {
  const q = r.q.get("q") || "";
  if (searchInput.value !== q && document.activeElement !== searchInput) searchInput.value = q;
  view.innerHTML = `<div class="page-head" id="search-head">${title(q || "Поиск")}</div><div id="search-list"></div>`;
  runSearch(q, token);
}

let searchSaveTimer;
async function runSearch(q, token) {
  const box = $("#search-list");
  if (!box) return;
  q = q.trim();
  if (!q) {
    const rec = recentQueries();
    box.innerHTML =
      (rec.length ? `<h2 class="section-title first">Вы искали</h2><div class="recent-q chips">${rec.map((x) => `<button class="chip" type="button" data-q="${esc(x)}">${esc(x)}</button>`).join("")}</div>` : "") +
      `<h2 class="section-title${rec.length ? "" : " first"}">Жанры</h2><div class="genres">${GENRES.map(([name, query, c]) =>
        `<button class="genre" type="button" data-q="${esc(query)}" style="--g:${c}"><i></i>${esc(name)}</button>`).join("")}</div>`;
    return;
  }
  box.innerHTML = `<div id="s-mine"></div><div id="s-users"></div><div id="s-tracks">${skeleton()}</div>`;
  library.find(state.me, q).then((mine) => {
    const slot = $("#s-mine");
    if (token !== routeToken || !slot || !mine.length) return;
    slot.innerHTML = `<h2 class="section-title first">В лайках и истории</h2><ul class="tracks">${trackRows(mine, registerList(mine))}</ul>`;
  });
  // A slow artist lookup should never hold up playback of track results.
  cached("su:" + q, () => page("/search/users", { q, limit: "8" })).then(users => {
    if (token !== routeToken || !$("#s-users")) return;
    const us = users.items.filter(u => u?.kind === "user");
    if (us.length) $("#s-users").innerHTML = `<h2 class="section-title first">Исполнители</h2><div class="shelf shelf-row">${userCards(us)}</div>`;
  }).catch(() => {});
  let tracks;
  try {
    tracks = await cached("st:" + q, () => page("/search/tracks", { q, linked_partitioning:"1", limit:"40" }));
  } catch (e) {
    if (token === routeToken && $("#s-tracks")) $("#s-tracks").innerHTML = failState(e);
    return;
  }
  if (token !== routeToken) return;
  if (!tracks.items.length) {
    $("#s-tracks").innerHTML = emptyState("Ничего не нашлось", `По запросу «${q}» треков нет. Попробуйте написать иначе.`);
    return;
  }
  $("#s-tracks").innerHTML = '<h2 class="section-title">Треки</h2><div id="s-list"></div>';
  mountTrackList($("#s-list"), tracks, token);
  clearTimeout(searchSaveTimer);
  searchSaveTimer = setTimeout(() => rememberQuery(q), 1500);
}

view.addEventListener("click", (e) => {
  const b = e.target.closest("[data-q]"); if (!b) return;
  searchInput.value = b.dataset.q;
  location.hash = searchHash(b.dataset.q);
});

let searchTimer;
searchInput.addEventListener("focus", () => {
  if (android && state.me && parseRoute().name !== "search") location.hash = searchHash(searchInput.value.trim());
});
searchInput.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    const q = searchInput.value.trim();
    if (parseRoute().name === "search") {
      history.replaceState(null, "", searchHash(q));
      const token = ++routeToken;
      $("#search-head").innerHTML = title(q || "Поиск");
      runSearch(q, token);
    } else location.hash = searchHash(q);
  }, 280);
});

// Statistics -----------------------------------------------------------------
let statsPeriod = "week";
async function renderStats(r, token) {
  view.innerHTML = `<div class="page-head page-row">${title("Статистика")}
    <div class="seg" role="radiogroup" aria-label="Период">${[["week", "Неделя"], ["month", "Месяц"], ["all", "Год"]].map(([v, n]) =>
      `<button class="chip" type="button" role="radio" data-period="${v}" aria-checked="${v === statsPeriod}">${n}</button>`).join("")}</div></div><div id="stats"></div>`;
  $(".page-row .seg").insertAdjacentHTML("beforebegin", '<div class="stat-acts"><a class="btn btn-ghost" href="#/match">Сравнить вкус с другом</a><button class="btn btn-signal btn-sm" type="button" id="recap">Карточка месяца</button><button class="btn btn-signal btn-sm" type="button" id="recap-year">Итоги года</button></div>');
  $("#recap").addEventListener("click", () => recap.open(toast));
  $("#recap-year").addEventListener("click", async (e) => {
    const b = e.currentTarget;
    b.disabled = true; b.textContent = "Собираю…";
    try { await recap.openYear(state.me.id, toast); } catch (err) { toast(explain(err)); }
    b.disabled = false; b.textContent = "Итоги года";
  });
  $(".page-row .seg").addEventListener("click", (e) => {
    const b = e.target.closest("[data-period]"); if (!b) return;
    statsPeriod = b.dataset.period;
    $$("[data-period]").forEach((x) => x.setAttribute("aria-checked", x === b));
    fill();
  });
  const fill = async () => {
    const s = await stats.summary(statsPeriod);
    if (token !== routeToken) return;
    const box = $("#stats");
    if (s.total < 30) { box.innerHTML = emptyState("Здесь появится ваша музыка", "Слушайте как обычно. SoundClaude посчитает время, любимых исполнителей и треки. Всё хранится только на этом компьютере."); return; }
    const top = s.tracks.slice(0, 10).map((x) => x.track);
    box.innerHTML = `
      <div class="stat-row"><div><b>${fmtLong(s.total)}</b><span>слушали</span></div><div><b>${s.tracks.length}</b><span>${plural(s.tracks.length, ["трек", "трека", "треков"])}</span></div>
        <div><b>${s.artists.length}</b><span>${plural(s.artists.length, ["исполнитель", "исполнителя", "исполнителей"])}</span></div></div>
      <h2 class="section-title">Время ${statsPeriod === "all" ? "по месяцам" : "по дням"}</h2>${stats.chart(s.bars, fmtLong)}
      <h2 class="section-title">Любимые исполнители</h2><div class="shelf shelf-row">${s.artists.slice(0, 12).map((a) => `
        <a class="pl round" href="#/user/${esc(a.user.id)}"><span class="pl-cover"><img class="pl-art" loading="lazy" src="${esc((a.user.avatar_url || "").replace("-large", "-t300x300"))}" alt=""></span>
          <span class="pl-title">${esc(a.user.username)}</span><span class="pl-sub">${fmtLong(a.sec)}</span></a>`).join("")}</div>
      <h2 class="section-title">Любимые треки</h2><ul class="tracks">${trackRows(top, registerList(top))}</ul>
      <p class="set-foot">Считается только на этом компьютере и никуда не отправляется. <button class="link" type="button" id="stats-clear">Очистить</button></p>`;
    $("#stats-clear").addEventListener("click", async () => {
      if (await lists.ask({ head: "Очистить статистику?", text: "Вернуть её будет нельзя.", ok: "Очистить", danger: true })) { await stats.clear(); fill(); }
    });
  };
  await fill();
}

// Settings -------------------------------------------------------------------
function setRow(id, head, text, on) {
  return `<div class="set-row"><label class="set-text" for="${id}"><b>${esc(head)}</b><span>${esc(text)}</span></label>
    <button class="switch" type="button" role="switch" id="${id}" aria-checked="${on}"></button></div>`;
}

// ---------------------------------------------------------------- updates
// New versions are GitHub releases; the app links to the page with the installer.
const update = { current: "", info: null, error: "", checked: false };
window.__TAURI__?.app.getVersion().then((v) => (update.current = v)).catch(() => {});
function updateHead() { return update.info ? `Вышла версия ${update.info.version}` : "У вас последняя версия"; }
function updateText() {
  if (update.error) return "Не удалось проверить: " + update.error;
  return update.info ? "SoundClaude скачает её, перезапустится и продолжит с того же места." : "SoundClaude сам проверяет обновления при запуске.";
}
/** Downloads and installs; the installer closes this window and opens the new
    version. If that fails, the release page is still there. */
async function installUpdate() {
  if (!update.info || update.busy) return;
  update.busy = true;
  syncUpdatePill();
  const b = $("#upd-btn"); if (b) { b.disabled = true; b.textContent = "Скачиваю…"; }
  try { await invoke("update_install"); }
  catch (e) {
    console.warn("update:", e);
    toast("Не получилось обновить автоматически. Открываю страницу загрузки.");
    invoke("open_external", { url: update.info.url }).catch(() => {});
  }
  update.busy = false;
  syncUpdatePill();
  const a = $("#upd-btn"); if (a) { a.disabled = false; a.textContent = "Обновить"; }
}
window.__TAURI__?.event.listen("update-progress", ({ payload }) => {
  const text = payload < 100 ? `Скачиваю ${payload} %` : "Устанавливаю…";
  const b = $("#upd-btn"); if (b) b.textContent = text;
  if (update.busy) $(".upd-pill span").textContent = text;
});
function syncUpdatePill() {
  const b = $(".upd-pill");
  b.classList.toggle("idle", !update.info);
  b.disabled = !!(update.busy || update.checking);
  $("span", b).textContent = update.busy ? "Скачиваю…" : update.checking ? "Проверяю…" : update.info ? "Обновить" : "Проверить обновления";
  b.title = update.info ? `Установить SoundClaude ${update.info.version}. Приложение перезапустится само.` : "";
}
$(".upd-pill").addEventListener("click", async () => {
  if (update.busy || update.checking) return;
  if (update.info) return installUpdate();
  update.checking = true; syncUpdatePill();
  await checkUpdate(true);
  update.checking = false; syncUpdatePill();
  if (!update.error) toast(update.info ? `Вышла версия ${update.info.version}. Нажмите «Обновить».` : "У вас последняя версия");
});
setInterval(() => { if (!update.busy) checkUpdate(false, true); }, 3 * 3600e3);
async function checkUpdate(manual, quiet = false) {
  try { update.info = await invoke("check_update"); update.error = ""; syncUpdatePill(); }
  catch (e) { update.error = explain(e); if (manual) toast(update.error); return; }
  if (update.info && !manual && !quiet) toast(`Вышла версия SoundClaude ${update.info.version}. Обновить можно в настройках.`);
}

function renderSettings() {
  const me = state.me || {};
  view.innerHTML = `
    <div class="page-head">${title("Настройки")}</div>
    <div class="settings">
      <section class="set-group">
        <h2>Аккаунт</h2>
        <div class="account">
          <img src="${esc((me.avatar_url || "").replace("-large", "-t200x200"))}" alt="">
          <div class="set-text"><b>${esc(me.username || "")}</b><span>${esc(me.website ? "Библиотека SoundCloud" : me.publicOnly ? "Гостевой режим" : me.full_name || "Вход через браузер")}</span></div>
          ${me.website ? '<button class="btn btn-signal" data-site="sync">Обновить библиотеку</button><button class="btn btn-ghost" data-site="settings">Аккаунт на сайте</button><button class="btn btn-ghost" data-site="likes">Лайки на сайте</button><button class="btn btn-ghost" data-site="playlists">Плейлисты на сайте</button>' : ""}
          <button ${me.publicOnly ? "hidden" : ""} class="btn btn-ghost" type="button" data-open="${esc(me.permalink_url || "https://soundcloud.com")}">Профиль на SoundCloud</button>
          <button class="btn btn-ink" type="button" id="logout">${me.publicOnly ? "Отключить" : "Выйти"}</button>
        </div>
        <div class="set-row"><div class="set-text"><b>Телефон</b><span>Войти в SoundClaude на Android по QR-коду, без пароля. Плейлисты, папки и статистика перейдут вместе с вами.</span></div>
          <button class="btn btn-ghost" type="button" id="phone-connect">Подключить телефон</button></div>
        <div class="set-row"><div class="set-text"><b>Телефон как пульт</b><span>Музыка играет на компьютере, а очередь, громкость и лайки под рукой на телефоне. Можно продолжить трек на телефоне с той же секунды.</span></div>
          <button class="btn btn-ghost" type="button" id="remote-connect">Подключить пульт</button></div>
      </section>
      <section class="set-group">
        <h2>Запуск</h2>
        ${setRow("s-auto", "Запускать вместе с Windows", "SoundClaude откроется сам, когда вы войдёте в систему.", false)}
        ${setRow("s-tray", "Сворачивать в трей при закрытии", "Крестик прячет SoundClaude к часам, музыка продолжает играть. Выйти можно из меню значка в трее.", pref.tray)}
        ${setRow("s-startmini", "Открывать мини-плеер", "При запуске сразу показывать маленький плеер в углу экрана вместо большого окна.", pref.startMini)}
      </section>
      <section class="set-group">
        <h2>Музыка</h2>
        ${setRow("s-even", "Ровная громкость", "Тихие и громкие треки звучат одинаково, без скачков между ними.", sound.pref.even)}
        ${sound.crossfadeRow()}
        ${sound.mixRows()}
        ${setRow("s-autoplay", "Музыка не кончается", "Когда список доиграл, сами включаются похожие треки.", pref.autoplay)}
        ${setRow("s-duck", "Тише, когда говорят", "Музыка приглушается, пока кто-то говорит в Discord или Telegram либо играет видео в браузере, а потом возвращается.", pref.duck)}
        ${setRow("s-comments", "Комментарии на волне", "В полноэкранном плеере видно, что и на какой секунде писали слушатели.", localStorage.getItem("sc.comments") !== "0")}
      </section>
      ${sound.eqSection()}
      ${hotkeys.section(setRow)}
      <section class="set-group">
        <h2>Discord</h2>
        ${setRow("s-overlay", "Показывать трек поверх игры", "При смене трека в углу экрана на три секунды появляются обложка и название, когда вы в другой программе. В игре работает в оконном режиме без рамки.", localStorage.getItem("sc.overlay") === "1")}
        ${setRow("s-discord", "Показывать в Discord, что я слушаю", "Название, исполнитель и обложка появятся в вашем профиле. Кнопка под ними откроет трек с той же секунды. На паузе статус исчезает, приватные треки не показываются.", pref.discord)}
        ${setRow("s-dcover", "Обложка", "Картинка трека рядом с названием.", pref.dCover)}
        ${setRow("s-dbutton", "Кнопка «С этой секунды»", "Открывает трек на сайте с того же места.", pref.dButton)}
        ${setRow("s-dtimer", "Таймер", "Сколько прошло и сколько осталось.", pref.dTimer)}
        <div class="set-row"><div class="set-text"><b>Скрыться на час</b><span id="d-mute-text"></span></div><button class="btn btn-ghost" type="button" id="d-mute"></button></div>
        <p class="set-note" id="discord-note" role="status"></p>
      </section>
      ${lastfm.section()}
      <section class="set-group">
        <h2>Ссылки</h2>
        ${setRow("s-clip", "Карточка для скопированной ссылки", "Скопируйте ссылку на трек в Discord, Telegram или браузере, и в углу экрана появится «Включить, В очередь, Лайк». То, что скопировано из менеджера паролей, не читается, а из остального берётся только ссылка SoundCloud.", pref.clip)}
      </section>
      <section class="set-group">
        <h2>Уведомления и скрытое</h2>
        ${setRow("s-releases", "Новые треки подписок", "Уведомление Windows, когда у исполнителя из ваших подписок выходит трек. Проверяется раз в 20 минут, пока SoundClaude запущен.", releases.enabled())}
        <div class="set-row"><div class="set-text"><b>Не показывать</b><span>Треки и исполнители, убранные из подборок и похожих через меню «Ещё».</span></div></div>
        <ul class="blocked-list"></ul>
      </section>
      <section class="set-group">
        <h2>Мини-плеер</h2>
        ${setRow("s-pin", "Поверх всех окон", "Мини-плеер остаётся видимым, даже когда вы работаете в других программах.", pref.pin)}
        <div class="set-row"><div class="set-text"><b>Открыть мини-плеер сейчас</b><span>Вернуться к большому окну можно кнопкой в углу мини-плеера.</span></div>
          <button class="btn btn-ink" type="button" data-act="mini">Открыть</button></div>
      </section>
      <section class="set-group">
        <h2>Интерфейс</h2>
        <div class="set-row"><div class="set-text"><b>Тема</b><span>Выберите палитру, стеклянные панели Liquid Glass или цвета обложки трека.</span></div></div>
        <div class="themes" role="radiogroup" aria-label="Тема">${[["system", "Как в системе", "#E6E8EB", "#2A2D33", "#FF5500"],
          ["light", "Светлая", "#E6E8EB", "#FFFFFF", "#FF5500"], ["dark", "Тёмная", "#1A1C20", "#2A2D33", "#FF5500"],
          ["oled", "OLED", "#000000", "#141414", "#FF5500"],
          ["xmas", "Merry Christmas", "#0E2A20", "#1A3F30", "#D9343F"], ["sakura", "Сакура", "#F5E1E6", "#FFFAFB", "#D23F76"],
          ["glass", "Liquid Glass", "#101827", "#576479", "#8FE8FF"], ["cover", "По обложке", "#1C1420", "#33213B", "#C2418F"], ["term", "Терминал", "#11151B", "#2A3441", "#F0B45A"]].map(([v, n, a, b, c]) =>
            `<button class="theme-card" type="button" role="radio" data-theme-pick="${v}" aria-checked="${window.scTheme?.get() === v}"><i style="--a:${a};--b:${b};--c:${c}"></i>${n}</button>`).join("")}</div>
        <div class="set-row"><div class="set-text"><b>Размер интерфейса</b><span>«Авто» делает всё крупнее на мониторах 2K и 4K.</span></div>
          <div class="seg" role="radiogroup" aria-label="Размер интерфейса">${["auto", "100", "115", "130", "150", "175"].map((v) =>
            `<button class="chip" type="button" role="radio" data-zoom="${v}" aria-checked="${zoomPick() === v}">${v === "auto" ? "Авто" : v + "%"}</button>`).join("")}</div></div>
        ${setRow("s-rail", "Панель «Сейчас играет»", "Обложка и очередь треков справа, когда окно достаточно широкое.", pref.rail)}
        ${setRow("s-wall", "Живые обои", "Визуализатор в цветах обложки на рабочем столе, позади значков. Когда стол закрыт игрой или развёрнутым окном, обои засыпают. Только на главном мониторе.", wall.enabled())}
        ${setRow("s-calm", "Сдержанные анимации", "Без движения букв, вспышек и переходов. Удобно на слабых компьютерах.", pref.calm)}
        ${setRow("s-intro", "Заставка при запуске", "Волна и логотип при каждом открытии окна. Пропускается любой клавишей.", pref.intro)}
      </section>
      <section class="set-group">
        <h2>Обновления</h2>
        <div class="set-row"><div class="set-text"><b id="upd-head">${esc(updateHead())}</b><span id="upd-text">${esc(updateText())}</span></div>
          <button class="btn btn-ink" type="button" id="upd-btn">${update.info ? "Обновить" : "Проверить"}</button></div>
      </section>
      <p class="set-foot">SoundClaude ${esc(update.current)} · лицензия GPL-3.0. Музыка и данные — SoundCloud.</p>
    </div>`;
  syncDiscordNote();
  syncMute();
  lastfm.bind($(".settings"), toast);
  renderBlocked();
  hotkeys.bind($(".settings"));
  sound.bind($(".settings"), player);
  const auto = $("#s-auto");
  auto.disabled = true;
  invoke("autostart", { on: null }).then((on) => { auto.setAttribute("aria-checked", on); auto.disabled = false; })
    .catch(() => { auto.closest(".set-row").querySelector(".set-text span").textContent = "Недоступно в режиме предпросмотра."; });
  $(".settings").addEventListener("click", async (e) => {
    const s = e.target.closest(".switch");
    if (s) {
      if (s.disabled) return;
      const on = s.getAttribute("aria-checked") !== "true";
      s.setAttribute("aria-checked", on);
      if (s.id === "s-auto") {
        s.disabled = true;
        try { const real = await invoke("autostart", { on }); s.setAttribute("aria-checked", real); toast(real ? "SoundClaude будет запускаться вместе с Windows" : "Автозапуск выключен"); }
        catch (err) { s.setAttribute("aria-checked", !on); toast("Не удалось изменить автозапуск: " + err); }
        s.disabled = false;
      } else if (s.id === "s-startmini") pref.set("startMini", on);
      else if (s.id === "s-even") { pref.set("even", on); player.setEven(on); }
      else if (s.id === "s-comments") pref.set("comments", on);
      else if (s.id === "s-duck") { pref.set("duck", on); syncDuck(); }
      else if (s.id === "s-clip") { pref.set("clipLinks", on); syncClip(); }
      else if (s.id === "s-autoplay") pref.set("autoplay", on);
      else if (s.id === "s-overlay") {
        pref.set("overlay", on);
        const t = player.current || state.hero?.track;
        if (on && t) invoke("overlay_show", { card: overlayCard(t), force: true }).catch((e) => toast(explain(e)));
      }
      else if (s.id === "s-wall") wall.set(on).catch(() => { s.setAttribute("aria-checked", false); toast("Windows не дала поставить живые обои."); });
      else if (s.id === "s-discord") { pref.set("discord", on); syncDiscord(); }
      else if (s.id === "s-dcover") { pref.set("discordCover", on); syncDiscord(); }
      else if (s.id === "s-dbutton") { pref.set("discordButton", on); syncDiscord(); }
      else if (s.id === "s-dtimer") { pref.set("discordTimer", on); syncDiscord(); }
      else if (s.id === "s-releases") pref.set("releases", on);
      else if (s.id === "s-intro") pref.set("intro", on);
      else if (s.id === "s-tray") { pref.set("tray", on); invoke("set_close_to_tray", { on }).catch(() => {}); }
      else if (s.id === "s-pin") { pref.set("pin", on); syncPin(); }
      else if (s.id === "s-rail") { pref.set("rail", on); syncRail(); }
      else if (s.id === "s-calm") { pref.set("calm", on); document.body.classList.toggle("calm", on); }
      return;
    }
    const zb = e.target.closest("[data-zoom]");
    if (zb) {
      localStorage.setItem("sc.zoom", zb.dataset.zoom);
      $$("[data-zoom]").forEach((b) => b.setAttribute("aria-checked", b === zb));
      applyZoom();
      return;
    }
    const tp = e.target.closest("[data-theme-pick]");
    if (tp) {
      const apply = () => { window.scTheme?.set(tp.dataset.themePick); $$("[data-theme-pick]").forEach((b) => b.setAttribute("aria-checked", b === tp)); };
      apply();
      return;
    }
    if (e.target.closest("#d-mute")) {
      localStorage.setItem("sc.discordMute", muted() ? "0" : String(Date.now() + 3600e3));
      syncMute(); syncDiscord();
      return;
    }
    const un = e.target.closest("[data-unhide]");
    if (un) { blocked.remove(un.dataset.unhide, un.dataset.id); dropCache("mixed"); renderBlocked(); return; }
    if (e.target.closest("#upd-btn")) {
      if (update.info) return installUpdate();
      const b = $("#upd-btn"); b.disabled = true; $("#upd-text").textContent = "Проверяю…";
      await checkUpdate(true);
      b.disabled = false;
      if (!$("#upd-head")) return; // left the page meanwhile
      $("#upd-head").textContent = updateHead(); $("#upd-text").textContent = updateText();
      b.textContent = update.info ? "Обновить" : "Проверить";
      return;
    }
    if (android && e.target.closest("[data-site]")) { website(e.target.closest("[data-site]").dataset.site); return; }
    if (e.target.closest("#phone-connect")) return void phone.connect(false);
    if (e.target.closest("#remote-connect")) return void remoteControl.open();

    if (e.target.closest("#logout")) { await invoke("logout").catch(() => {}); signedOut(""); resume.forget(); }
  });
}

function renderBlocked() {
  const box = $(".blocked-list"); if (!box) return;
  box.innerHTML = blocked.entries().map((x) => `<li><div class="set-text"><b>${esc(x.name)}</b><span>${esc(x.sub)}</span></div>
    <button class="btn btn-ghost" type="button" data-unhide="${x.kind}" data-id="${esc(x.id)}">Вернуть</button></li>`).join("");
}

// ---------------------------------------------------------------- likes
function isLiked(t) {
  if (state.me?.website) return state.liked.has(tid(t));
  const p = pending.get(tid(t));
  return p ? p.on : state.liked.has(tid(t)) || !!t.user_favorite;
}
async function toggleLike(t, btn) {
  const id = tid(t), me = state.me.id;
  if (state.me.website) {
    if (t.permalink_url) website(new URL(t.permalink_url).pathname.slice(1));
    else website("likes");
    return;
  }
  const on = !isLiked(t);
  if (onDevice()) {
    const tracks = localLikes().filter(x => tid(x) !== id);
    if (on) tracks.unshift(t);
    localStorage.setItem("sc.android.likes", JSON.stringify(tracks));
    setLiked(t, on);
    if (parseRoute().name === "likes") navigate();
    toast(on ? "Сохранено на телефоне" : "Убрано из лайков");
    return;
  }
  // an older wish that was still waiting is replaced by this one
  if (pending.get(id)) pending.drop(id);
  setLiked(t, on);
  if (btn) { btn.classList.remove("pop"); void btn.offsetWidth; if (on) btn.classList.add("pop"); }
  try {
    await invoke("api_send", { method: on ? "PUT" : "DELETE", path: `/users/${me}/track_likes/${id}` });
    dropCache("likes"); library.forget();
    toast(on ? "Добавлено в лайки" : "Убрано из лайков");
  } catch (e) {
    if (state.me?.id !== me) return;
    // never open the browser from here: a like is one click, often in the mini player
    if (pending.later(e)) {
      pending.put(t, on);
      setLiked(t, on);
      toast(on ? "Лайк сохранён в приложении. Отправлю в SoundCloud, когда он его примет." : "Лайк убран в приложении. Отправлю в SoundCloud позже.");
      if (state.mini) TE?.emit("pnote", "Отправлю в SoundCloud позже");
      return;
    }
    setLiked(t, !on);
    toast(explain(e));
    if (state.mini) TE?.emit("pnote", "SoundCloud не принял лайк");
  }
}
function flushLikes() {
  if (!state.me || state.me.publicOnly) return;
  pending.flush(() => { dropCache("likes"); library.forget(); },
    (entry) => { setLiked(entry.track, !entry.on); toast(`SoundCloud не принял лайк: ${entry.track.title}`); });
}
setInterval(flushLikes, 180e3);
addEventListener("online", flushLikes);
if (android) addEventListener("online", () => {
  if (!state.me || state.me.publicOnly) return;
  for (const section of ["likes", "own", "library"]) dropCache(section);
  if (["likes", "playlists"].includes(parseRoute().name)) navigate();
});
function saveLiked() {
  if (state.me) localStorage.setItem("sc.liked." + state.me.id, JSON.stringify([...state.liked]));
}
function setLiked(t, on) {
  const id = tid(t);
  t.user_favorite = on;
  if (on) state.liked.add(id); else { state.liked.delete(id); rescue.forget(id); }
  saveLiked();
  $$(`.track[data-id="${CSS.escape(id)}"] .t-like`).forEach((b) => b.setAttribute("aria-pressed", on));
  if (player.current && tid(player.current) === id) { $$(".dock .like-btn, #stage .like-btn").forEach((b) => b.setAttribute("aria-pressed", on)); toMini.np(); remoteControl.push(); }

}

// ---------------------------------------------------------------- player surfaces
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
  const kicker = $(".hero-kicker");
  if (kicker && player.current && state.hero && tid(player.current) === tid(state.hero.track))
    kicker.textContent = playing || player.loading ? "Сейчас играет" : "Продолжить слушать";
  document.body.classList.toggle("paused", !playing);
}
player.addEventListener("state", syncPlayButtons);

function syncModes() {
  $$("[data-act=shuffle]").forEach((b) => b.setAttribute("aria-pressed", player.shuffle));
  const labels = { off: "Повтор: выключен", all: "Повтор: весь список", one: "Повтор: этот трек" };
  $$("[data-act=repeat]").forEach((b) => {
    b.setAttribute("aria-pressed", player.repeat !== "off");
    b.dataset.mode = player.repeat;
    b.setAttribute("aria-label", labels[player.repeat]);
    b.title = labels[player.repeat];
  });
  renderRail();
}
player.addEventListener("modes", syncModes);
player.addEventListener("queue", () => renderRail());

const rail = $(".rail"), railQueue = $(".rail-queue");
let railDrag = false, railClickOff = false;
function syncRail() {
  const on = !!state.me && pref.rail;
  rail.hidden = !on;
  $$("[data-act=rail]").forEach((b) => b.setAttribute("aria-pressed", on));
}
function renderRail() {
  const t = player.current;
  rail.classList.toggle("has-track", !!t);
  if (!t) return;
  if (railDrag) return;            // redrawn when the drag ends
  const up = player.upcoming(25);
  // autoplay's suggestions get their own heading, unless something of the user's follows
  let similarFrom = up.length;
  while (similarFrom > 0 && player.similar.has(player.queue[up[similarFrom - 1]])) similarFrom--;
  $(".rail-head").textContent = !up.length ? "Это последний трек в списке" : similarFrom === 0 ? "Далее, похожее" : "Далее";
  $(".rail-drop").hidden = !up.length;
  motion.flip(railQueue, () => { railQueue.innerHTML = up.map((i, k) => {
    const q = player.queue[i];
    return `${k && k === similarFrom ? '<li class="rail-sep">Похожее</li>' : ""}<li class="q" data-qi="${i}" tabindex="0"><img loading="lazy" draggable="false" src="${esc(art(q, "t67x67"))}" alt=""><div style="min-width:0"><div class="q-t">${esc(q.title)}</div><div class="q-a">${esc(q.user?.username)}</div></div><button class="icon-btn q-del" type="button" tabindex="-1" aria-label="Убрать из очереди">${CROSS}</button></li>`;
  }).join(""); });
}

// The queue: click plays, the cross removes, dragging reorders. With the
// keyboard: Enter, Delete, arrows, Alt + arrows to move.
const railRows = () => $$("[data-qi]", railQueue);
railQueue.addEventListener("click", (e) => {
  if (railClickOff) { railClickOff = false; return; }
  const li = e.target.closest("[data-qi]"); if (!li) return;
  if (e.target.closest(".q-del")) player.removeAt(+li.dataset.qi); else player.playIndex(+li.dataset.qi);
});
railQueue.addEventListener("keydown", (e) => {
  const li = e.target.closest("[data-qi]"); if (!li) return;
  const rows = railRows(), k = rows.indexOf(li);
  const focus = (n) => { const r = railRows(); r[Math.max(0, Math.min(r.length - 1, n))]?.focus(); };
  if (e.key === "Enter") player.playIndex(+li.dataset.qi);
  else if (e.key === "Delete") { player.removeAt(+li.dataset.qi); focus(k); }
  else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    const n = k + (e.key === "ArrowDown" ? 1 : -1);
    if (e.altKey && rows[n]) player.move(+li.dataset.qi, +rows[n].dataset.qi);
    focus(n);
  } else return;
  e.preventDefault(); e.stopPropagation();
});
railQueue.addEventListener("pointerdown", (e) => {
  const li = e.target.closest("[data-qi]");
  if (!li || e.button || e.target.closest(".q-del")) return;
  const rows = railRows(), from = rows.indexOf(li);
  const y0 = e.clientY, scroll0 = rail.scrollTop, h = li.offsetHeight;
  const mids = rows.map((r) => { const b = r.getBoundingClientRect(); return b.top + b.height / 2; });
  const moved = player.queue[+li.dataset.qi];
  let to = from;
  const onMove = (ev) => {
    const dy = ev.clientY - y0 + rail.scrollTop - scroll0;
    if (!railDrag) {
      if (Math.abs(dy) < 5) return;
      railDrag = true; li.setPointerCapture(ev.pointerId);
      li.classList.add("drag"); railQueue.classList.add("dragging");
    }
    const y = mids[from] + dy;
    to = from;
    while (to < rows.length - 1 && y > mids[to + 1] - h / 2) to++;
    while (to > 0 && y < mids[to - 1] + h / 2) to--;
    rows.forEach((r, i) => {
      const shift = r === li ? dy : i > from && i <= to ? -h : i < from && i >= to ? h : 0;
      r.style.transform = shift ? `translateY(${shift}px)` : "";
    });
  };
  const end = (ev) => {
    removeEventListener("pointermove", onMove);
    removeEventListener("pointerup", end);
    removeEventListener("pointercancel", end);
    if (!railDrag) return;
    railDrag = false;
    railClickOff = true; setTimeout(() => { railClickOff = false; });   // the click that ends the drag
    railQueue.classList.remove("dragging");
    const a = +li.dataset.qi, b = +rows[to].dataset.qi;
    // the queue may have moved on meanwhile: only act on the same track
    if (ev.type === "pointerup" && player.queue[a] === moved) player.move(a, b);
    renderRail();
  };
  addEventListener("pointermove", onMove);
  addEventListener("pointerup", end);
  addEventListener("pointercancel", end);
});
$(".rail-drop").addEventListener("click", () => player.clearUpcoming());
$(".rail-save").addEventListener("click", () => act(async () => {
  const tracks = player.queue.slice(player.index);
  const seen = new Set();
  const list = tracks.filter((t) => !seen.has(tid(t)) && seen.add(tid(t)));
  if (!list.length) return null;
  const name = await lists.askCreate();
  if (!name) return null;
  await lists.create(name, list);
  if (parseRoute().name === "playlists") navigate();
  return `Очередь сохранена в «${name}»`;
}));
$(".rail-artist").addEventListener("click", () => { const u = player.current?.user; if (u) location.hash = `#/user/${u.id}`; });

function swapAnim(el) { if (calm()) return; el.classList.remove("swap"); void el.offsetWidth; el.classList.add("swap"); }

player.addEventListener("track", async (e) => {
  const t = e.detail;
  $$(".track.playing").forEach((r) => r.classList.remove("playing"));
  if (!t) {
    $(".dock-title").textContent = "Ничего не играет";
    $(".dock-artist").textContent = "Выберите трек в ленте";
    $(".dock-art img").removeAttribute("src");
    playerWaves.forEach((w) => w.setPeaks(null, false));
    renderRail();
    return;
  }
  $$(`.track[data-id="${CSS.escape(tid(t))}"]`).forEach((r) => r.classList.add("playing"));
  if (boss.isDynasty(t)) boss.openBoss(t, () => toast("Доступ восстановлен. Босс повержен."));
  const artist = t.user?.username || "";
  $(".dock-title").textContent = t.title; $(".dock-artist").textContent = artist;
  swapAnim($(".dock-meta"));
  $(".dock-art img").src = art(t, "t300x300");
  $(".rail-art").src = art(t); swapAnim($(".rail-art"));
  motion.letters($(".rail-title"), t.title); $(".rail-artist").textContent = artist;
  const liked = isLiked(t);
  $$(".dock .like-btn, #stage .like-btn").forEach((b) => b.setAttribute("aria-pressed", liked));
  $(".stage-art").src = art(t);
  motion.letters($(".stage-title"), t.title, 22);
  $(".stage-artist").textContent = artist;
  $(".stage-artist").dataset.user = t.user?.id || "";
  const likes = t.likes_count ?? t.favoritings_count;
  $(".stage-stats").innerHTML = [
    t.playback_count != null ? `<span>${countWord(t.playback_count, ["прослушивание", "прослушивания", "прослушиваний"])}</span>` : "",
    likes != null ? `<span>${countWord(likes, ["лайк", "лайка", "лайков"])}</span>` : "",
    t.genre ? `<span>${esc(t.genre)}</span>` : "",
  ].join("");
  $$(".time.dur").forEach((el) => { el.textContent = fmtTime((t.duration || 0) / 1000); });
  playerWaves.forEach((w) => { w.setProgress(0); w.setPeaks(new Array(40).fill(0.06), false); });
  colorOf(art(t, "t67x67")).then((c) => { if (c && player.current === t) document.documentElement.style.setProperty("--ambient", c); });
  renderRail();

  // keep the feed hero on what is playing
  if (heroWave && state.hero && tid(state.hero.track) !== tid(t) && $("#hero-slot")) renderHero(t, player.queue, "Сейчас играет");

  const peaks = await peaksFor(t);
  if (player.current !== t || !peaks) return;
  playerWaves.forEach((w) => w.setPeaks(peaks, true));
});

let lastCur = "", lastDur = "";
player.addEventListener("time", () => {
  const p = player.progress;
  playerWaves.forEach((w) => { if (!w.dragging) w.setProgress(p); });
  if (heroWave && !heroWave.dragging && player.current && state.hero && tid(player.current) === tid(state.hero.track)) heroWave.setProgress(p);
  const cur = fmtTime(player.time), dur = fmtTime(player.duration);
  if (cur !== lastCur) { lastCur = cur; $$(".time.cur").forEach((el) => { el.textContent = cur; }); }
  if (dur !== lastDur) { lastDur = dur; $$(".time.dur").forEach((el) => { el.textContent = dur; }); }
});

player.addEventListener("error", (e) => toast(explain(e.detail)));

// A-B: the first press marks the start, the second the end, the third switches it off
function loopPress() {
  if (!player.current) return toast("Сначала включите трек");
  if (!player.attached || player.startAt != null) return toast("Трек ещё не играет");
  const l = player.loop, now = player.time;
  if (!l) { player.setLoop(now); toast("Начало отмечено. Нажмите A–B ещё раз там, где кусок заканчивается"); }
  else if (l.b != null) { player.clearLoop(); toast("Повтор куска выключен"); }
  else if (Math.abs(now - l.a) < 1) { player.clearLoop(); toast("Отметка снята"); }
  else { player.setLoop(l.a, now); if (player.loop?.b != null) toast(`Повторяю ${fmtTime(player.loop.a)} – ${fmtTime(player.loop.b)}`); }
}
function syncLoop() {
  const l = player.loop, d = player.duration;
  $$("[data-act=loop]").forEach((b) => {
    b.setAttribute("aria-pressed", l?.b != null);
    b.classList.toggle("marking", !!l && l.b == null);
  });
  playerWaves.forEach((w) => w.setRegion(l && d ? { a: l.a / d, b: l.b == null ? null : l.b / d } : null));
}
player.addEventListener("loop", syncLoop);
cover.watch(player);

// the card over games: once per track, when it actually starts
let overlayFor = null;
player.addEventListener("state", () => {
  const t = player.current;
  if (!t || !player.playing || overlayFor === t || localStorage.getItem("sc.overlay") !== "1") return;
  overlayFor = t;
  invoke("overlay_show", { card: overlayCard(t), force: false }).catch(() => {});
});
const overlayCard = (t) => ({ title: t.title, artist: t.user?.username || "", art: art(t, "t300x300") });

document.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-act]");
  const act = btn?.dataset.act;
  if (act === "toggle") {
    if (!player.current && state.hero) {
      const l = state.hero.list; player.playList(l, Math.max(0, l.findIndex((x) => tid(x) === tid(state.hero.track))));
    } else player.toggle();
  }
  else if (act === "next") player.next();
  else if (act === "prev") player.prev();
  else if (act === "like" && player.current) toggleLike(player.current, btn);
  else if (act === "mute") { player.toggleMute(); syncVolume(); }
  else if (act === "shuffle") player.setShuffle(!player.shuffle);
  else if (act === "repeat") player.cycleRepeat();
  else if (act === "rail") { pref.set("rail", !pref.rail); syncRail(); }
  else if (act === "mini") setMini(true);
  else if (act === "sleep") sleepMenu(btn);
  else if (act === "clip") clip.open(player, toast);
  else if (act === "together") together.open();
  else if (act === "loop") loopPress();
  const open = e.target.closest("[data-open]")?.dataset.open;
  if (open) openExternal(open);
});

// the same control sits in the bottom bar and in the full-window player
function syncVolume() {
  const v = player.muted ? 0 : player.volume;
  for (const box of $$(".volume")) {
    const vol = box.querySelector("input");
    vol.value = v;
    vol.style.setProperty("--v", v * 100 + "%");
    box.classList.toggle("muted", player.muted || player.volume === 0);
  }
  remoteControl.push();
}
for (const vol of $$(".volume input")) vol.addEventListener("input", () => { player.setVolume(+vol.value); syncVolume(); });
syncVolume();

sound.apply(player);
tone.init(player, $(".speed-btn"), $(".bass-btn"), toast);
taste.watch(player);
player.dj = new Dj(player);
together.init(player, toast, () => state.me);
rescue.init(toast);
wall.init(player);
radio.init(player, { toast, user: () => state.me, ask: lists.ask });
remoteControl.init(player, {
  signedIn: () => !!state.me, isLiked, toast,
  like: (t) => toggleLike(t, null),
  volume: (v) => { player.setVolume(v); syncVolume(); },
});
const lookForLost = () => { if (state.me && !state.me.publicOnly && navigator.onLine) rescue.scan(state.me.id).catch(() => {}); };

window.__TAURI__?.event.listen("releases-tick", lookForLost);
stats.watch(player);

// ---------------------------------------------------------------- endless music
// Called when the queue is nearly over: first the rest of the list being
// played, then tracks similar to the current one.
let refilling = null;
player.refill = () => (refilling ||= refillQueue().catch(() => {}).finally(() => { refilling = null; }));

async function refillQueue() {
  const src = player.source, seed = player.current, want = 3;
  while (src?.loadMore && src === player.source && player.upcoming(want).length < want) if (!(await src.loadMore())) break;
  if (!seed || player.upcoming(want).length >= want) return;
  if (!pref.autoplay || player.repeat !== "off") return;
  const id = tid(seed);
  let found = [];
  try { found = (await page(`/tracks/${id}/related`, { limit: "20" })).items.map(trackOf); } catch { /* try the station */ }
  if (!found.some(Boolean)) found = (await loadPlaylist(`soundcloud:system-playlists:track-stations:${id}`)).tracks;
  // the user started another list meanwhile: these suggestions are not for it
  if (player.source !== src || !player.queue.includes(seed)) return;
  const have = new Set(player.queue.map(tid));
  const add = found.filter((t) => t && playable(t) && !blocked.has(t) && !have.has(tid(t)) && have.add(tid(t))).slice(0, 15);
  if (add.length) player.addSimilar(add);
}

// ---------------------------------------------------------------- sleep timer
// Counts by the clock, so it stays right while the window is in the tray.
const FADE_S = 20;
const sleep = { until: 0, timer: 0 };
function setSleep(min) {
  clearInterval(sleep.timer);
  sleep.until = 0; player.stopAfter = false; player.setFade(1);
  if (min === "track") player.stopAfter = true;
  else if (min) { sleep.until = Date.now() + min * 60e3; sleep.timer = setInterval(sleepTick, 1000); }
  syncSleep();
}
function sleepTick() {
  const left = (sleep.until - Date.now()) / 1000;
  if (left <= 0) { player.pause(); setSleep(0); return; }
  player.setFade(Math.min(1, left / FADE_S));
  syncSleep();
}
player.addEventListener("time", () => { if (sleep.until && sleep.until - Date.now() < FADE_S * 1000) sleepTick(); });
player.addEventListener("slept", syncSleep);
function syncSleep() {
  const on = !!sleep.until || player.stopAfter;
  const left = Math.max(1, Math.ceil((sleep.until - Date.now()) / 60e3));
  const text = !on ? "Таймер сна" : player.stopAfter ? "Таймер сна: до конца трека" : `Таймер сна: осталось ${left} мин`;
  for (const b of $$(".sleep-btn")) {
    if (b.title !== text) { b.title = text; b.setAttribute("aria-label", text); }
    b.setAttribute("aria-pressed", on);
  }
  for (const l of $$(".sleep-left")) l.textContent = sleep.until ? left : "";
}
function sleepMenu(btn) {
  openMenu([
    ...[15, 30, 60].map((m) => ({ label: `Через ${m} минут`, run: () => { setSleep(m); toast(`Музыка затихнет через ${m} минут`); } })),
    player.current && { label: "В конце трека", run: () => { setSleep("track"); toast("Музыка остановится, когда трек закончится"); } },
    (sleep.until || player.stopAfter) && { label: "Выключить таймер", sep: true, run: () => setSleep(0) },
  ].filter(Boolean), btn, "Таймер сна");
}
syncSleep();

// ---------------------------------------------------------------- Discord
let discordState = "off", discordTimer = 0, discordLast = null;
function syncDiscordNote() {
  const n = $("#discord-note"); if (!n) return;
  n.hidden = !pref.discord;
  n.textContent = discordState === "connected" ? "Подключено к Discord." : "Откройте приложение Discord на этом компьютере, статус появится сам.";
}
const muted = () => +localStorage.getItem("sc.discordMute") > Date.now();
let muteTimer;
function syncMute() {
  clearTimeout(muteTimer);
  const until = +localStorage.getItem("sc.discordMute"), on = muted();
  if (on) muteTimer = setTimeout(() => { syncMute(); syncDiscord(); }, until - Date.now());
  const b = $("#d-mute"); if (!b) return;
  b.textContent = on ? "Показывать снова" : "Скрыться";
  $("#d-mute-text").textContent = on
    ? `Статус скрыт до ${new Date(until).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" })}.`
    : "Убрать статус из Discord, не выключая его насовсем.";
}
function syncDiscord() {
  discordLast = null;
  invoke("discord_enable", { on: pref.discord }).catch(() => {});
  pushDiscord();
  syncDiscordNote();
}
function pushDiscord() {
  if (!pref.discord) return;
  clearTimeout(discordTimer);
  discordTimer = setTimeout(() => {
    const t = player.current;
    let playing = null;
    // private tracks stay private: their link can carry a secret key
    if (!muted() && t && player.playing && player.startAt == null && t.sharing !== "private") {
      const start = Math.round(Date.now() - player.time * 1000 / player.rate);
      playing = { title: t.title || "", artist: t.user?.username || "", art: art(t), url: t.permalink_url || "",
        start, end: Math.round(start + player.duration * 1000 / player.rate), rate: player.rate,
        cover: pref.dCover, button: pref.dButton, timer: pref.dTimer };
    }
    // every short buffering ends in "playing" again: a shift under 2 s is no news
    const old = discordLast;
    if (old && (playing ? old.id === tid(t) && old.rate === player.rate && Math.abs(old.start - playing.start) < 2000 : !old.id)) return;
    discordLast = playing ? { id: tid(t), start: playing.start, rate: player.rate } : {};
    invoke("discord_set", { playing }).catch(() => {});
  }, 300);
}
["track", "state", "seek", "rate"].forEach((ev) => player.addEventListener(ev, pushDiscord));
window.__TAURI__?.event.listen("discord-state", ({ payload }) => { discordState = payload; syncDiscordNote(); });
syncMute();
if (pref.discord) syncDiscord();

// Stage open/close with a shared-element morph of the artwork
const stage = $("#stage");
const comments = new Comments(player, $(".stage-wave-box"), () => !stage.hidden);
let stageOpen = false, stageAnim = null, stageTimer = 0;
const bar = playerBar($("#stage"));
function setStage(open) {
  if (open === stageOpen || (open && !player.current)) return;
  stageOpen = open;
  stage.style.pointerEvents = open ? "" : "none";     // closing: clicks go to the page already
  if (open) {
    stage.hidden = false;
    stageWave.setProgress(player.progress);
    comments.load(); lyrics.refresh(); viz.kick();
    bar.wake();
  }
  if (calm()) return open ? undefined : closeStage();
  if (!stageAnim) {
    const art = $(".dock-art").getBoundingClientRect(), box = stage.getBoundingClientRect();
    const x = art.left + art.width / 2 - box.left, y = art.top + art.height / 2 - box.top;
    const r = Math.hypot(Math.max(x, box.width - x), Math.max(y, box.height - y));
    stageAnim = stage.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
      { duration: 440, easing: "cubic-bezier(.5, 0, .2, 1)", fill: "both" });
    if (!open) stageAnim.currentTime = 440;
    stageAnim.onfinish = () => { if (stageOpen) { stageAnim.cancel(); stageAnim = null; } else closeStage(); };
  }
  stageAnim.playbackRate = open ? 1 : -1.7;           // back is quicker
  stageAnim.play();
  clearTimeout(stageTimer);
  stageTimer = setTimeout(() => stageAnim?.onfinish(), 700);
}
/** Gone at once: also used when the window leaves the player altogether. */
function closeStage() {
  stageAnim?.cancel(); stageAnim = null;
  stageOpen = false;
  stage.hidden = true; stage.style.pointerEvents = "";
  comments.load();
}
const lyrics = new Lyrics(player, $(".stage-lyrics"), () => !stage.hidden);
const viz = new Visualizer(player, $(".stage-viz"), () => !stage.hidden);
function stageExtra(which) {
  const v = which === "viz" ? !viz.on : false, l = which === "lyrics" ? !lyrics.on : false;
  viz.toggle(v); lyrics.toggle(l);
  stage.classList.toggle("viz", v); stage.classList.toggle("has-lyrics", l);
  $("#viz-btn").setAttribute("aria-pressed", v);
  $("#lyrics-btn").setAttribute("aria-pressed", l);
}
$("#viz-btn").addEventListener("click", () => stageExtra("viz"));
$("#lyrics-btn").addEventListener("click", () => stageExtra("lyrics"));
$(".dock-art").addEventListener("click", () => setStage(true));
$(".dock-meta").addEventListener("click", (e) => { if (android && !e.target.closest("button, a")) setStage(true); });
$(".stage-close").addEventListener("click", () => setStage(false));
$(".stage-artist").addEventListener("click", (e) => { const u = e.currentTarget.dataset.user; if (u) { setStage(false); location.hash = `#/user/${u}`; } });

if (android) {
  let sx = 0, sy = 0;
  $(".dock-row").addEventListener("touchstart", (e) => {
    const t = e.touches[0]; sx = t.clientX; sy = t.clientY;
  }, { passive: true });
  $(".dock-row").addEventListener("touchend", (e) => {
    const t = e.changedTouches[0];
    const dx = t.clientX - sx, dy = t.clientY - sy;
    if (Math.abs(dx) > 54 && Math.abs(dx) > Math.abs(dy) * 1.6) {
      if (dx < 0) player.next(); else player.prev();
    } else if (dy < -48 && Math.abs(dy) > Math.abs(dx) * 1.6) {
      setStage(true);
    }
  }, { passive: true });

  const routeStack = [];
  addEventListener("hashchange", () => {
    const h = location.hash || "#";
    if (routeStack[routeStack.length - 1] !== h) routeStack.push(h);
    if (routeStack.length > 40) routeStack.shift();
  });
  window.__scBack = () => {
    const openDlg = document.querySelector("dialog[open]");
    if (openDlg) { openDlg.close(); return true; }
    if (document.querySelector(".menu")) { closeMenu(); return true; }
    if (!$("#login").hidden && !tokenForm.hidden) { showTokenForm(false); return true; }
    if (stageOpen) { setStage(false); return true; }
    if (pref.rail) { pref.set("rail", false); syncRail(); return true; }
    if (state.me && routeStack.length > 1) {
      routeStack.pop();
      const prev = routeStack.pop();
      if (prev && prev !== "#") { location.hash = prev; return true; }
    }
    return false;
  };
}

// ---------------------------------------------------------------- mini player
// A separate small window (mini.html). This window keeps the audio, hides
// while the mini player is up and streams it what is playing.
const TE = window.__TAURI__?.event;
const toMini = {
  np() {
    if (!state.mini || !TE) return;
    const t = player.current;
    const ambient = getComputedStyle(document.documentElement).getPropertyValue("--ambient").trim();
    TE.emit("np", {
      ambient,
      track: t && { id: tid(t), title: t.title, artist: t.user?.username || "", art: art(t, "t300x300"),
        duration: player.duration || (t.duration || 0) / 1000, liked: isLiked(t) },
      peaks: t ? state.waves.get(t.waveform_url) || null : null,
      resume: !t && state.hero ? { title: state.hero.track.title, artist: state.hero.track.user?.username || "", art: art(state.hero.track, "t300x300") } : null,
    });
  },
  state() { if (state.mini && TE) TE.emit("pstate", { playing: player.playing, loading: player.loading && !!player.current }); },
  time() { if (state.mini && TE) TE.emit("ptime", { t: player.time, d: player.duration }); },
  all() { this.np(); this.state(); this.time(); },
};
player.addEventListener("state", () => toMini.state());
player.addEventListener("time", () => toMini.time());
player.addEventListener("track", async (e) => {
  toMini.np();
  const t = e.detail;
  if (t && (await peaksFor(t)) && player.current === t) toMini.np();   // again, now with the waveform
});

if (TE) {
  invoke("set_close_to_tray", { on: pref.tray }).catch(() => {});
  // tray menu: the rest ("show", "quit") is handled in Rust
  TE.listen("tray", ({ payload }) => {
    if (payload === "mini") setMini(true);
    else if (payload === "toggle") {
      if (!player.current && state.hero) { const l = state.hero.list; player.playList(l, Math.max(0, l.findIndex((x) => tid(x) === tid(state.hero.track)))); }
      else player.toggle();
    }
    else if (payload === "next") player.next();
  });
  player.addEventListener("track", (e) => {
    const t = e.detail;
    invoke("set_tray_tooltip", { text: t ? `${t.title} — ${t.user?.username || ""}` : "SoundClaude" }).catch(() => {});
  });
  TE.listen("mini-ready", () => toMini.all());
  TE.listen("mini-shown", () => { state.mini = true; toMini.all(); });
  TE.listen("mini-hidden", () => { state.mini = false; });
  TE.listen("hotkey", ({ payload }) => {
    if (!state.me) return;
    if (payload === "volup") remote("vol", 0.05);
    else if (payload === "voldown") remote("vol", -0.05);
    else remote(payload);
  });
  hotkeys.apply();
  const remote = (act, value) => {
    if (act === "toggle") {
      if (!player.current && state.hero) { const l = state.hero.list; player.playList(l, Math.max(0, l.findIndex((x) => tid(x) === tid(state.hero.track)))); }
      else player.toggle();
    }
    else if (act === "next") player.next();
    else if (act === "prev") player.prev();
    else if (act === "seek") player.seek(value);
    else if (act === "nudge") player.nudge(value);
    else if (act === "like" && player.current) toggleLike(player.current, null);
    else if (act === "vol") {
      const v = Math.round(Math.max(0, Math.min(1, (player.muted ? 0 : player.volume) + value)) * 100) / 100;
      player.setVolume(v); syncVolume();
      TE.emit("pvol", v);
    }
  };
  TE.listen("mini-cmd", ({ payload: { act, value } }) => remote(act, value));
}

function syncPin() {
  if (state.mini) invoke("set_pinned", { pinned: pref.pin }).catch(() => {});
}

async function setMini(on) {
  if (!on) { invoke("mini_hide").catch(() => {}); return; }
  if (!stage.hidden) closeStage();
  let pos = null;
  try { pos = JSON.parse(localStorage.getItem("sc.miniPos") || "null"); } catch {}
  try { await invoke("mini_show", { pinned: pref.pin, x: pos?.x ?? null, y: pos?.y ?? null }); }
  catch (err) { if (err !== "no_backend") toast("Не удалось открыть мини-плеер: " + err); }
}

// ---------------------------------------------------------------- pasted links
const SC_LINK = /^\s*(https?:\/\/)?(www\.|m\.|on\.)?soundcloud\.com\/\S+\s*$/i;
async function openLink(url) {
  toast("Открываю ссылку…");
  try {
    const x = await invoke("resolve_link", { url: url.trim() });
    if (x.kind === "track") {
      if (!playable(x)) return toast(explain("no_stream"));
      player.playList([x], 0);
      setStage(true);
    } else if (x.kind === "user") location.hash = `#/user/${x.id}`;
    else if (x.kind === "playlist" || x.kind === "system-playlist") location.hash = `#/playlist/${encodeURIComponent(pid(x))}`;
    else toast("По этой ссылке нет трека, плейлиста или исполнителя.");
  } catch (e) { toast(e === "http_404" ? "По этой ссылке ничего нет." : explain(e)); }
}
// A link copied in another program: a small window offers what to do with it.
function syncClip() { if (!android) invoke("link_watch", { on: pref.clip && !!state.me }).catch(() => {}); }
let linkTrack = null, linkSeq = 0;
window.__TAURI__?.event.listen("clip-link", async ({ payload }) => {
  if (!state.me || !pref.clip) return;
  const mine = ++linkSeq;
  let t;
  try { t = await invoke("resolve_link", { url: payload }); } catch { return; }
  if (mine !== linkSeq || t?.kind !== "track" || !playable(t) || t.sharing === "private") return;
  linkTrack = t;
  invoke("link_show", { card: { title: t.title, artist: t.user?.username || "", art: art(t, "t300x300"), liked: isLiked(t) } }).catch(() => {});
});
window.__TAURI__?.event.listen("link-act", ({ payload }) => {
  const t = linkTrack;
  if (!t || !state.me) return;
  if (payload === "play") player.playList([t], 0);
  else if (payload === "queue") { toast("Добавлено в очередь"); player.enqueue(t); }
  else if (payload === "like" && !isLiked(t)) toggleLike(t, null);
});

// Music steps back while someone talks (duck.rs listens only while this is on and music plays).
// A track change pauses for a moment: only a pause that lasts lets the music back up,
// otherwise the next track would start at full volume over the voice.
let duckOn = false, duckOff = 0;
function duckStop() {
  clearTimeout(duckOff); duckOff = 0;
  player.setDuck(false);
  if (!duckOn) return;
  duckOn = false;
  invoke("duck_set", { on: false }).catch(() => {});
}
function syncDuck() {
  if (android) return;
  if (!pref.duck) return duckStop();
  if (player.playing) {
    clearTimeout(duckOff); duckOff = 0;
    if (duckOn) return;
    duckOn = true;
    invoke("duck_set", { on: true }).catch(() => {});
  } else if (!duckOff) {
    duckOff = setTimeout(() => { duckOff = 0; if (!(pref.duck && player.playing)) duckStop(); }, 2500);
  }
}
player.addEventListener("state", syncDuck);
window.__TAURI__?.event.listen("duck", ({ payload }) => player.setDuck(!!payload && duckOn));

// Ctrl+V anywhere, or into the search box
addEventListener("paste", (e) => {
  if (!state.me || (e.target !== searchInput && e.target.closest?.("input, textarea"))) return;
  const text = e.clipboardData?.getData("text") || "";
  if (!SC_LINK.test(text)) return;
  e.preventDefault();
  if (e.target === searchInput) searchInput.blur();
  if (!stage.hidden) setStage(false);
  openLink(text);
});

// ---------------------------------------------------------------- keyboard
addEventListener("keydown", (e) => {
  if (boss.isBossOpen()) return;
  const typing = e.target.closest?.("input, textarea");
  if ((e.ctrlKey || e.metaKey) && e.code === "KeyK") {
    e.preventDefault(); if (state.me) { searchInput.focus(); searchInput.select(); } return;
  }
  if (e.key === "Escape") { if (stageOpen) setStage(false); else if (typing) e.target.blur(); return; }
  if (typing || !state.me) return;
  if (e.code === "Space") { e.preventDefault(); player.toggle(); }
  else if (e.key === "ArrowRight") { e.shiftKey ? player.next() : player.nudge(5); }
  else if (e.key === "ArrowLeft") { e.shiftKey ? player.prev() : player.nudge(-5); }
});

// ---------------------------------------------------------------- sign in / out
const loginBtn = $("#login-btn");
const loginErr = $(".login-error");
function showLoginError(msg) { loginErr.textContent = msg || ""; loginErr.hidden = !msg; }

// If the session never turns up (already signed in, but in a profile or a
// form we cannot read), say so instead of waiting silently for 15 minutes.
let waitHintTimer;
function setWaiting(on) {
  loginBtn.hidden = on;
  $(".login-wait").hidden = !on;
  clearTimeout(waitHintTimer);
  $(".login-hint").hidden = true;
  if (on) waitHintTimer = setTimeout(() => { $(".login-hint").hidden = false; }, 25000);
}

loginBtn.addEventListener("click", async () => {
  if (android) return website("signin");
  showLoginError("");
  setWaiting(true);
  try {
    const me = await invoke("login", { browser: localStorage.getItem("sc.browser") || null });
    setWaiting(false);
    if (!calm()) await sweep(loginWave, 650);
    signedIn(me);
  } catch (e) {
    setWaiting(false);
    if (e === "cancelled") return;
    showLoginError(explain(e));
    if (e === "cookie_unreadable" || e === "cookies_locked") showTokenForm(true);
  }
});
$("#phone-login").addEventListener("click", async () => {
  showLoginError("");
  const me = await phone.connect(true);
  if (!me) return;
  if (!calm()) await sweep(loginWave, 650);
  signedIn(me);
});
$("#login-cancel").addEventListener("click", () => invoke("cancel_login"));

// Fallback for browsers whose session other programs cannot read (new Chrome).
const tokenForm = $("#token-form");
const tokenToggle = $("#token-toggle");
function showTokenForm(on) {
  tokenForm.hidden = !on;
  tokenToggle.setAttribute("aria-expanded", String(on));
  if (on) $("#token-input").focus();
}
tokenToggle.addEventListener("click", () => showTokenForm(tokenForm.hidden));
tokenForm.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const input = $("#token-input");
  const btn = tokenForm.querySelector("button[type=submit]");
  if (!input.value.trim()) return input.focus();
  showLoginError("");
  btn.disabled = true;
  try {
    const me = await invoke("login_token", { token: input.value });
    if (android) forgetProfile();
    input.value = "";
    showTokenForm(false);
    if (!calm()) await sweep(loginWave, 650);
    signedIn(me);
  } catch (e) {
    showLoginError(explain(e));
  } finally {
    btn.disabled = false;
  }
});

function renderBrowsers(res) {
  const list = res?.list || [];
  if (!list.length) return;
  const box = $(".browser-pick .chips");
  const names = { chrome: "Chrome", firefox: "Firefox", edge: "Edge", yandex: "Яндекс", opera: "Opera", operagx: "Opera GX", brave: "Brave" };
  const def = list.some((b) => b.id === res.default) ? res.default : list[0].id;
  let cur = localStorage.getItem("sc.browser");
  if (cur == null || !list.some((b) => b.id === cur)) cur = def;
  box.innerHTML = list.map((b) =>
    `<button type="button" class="chip" role="radio" data-id="${esc(b.id)}" aria-checked="${b.id === cur}">${esc(names[b.id] || b.name)}${b.id === res.default ? ", по умолчанию" : ""}</button>`).join("");
  box.addEventListener("click", (e) => {
    const c = e.target.closest(".chip"); if (!c) return;
    localStorage.setItem("sc.browser", c.dataset.id);
    $$(".chip", box).forEach((x) => x.setAttribute("aria-checked", x === c));
  });
  $(".browser-pick").hidden = list.length < 2;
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

function showSignedInChrome(on) {
  $("#login").hidden = on;
  if (android) {
    const account = $(".mobile-account");
    const guest = on && onDevice();
    account.hidden = !guest;
    account.textContent = "Войти";
  }
  $(".side").hidden = !on;
  view.hidden = !on;
  $(".dock").hidden = !on;
  $(".search").hidden = !on;
  syncRail();
}

function signedOut(msg) {
  ++routeToken;
  clearTimeout(searchTimer);
  clearTimeout(searchSaveTimer);
  if (android) forgetProfile();
  state.me = null;
  syncClip();
  localStorage.removeItem("sc.me");
  pending.use(null); library.forget();
  closeMenu(); setSleep(0); lists.forget(); state.ownList = null;
  cache.clear();
  player.stop();
  closeStage();
  if (state.mini) setMini(false);
  toMini.np();
  showSignedInChrome(false);
  loginWave.setProgress(0);
  showLoginError(msg);
  history.replaceState(null, "", "#");
}

if (android) window.addEventListener("library-refresh", ({detail:profile}) => {
  if (!state.me?.website || state.me.id !== profile.id) return;
  state.me = profile;
  state.liked = new Set(profile.songs.map(tid));
  for (const btn of $$(".track[data-id] .t-like")) {
    btn.setAttribute("aria-pressed", state.liked.has(btn.closest(".track").dataset.id));
  }
  if (player.current) {
    for (const btn of $$(".dock .like-btn, #stage .like-btn")) btn.setAttribute("aria-pressed", isLiked(player.current));
  }
  saveLiked();
  library.forget();
  cache.clear();
  if (["likes", "playlists"].includes(parseRoute().name)) navigate();
  toast("Библиотека обновлена");
});

function signedIn(me) {
  if (me.website) {
    if (state.me && state.me.id !== me.id) player.stop();
    cache.clear();
  }
  state.me = me;
  syncClip();
  localStorage.setItem("sc.me", JSON.stringify({ id: me.id, username: me.username, first_name: me.first_name, avatar_url: me.avatar_url, likes_count: me.likes_count }));
  pending.use(me.publicOnly ? null : me.id); library.forget();
  if (!me.publicOnly) { setTimeout(flushLikes, 5000); setTimeout(lookForLost, 25e3); }
  showSignedInChrome(true);
  $(".me-name").textContent = me?.username || "";
  const av = $(".me-avatar");
  if (me?.avatar_url) av.src = me.avatar_url.replace("-large", "-t200x200"); else av.removeAttribute("src");
  // the queue from last time, paused where it was
  const saved = !player.current && resume.load(me.id);
  if (saved) player.restore(saved);
  // know what's liked without opening the Likes page, and without a connection
  state.liked.clear();
  if (!me.website) {
    try { JSON.parse(localStorage.getItem("sc.liked." + me.id) || "[]").forEach((id) => state.liked.add(String(id))); } catch {}
  }
  if (me.website) { me.songs.forEach(t => state.liked.add(tid(t))); saveLiked(); }
  else if (!onDevice()) page(`/users/${me.id}/track_likes`, { linked_partitioning: "1", limit: "200" })
    .then((p) => {
      if (state.me?.id !== me.id) return;
      if (!p.next) state.liked.clear();      // this is the whole list
      p.items.forEach((x) => { const t = trackOf(x); if (t) state.liked.add(tid(t)); });
      saveLiked();
      // a track brought back from last time was shown before this was known
      if (player.current && state.liked.has(tid(player.current))) setLiked(player.current, true);
    })
    .catch(() => {});
  if (!location.hash || location.hash === "#") history.replaceState(null, "", onDevice() ? "#/search" : me.publicOnly ? "#/likes" : "#/feed");
  navigate(true);
}

resume.watch(player, () => state.me?.id ?? null);
releases.watch(() => state.me);
lastfm.watch(player);
motion.init();
playerWaves.forEach((w) => { w.onRegion = (a, b) => {
  if (!player.current || !player.attached) return;
  player.setLoop(a * player.duration, b * player.duration);
  if (player.loop?.b != null) toast(`Повторяю ${fmtTime(player.loop.a)} – ${fmtTime(player.loop.b)}. Выключить: кнопка A–B`);
  else toast("Кусок слишком короткий");
}; });

// ---------------------------------------------------------------- boot
async function boot() {
  let st = { logged_in: false };
  try { st = await invoke("status"); } catch {}

  await Promise.all([resume.init(), blocked.init, android ? Promise.resolve() : watchZoom()]);   // before the intro measures the window
  let me = null;
  if (android) {
    me = setupAndroid({ enter: signedIn, leave: signedOut, error: showLoginError, guestMode: onDevice, notify: toast, loggedIn: st.logged_in });
  }
  if (!me && st.logged_in) {
    try { me = await get("/me"); } catch (e) {
      // anything but a session that is over: open as the last account, without
      // a connection at the saved tracks, which can still play
      const over = ["session_expired", "not_logged_in", "http_401"].includes(e);
      if (!over) { try { me = JSON.parse(localStorage.getItem("sc.me") || "null"); } catch {} }
      if (me && e !== "network" && e !== "no_client_id") setTimeout(() => toast(explain(e)), 1500);
      else if (me) { history.replaceState(null, "", "#/offline"); setTimeout(() => toast("Нет интернета. Играют треки, сохранённые офлайн."), 1500); }
      else showLoginError(explain(e));
    }
  }
  showSignedInChrome(!!me);
  if (me) signedIn(me);
  syncModes();
  const startMini = !!me && pref.startMini && localStorage.getItem("sc.introSeen");
  if (startMini) setMini(true); else if (!android) invoke("show_main").catch(() => {});

  if (!android) invoke("browsers").then(renderBrowsers).catch(() => {});
  // also on the sign-in screen: an update may be exactly what fixes signing in
  if (!android) setTimeout(() => checkUpdate(false), 8000);
  syncPlayButtons();
  const peaks = signaturePeaks(loginWave.count);
  loginWave.setPeaks(peaks, false);

  await document.fonts.ready;
  const firstRun = !localStorage.getItem("sc.introSeen") || new URLSearchParams(location.search).has("intro");
  // full length the first time; on every later launch the same, a bit faster
  // (not when starting hidden in the mini player, or with calm motion)
  const showIntro = firstRun || (pref.intro && !startMini && !calm());
  if (showIntro) {
    localStorage.setItem("sc.introSeen", "1");
    const onLogin = !me;
    await playIntro({
      peaks,
      target: onLogin ? $("#login-wave") : $("#dock-wave"),
      targetWave: onLogin ? loginWave : dockWave,
      targetColor: onLogin ? waveColors().login : waveColors().base,
      speed: firstRun ? 1 : 1.35,
    });
    // the bars landed as the signature wave; now they become the waiting track
    const real = state.waves.get(player.current?.waveform_url);
    if (real) dockWave.setPeaks(real, true);
  } else {
    $("#intro").remove(); $("#intro-canvas").remove(); $(".intro-skip").remove();
    document.body.classList.remove("booting");
    if (!calm()) $("#app").animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: "ease-out" });
  }
}

boot();
