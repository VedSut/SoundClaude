// "Совпадение вкусов": the user's likes against another account's. Likes are
// public on SoundCloud, so a link to the profile is all it takes.

import { invoke, get, page, trackOf, tid, playable, esc, explain, plural } from "./api.js";
import { svg } from "./phone.js";
import * as lists from "./playlists.js";

const MAX_PAGES = 5, MIX = 40, FEW = 20;

// ---------------------------------------------------------------- the maths
const count = (list, key) => {
  const m = new Map();
  for (const t of list) { const k = key(t); if (k) m.set(k, (m.get(k) || 0) + 1); }
  return m;
};
function cosine(a, b) {
  let dot = 0, x = 0, y = 0;
  for (const [k, v] of a) { x += v * v; dot += v * (b.get(k) || 0); }
  for (const v of b.values()) y += v * v;
  return x && y ? dot / Math.sqrt(x * y) : 0;
}
const artist = (t) => t.user?.id, genre = (t) => t.genre?.trim().toLowerCase();

/** 0..100: the same tracks weigh most, then artists, then genres. */
export function compare(a, b) {
  const has = new Set(b.map(tid));
  const tracks = a.filter((t) => has.has(tid(t)));
  const mine = count(a, artist), theirs = count(b, artist);
  const users = new Map([...a, ...b].map((t) => [artist(t), t.user]));
  const less = (k) => Math.min(mine.get(k), theirs.get(k)), sum = (k) => mine.get(k) + theirs.get(k);
  const artists = [...mine.keys()].filter((k) => theirs.has(k)).sort((x, y) => less(y) - less(x) || sum(y) - sum(x))
    .map((k) => ({ user: users.get(k), mine: mine.get(k), theirs: theirs.get(k) }));
  const same = a.length && b.length ? Math.sqrt(tracks.length / Math.min(a.length, b.length)) : 0;
  const far = (1 - same) * (1 - cosine(mine, theirs)) * (1 - 0.5 * cosine(count(a, genre), count(b, genre)));
  return { percent: Math.round(100 * (1 - far)), tracks, artists };
}

/** One playlist for two: what both like, then in turn what only one of them
    has, artists they share first. */
export function blend(a, b, found, size = MIX) {
  const out = new Map(found.tracks.slice(0, size / 2).map((t) => [tid(t), t]));
  const both = new Set(found.tracks.map(tid)), close = new Set(found.artists.map((x) => x.user.id));
  const own = (l) => {
    const r = l.filter((t) => !both.has(tid(t)));
    return [...r.filter((t) => close.has(artist(t))), ...r.filter((t) => !close.has(artist(t)))];
  };
  const x = own(a), y = own(b);
  for (let i = 0; out.size < size && i < Math.max(x.length, y.length); i++) {
    for (const t of [x[i], y[i]]) if (t && out.size < size) out.set(tid(t), t);
  }
  return [...out.values()];
}

// ---------------------------------------------------------------- the page
async function likes(id, alive) {
  const out = new Map();
  let p = await page(`/users/${id}/track_likes`, { linked_partitioning: "1", limit: "200" });
  for (let n = 1; ; n++) {
    for (const x of p.items) { const t = trackOf(x); if (t) out.set(tid(t), t); }
    if (!p.next || n >= MAX_PAGES || !alive()) return [...out.values()];
    p = await page(p.next);
  }
}

const likesWord = (n) => `${n} ${plural(n, ["лайк", "лайка", "лайков"])}`;
const face = (u, size = "t200x200") => esc((u?.avatar_url || "").replace("-large", "-" + size));
const person = (u) => `<button type="button" data-match="${esc(u.id)}"><img src="${face(u, "t67x67")}" alt=""><b>${esc(u.username)}</b><small>${u.likes_count != null ? likesWord(u.likes_count) : ""}</small></button>`;

