// Folders for tracks. They live on this computer (folders.json) and never
// touch the SoundCloud account.

import { invoke, esc, tid } from "./api.js";
import { slim } from "./resume.js";
import { openMenu } from "./menu.js";

let list = [];                  // [{ id, name, tracks: [] }]
export const ready = invoke("data_load", { name: "folders" }).then((d) => {
  if (Array.isArray(d)) list = d.filter((f) => f && f.id && Array.isArray(f.tracks));
}).catch(() => {});
const save = () => invoke("data_save", { name: "folders", value: list }).catch(() => {});

/** For the phone: the folders as they are kept, and folders from there. */
export async function raw() { await ready; return list; }
export async function merge(other) {
  await ready;
  for (const f of Array.isArray(other) ? other : []) {
    if (!f?.id || !Array.isArray(f.tracks)) continue;
    const l = list.find((x) => x.id === f.id || x.name === f.name), tracks = f.tracks.filter((t) => t?.id).map(slim);
    if (!l) list.push({ id: String(f.id), name: String(f.name || "Папка"), tracks });
    else l.tracks.push(...tracks.filter((t) => !l.tracks.some((x) => tid(x) === tid(t))));
  }
  await save();
}

export const get = (id) => list.find((f) => f.id === id);

export function tabs(current) {
  const chip = (id, name) => `<a class="chip" role="tab" aria-selected="${id === current}" href="#/likes${id ? "?f=" + encodeURIComponent(id) : ""}">${esc(name)}</a>`;
  return `<nav class="like-tabs" role="tablist">${chip("", "Все")}${chip("old", "Забытые")}${chip("then", "Капсула")}${chip("gone", "Пропали")}${list.map((f) => chip(f.id, f.name)).join("")}
    <button class="chip" type="button" data-folder-new>Новая папка</button></nav>`;
}

/** A small dialog with one text field; resolves to the text, or null. */
function ask(head, value, action) {
  return new Promise((done) => {
    const d = document.createElement("dialog");
    d.className = "ask";
    d.innerHTML = `<form method="dialog"><h3>${esc(head)}</h3>
      <input type="text" maxlength="60" placeholder="Например, фонк" aria-label="Название папки" autocomplete="off">
      <div class="ask-actions"><button class="btn btn-ghost" value="" formnovalidate>Отмена</button><button class="btn btn-signal" value="ok">${esc(action)}</button></div></form>`;
    const input = d.querySelector("input");
    input.value = value;
    d.addEventListener("keydown", (e) => e.stopPropagation());
    d.addEventListener("close", () => { d.remove(); const v = input.value.trim(); done(d.returnValue === "ok" && v ? v : null); });
    document.querySelector("#app").append(d);
    d.showModal();
    input.select();
  });
}

export async function create(say, after, track = null) {
  const name = await ask("Новая папка", "", "Создать");
  if (!name) return;
  await ready;
  const f = { id: "f" + Date.now().toString(36), name, tracks: track ? [slim(track)] : [] };
  list.push(f);
  await save();
  say(track ? `Добавлено в «${name}»` : `Папка «${name}» создана`);
  after(f.id);
}

export async function menu(t, at, say, changed) {
  await ready;
  openMenu([
    ...list.map((f) => {
      const inside = f.tracks.some((x) => tid(x) === tid(t));
      return { label: f.name, checked: inside, run: () => {
        if (inside) f.tracks = f.tracks.filter((x) => tid(x) !== tid(t)); else f.tracks.unshift(slim(t));
        save(); say(inside ? `Убрано из «${f.name}»` : `Добавлено в «${f.name}»`); changed();
      } };
    }),
    { label: "Новая папка…", sep: list.length > 0, run: () => create(say, changed, t) },
  ], at, "Папки");
}

export function edit(id, at, say, after) {
  const f = get(id);
  if (!f) return;
  openMenu([
    { label: "Переименовать", run: async () => {
      const name = await ask("Переименовать папку", f.name, "Сохранить");
      if (!name) return;
      f.name = name; await save(); after(false);
    } },
    { label: "Удалить папку (треки останутся в лайках)", run: () => {
      list = list.filter((x) => x.id !== id); save(); say(`Папка «${f.name}» удалена`); after(true);
    } },
  ], at, f.name);
}
