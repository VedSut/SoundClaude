// Tracks saved for listening without a connection (files are kept by offline.rs).

import { invoke, tid, explain } from "./api.js";
import { slim } from "./resume.js";

let items = {};                 // id -> { track, bytes }
export const ready = invoke("offline_list").then((x) => { items = x || {}; }).catch(() => {});

export const has = (t) => !!items[tid(t)];
export const tracks = () => Object.values(items).map((x) => x.track).reverse();
export const size = () => Object.values(items).reduce((s, x) => s + (x.bytes || 0), 0);

const listeners = new Set();
export const onChange = (fn) => listeners.add(fn);
const changed = () => listeners.forEach((fn) => fn());

function mime(b) {
  const at = (i, s) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (at(4, "ftyp")) return "audio/mp4";
  if (at(0, "OggS")) return "audio/ogg";
  return "audio/mpeg";
}

/** Where the player gets a track's sound: the saved file if there is one. */
export async function stream(t) {
  const id = tid(t);
  await ready;
  if (items[id]) {
    try {
      const buf = await invoke("offline_read", { id });
      const bytes = new Uint8Array(buf);
      return { url: URL.createObjectURL(new Blob([bytes], { type: mime(bytes) })), kind: "file" };
    } catch { /* the file is gone: play it from the network */ }
  }
  return invoke("resolve_stream", { id });
}

const waiting = [];
let working = false, done = 0, total = 0;
const WHY = {
  offline_protected: "SoundCloud защищает этот трек от сохранения",
  offline_format: "этот трек отдаётся в формате, который нельзя сохранить",
  offline_too_big: "трек слишком большой",
  offline_disk: "не получилось записать файл на диск",
};

/** Queues tracks for saving, one after another; `say` shows progress. */
export async function save(list, say) {
  await ready;
  const queued = new Set(waiting.map(tid));
  const fresh = list.filter((t) => !items[tid(t)] && !queued.has(tid(t)) && queued.add(tid(t)));
  const ok = fresh.filter((t) => t.policy !== "BLOCK" && t.policy !== "SNIP" && t.streamable !== false);
  if (!ok.length) {
    say(fresh.length ? "SoundCloud не отдаёт это целиком, сохранить нельзя" : working ? "Уже сохраняю" : "Уже сохранено");
    return;
  }
  waiting.push(...ok);
  total += ok.length;
  if (working) { say("Добавлено к сохранению"); return; }
  working = true;
  let saved = 0, error = "";
  while (waiting.length) {
    const t = waiting[0];
    say(total > 1 ? `Сохраняю ${done + 1} из ${total}` : `Сохраняю «${t.title}»`);
    try {
      items[tid(t)] = await invoke("offline_save", { id: tid(t), track: slim(t) });
      saved++; changed();
    } catch (e) {
      error = WHY[e] || explain(e);
      if (e === "network" || e === "offline_disk") { waiting.length = 0; break; }
    }
    waiting.shift(); done++;
  }
  const all = total;
  working = false; done = total = 0;
  if (!error) say(all > 1 ? `Сохранено офлайн: ${saved}` : "Трек сохранён, будет играть без интернета");
  else say(all > 1 ? `Сохранено ${saved} из ${all}. Остальное: ${error}` : `Не сохранено: ${error}`);
}

export async function remove(t) {
  await invoke("offline_remove", { id: tid(t) });
  delete items[tid(t)];
  changed();
}
