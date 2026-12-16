// The page of the small window for a copied SoundCloud link (see linkcard.rs).

const T = window.__TAURI__;
const card = document.querySelector(".card");

async function show() {
  const c = await T.core.invoke("link_get");
  if (!c) return;
  document.querySelector(".txt b").textContent = c.title || "";
  document.querySelector(".txt span").textContent = c.artist || "";
  const img = document.querySelector(".top img");
  if (c.art) img.src = c.art; else img.removeAttribute("src");
  const like = document.querySelector("[data-link=like]");
  like.disabled = !!c.liked;
  like.textContent = c.liked ? "В лайках" : "Лайк";
  card.classList.remove("on");
  void card.offsetWidth;
  card.classList.add("on");
}

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-link]");
  if (!b) return;
  card.classList.remove("on");
  T.core.invoke("link_act", { act: b.dataset.link });
});
T.event.listen("link-card", show);
show();
