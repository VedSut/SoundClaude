// Windows notification when a followed artist puts out a track. Rust sends a
// "releases-tick" every 20 minutes (and shortly after start); this looks at
// the feed and reports what is newer than the last look.

import { invoke, page, plural } from "./api.js";
import * as blocked from "./blocked.js";

export const enabled = () => localStorage.getItem("sc.releases") !== "0";

let busy = false;
async function check(me) {
  if (busy || !me || !enabled()) return;
  busy = true;
  try {
    const p = await page("/stream", { limit: "40", linked_partitioning: "1" });
    // uploads only: a repost is not a new track of that artist
    const uploads = p.items.filter((x) => x?.type === "track" && x.track?.title && x.created_at)
      .map((x) => ({ at: Date.parse(x.created_at) || 0, t: x.track }));
    if (!uploads.length) return;
    const newest = Math.max(...uploads.map((u) => u.at));
    const saved = await invoke("data_load", { name: "releases" });
    if (newest > (saved?.user === me.id ? saved.seen : 0)) await invoke("data_save", { name: "releases", value: { user: me.id, seen: newest } });
    if (saved?.user !== me.id) return;          // first look: only remember where we are
    const fresh = uploads.filter((u) => u.at > saved.seen && u.t.user?.id !== me.id && !blocked.has(u.t));
    if (!fresh.length) return;
    const one = fresh.length === 1 ? fresh[0].t : null;
    const names = [...new Set(fresh.map((u) => u.t.user?.username).filter(Boolean))];
    await invoke("notify", one
      ? { title: `Новый трек: ${one.user?.username || ""}`, body: one.title }
      : { title: `${fresh.length} ${plural(fresh.length, ["новый трек", "новых трека", "новых треков"])}`, body: names.slice(0, 5).join(", ") });
  } catch (e) { console.warn("releases:", e); }
  finally { busy = false; }
}

/** `me()` is the signed-in account, or null. */
export function watch(me) {
  window.__TAURI__?.event.listen("releases-tick", () => check(me()));
}
