// Search through what is already the user's: likes, what they listened to,
// and tracks saved for offline.

import { page, trackOf, tid } from "./api.js";
import * as stats from "./stats.js";
import * as offline from "./offline.js";
import * as pending from "./pending.js";

let cache = null;
export function forget() { cache = null; }

async function remote(path) {
  const out = [];
  try {
    let p = await page(path, { linked_partitioning: "1", limit: "200" });
    for (let n = 0; ; n++) {
      out.push(...p.items.map(trackOf).filter(Boolean));
      if (!p.next || n >= 40) break;
      p = await page(p.next);
    }
    return { tracks: out, whole: true };
  } catch { return { tracks: out, whole: false }; }
}

function load(me) {
  if (cache && cache.id === me.id && Date.now() - cache.at < 600e3) return cache.p;
  const mine = cache = { id: me.id, at: Date.now(), p: null };
  mine.p = Promise.all([me.publicOnly ? {tracks:me.songs || [],whole:true} : remote(`/users/${me.id}/track_likes`), me.publicOnly ? {tracks:[],whole:true} : remote("/me/play-history/tracks"), stats.heard()])
    .then(([likes, history, local]) => {
      if (!likes.whole || !history.whole) mine.at = Date.now() - 570e3;   // incomplete: try again soon
      return { likes: likes.tracks, heard: [...history.tracks, ...local] };
    });
  return mine.p;
}

const fold = (s) => String(s || "").toLowerCase().normalize("NFKC").replace(/ё/g, "е");

export async function find(me, query, limit = 8) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length || !me) return [];
  const lib = await load(me);
  await offline.ready;
  const seen = new Set(), out = [];
  for (const t of [...pending.liked(), ...lib.likes, ...offline.tracks(), ...lib.heard]) {
    if (seen.has(tid(t))) continue;
    const hay = fold(`${t.title} ${t.user?.username || ""}`);
    if (!words.every((w) => hay.includes(w))) continue;
    seen.add(tid(t));
    out.push(t);
    if (out.length >= limit) break;
  }
  return out;
}
