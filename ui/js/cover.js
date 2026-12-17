// The "По обложке" theme: the accent and the dark surfaces take the hue of the
// playing track's artwork. theme.js applies the colours; this file finds them.

import { art } from "./api.js";

function hsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2;
  if (!d) return [0, 0, l];
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, d / (1 - Math.abs(2 * l - 1)), l];
}
function rgb(h, s, l) {
  const f = (n) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return [f(0), f(8), f(4)];
}
const hex = (c) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
function luma(c) {
  const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The strongest colour of the picture as [hue, saturation], or null for a grey one. */
function dominant(data) {
  const bins = Array.from({ length: 24 }, () => ({ w: 0, x: 0, y: 0, s: 0 }));
  for (let i = 0; i < data.length; i += 4) {
    const [h, s, l] = hsl(data[i], data[i + 1], data[i + 2]);
    if (s < 0.22 || l < 0.12 || l > 0.9) continue;
    const w = s * (1 - Math.abs(2 * l - 1)), b = bins[Math.floor(h / 15) % 24], a = h * Math.PI / 180;
    b.w += w; b.x += Math.cos(a) * w; b.y += Math.sin(a) * w; b.s += s * w;
  }
  const best = bins.reduce((a, b) => (b.w > a.w ? b : a));
  if (best.w < data.length / 4 * 0.012) return null;
  return [(Math.atan2(best.y, best.x) * 180 / Math.PI + 360) % 360, best.s / best.w];
}

function palette(found) {
  const [h, s0] = found || [215, 0.08];
  const s = found ? Math.max(0.55, Math.min(0.9, s0)) : 0.08;
  // as light as it can be while white text on it stays readable
  let l = 0.6, signal = rgb(h, s, l);
  while (luma(signal) > 0.26 && l > 0.25) signal = rgb(h, s, (l -= 0.02));
  const t = found ? 0.28 : 0.06;
  return {
    "--signal": hex(signal), "--signal-press": hex(rgb(h, s, l - 0.07)),
    "--canvas": hex(rgb(h, t, 0.075)), "--surface": hex(rgb(h, t, 0.115)), "--raised": hex(rgb(h, t, 0.155)),
    "--line": hex(rgb(h, t, 0.23)), "--wave": hex(rgb(h, t, 0.35)), "--scroll": hex(rgb(h, t, 0.3)),
    "--muted": hex(rgb(h, t * 0.6, 0.66)),
  };
}

/** Theme variables in the colours of the track's artwork. */
export function colours(t) {
  const src = t && art(t, "t67x67");
  return new Promise((done) => {
    const apply = (found) => done(palette(found));
    if (!src) return apply(null);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const c = document.createElement("canvas"); c.width = c.height = 32;
        const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0, 32, 32);
        apply(dominant(g.getImageData(0, 0, 32, 32).data));
      } catch { apply(null); }
    };
    img.onerror = () => apply(null);
    img.src = src;
  });
}

let run = 0;
async function update(t) {
  if (window.scTheme?.get() !== "cover") return;
  const mine = ++run, vars = await colours(t);
  if (mine === run) window.scTheme.cover(vars);
}

export function watch(player) {
  player.addEventListener("track", (e) => { if (e.detail) update(e.detail); });
  let last = window.scTheme?.get();
  document.addEventListener("themechange", () => {
    const now = window.scTheme?.get();
    if (now !== last) { last = now; if (now === "cover") update(player.current); }
  });
}
