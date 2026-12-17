// The page behind the desktop icons. It has no player and no commands: the main
// window sends it the track and the spectrum (wall.js), and the visualizer of
// the full-window player draws them.

import { Visualizer } from "./visualizer.js";
import { colours } from "./cover.js";
import { BINS } from "./wall.js";

const link = new BroadcastChannel("sc.wall");
let spectrum = new Uint8Array(BINS), shown = "";

const player = Object.assign(new EventTarget(), {
  current: null, playing: false, progress: 0,
  engine: { tap: () => ({ frequencyBinCount: BINS, getByteFrequencyData: (out) => out.set(spectrum) }) },
});
const vis = new Visualizer(player, document.querySelector("canvas"), () => true);
vis.toggle(true);

link.onmessage = async ({ data: m }) => {
  if (typeof m !== "object") return;
  player.progress = m.p;
  if (m.f) { spectrum = m.f; return; }
  player.playing = m.playing;
  player.current = m.track;
  vis.kick();
  const key = JSON.stringify(m.track);
  if (key === shown) return;
  shown = key;
  document.querySelector(".txt b").textContent = m.track?.title || "";
  document.querySelector(".txt span").textContent = m.track?.artist || "";
  const vars = await colours(m.track);
  if (key !== shown) return;
  for (const [k, v] of Object.entries(vars)) document.documentElement.style.setProperty(k, v);
  document.dispatchEvent(new CustomEvent("themechange"));
};
link.postMessage("ready");
