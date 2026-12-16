// The full player's bottom bar (wave and controls) slides away once the pointer
// has been away from the bottom for a moment. Also F11: full screen.

const HIDE_MS = 2200;

export function playerBar(stage) {
  const bar = stage.querySelector(".stage-bottom");
  let timer = 0;
  const show = () => { clearTimeout(timer); timer = 0; stage.classList.remove("idle"); };
  const hide = () => {
    timer = 0;
    if (!stage.hidden && !bar.querySelector(":focus-visible")) stage.classList.add("idle");
  };
  const later = () => { timer ||= setTimeout(hide, HIDE_MS); };

  stage.addEventListener("pointermove", (e) => {
    const idle = stage.classList.contains("idle");
    // a hidden bar comes back from the very bottom; a shown one stays while the pointer is over it
    const near = innerHeight - e.clientY < (idle ? 120 : bar.offsetHeight + 40);
    if (near || (e.buttons && !idle)) show(); else later();
  });
  stage.addEventListener("pointerleave", later);
  bar.addEventListener("focusin", (e) => { if (e.target.matches(":focus-visible")) show(); });

  return { wake() { show(); later(); } };
}

/** The square button and a double click on the title bar. In full screen they
    leave it: maximizing on top of full screen leaves a window without borders
    that cannot be resized. */
export async function toggleMaximize() {
  const win = window.__TAURI__?.window?.getCurrentWindow();
  if (!win) return;
  if (await win.isFullscreen()) {
    await win.setFullscreen(false);
    document.body.classList.remove("fullscreen");
  } else await win.toggleMaximize();
}

// Tauri drags (and on a double click maximizes) by itself; not in full screen
addEventListener("mousedown", (e) => {
  if (document.body.classList.contains("fullscreen") && e.target.closest?.("[data-tauri-drag-region]")) e.stopImmediatePropagation();
}, true);

async function toggleFullscreen() {
  const win = window.__TAURI__?.window?.getCurrentWindow();
  if (!win) return;
  const on = !(await win.isFullscreen());
  await win.setFullscreen(on);
  document.body.classList.toggle("fullscreen", on);
}

addEventListener("keydown", (e) => {
  if (e.key !== "F11") return;
  e.preventDefault();
  if (!e.repeat) toggleFullscreen().catch((err) => console.warn("fullscreen", err));
});
