// Movement that answers something the user did: a new track's name rising, queue rows gliding, the burst of a like. Nothing
// here may hold back a click. All of it stops with "Сдержанные анимации".

const calm = () => localStorage.getItem("sc.calm") === "1";
const SPRING = "cubic-bezier(.34, 1.56, .64, 1)";
const OUT = "cubic-bezier(.16, 1, .3, 1)";

const enter = (el, from, i, ms = 620, easing = SPRING) =>
  el.animate([{ opacity: 0, ...from }, { opacity: 1, transform: "none" }], { duration: ms, delay: i * 34, easing, fill: "backwards" });

export function letters(el, text, step = 12) {
  el.setAttribute("aria-label", text);
  if (calm()) { el.textContent = text; return; }
  let i = 0;
  el.textContent = "";
  for (const word of String(text).split(/(\s+)/)) {
    if (/^\s*$/.test(word)) { el.append(word); continue; }
    const w = document.createElement("span");
    w.className = "w";
    for (const c of word) {
      const ch = document.createElement("span");
      ch.className = "ch"; ch.textContent = c; ch.style.setProperty("--i", Math.min(i++, 36));
      ch.style.animationDelay = `${Math.min(i, 36) * step}ms`;
      w.append(ch);
    }
    el.append(w);
  }
}

/* ---------------------------------------------------------------- queue */

/** Keeps queue rows gliding to their new places when the list is redrawn. */
export function flip(list, redraw) {
  const key = (li) => li.querySelector(".q-t")?.textContent + "|" + li.querySelector("img")?.src;
  const before = new Map([...list.querySelectorAll(".q")].map((li) => [key(li), li.getBoundingClientRect().top]));
  redraw();
  if (calm() || !before.size) return;
  let added = 0;
  list.querySelectorAll(".q").forEach((li) => {
    const old = before.get(key(li));
    if (old == null) return void enter(li, { transform: "translateX(60px)" }, Math.min(added++, 8), 500);
    const dy = old - li.getBoundingClientRect().top;
    if (dy) li.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 460, easing: OUT });
  });
}

/* ---------------------------------------------------------------- touches */

/** Little bars fly out of the heart. */
function burst(btn) {
  const r = btn.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  for (let i = 0; i < 10; i++) {
    const bar = document.createElement("i");
    bar.className = "spark";
    bar.style.left = cx + "px"; bar.style.top = cy + "px";
    document.body.append(bar);
    const turn = `rotate(${i * 36}deg)`;
    bar.animate([{ transform: `${turn} translateY(-8px) scaleY(.3)` }, { transform: `${turn} translateY(-26px) scaleY(1.4)`, offset: 0.55 },
      { transform: `${turn} translateY(-36px) scaleY(0)` }], { duration: 640, easing: OUT }).finished.finally(() => bar.remove());
  }
}

export function init() {
  // capture: the handlers of these buttons may redraw them
  document.addEventListener("click", (e) => {
    const like = e.target.closest(".like-btn");
    if (like && !calm() && like.getAttribute("aria-pressed") !== "true") burst(like);
  }, true);
}
