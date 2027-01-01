// "Раскопки": tracks almost nobody has heard, close to what the user likes.
// One card at a time, playing from the loudest part. Right: like. Left: next.

import { art, esc, fmtCount, fmtTime, page, playable, plural, tid, trackOf } from "./api.js";

const MAX_PLAYS = 1000;
let player, h, root = null, deck = [], at = 0, loading = false, ours = null;

const seen = () => { try { return new Set(JSON.parse(localStorage.getItem("sc.digSeen") || "[]")); } catch { return new Set(); } };
function remember(t) {
  const s = [...seen().add(tid(t))].slice(-3000);
  localStorage.setItem("sc.digSeen", JSON.stringify(s));
}

const sample = (list, n) => list.map((x) => [Math.random(), x]).sort((a, b) => a[0] - b[0]).slice(0, n).map((x) => x[1]);
const related = (id) => page(`/tracks/${id}/related`, { limit: "50" }).then((p) => p.items.map(trackOf).filter(Boolean), () => []);

async function collect() {
  let seeds = sample(h.liked(), 8);
  if (!seeds.length) {
    const p = await page("/me/play-history/tracks", { limit: "25" });
    seeds = sample(p.items.map(trackOf).filter(Boolean).map(tid), 8);
  }
  if (!seeds.length) return [];
  const skip = seen(), liked = new Set(h.liked()), found = new Map(), near = new Map();
  const take = (list) => {
    for (const t of list) {
      const id = tid(t);
      near.set(id, t);
      if (found.has(id) || skip.has(id) || liked.has(id) || h.blocked(t)) continue;
      if (!playable(t) || t.sharing === "private" || !(t.playback_count < MAX_PLAYS)) continue;
      if (t.duration < 45e3 || t.duration > 600e3) continue;
      found.set(id, t);
    }
  };
  (await Promise.all(seeds.map(related))).forEach(take);
  // small tracks are neighbours of small tracks: dig further from the quietest ones
  for (let hop = 0; hop < 3 && found.size < 12; hop++) {
    const quiet = [...near.values()].sort((a, b) => (a.playback_count ?? 1e12) - (b.playback_count ?? 1e12)).slice(0, 30);
    const next = sample(quiet, 8);
    next.forEach((t) => near.delete(tid(t)));
    if (!next.length) break;
    (await Promise.all(next.map((t) => related(tid(t))))).forEach(take);
  }
  return sample([...found.values()], 40);
}

/** Where the loudest ~15 seconds begin, as a part of the track (0..1): usually the chorus. */
export function chorusAt(peaks, seconds) {
  if (!peaks?.length || !(seconds > 40)) return 0;
  const n = peaks.length, win = Math.max(2, Math.round((15 / seconds) * n));
  let best = 0, bestSum = -1;
  for (let i = Math.floor(n * 0.12); i + win <= Math.floor(n * 0.85); i++) {
    let s = 0;
    for (let k = 0; k < win; k++) s += peaks[i + k];
    if (s > bestSum + 1e-6) { bestSum = s; best = i; }
  }
  return Math.max(0, best / n - 1 / seconds);
}

async function play(i) {
  const t = deck[i];
  if (!t) return;
  at = i; ours = t;
  draw();
  const frac = chorusAt(await h.peaks(t), t.duration / 1000);
  if (ours !== t || !root) return;
  t._from = frac * t.duration / 1000;
  draw();
  player.playList(deck, i, frac);
}

async function more() {
  if (loading) return;
  loading = true; draw();
  try {
    const list = await collect();
    deck = list; at = 0;
  } catch { deck = []; }
  loading = false;
  draw();
}

let leaving = null;   // the card on its way out: a second click must not skip the next one

function move(like) {
  const t = deck[at];
  if (!t || !root || leaving === t) return;
  leaving = t;
  remember(t);
  if (like && !h.isLiked(t)) h.like(t);
  const owner = root;
  const card = owner.querySelector(".dig-card");
  const go = () => {
    if (root !== owner || !owner.isConnected || deck[at] !== t) return;
    if (at + 1 < deck.length) play(at + 1);
    else { player.pause(); ours = null; deck = []; more(); }
  };
  if (card && !document.body.classList.contains("calm")) {
    card.animate([{}, { opacity: 0, transform: `translateX(${like ? 140 : -140}px) rotate(${like ? 5 : -5}deg)` }], { duration: 190, easing: "ease-in" }).finished.then(go, go);
  } else go();
}

