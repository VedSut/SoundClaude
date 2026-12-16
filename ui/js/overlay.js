// The page of the small "now playing" window (see overlay.rs).

const T = window.__TAURI__;
const card = document.querySelector(".card");
let timer;

async function show() {
  const c = await T.core.invoke("overlay_get");
  if (!c) return;
  document.querySelector(".txt b").textContent = c.title || "";
  document.querySelector(".txt span").textContent = c.artist || "";
  const img = document.querySelector(".card img");
  if (c.art) img.src = c.art; else img.removeAttribute("src");
  clearTimeout(timer);
  card.classList.remove("on");
  void card.offsetWidth;
  card.classList.add("on");
  timer = setTimeout(() => card.classList.remove("on"), 3200);
}
T.event.listen("overlay-card", show);
show();