/** Asks whom to compare with. */
export function ask(box, me, alive, say) {
  box.innerHTML = `<div class="match-ask">
    <div><p>Вставьте ссылку на профиль друга или начните вводить имя. Лайки на SoundCloud открыты всем, поэтому другу ничего включать не нужно.</p>
      <input class="field" type="text" placeholder="soundcloud.com/имя или просто имя" aria-label="Ссылка на профиль или имя" autocomplete="off" spellcheck="false">
      <div class="dlg-list match-found" aria-live="polite"></div></div>
    <div class="match-mine"><div class="match-qr"></div><p>Ваш профиль. Друг наведёт камеру телефона, получит ссылку и сможет сравнить со своей стороны.</p>
      <button class="btn btn-ghost" type="button" data-copy>Скопировать мою ссылку</button></div></div>`;
  const input = box.querySelector("input"), found = box.querySelector(".match-found"), link = me.permalink_url;
  if (link) {
    invoke("qr", { text: link }).then((c) => { if (alive()) box.querySelector(".match-qr").innerHTML = svg(c).replace("QR-код для телефона", "QR-код вашего профиля"); }).catch(() => {});
  } else box.querySelector(".match-mine").hidden = true;
  box.querySelector("[data-copy]").addEventListener("click", () => navigator.clipboard.writeText(link)
    .then(() => say("Ссылка скопирована"), () => say("Не удалось скопировать ссылку")));
  found.addEventListener("click", (e) => { const b = e.target.closest("[data-match]"); if (b) location.hash = `#/match/${b.dataset.match}`; });
  let timer = 0, run = 0;
  input.addEventListener("input", () => {
    clearTimeout(timer);
    const mine = ++run, q = input.value.trim();
    if (!q) { found.innerHTML = ""; return; }
    timer = setTimeout(async () => {
      let html;
      try {
        if (/soundcloud\.com\//i.test(q)) {
          const u = await invoke("resolve_link", { url: /^https?:/i.test(q) ? q : "https://" + q });
          html = u.kind === "user" ? person(u) : "<p>Это ссылка не на профиль.</p>";
        } else {
          const us = (await page("/search/users", { q, limit: "8" })).items.filter((u) => u?.kind === "user" && u.id !== me.id);
          html = us.length ? us.map(person).join("") : "<p>Никого не нашлось.</p>";
        }
      } catch (e) { html = `<p>${e === "http_404" ? "По этой ссылке никого нет." : esc(explain(e))}</p>`; }
      if (mine === run && alive()) found.innerHTML = html;
    }, 300);
  });
  input.focus();
}

/** `rows(tracks)`: the app's own list markup; `play(tracks)`: plays them. */
export async function show(box, me, id, alive, { rows, play, say }) {
  box.innerHTML = `<p class="match-wait" role="status">Сравниваю лайки…</p>`;
  const [u, a, b] = await Promise.all([get(`/users/${id}`), likes(me.id, alive), likes(id, alive)]);
  if (!alive()) return;
  if (!a.length || !b.length) {
    box.innerHTML = `<div class="match-none"><h2>Сравнивать пока нечего</h2><p>${a.length ? `У ${esc(u.username)} нет открытых лайков.` : "У вас ещё нет лайков."}</p><a class="btn btn-ghost" href="#/match">Выбрать другого</a></div>`;
    return;
  }
  const r = compare(a, b), mix = blend(a, b, r).filter(playable), n = r.tracks.length, k = r.artists.length;
  box.innerHTML = `<div class="match-head"><img src="${face(me)}" alt=""><b class="match-n">${r.percent}%</b><img src="${face(u)}" alt="">
      <div><h2>${esc(me.username)} и ${esc(u.username)}</h2><p>Общих треков: ${n}, общих исполнителей: ${k}. Сравнили ${likesWord(a.length)} и ${likesWord(b.length)}.${Math.min(a.length, b.length) < FEW ? " Лайков пока мало, поэтому процент очень приблизительный." : ""}</p></div></div>
    <div class="head-actions"><button class="btn btn-signal btn-sm" type="button" data-mix="play">Слушать плейлист на двоих</button><button class="btn btn-ghost" type="button" data-mix="save">Сохранить его</button><a class="btn btn-ghost" href="#/match">Другой человек</a></div>
    ${k ? `<h2 class="section-title">Общие исполнители</h2><div class="shelf shelf-row">${r.artists.slice(0, 12).map((x) => `<a class="pl round" href="#/user/${esc(x.user.id)}"><span class="pl-cover"><img class="pl-art" loading="lazy" src="${face(x.user, "t300x300")}" alt=""></span><span class="pl-title">${esc(x.user.username)}</span><span class="pl-sub">лайков: ${x.mine} и ${x.theirs}</span></a>`).join("")}</div>` : ""}
    ${n ? `<h2 class="section-title">Нравится обоим</h2><ul class="tracks">${rows(r.tracks.slice(0, 100))}</ul>` : ""}
    <h2 class="section-title">Плейлист на двоих</h2><ul class="tracks">${rows(mix)}</ul>`;
  box.querySelector("[data-mix=play]").addEventListener("click", () => play(mix));
  box.querySelector("[data-mix=save]").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try { await lists.create(`На двоих с ${u.username}`.slice(0, 100), mix); say("Сохранено в разделе «Плейлисты»"); }
    catch (err) { btn.disabled = false; say(explain(err)); }
  });
}
