// Own playlists, following artists, finding things in the likes.
//
// Playlists made here live on this computer (playlists.json). SoundCloud puts a
// captcha in front of playlist changes from anything but its own site, so the
// account's playlists are shown but not edited.

import { invoke, page, art, esc } from "./api.js";
import { slim } from "./resume.js";

// ---------------------------------------------------------------- dialogs
/** Small modal. Resolves to the form data, or null if it was dismissed. */
export function ask({ head, text, body = "", ok, danger, opened }) {
  return new Promise((resolve) => {
    const d = document.createElement("dialog");
    d.className = "dlg";
    d.setAttribute("aria-label", head);
    d.innerHTML = `<form method="dialog"><h2>${esc(head)}</h2>${text ? `<p>${esc(text)}</p>` : ""}${body}
      <div class="dlg-end"><button class="btn btn-ghost" type="button" data-no>Отмена</button>
      ${ok ? `<button class="btn ${danger ? "btn-ink" : "btn-signal"} btn-sm" type="submit" value="ok">${esc(ok)}</button>` : ""}</div></form>`;
    document.querySelector("#app").append(d);
    let out = null;
    d.addEventListener("submit", () => { out = new FormData(d.querySelector("form")); });
    d.addEventListener("click", (e) => {
      if (e.target === d || e.target.closest("[data-no]")) d.close();
      const pick = e.target.closest("[data-pick]");
      if (pick) { out = pick.dataset.pick; d.close(); }
    });
    d.addEventListener("keydown", (e) => e.stopPropagation());      // typing must not drive the player
    d.addEventListener("close", () => { d.remove(); resolve(out); });
    d.showModal();
    opened?.(d);
  });
}

// ---------------------------------------------------------------- playlists
let mine = null;
const loaded = invoke("data_load", { name: "playlists" })
  .catch(() => new Promise((r) => setTimeout(r, 400)).then(() => invoke("data_load", { name: "playlists" })))
  .catch(() => null).then((d) => { mine = Array.isArray(d) ? d.filter((l) => l?.id && Array.isArray(l.tracks)) : []; });
const save = () => invoke("data_save", { name: "playlists", value: mine });
export const isLocal = (id) => String(id).startsWith("local-");
const find = (id) => { const l = mine.find((x) => x.id === id); if (!l) throw "http_404"; return l; };

/** In the shape of a SoundCloud playlist, so cards and pages treat it alike. */
const view = (l) => {
  const cover = l.tracks.find((t) => art(t));
  return { kind: "playlist", id: l.id, title: l.title, artwork_url: cover ? art(cover, "large") : "", track_count: l.tracks.length,
    duration: l.tracks.reduce((s, t) => s + (t.duration || 0), 0), tracks: l.tracks };
};
export async function own() { await loaded; return mine.map(view); }
/** For the phone: the lists as they are kept, and lists from there. */
export async function raw() { await loaded; return mine; }
export async function merge(other) {
  await loaded;
  for (const p of Array.isArray(other) ? other : []) {
    if (!isLocal(p?.id) || !Array.isArray(p.tracks)) continue;
    const l = mine.find((x) => x.id === p.id), tracks = p.tracks.filter((t) => t?.id).map(slim);
    if (!l) mine.push({ id: String(p.id), title: String(p.title || "Без названия"), tracks });
    else l.tracks.push(...tracks.filter((t) => !l.tracks.some((x) => x.id === t.id)));
  }
  await save();
}
export async function open(id) { await loaded; return view(find(id)); }
/** `from`: the SoundCloud playlist this one is a copy of. */
export async function create(title, tracks = [], from = "") {
  await loaded;
  const id = "local-" + Date.now().toString(36);
  mine.unshift({ id, title, tracks: tracks.map(slim), ...(from && { from }) });
  await save();
  return id;
}
export async function addTo(id, t) {
  await loaded;
  const l = find(id);
  if (l.tracks.some((x) => x.id === t.id)) return false;
  l.tracks.push(slim(t));
  await save();
  return true;
}
export async function removeFrom(id, t) { await loaded; const l = find(id); l.tracks = l.tracks.filter((x) => x.id !== t.id); await save(); }
export async function rename(id, title) { await loaded; find(id).title = title; await save(); }
export async function remove(id) { await loaded; mine = mine.filter((x) => x.id !== id); await save(); }

const nameField = (v = "") => `<input class="field" name="title" maxlength="100" required autofocus autocomplete="off" placeholder="Название" aria-label="Название" value="${esc(v)}">`;

export async function askCreate() {
  const f = await ask({ head: "Новый плейлист", text: "Хранится на этом компьютере.", ok: "Создать", body: nameField() });
  return f?.get("title").trim() || null;
}
export async function askRename(old) {
  const f = await ask({ head: "Переименовать плейлист", ok: "Сохранить", body: nameField(old) });
  const title = f?.get("title").trim();
  return title && title !== old ? title : null;
}

