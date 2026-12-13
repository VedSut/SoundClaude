// System-wide shortcuts: work over any program, games included. Off by default,
// because the keys are taken away from every other program while they are on.

import { invoke, esc } from "./api.js";

const ACTIONS = [
  ["toggle", "Слушать / пауза", "Control+Alt+KeyP"],
  ["next", "Следующий трек", "Control+Alt+ArrowRight"],
  ["prev", "Предыдущий трек", "Control+Alt+ArrowLeft"],
  ["volup", "Громче", "Control+Alt+ArrowUp"],
  ["voldown", "Тише", "Control+Alt+ArrowDown"],
  ["like", "Нравится", "Control+Alt+KeyL"],
];
const enabled = () => localStorage.getItem("sc.hotkeys") === "1";
function keys() {
  let own = {};
  try { own = JSON.parse(localStorage.getItem("sc.hotkeyMap") || "{}") || {}; } catch {}
  return Object.fromEntries(ACTIONS.map(([id, , def]) => [id, own[id] ?? def]));
}

const NAMES = { Control: "Ctrl", Super: "Win", Space: "Пробел", ArrowRight: "→", ArrowLeft: "←", ArrowUp: "↑", ArrowDown: "↓",
  Minus: "-", Equal: "=", Comma: ",", Period: ".", Slash: "/", Backslash: "\\", Semicolon: ";", Quote: "'", BracketLeft: "[", BracketRight: "]", Backquote: "`" };
const pretty = (c) => (c ? c.split("+").map((k) => NAMES[k] || k.replace(/^(Key|Digit)/, "").replace(/^Numpad/, "Num ")).join(" + ") : "Не задано");

/** Hands the current set to Windows; resolves to the actions that are taken. */
export async function apply() {
  const map = enabled() ? Object.fromEntries(Object.entries(keys()).filter(([, c]) => c)) : {};
  return invoke("hotkeys_set", { keys: map }).catch(() => []);
}

export function section(setRow) {
  const k = keys();
  return `<section class="set-group" id="hotkeys"><h2>Горячие клавиши</h2>
    ${setRow("s-hotkeys", "Управлять из любой программы", "Работают поверх игр и других окон, даже когда SoundClaude в трее. Пока включены, другие программы эти сочетания не получат.", enabled())}
    <div class="hk-list"${enabled() ? "" : " hidden"}>${ACTIONS.map(([id, name]) =>
      `<div class="hk"><span>${esc(name)}</span><small></small><button class="hk-key" type="button" data-hk="${id}" aria-label="${esc(name)}: ${esc(pretty(k[id]))}. Изменить">${esc(pretty(k[id]))}</button></div>`).join("")}
      <p class="set-note">Нажмите на сочетание и введите новое. Esc отменяет, Delete убирает.</p></div></section>`;
}

export function bind(root) {
  const box = root.querySelector("#hotkeys");
  const sw = box.querySelector("#s-hotkeys");
  const btn = (id) => box.querySelector(`[data-hk="${id}"]`);
  const refresh = async () => {
    const taken = await apply(), k = keys();
    for (const [id, name] of ACTIONS) {
      const b = btn(id);
      b.textContent = pretty(k[id]);
      b.setAttribute("aria-label", `${name}: ${pretty(k[id])}. Изменить`);
      b.parentElement.querySelector("small").textContent = taken.includes(id) ? "Занято другой программой" : "";
    }
  };
  sw.addEventListener("click", (e) => {
    e.stopPropagation();
    const on = !enabled();
    localStorage.setItem("sc.hotkeys", on ? "1" : "0");
    sw.setAttribute("aria-checked", on);
    box.querySelector(".hk-list").hidden = !on;
    refresh();
  });
  let stop = null;
  box.addEventListener("click", (e) => {
    const b = e.target.closest("[data-hk]"); if (!b) return;
    stop?.();
    invoke("hotkeys_set", { keys: {} }).catch(() => {});      // let the keys reach this window
    b.classList.add("rec"); b.textContent = "Нажмите клавиши";
    const onKey = (ev) => {
      ev.preventDefault(); ev.stopImmediatePropagation();
      if (["Control", "Alt", "Shift", "Meta", "AltGraph"].includes(ev.key)) return;
      if (ev.key === "Escape") return stop();
      const mods = [ev.ctrlKey && "Control", ev.altKey && "Alt", ev.shiftKey && "Shift", ev.metaKey && "Super"].filter(Boolean);
      const clear = !mods.length && (ev.key === "Delete" || ev.key === "Backspace");
      // a bare letter would be lost to every other program
      if (!clear && !/^F\d+$/.test(ev.code) && !mods.some((m) => m !== "Shift")) { b.textContent = "Добавьте Ctrl или Alt"; return; }
      const combo = clear ? "" : [...mods, ev.code].join("+"), k = keys();
      for (const id of Object.keys(k)) if (combo && k[id] === combo) k[id] = "";     // moved from another action
      k[b.dataset.hk] = combo;
      localStorage.setItem("sc.hotkeyMap", JSON.stringify(k));
      stop();
    };
    stop = () => { removeEventListener("keydown", onKey, true); removeEventListener("pointerdown", away, true); b.classList.remove("rec"); stop = null; refresh(); };
    const away = (ev) => { if (ev.target !== b) stop?.(); };
    addEventListener("keydown", onKey, true);
    addEventListener("pointerdown", away, true);
  });
  if (enabled()) refresh();
}
