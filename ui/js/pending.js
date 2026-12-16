// Likes SoundCloud would not take right now (captcha, no connection). They stay
// in the app and are sent later. Per account: { trackId: { on, track } }.

import { invoke, tid } from "./api.js";
import { slim } from "./resume.js";

let user = null, items = {}, busy = false;
const key = () => "sc.pendingLikes." + user;
const save = () => { if (user != null) localStorage.setItem(key(), JSON.stringify(items)); };
export const later = (e) => ["needs_site", "network", "http_429"].includes(e) || String(e).startsWith("http_5");

export function use(userId) {
  user = userId;
  try { items = (user != null && JSON.parse(localStorage.getItem(key()) || "{}")) || {}; } catch { items = {}; }
}
export const get = (id) => items[id];
export const count = () => Object.keys(items).length;
export const liked = () => Object.values(items).filter((x) => x.on).map((x) => x.track);
export function put(t, on) { items[tid(t)] = { on, track: slim(t) }; save(); }
export function drop(id) { delete items[id]; save(); }

/** Tries to deliver what is waiting; `sent` hears about every one that arrived. */
export async function flush(sent, refused) {
  if (busy || user == null) return;
  busy = true;
  const mine = user;
  try {
    for (const [id, entry] of Object.entries(items)) {
      if (user !== mine) return;
      if (items[id] !== entry) continue;
      try {
        await invoke("api_send", { method: entry.on ? "PUT" : "DELETE", path: `/users/${mine}/track_likes/${id}` });
        if (user !== mine) return;
        if (items[id] === entry) drop(id);
        sent(entry);
      } catch (e) {
        if (later(e) || ["not_logged_in", "session_expired", "http_401"].includes(e)) return;
        if (user === mine && items[id] === entry) { drop(id); refused(entry); }
      }
    }
  } finally { busy = false; }
}
