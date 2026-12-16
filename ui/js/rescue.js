// Liked tracks disappear from SoundCloud. The app remembers what was liked,
// notices what is gone, and helps to find the same music uploaded again.

import { art, esc, get, invoke, page, playable, tid, trackOf } from "./api.js";

const FILE = "likes-seen";
let data = null, user = null, say, busy = null, listeners = [];

const save = () => invoke("data_save", { name: FILE, value: data }).catch(() => {});
const info = (t) => ({
  title: t.title, artist: t.user?.username || "", duration: t.duration || 0,
  art: art(t, "t67x67"), url: t.permalink_url || "",
});

async function load(userId) {
  if (user === userId && data?.user === userId) return;
  user = userId; data = null;
  const d = await invoke("data_load", { name: FILE }).catch(() => null);
  if (user !== userId) return;                          // another account came meanwhile
  data = d?.user === userId ? d : { user: userId, at: 0, tracks: {}, gone: [] };
}

export const count = () => data?.gone.length || 0;
export const onChange = (fn) => listeners.push(fn);
const tell = () => listeners.forEach((fn) => fn());

/** The user took the like off themselves: that is not a loss. */
export function forget(id) {
  if (!data?.tracks[id]) return;
  delete data.tracks[id];
  save();
}

async function allLikes(id) {
  const out = new Map();
  let p = await page(`/users/${id}/track_likes`, { linked_partitioning: "1", limit: "200" });
  for (let n = 0; ; n++) {
    for (const x of p.items) { const t = trackOf(x); if (t) out.set(tid(t), t); }
    if (!p.next) return out;
    if (n > 150) throw "too_many";
    p = await page(p.next);
  }
}

/** Compares the likes with what was there last time. Returns how many are newly gone. */
export function scan(userId, force = false) {
  if (busy) return busy;
  return (busy = (async () => {
    await load(userId);
    // the account can change while this runs: everything below works on this one's data only
    const d = data, still = () => user === userId && data === d;
    if (!d || !still()) return 0;
    if (!force && Date.now() - d.at < 6 * 3600e3) return 0;
    const now = await allLikes(userId);
    if (!still()) return 0;
    const known = Object.keys(d.tracks);
    if (!now.size && known.length > 3) return 0;        // an empty answer is more likely a hiccup
    let fresh = 0;
    const lost = (id, why) => {
      const t = d.tracks[id];
      delete d.tracks[id];
      if (d.gone.some((g) => g.id === id)) return;
      d.gone.unshift({ id, why, found: Date.now(), ...t });
      fresh++;
    };
    let asked = 0;
    for (const id of known) {
      if (now.has(id) || asked >= 60) continue;
      asked++;
      try {
        const t = await get(`/tracks/${id}`);
        if (!still()) return 0;
        if (playable(t)) delete d.tracks[id];          // still there: the like was taken off
        else lost(id, "blocked");
      } catch (e) {
        if (!still()) return 0;
        if (e === "http_404") lost(id, "deleted");
        else if (e === "http_403") lost(id, "private");
        else if (e === "network" || e === "http_429") break;
      }
    }
    for (const [id, t] of now) {
      if (playable(t)) d.tracks[id] = info(t);
      else if (d.tracks[id]) lost(id, "blocked");
    }
    const back = new Set([...now.values()].filter(playable).map(tid));
    d.gone = d.gone.filter((g) => !back.has(g.id)).slice(0, 500);
    d.at = Date.now();
    save();
    tell();
    if (fresh) say(fresh === 1 ? `Пропал трек из лайков: ${d.gone[0].title}. Лайки → Пропали` : `Пропали треки из лайков: ${fresh}. Лайки → Пропали`);
    return fresh;
  })().finally(() => { busy = null; }));
}

// ---------------------------------------------------------------- finding it again
const words = (s) => String(s || "").toLowerCase().replace(/[(\[].*?[)\]]/g, " ").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1);

