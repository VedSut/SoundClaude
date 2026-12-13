// Remembers the queue and the position between launches. The queue is written
// when it changes; the position goes to its own small file every few seconds.
// Files (through Rust), not localStorage: WebView2 may keep localStorage in
// memory for a minute, and quitting or a crash would bring back an old place.

import { invoke } from "./api.js";

const QUEUE = "queue", AT = "position";
const KEEP = 200, BEFORE = 40;

const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o?.[k] != null).map((k) => [k, o[k]]));
export const slim = (t) => ({
  ...pick(t, ["id", "kind", "title", "duration", "artwork_url", "waveform_url", "permalink_url", "policy",
    "streamable", "genre", "playback_count", "likes_count", "sharing"]),
  user: t.user && pick(t.user, ["id", "username", "avatar_url", "permalink_url"]),
});

const saved = {};
const write = (name, value) => { saved[name] = value; invoke("data_save", { name, value }).catch(() => {}); };

/** Reads the files once, before the first load(). */
export async function init() {
  await Promise.all([QUEUE, AT].map(async (n) => { saved[n] = await invoke("data_load", { name: n }).catch(() => null); }));
}

export function forget() { write(QUEUE, null); write(AT, null); }

/** What to give to player.restore(), or null. Another account's queue is ignored. */
export function load(userId) {
  const s = saved[QUEUE], at = saved[AT];
  const t = s?.queue?.[s.index];
  if (!t?.id || s.user !== userId) return null;
  return { ...s, time: at?.id === t.id && isFinite(at.time) ? Math.max(0, at.time) : 0 };
}

/** Starts saving. `userId()` is the signed-in account, or null. */
export function watch(player, userId) {
  let timer = 0, last = 0;
  const saveAt = () => {
    if (!player.current || !userId()) return;
    last = Date.now();
    write(AT, { id: player.current.id, time: Math.floor(player.time) });
  };
  const saveQueue = () => {
    timer = 0;
    const user = userId();
    if (!player.current || !user) return;
    const from = Math.max(0, player.index - BEFORE);
    const part = player.queue.slice(from, from + KEEP);
    write(QUEUE, {
      user, index: player.index - from, queue: part.map(slim),
      similar: part.map((t, i) => (player.similar.has(t) ? i : -1)).filter((i) => i >= 0),
    });
    saveAt();
  };
  const soon = () => { if (!timer) timer = setTimeout(saveQueue, 400); };
  ["track", "queue", "modes"].forEach((ev) => player.addEventListener(ev, soon));
  ["state", "seek"].forEach((ev) => player.addEventListener(ev, saveAt));
  player.addEventListener("time", () => { if (Date.now() - last > 5000) saveAt(); });
}
