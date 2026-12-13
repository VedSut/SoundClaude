// One small popup menu for the whole window (track actions, sleep timer).

import { esc } from "./api.js";

let el = null;
let anchor = null;      // the button that opened it, if any
let back = null;        // where the focus returns

export function closeMenu(refocus = false) {
  if (!el) return;
  const focus = back;
  el.remove();
  anchor?.removeAttribute("aria-expanded");
  el = anchor = back = null;
  if (refocus) focus?.focus?.({ preventScroll: true });
}

/**
 * @param {{label:string, run:()=>void, sep?:boolean, checked?:boolean}[]} items  `sep`: a line above
 * @param {{x:number, y:number} | HTMLElement} at  a point, or the button that opens it
 */
export function openMenu(items, at, label) {
  const toggled = anchor && anchor === at;
  closeMenu();
  if (toggled) return;                     // the same button closes it
  el = document.createElement("div");
  el.className = "menu";
  el.setAttribute("role", "menu");
  el.setAttribute("aria-label", label);
  el.innerHTML = items.map((m, i) =>
    `${m.sep ? "<hr>" : ""}<button type="button" role="${m.checked == null ? "menuitem" : "menuitemradio"}"${m.checked == null ? "" : ` aria-checked="${m.checked}"`} tabindex="-1" data-i="${i}">${esc(m.label)}</button>`).join("");
  document.querySelector("#app").append(el);

  const w = el.offsetWidth, h = el.offsetHeight, pad = 8;
  let x, y;
  if (at instanceof HTMLElement) {
    anchor = back = at;
    at.setAttribute("aria-expanded", "true");
    const r = at.getBoundingClientRect();
    x = r.right - w;
    y = r.bottom + 6 + h > innerHeight - pad ? r.top - h - 6 : r.bottom + 6;
  } else {
    back = document.activeElement;
    x = at.x;
    y = at.y + h > innerHeight - pad ? at.y - h : at.y;
  }
  el.style.left = Math.max(pad, Math.min(innerWidth - w - pad, x)) + "px";
  el.style.top = Math.max(pad, Math.min(innerHeight - h - pad, y)) + "px";

  const buttons = [...el.querySelectorAll("button")];
  el.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    closeMenu(true);
    items[+b.dataset.i].run();
  });
  el.addEventListener("keydown", (e) => {
    const i = buttons.indexOf(document.activeElement), n = buttons.length;
    const to = { ArrowDown: (i + 1) % n, ArrowUp: (i - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
    if (to != null) { e.preventDefault(); buttons[to].focus(); }
    else if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); closeMenu(true); }
    e.stopPropagation();                   // space and arrows must not reach the player
  });
  buttons[0]?.focus({ preventScroll: true });
}

addEventListener("pointerdown", (e) => {
  if (el && !el.contains(e.target) && !anchor?.contains(e.target)) closeMenu();
}, true);
addEventListener("wheel", (e) => { if (el && !el.contains(e.target)) closeMenu(); }, { passive: true, capture: true });
addEventListener("blur", () => closeMenu());
addEventListener("resize", () => closeMenu());