export function rank(gone, found) {
  const want = new Set(words(gone.title)), who = new Set(words(gone.artist));
  return found
    .filter((t) => t && playable(t) && tid(t) !== gone.id)
    .map((t) => {
      const have = new Set(words(`${t.title} ${t.user?.username || ""}`));
      const hit = [...want].filter((w) => have.has(w)).length / (want.size || 1);
      const off = Math.abs((t.duration || 0) - gone.duration) / 1000;
      const score = hit * 3 + (off < 3 ? 2 : off < 15 ? 1 : 0) + ([...who].some((w) => have.has(w)) ? 1 : 0);
      return { t, hit, score };
    })
    .filter((x) => x.hit >= 0.5)
    .sort((a, b) => b.score - a.score || (b.t.playback_count || 0) - (a.t.playback_count || 0))
    .slice(0, 6).map((x) => x.t);
}

async function search(g) {
  const ask = async (q) => (await page("/search/tracks", { q, limit: "30" })).items.map(trackOf);
  const title = words(g.title).join(" ") || g.title;
  let found = rank(g, await ask(`${words(g.artist).join(" ")} ${title}`.trim()));
  if (found.length < 3) {
    const more = rank(g, await ask(title));
    found = [...found, ...more.filter((t) => !found.some((x) => tid(x) === tid(t)))].slice(0, 6);
  }
  return found;
}

const WHY = { deleted: "удалён", private: "закрыт автором", blocked: "больше не играет" };
const day = new Intl.DateTimeFormat("ru", { day: "numeric", month: "long" });

/** Draws the "gone" tab into `body`. `rows(tracks)` makes ordinary track rows. */
export function render(body, userId, rows, alive) {
  const draw = () => {
    if (!alive() || data?.user !== userId) return;
    body.innerHTML = `<div class="gone-bar"><p>${data.gone.length
      ? "Эти треки были у вас в лайках, но на SoundCloud их больше не послушать."
      : "Пока всё на месте. SoundClaude запоминает ваши лайки, и если трек удалят или закроют, он появится здесь."}</p>
      <button class="btn btn-ghost" type="button" data-rescan>Проверить сейчас</button></div>
      <ul class="gone">${data.gone.map((g) => `<li data-gone="${esc(g.id)}">
        <div class="gone-row">${g.art ? `<img loading="lazy" src="${esc(g.art)}" alt="">` : "<i></i>"}
          <span><b>${esc(g.title)}</b><small>${esc(g.artist)}${g.artist ? ", " : ""}${WHY[g.why] || WHY.deleted}, замечено ${day.format(g.found)}</small></span>
          <button class="btn btn-ink" type="button" data-find>Найти перезалив</button>
          <button class="btn btn-ghost" type="button" data-hide>Убрать</button></div>
        <div class="gone-found"></div></li>`).join("")}</ul>`;
  };
  body.onclick = async (e) => {
    const li = e.target.closest("[data-gone]"), g = li && data?.user === userId && data.gone.find((x) => x.id === li.dataset.gone);
    if (e.target.closest("[data-rescan]")) {
      const b = e.target.closest("[data-rescan]");
      b.disabled = true; b.textContent = "Проверяю…";
      try { if (!(await scan(userId, true))) say("Новых пропаж нет"); } catch { say("Не получилось проверить. Попробуйте позже"); }
      draw();
    } else if (g && e.target.closest("[data-hide]")) {
      data.gone = data.gone.filter((x) => x !== g);
      save(); tell(); draw();
    } else if (g && e.target.closest("[data-find]")) {
      const slot = li.querySelector(".gone-found");
      slot.innerHTML = '<p class="gone-note">Ищу…</p>';
      try {
        const found = await search(g);
        slot.innerHTML = found.length ? `<ul class="tracks">${rows(found)}</ul>` : '<p class="gone-note">Перезалива не нашлось. Можно проверить ещё раз позже.</p>';
      } catch { slot.innerHTML = '<p class="gone-note">Поиск не ответил. Попробуйте ещё раз.</p>'; }
    }
  };
  load(userId).then(draw);
}

export function init(toast) { say = toast; }
