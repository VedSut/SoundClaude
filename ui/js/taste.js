// Smart shuffle: remembers which tracks get listened to the end and which get
// skipped, and orders a shuffled list with that in mind.

import { tid } from "./api.js";

const KEY = "sc.taste";                 // { trackId: [finished, skipped] }
let data = null;
const all = () => {
  if (!data) { try { data = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch { data = {}; } }
  return data;
};

function note(id, finished) {
  const d = all(), e = d[id] || [0, 0];
  e[finished ? 0 : 1] = Math.min(30, e[finished ? 0 : 1] + 1);
  delete d[id]; d[id] = e;              // newest last
  const ids = Object.keys(d);
  if (ids.length > 4000) ids.slice(0, 500).forEach((k) => delete d[k]);
  localStorage.setItem(KEY, JSON.stringify(d));
}

export function watch(player) {
  let id = null, heard = 0, length = 0, last = 0;
  player.addEventListener("time", () => {
    const now = Date.now(), dt = (now - last) / 1000;
    last = now;
    if (player.playing && player.startAt == null && dt > 0 && dt < 2) { heard += dt * player.rate; length = player.duration; }
  });
  player.addEventListener("track", (e) => {
    if (id && heard > 2 && length > 0) {
      if (heard >= length * 0.75) note(id, true);
      else if (heard < Math.min(30, length * 0.35)) note(id, false);
    }
    id = e.detail ? tid(e.detail) : null;
    heard = 0; length = 0;
  });
}

/** A random order in which liked-by-behaviour tracks tend to come first and one
    artist does not play twice in a row when that can be avoided. */
export function shuffle(list) {
  const smart = localStorage.getItem("sc.smart") !== "0", d = smart ? all() : {};
  const keyed = list.map((t) => {
    const [done, skip] = d[tid(t)] || [0, 0];
    const w = Math.max(0.15, Math.min(4, (1 + done) / (1 + 1.5 * skip)));
    return { t, k: Math.pow(Math.random(), 1 / w) };
  }).sort((a, b) => b.k - a.k).map((x) => x.t);
  if (!smart) return keyed;
  const who = (t) => t?.user?.id ?? null;
  for (let i = 1; i < keyed.length; i++) {
    if (who(keyed[i]) == null || who(keyed[i]) !== who(keyed[i - 1])) continue;
    const j = keyed.findIndex((t, n) => n > i && who(t) !== who(keyed[i - 1]));
    if (j > 0) keyed.splice(i, 0, ...keyed.splice(j, 1));
  }
  return keyed;
}