function syncPlay() {
  const b = root?.querySelector("[data-dig=play]");
  if (!b) return;
  const on = player.playing && player.current && deck[at] && tid(player.current) === tid(deck[at]);
  b.innerHTML = on ? '<svg viewBox="0 0 24 24"><path d="M8.5 5.5v13M15.500 5.500v13"/></svg>' : '<svg viewBox="0 0 24 24"><path class="fill" d="M8 5.5v13l10.5-6.5z"/></svg>';
  b.setAttribute("aria-label", on ? "Пауза" : "Слушать");
}

function draw() {
  if (!root) return;
  const t = deck[at];
  if (loading) { root.innerHTML = `<div class="dig-empty"><h3>Копаю…</h3><p>Ищу треки, похожие на ваши лайки, которые почти никто не слышал.</p></div>`; return; }
  if (!t) {
    root.innerHTML = `<div class="dig-empty"><h3>Ничего не откопалось</h3><p>Либо нет связи с SoundCloud, либо лайков пока слишком мало, чтобы искать похожее.</p><button class="btn btn-ink" type="button" data-dig="again">Попробовать ещё</button></div>`;
    return;
  }
  const n = t.playback_count;
  root.innerHTML = `<div class="dig-card">
      <img src="${esc(art(t))}" alt="" draggable="false">
      <b class="dig-title">${esc(t.title)}</b>
      <button class="link dig-artist" type="button" data-dig="artist">${esc(t.user?.username || "")}</button>
      <div class="dig-facts"><span>${fmtCount(n)} ${plural(n, ["прослушивание", "прослушивания", "прослушиваний"])}</span>${t.genre ? `<span>${esc(t.genre)}</span>` : ""}${t._from > 2 ? `<span>играет с ${fmtTime(t._from)}</span>` : ""}</div>
    </div>
    <div class="dig-actions">
      <button class="dig-btn" type="button" data-dig="next" aria-label="Дальше" title="Дальше (стрелка влево)"><svg viewBox="0 0 24 24"><path d="m7 7 10 10M17 7 7 17"/></svg></button>
      <button class="dig-btn dig-play" type="button" data-dig="play"></button>
      <button class="dig-btn dig-like" type="button" data-dig="like" aria-label="В лайки" title="В лайки (стрелка вправо)"><svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.600-7 10-7 10Z"/></svg></button>
    </div>
    <p class="dig-hint">Карточку можно тянуть мышью или листать стрелками: вправо в лайки, влево дальше.</p>`;
  syncPlay();
}

function click(e) {
  const b = e.target.closest("[data-dig]");
  if (!b) return;
  const act = b.dataset.dig, t = deck[at];
  if (act === "again") more();
  else if (act === "next") move(false);
  else if (act === "like") move(true);
  else if (act === "artist" && t?.user) location.hash = `#/user/${t.user.id}`;
  else if (act === "play" && t) {
    if (player.current && tid(player.current) === tid(t)) player.toggle(); else play(at);
  }
}

function drag(e) {
  const card = e.target.closest(".dig-card");
  if (!card || e.button || e.target.closest("button")) return;
  const x0 = e.clientX;
  let dx = 0;
  card.setPointerCapture(e.pointerId);
  const moveTo = (ev) => { dx = ev.clientX - x0; card.style.transform = `translateX(${dx}px) rotate(${dx / 30}deg)`; };
  const end = (ev) => {
    card.removeEventListener("pointermove", moveTo);
    card.removeEventListener("pointerup", end);
    card.removeEventListener("pointercancel", end);
    card.style.transform = "";
    if (ev.type === "pointerup" && Math.abs(dx) > 110) move(dx > 0);
  };
  card.addEventListener("pointermove", moveTo);
  card.addEventListener("pointerup", end);
  card.addEventListener("pointercancel", end);
}

function keys(e) {
  if (!root?.isConnected || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  if (e.target.closest?.("input, textarea, dialog, .menu") || !document.querySelector("#stage").hidden || !deck[at] || loading) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (!e.repeat) move(e.key === "ArrowRight");
}

export function render(container) {
  root = container;
  root.addEventListener("click", click);
  root.addEventListener("pointerdown", drag);
  if (deck.length || loading) draw(); else more();
}

export function init(p, hooks) {
  player = p; h = hooks;
  addEventListener("keydown", keys, true);
  player.addEventListener("state", syncPlay);
  // the track ended and the next of the deck came on by itself: show it, from its chorus
  player.addEventListener("track", async (e) => {
    const t = e.detail;
    if (!t || !ours || t === ours || player.source !== deck) return;
    const i = deck.indexOf(t);
    if (i < 0) return;
    remember(deck[at]);
    at = i; ours = t;
    if (root?.isConnected) draw();
    const frac = chorusAt(await h.peaks(t), t.duration / 1000);
    if (player.current !== t || !frac || player.time > 4) return;
    t._from = frac * t.duration / 1000;
    player.setTime(t._from);
    if (root?.isConnected) draw();
  });
}
