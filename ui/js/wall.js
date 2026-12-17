// Live wallpaper, the main window's side: sends the track and the sound's
// spectrum to the page behind the desktop icons (wall.html, wallpaper.rs).
// Nothing is sent while a game or a maximized window covers the desktop.

import { invoke, art } from "./api.js";

export const BINS = 224;             // as many as visualizer.js looks at
const link = new BroadcastChannel("sc.wall");
let player, on = false, covered = false, timer = 0, data = null;

export const enabled = () => localStorage.getItem("sc.wall") === "1";

function push() {
  if (!on) return;
  const t = player.current, live = !covered && player.playing;
  link.postMessage({ track: t && { title: t.title, artist: t.user?.username || "", artwork_url: art(t, "large") }, playing: live, p: player.progress });
  if (live === !!timer) return;
  clearInterval(timer); timer = 0;
  if (!live) return;
  const scope = player.engine.tap();
  data ||= new Uint8Array(scope.frequencyBinCount);
  timer = setInterval(() => {
    scope.getByteFrequencyData(data);
    link.postMessage({ f: data.slice(0, BINS), p: player.progress });
  }, 33);
}

/** Rejects when Windows does not let the window behind the icons. */
export async function set(want) {
  localStorage.setItem("sc.wall", want ? "1" : "0");
  on = want;
  if (!want) { clearInterval(timer); timer = 0; }
  try { await invoke("wall_set", { on: want }); }
  catch (e) { localStorage.setItem("sc.wall", "0"); on = false; clearInterval(timer); timer = 0; throw e; }
}

export function init(p) {
  player = p;
  ["track", "state", "seek"].forEach((ev) => player.addEventListener(ev, push));
  link.onmessage = (e) => { if (e.data === "ready") push(); };
  window.__TAURI__?.event.listen("wall-covered", ({ payload }) => { covered = payload; push(); });
  if (enabled()) { on = true; invoke("wall_set", { on: true }).catch(() => { on = false; }); }
}
