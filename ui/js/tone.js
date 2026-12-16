// How the track sounds: speed, reverb, pitch and the bass boost. One panel on
// the speed button, a separate one-click button for bass, and a memory of
// what was chosen for particular tracks.

import { tid } from "./api.js";

const PLAIN = { rate: 1, reverb: 0, pitch: false };
const PRESETS = [
  ["Обычно", PLAIN],
  ["Замедленно, с эхом", { rate: 0.85, reverb: 0.42, pitch: true }],
  ["Nightcore", { rate: 1.25, reverb: 0, pitch: true }],
];
const KEY = "sc.tones";

let player, say;
let base = { ...PLAIN };          // what applies to tracks without their own setting
let panel = null, btn = null;

const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch { return {}; } };
const write = (all) => localStorage.setItem(KEY, JSON.stringify(all));
const clamp = (v, a, b) => Math.max(a, Math.min(b, +v || 0));
const clean = (t) => ({ rate: clamp(t.rate || 1, 0.5, 2), reverb: clamp(t.reverb, 0, 1), pitch: !!t.pitch });
const same = (a, b) => a.rate === b.rate && a.reverb === b.reverb && a.pitch === b.pitch;

function set(tone) {
  tone = clean(tone);
  const t = player.current, all = read();
  if (t && all[tid(t)]) { all[tid(t)] = tone; write(all); }   // editing a remembered track
  else base = tone;
  player.setTone(tone);
  sync();
}

function remember(on) {
  const t = player.current;
  if (!t) return;
  const all = read();
  if (on) {
    all[tid(t)] = { ...player.tone };
    const ids = Object.keys(all);
    if (ids.length > 2000) delete all[ids[0]];
    base = { ...PLAIN };
    say("Запомнил звук для этого трека");
  } else {
    delete all[tid(t)];
    base = { ...player.tone };
    say("Больше не запоминаю звук для этого трека");
  }
  write(all);
  sync();
}

const rateText = (r) => String(Math.round(r * 100) / 100).replace(".", ",") + "×";

function sync() {
  const tone = player.tone, t = player.current;
  btn.querySelector("b").textContent = rateText(tone.rate);
  btn.setAttribute("aria-pressed", !same(tone, PLAIN));
  btn.title = "Скорость и реверб";
  btn.setAttribute("aria-label", btn.title);
  if (!panel) return;
  panel.querySelector("[data-rate]").value = tone.rate;
  panel.querySelector("[data-rate-out]").textContent = rateText(tone.rate);
  panel.querySelector("[data-reverb]").value = tone.reverb;
  panel.querySelector("[data-reverb-out]").textContent = Math.round(tone.reverb * 100) + " %";
  panel.querySelector("[data-pitch]").checked = tone.pitch;
  const mem = panel.querySelector("[data-remember]");
  mem.disabled = !t;
  mem.checked = !!(t && read()[tid(t)]);
  panel.querySelectorAll("[data-preset]").forEach((b) => b.setAttribute("aria-checked", same(PRESETS[b.dataset.preset][1], tone)));
}

function close() { panel?.remove(); panel = null; btn.removeAttribute("aria-expanded"); }

function open() {
  if (panel) return close();
  panel = document.createElement("div");
  panel.className = "tone";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Скорость и реверб");
  panel.innerHTML = `
    <div class="chips" role="radiogroup">${PRESETS.map(([n], i) => `<button class="chip" type="button" role="radio" data-preset="${i}">${n}</button>`).join("")}</div>
    <label class="tone-row"><span>Скорость<output data-rate-out></output></span><input type="range" data-rate min="0.5" max="2" step="0.01"></label>
    <label class="tone-row"><span>Реверб<output data-reverb-out></output></span><input type="range" data-reverb min="0" max="1" step="0.01"></label>
    <label class="tone-check"><input type="checkbox" data-pitch>Менять тон вместе со скоростью</label>
    <label class="tone-check"><input type="checkbox" data-remember>Запомнить для этого трека</label>`;
  panel.addEventListener("click", (e) => {
    const p = e.target.closest("[data-preset]");
    if (p) set(PRESETS[p.dataset.preset][1]);
  });
  panel.addEventListener("input", (e) => {
    const x = e.target;
    if (x.matches("[data-rate]")) set({ ...player.tone, rate: +x.value });
    else if (x.matches("[data-reverb]")) set({ ...player.tone, reverb: +x.value });
    else if (x.matches("[data-pitch]")) set({ ...player.tone, pitch: x.checked });
    else if (x.matches("[data-remember]")) remember(x.checked);
  });
  panel.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { close(); btn.focus(); }
    e.stopPropagation();
  });
  document.querySelector("#app").append(panel);
  const r = btn.getBoundingClientRect();
  panel.style.left = Math.max(8, Math.min(innerWidth - panel.offsetWidth - 8, r.right - panel.offsetWidth)) + "px";
  panel.style.top = Math.max(8, r.top - panel.offsetHeight - 10) + "px";
  btn.setAttribute("aria-expanded", "true");
  sync();
}

function syncBass(b) {
  const on = localStorage.getItem("sc.bass") === "1";
  player.engine.setBass(on);
  b.setAttribute("aria-pressed", on);
}

export function init(p, speedBtn, bassBtn, toast) {
  player = p; btn = speedBtn; say = toast;
  btn.addEventListener("click", open);
  bassBtn.addEventListener("click", () => {
    const on = localStorage.getItem("sc.bass") !== "1";
    localStorage.setItem("sc.bass", on ? "1" : "0");
    syncBass(bassBtn);
    say(on ? "Бас усилен" : "Бас обычный");
  });
  syncBass(bassBtn);
  addEventListener("pointerdown", (e) => { if (panel && !panel.contains(e.target) && !btn.contains(e.target)) close(); }, true);
  addEventListener("resize", () => panel && close());
  player.addEventListener("track", (e) => {
    const t = e.detail;
    if (!t) return;
    const want = read()[tid(t)] || base;
    if (!same(clean(want), player.tone)) player.setTone(clean(want));
    sync();
  });
  sync();
}
