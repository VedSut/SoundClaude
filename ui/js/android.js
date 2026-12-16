import { invoke, explain, openExternal } from "./api.js";
import { slim } from "./resume.js";

const key = "sc.websiteLibrary";

export function website(path = "sync") {
  if (window.AccountBrowser) window.AccountBrowser.postMessage(path);
  else openExternal("https://soundcloud.com/" + ({likes:"you/likes", playlists:"you/sets", settings:"settings"}[path] || "signin"));
}

export function forgetProfile() {
  localStorage.removeItem(key);
}

// Never pass arbitrary URLs or query strings from a website to the backend.
async function resolveItems(paths, kind) {
  const pattern = kind === "track" ? /^\/[\w-]+\/[\w-]+$/ : /^\/[\w-]+\/sets\/[\w-]+$/;
  const list = [...new Set(paths.filter(p => typeof p === "string" && pattern.test(p)))].slice(0,200);
  const items = [];
  for (let i = 0; i < list.length; i += 4) {
    const batch = await Promise.allSettled(list.slice(i,i+4).map(path =>
      invoke("resolve_link", { url:"https://soundcloud.com" + path })));
    for (const {value:t} of batch) {
      if (!t?.id || t.kind !== kind) continue;
      if (kind === "track") items.push(slim(t));
      else items.push({ ...slim(t), track_count:t.track_count,
        calculated_artwork_url:t.calculated_artwork_url || t.tracks?.find(x => x.artwork_url)?.artwork_url });
    }
  }
  if (list.length && !items.length) throw "network";
  return items;
}

export function setupAndroid({ enter, leave, error, guestMode, notify }) {
  const $ = s => document.querySelector(s);
  localStorage.removeItem("sc.publicProfile");
  document.body.classList.add("android");
  $('link[href="mobile.css"]').media = "all";
  const account = document.createElement("button");
  account.className = "link mobile-account";
  account.onclick = () => guestMode() ? leave("") : location.hash = "#/settings";
  $(".titlebar").append(account);
  $(".login-lead").textContent = "Войдите на сайте SoundCloud. Из раздела Library загрузятся доступные лайки и плейлисты.";
  const login = $("#login-btn"), label = $("#login-btn .btn-label");
  label.textContent = "Войти на SoundCloud";
  $(".login-note").hidden = $("#token-toggle").hidden = $("#token-form").hidden = true;
  const guest = document.createElement("button");
  guest.className = "link guest";
  guest.textContent = "Продолжить без входа";
  guest.onclick = () => enter({ id:"local", username:"На устройстве", publicOnly:true });
  $(".login-side").append(guest);

  if (window.AccountBrowser) window.AccountBrowser.onmessage = async e => {
    if (login.disabled) return;
    const refreshing = $("#login").hidden;
    error("");
    login.disabled = guest.disabled = true;
    label.textContent = "Загружаем библиотеку…";
    if (refreshing) notify(label.textContent);
    try {
      const { name, avatar, likes, playlists } = JSON.parse(e.data);
      const [songs, sets] = await Promise.all([resolveItems(likes,"track"),resolveItems(playlists,"playlist")]);
      if (refreshing && !$("#login").hidden) return;
      const profile = { id:"website:" + name, username:name, avatar_url:avatar, publicOnly:true,
        website:true, songs, sets, likes_count:songs.length };
      localStorage.setItem(key, JSON.stringify(profile));
      history.replaceState(null, "", "#/likes");
      enter(profile);
      const skipped = likes.length + playlists.length - songs.length - sets.length;
      notify(skipped > 0 ? "Недоступно записей: " + skipped : "Библиотека обновлена");
    } catch (e) {
      (refreshing ? notify : error)(explain(typeof e === "string" ? e : "network"));
    } finally {
      login.disabled = guest.disabled = false;
      label.textContent = "Войти на SoundCloud";
    }
  };
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (saved?.id && saved.website && Array.isArray(saved.songs) && Array.isArray(saved.sets)) return saved;
  } catch { forgetProfile(); }
  return null;
}
