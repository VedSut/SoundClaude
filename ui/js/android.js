import { invoke, explain, openExternal, art } from "./api.js";
import { slim } from "./resume.js";

const key = "sc.websiteLibrary";

export function website(path = "sync") {
  if (window.AccountBrowser) window.AccountBrowser.postMessage(path);
  else openExternal("https://soundcloud.com/" + ({ likes: "you/likes", playlists: "you/sets", settings: "settings" }[path] || "signin"));
}

export function forgetProfile() {
  localStorage.removeItem(key);
  if (window.AccountBrowser) window.AccountBrowser.postMessage("logout");
}

function pathOf(item) {
  if (!item?.permalink_url) return "";
  try { return new URL(item.permalink_url).pathname.replace(/\/+$/, "").toLowerCase(); }
  catch { return ""; }
}

// Never pass arbitrary URLs or query strings from a website to the backend.
// Reuses already-resolved items and remembers 404/private paths so refreshes stay fast.
async function resolveItems(paths, kind, prevItems = [], prevDead = []) {
  const pattern = kind === "track" ? /^\/[\w-]+\/[\w-]+$/ : /^\/[\w-]+\/sets\/[\w-]+$/;
  const cap = kind === "track" ? 500 : 200;
  const list = [...new Set((paths || []).filter((p) => typeof p === "string" && pattern.test(p)))].slice(0, cap);
  const known = new Map();
  for (const it of prevItems) {
    const p = pathOf(it);
    if (p) known.set(p, it);
  }
  const dead = new Set(prevDead);
  const missing = list.filter((p) => !known.has(p.toLowerCase()) && !dead.has(p.toLowerCase()));
  let transient = false;

  for (let i = 0; i < missing.length; i += 4) {
    const slice = missing.slice(i, i + 4);
    const batch = await Promise.allSettled(slice.map((path) =>
      invoke("resolve_link", { url: "https://soundcloud.com" + path })));
    for (let j = 0; j < batch.length; j++) {
      const reqPath = slice[j].toLowerCase();
      const res = batch[j];
      if (res.status === "fulfilled") {
        const t = res.value;
        if (!t?.id || t.kind !== kind) { dead.add(reqPath); continue; }
        const item = kind === "track"
          ? slim(t)
          : {
              ...slim(t),
              track_count: t.track_count,
              calculated_artwork_url: t.calculated_artwork_url || t.tracks?.find((x) => x.artwork_url)?.artwork_url,
            };
        known.set(reqPath, item);
        const canonical = pathOf(item);
        if (canonical) known.set(canonical, item);
      } else {
        const code = typeof res.reason === "string" ? res.reason : "";
        if (code === "http_404" || code === "http_403" || code === "bad_url") dead.add(reqPath);
        else transient = true;
      }
    }
  }

  const items = [];
  const seenIds = new Set();
  for (const p of list) {
    const it = known.get(p.toLowerCase());
    if (it && !seenIds.has(String(it.id))) {
      seenIds.add(String(it.id));
      items.push(it);
    }
  }
  if (list.length && !items.length && transient) throw "network";
  const activeSet = new Set(list.map((p) => p.toLowerCase()));
  return { items, dead: [...dead].filter((p) => activeSet.has(p)), transient };
}

