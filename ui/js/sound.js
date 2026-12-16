// Sound settings: equaliser, even loudness, transitions, playback speed.

import { BANDS } from "./audio.js";
import { esc } from "./api.js";

const PRESETS = [
  ["flat", "Без изменений", [0, 0, 0, 0, 0, 0]],
  ["bass", "Больше баса", [6, 4, 1, 0, 0, 0]],
  ["small", "Маленькие колонки", [-4, 3, 2, 1, 2, 3]],
  ["phones", "Наушники", [3, 2, 0, -1, 1, 3]],
  ["voice", "Голос", [-4, -2, 1, 4, 3, 0]],
  ["bright", "Ярче", [0, 0, 0, 1, 3, 5]],
  ["night", "Ночью", [-6, -3, 0, 1, 0, -2]],
];
const NAMES = ["60", "150", "400", "1k", "2,4k", "9k+"];

const read = () => { try { const g = JSON.parse(localStorage.getItem("sc.eq") || "null"); return Array.isArray(g) && g.length === BANDS.length ? g : PRESETS[0][2]; } catch { return PRESETS[0][2]; } };
const presetOf = (g) => PRESETS.find((p) => p[2].every((v, i) => v === g[i]))?.[0];
const dbText = (v) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v) + " дБ";

export const pref = {
  get even() { return localStorage.getItem("sc.even") !== "0"; },
  get crossfade() { return +localStorage.getItem("sc.crossfade") || 0; },
};

export function apply(player) {
  player.setEven(pref.even);
  player.setCrossfade(pref.crossfade);
  player.engine.setEq(read());
}

export function crossfadeRow() {
  return `<div class="set-row"><div class="set-text"><b>Плавный переход</b><span>Треки перетекают друг в друга. Без него следующий начинается сразу, без паузы.</span></div>
    <div class="seg" role="radiogroup" aria-label="Плавный переход">${[[0, "Нет"], [3, "3 с"], [6, "6 с"], [12, "12 с"]].map(([v, n]) =>
      `<button class="chip" type="button" role="radio" data-crossfade="${v}" aria-checked="${pref.crossfade === v}">${n}</button>`).join("")}</div></div>`;
}

export function mixRows() {
  const row = (key, on, head, text) => `<div class="set-row"><div class="set-text"><b>${head}</b><span>${text}</span></div>
    <button class="switch" type="button" role="switch" data-mix="${key}" aria-label="${head}" aria-checked="${on}"></button></div>`;
  return row("dj", localStorage.getItem("sc.dj") === "1", "Диджейский переход",
      "Следующий трек подстраивается под темп и заходит в бит. Если темп не удалось определить или он слишком разный, переход будет обычным.") +
    row("smart", localStorage.getItem("sc.smart") !== "0", "Умное перемешивание",
      "Чаще ставит то, что вы дослушиваете, реже то, что пропускаете, и старается не ставить одного исполнителя подряд.");
}

export function eqSection() {
  const g = read(), cur = presetOf(g);
  return `<section class="set-group" id="eq"><h2>Эквалайзер</h2>
    <div class="chips eq-presets" role="radiogroup" aria-label="Готовые настройки">${PRESETS.map(([id, n]) =>
      `<button class="chip" type="button" role="radio" data-eq="${id}" aria-checked="${id === cur}">${esc(n)}</button>`).join("")}</div>
    <div class="eq-bands">${NAMES.map((n, i) => `<label class="eq-band"><output>${dbText(g[i])}</output>
      <span class="eq-slot"><input type="range" min="-12" max="12" step="1" value="${g[i]}" data-band="${i}" aria-label="${n} Гц" aria-valuetext="${dbText(g[i])}"></span><span>${n}</span></label>`).join("")}</div>
  </section>`;
}

/** Wires both up inside the settings page. */
export function bind(root, player) {
  const eq = root.querySelector("#eq");
  const show = (g) => {
    localStorage.setItem("sc.eq", JSON.stringify(g));
    player.engine.setEq(g);
    const cur = presetOf(g);
    eq.querySelectorAll("[data-eq]").forEach((b) => b.setAttribute("aria-checked", b.dataset.eq === cur));
    eq.querySelectorAll("[data-band]").forEach((inp, i) => {
      inp.value = g[i]; inp.setAttribute("aria-valuetext", dbText(g[i]));
      inp.closest(".eq-band").querySelector("output").textContent = dbText(g[i]);
    });
  };
  eq.addEventListener("click", (e) => {
    const b = e.target.closest("[data-eq]");
    if (b) show(PRESETS.find((p) => p[0] === b.dataset.eq)[2]);
  });
  eq.addEventListener("input", () => show([...eq.querySelectorAll("[data-band]")].map((i) => +i.value)));
  root.addEventListener("click", (e) => {
    const m = e.target.closest("[data-mix]");
    if (m) {
      const on = m.getAttribute("aria-checked") !== "true";
      m.setAttribute("aria-checked", on);
      localStorage.setItem("sc." + m.dataset.mix, on ? "1" : "0");
      player.unplan();
      return;
    }
    const b = e.target.closest("[data-crossfade]"); if (!b) return;
    localStorage.setItem("sc.crossfade", b.dataset.crossfade);
    player.setCrossfade(pref.crossfade);
    root.querySelectorAll("[data-crossfade]").forEach((x) => x.setAttribute("aria-checked", x === b));
  });
}