const pickRow = (id, p) => `<button type="button" data-pick="${esc(id)}"><img src="${esc(art(p, "t67x67"))}" alt=""><b>${esc(p.title)}</b><small>${p.track_count ?? 0}</small></button>`;

/** The SoundCloud half of the dialog. Says so when a part is missing: an empty
    space would look as if the account had no playlists. */
export const remoteRows = (list, partly) =>
  (list.length ? `<p>С SoundCloud. Изменить их можно только на сайте, поэтому на этом компьютере появится копия с этим треком.</p>${list.map((p) => pickRow("sc:" + p.id, p)).join("")}` : "") +
  (partly ? "<p>Часть плейлистов с SoundCloud не загрузилась. Проверьте интернет и откройте это окно ещё раз.</p>" : "");

/** "Add to playlist": resolves to the message to show, or null. The account's
    playlists are listed too. They cannot be changed from here (a captcha), so
    picking one makes a copy on this computer; later tracks go into that copy.
    `account`: () => { list, partly }, `tracksOf`: (id) => the tracks of one. */
export async function addDialog(t, account, tracksOf) {
  const lists = await own();
  let remote = [];
  const fill = async (d) => {
    const box = d.querySelector(".dlg-remote");
    try {
      const copied = new Set(mine.map((l) => l.from).filter(Boolean));
      const { list, partly } = await account();
      remote = list.filter((p) => !copied.has(String(p.id)));
      box.innerHTML = remoteRows(remote, partly);
    } catch { box.innerHTML = "<p>Плейлисты с SoundCloud не загрузились. Проверьте интернет.</p>"; }
  };
  const pick = await ask({ head: "Добавить в плейлист", text: t.title, body: `<div class="dlg-list">
    <button type="button" data-pick="new"><span class="dlg-plus"><svg viewBox="0 0 24 24"><path d="M12 6v12M6 12h12"/></svg></span><b>Новый плейлист</b></button>
    ${lists.map((p) => pickRow(p.id, p)).join("")}<div class="dlg-remote"><p>Загружаю плейлисты с SoundCloud…</p></div></div>`, opened: fill });
  if (typeof pick !== "string") return null;
  if (pick === "new") {
    const title = await askCreate();
    if (!title) return null;
    await create(title, [t]);
    return `Создан плейлист «${title}»`;
  }
  if (pick.startsWith("sc:")) {
    const p = remote.find((x) => "sc:" + x.id === pick);
    const tracks = await tracksOf(String(p.id));
    const inside = tracks.some((x) => x.id === t.id);
    await create(p.title, inside ? tracks : [...tracks, t], String(p.id));
    return inside ? `Трек уже был в «${p.title}». Копия плейлиста сохранена здесь` : `Добавлено в копию «${p.title}»`;
  }
  const name = lists.find((p) => String(p.id) === pick).title;
  return (await addTo(pick, t)) ? `Добавлено в «${name}»` : `Уже есть в «${name}»`;
}

// ---------------------------------------------------------------- following
let follows = null;      // ids of followed artists
export function following(me) {
  return (follows ||= (async () => {
    const ids = new Set();
    let p = await page(`/users/${me.id}/followings/ids`, { limit: "5000", linked_partitioning: "1" });
    for (let n = 0; n < 5; n++) { p.items.forEach((x) => ids.add(String(x))); if (!p.next) break; p = await page(p.next); }
    return ids;
  })().catch((e) => { follows = null; throw e; }));
}
export async function follow(id, on) {
  await invoke("api_send", { method: on ? "POST" : "DELETE", path: `/me/followings/${id}`, body: null });
  const ids = await follows;
  if (on) ids?.add(String(id)); else ids?.delete(String(id));
}
export const forget = () => { follows = null; };

// ---------------------------------------------------------------- likes: find and sort
export const SORTS = [["new", "Сначала новые"], ["old", "Сначала старые"], ["title", "По названию"], ["artist", "По исполнителю"], ["short", "Сначала короткие"], ["long", "Сначала длинные"]];
export function arrange(tracks, q, sort) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const list = tracks.filter((t) => { const s = `${t.title} ${t.user?.username || ""} ${t.genre || ""}`.toLowerCase(); return words.every((w) => s.includes(w)); });
  const by = { title: (t) => t.title, artist: (t) => t.user?.username || "" }[sort];
  if (by) return list.sort((a, b) => by(a).localeCompare(by(b), "ru", { sensitivity: "base", numeric: true }));
  if (sort === "old") return list.reverse();
  if (sort === "short") return list.sort((a, b) => a.duration - b.duration);
  if (sort === "long") return list.sort((a, b) => b.duration - a.duration);
  return list;
}