export function setupAndroid({ enter, leave, error, guestMode, notify, loggedIn }) {
  const $ = (s) => document.querySelector(s);
  localStorage.removeItem("sc.publicProfile");
  if (loggedIn) localStorage.removeItem(key);
  document.body.classList.add("android");
  $('link[href="mobile.css"]').media = "all";
  const more = $(".side-more");
  if (more) more.hidden = false;
  const account = document.createElement("button");
  account.className = "link mobile-account";
  account.onclick = () => (guestMode() ? leave("") : (location.hash = "#/settings"));
  $(".titlebar").append(account);
  $(".login-lead").textContent = "Войдите по почте на сайте SoundCloud — загрузятся лайки и плейлисты из Library. Для аккаунта Google войдите по коду сессии.";
  const login = $("#login-btn"), label = $("#login-btn .btn-label");
  label.textContent = "Войти на SoundCloud";
  $(".login-note").hidden = true;
  const tokenToggle = $("#token-toggle");
  if (tokenToggle) tokenToggle.textContent = "Войти по коду сессии (Google / полный доступ)";
  const guest = document.createElement("button");
  guest.className = "link guest";
  guest.textContent = "Продолжить без входа";
  guest.onclick = () => enter({ id: "local", username: "На устройстве", publicOnly: true });
  $(".login-side").append(guest);

  let lastCheck = 0;
  function refresh(force = false) {
    if (!window.AccountBrowser || !localStorage.getItem(key) || login.disabled || document.hidden) return;
    if (!force && Date.now() - lastCheck < 30000) return;
    lastCheck = Date.now();
    window.AccountBrowser.postMessage("refresh");
  }
  document.addEventListener("visibilitychange", () => refresh());
  window.addEventListener("online", () => refresh(true));
  setInterval(refresh, 300000);
  setTimeout(refresh, 3000);

  if (window.AccountBrowser) window.AccountBrowser.onmessage = async (e) => {
    const payload = JSON.parse(e.data);
    if (payload.closed) { refresh(true); return; }
    const automatic = payload.automatic;
    if (login.disabled || (automatic && !localStorage.getItem(key))) return;
    const previous = JSON.parse(localStorage.getItem(key) || "null");
    if (automatic && previous?.username !== payload.name) return;
    const likes = Array.isArray(payload.likes) ? payload.likes : [];
    const playlists = Array.isArray(payload.playlists) ? payload.playlists : [];
    // Never silently wipe a non-trivial library during a background check.
    if (automatic && (previous?.songs?.length || 0) >= 5 && !likes.length) return;
    const fingerprint = JSON.stringify([likes, playlists]);
    if (automatic && previous?.fingerprint === fingerprint) return;

    const refreshing = $("#login").hidden;
    error("");
    login.disabled = guest.disabled = true;
    label.textContent = "Загружаем библиотеку…";
    if (refreshing && !automatic) notify(label.textContent);
    try {
      const { name, avatar } = payload;
      const sameUser = previous?.username === name;
      const [songsRes, setsRes] = await Promise.all([
        resolveItems(likes, "track", sameUser ? previous?.songs : [], sameUser ? previous?.deadSongs : []),
        resolveItems(playlists, "playlist", sameUser ? previous?.sets : [], sameUser ? previous?.deadSets : []),
      ]);
      if (refreshing && !$("#login").hidden) return;
      // On transient network drops during background sync, keep existing data and retry later.
      if (automatic && (songsRes.transient || setsRes.transient)) return;

      const songs = songsRes.items, sets = setsRes.items;
      const profile = {
        id: "website:" + name,
        username: name,
        avatar_url: avatar,
        publicOnly: true,
        website: true,
        songs,
        sets,
        deadSongs: songsRes.dead,
        deadSets: setsRes.dead,
        likes_count: songs.length,
      };
      if (!songsRes.transient && !setsRes.transient) profile.fingerprint = fingerprint;
      localStorage.setItem(key, JSON.stringify(profile));

      if (automatic) {
        const sig = (p) => (p?.songs || []).map((x) => x.id).join(",") + "|" + (p?.sets || []).map((x) => x.id).join(",");
        if (sig(previous) !== sig(profile)) {
          window.dispatchEvent(new CustomEvent("library-refresh", { detail: profile }));
        }
        return;
      }
      history.replaceState(null, "", "#/likes");
      enter(profile);
      const skipped = likes.length + playlists.length - songs.length - sets.length;
      notify(skipped > 0 ? "Недоступно записей: " + skipped : "Библиотека обновлена");
    } catch (err) {
      if (!automatic) (refreshing ? notify : error)(explain(typeof err === "string" ? err : "network"));
    } finally {
      login.disabled = guest.disabled = false;
      label.textContent = "Войти на SoundCloud";
    }
  };

  if (loggedIn) return null;
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (saved?.id && saved.website && Array.isArray(saved.songs) && Array.isArray(saved.sets)) return saved;
  } catch { forgetProfile(); }
  return null;
}

export function bindPlayback(player) {
  const bridge = window.NowPlaying;
  if (!bridge) return;
  const report = () => {
    const t = player.current;
    bridge.postMessage(JSON.stringify(t ? {
      title: t.title,
      artist: t.user?.username,
      art: art(t, "t500x500"),
      playing: player.playing,
      position: Math.round(player.time * 1000),
      duration: Math.round(player.duration * 1000),
    } : {}));
  };
  bridge.onmessage = ({ data }) => {
    if (data === "play" && !player.playing) player.toggle();
    if (data === "pause") player.pause();
    if (data === "next") player.next();
    if (data === "prev") player.prev();
    if (data.startsWith("seek:")) player.setTime(Number(data.slice(5)) / 1000);
  };
  for (const event of ["state", "track", "seek"]) player.addEventListener(event, report);
  let last = 0;
  player.addEventListener("time", () => {
    if (player.playing && Date.now() - last > 3000) { last = Date.now(); report(); }
  });
}
