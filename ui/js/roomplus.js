// On top of a listening room: the shared queue with votes and a skip vote,
// and reactions that stay on the wave at the second they were left.

import { art, esc, get, tid } from "./api.js";

const $ = (s, r = document) => r.querySelector(s);

const KINDS = [
  ["Огонь", '<path d="M12 21c-4 0-6.5-2.6-6.5-6 0-4.3 4-6 4.6-11 2.7 1.6 4 3.8 4.1 6.2.9-.5 1.5-1.4 1.8-2.4 1.6 1.8 2.5 4.3 2.5 7 0 3.6-2.5 6.200-6.500 6.200z"/>'],
  ["Люблю", '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.600-7 10-7 10Z"/>'],
  ["Разрыв", '<path d="M13.500 2.500 5 13.500h6l-.500 8L19 10.500h-6z"/>'],
  ["Смешно", '<circle cx="12" cy="12" r="9"/><path d="M7.500 13.500c.8 2.400 2.500 3.600 4.500 3.600s3.700-1.200 4.500-3.600z"/><path d="M9 9h.01M15 9h.01"/>'],
  ["Грустно", '<circle cx="12" cy="12" r="9"/><path d="M8 16.500c1-1.700 2.400-2.500 4-2.500s3 .8 4 2.500"/><path d="M9 9h.01M15 9h.01"/>'],
];
const icon = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${KINDS[k][1]}</svg>`;

let player, say, send, me, changed;
let on = false;                 // the server knows queues and reactions
let q = [], skip = { n: 0, need: 1, mine: false };
let marks = [];                 // reactions of the room: { id, user, kind, at }
let bar = null, lastTime = 0;
let roomTrack = "";             // what the server says plays now, even if it does not play here
const tracks = new Map();       // id -> track from SoundCloud, or null
const people = new Map();       // id -> Promise of { name, avatar }

export const queued = () => (on ? q.length : 0);
export const ready = () => on;
export const playing = (id) => { roomTrack = /^\d{1,20}$/.test(String(id ?? "")) ? String(id) : ""; };
// the skip vote is about the room's track: ours may be an older one that the new one could not replace
const skipId = () => roomTrack || (player.current ? tid(player.current) : "");

export function reset() {
  on = false; q = []; marks = []; skip = { n: 0, need: 1, mine: false }; roomTrack = "";
  bar?.remove(); bar = null;
  drawMarks();
}

/** A message from the server; true if it was one of ours. */
export function message(m) {
  if (m.t === "hello" && m.v >= 2) { on = true; mountBar(); changed(); }
  else if (m.t === "room" && Array.isArray(m.q)) {
    q = m.q.filter((x) => /^\d{1,20}$/.test(String(x.id)));
    skip = m.skip || skip;
    learn(q.map((x) => String(x.id)));
    changed();
  } else if (m.t === "reacts" && Array.isArray(m.list)) {
    marks = m.list.filter(valid);
    drawMarks();
  } else if (m.t === "react" && valid(m)) {
    marks = [...marks, m].slice(-200);
    drawMarks();
    // one that is still ahead pops when playback walks over it (see init), not twice
    if (player.current && tid(player.current) === String(m.id) && m.at <= lastTime && lastTime - m.at < 4) pop(m);
  } else if (m.t === "next") {
    if (player.current && (tid(player.current) === String(m.id) || String(m.id) === roomTrack)) {
      const was = player.follow;
      player.follow = false;
      player.next();
      player.follow = was;
    }
  } else return false;
  return true;
}

const valid = (m) => /^\d{1,20}$/.test(String(m.id)) && /^\d{1,20}$/.test(String(m.user)) && KINDS[m.kind] && isFinite(m.at);

async function learn(ids) {
  const want = ids.filter((id) => !tracks.has(id));
  if (!want.length) return;
  want.forEach((id) => tracks.set(id, null));
  try {
    const found = await get("/tracks", { ids: want.join(",") });
    for (const t of found || []) if (t?.title && t.sharing !== "private") tracks.set(tid(t), t);
  } catch { want.forEach((id) => tracks.delete(id)); }
  changed();
}

export function add(t) {
  if (t.sharing === "private") return say("Приватный трек в общую очередь не добавить");
  if (q.some((x) => String(x.id) === tid(t))) return say("Этот трек уже в очереди комнаты");
  if (q.length >= 50) return say("В очереди комнаты уже 50 треков");
  tracks.set(tid(t), t);
  send({ t: "q-add", id: tid(t) });
  say("Добавлено в очередь комнаты");
}

/** The part of the room dialog. */
export function html() {
  if (!on) return "";
  const rows = q.map((x) => ({ ...x, track: tracks.get(String(x.id)) }));
  // the order they will play in: most votes first, then who came first
  rows.sort((a, b) => b.n - a.n || a.k - b.k);
  const t = skipId();
  return `<div class="tg-queue">
    <div class="tg-head"><b>Дальше в комнате</b>${t ? `<button class="chip" type="button" data-skip aria-pressed="${skip.mine}">Пропустить трек${skip.need > 1 ? ` · ${skip.n} из ${skip.need}` : ""}</button>` : ""}</div>
    ${rows.length ? `<ul>${rows.map((x) => `<li>
      ${x.track && art(x.track, "t67x67") ? `<img src="${esc(art(x.track, "t67x67"))}" alt="">` : "<i></i>"}
      <span><b>${esc(x.track?.title || "Загружаю…")}</b><small>${esc(x.track?.user?.username || "")}</small></span>
      <button class="chip" type="button" data-vote="${+x.k}" aria-pressed="${!!x.mine}" title="${x.mine ? "Убрать голос" : "Хочу это следующим"}"><svg viewBox="0 0 24 24"><path d="m6 14 6-6 6 6"/></svg>${+x.n}</button>
      <button class="icon-btn" type="button" data-drop="${+x.k}" aria-label="Убрать из очереди"><svg viewBox="0 0 24 24"><path d="m7 7 10 10M17 7 7 17"/></svg></button>
    </li>`).join("")}</ul>`
    : `<p class="tg-note">Пусто. Откройте меню у любого трека (три точки или правая кнопка) и нажмите «В очередь комнаты».</p>`}
  </div>`;
}

/** A click inside the room dialog; true if it was ours. */
export function click(e) {
  const v = e.target.closest("[data-vote]"), d = e.target.closest("[data-drop]");
  if (v) send({ t: "q-vote", k: +v.dataset.vote });
  else if (d) send({ t: "q-drop", k: +d.dataset.drop });
  else if (e.target.closest("[data-skip]") && skipId()) send({ t: "skip", id: skipId() });
  else return false;
  return true;
}

// ---------------------------------------------------------------- reactions
function mountBar() {
  if (bar) return;
  bar = document.createElement("div");
  bar.className = "tg-react";
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "Реакция на этот момент");
  bar.innerHTML = KINDS.map(([name], k) => `<button type="button" data-react="${k}" title="${name}" aria-label="${name}">${icon(k)}</button>`).join("");
  bar.addEventListener("click", (e) => {
    const b = e.target.closest("[data-react]"), t = player.current;
    if (!b || !t || t.sharing === "private" || !me()) return;
    send({ t: "react", id: tid(t), user: String(me().id), kind: +b.dataset.react, at: player.time });
  });
  document.querySelector("#app").append(bar);
}

function person(id) {
  if (!people.has(id)) people.set(id, get(`/users/${id}`).then(
    (u) => ({ name: u.username || "", avatar: /^https:\/\/[\w.-]+\.sndcdn\.com\//.test(u.avatar_url || "") ? u.avatar_url.replace("-large", "-t67x67") : "" }),
    () => { people.delete(id); return { name: "", avatar: "" }; }));
  return people.get(id);
}

function layers() {
  return [$(".dock-wave"), $(".stage-wave-box")].filter(Boolean).map((host) => {
    let l = host.querySelector(":scope > .tg-marks");
    if (!l) { l = document.createElement("div"); l.className = "tg-marks"; host.append(l); }
    return l;
  });
}

function drawMarks() {
  const t = player?.current, d = player?.duration;
  const mine = t && d ? marks.filter((m) => String(m.id) === tid(t)) : [];
  for (const l of layers()) {
    l.replaceChildren(...mine.map((m) => {
      const el = document.createElement("span");
      el.className = "tg-mark";
      el.style.left = Math.min(100, (m.at / d) * 100) + "%";
      el.innerHTML = icon(m.kind);
      person(String(m.user)).then((p) => {
        el.title = p.name ? `${p.name}: ${KINDS[m.kind][0].toLowerCase()}` : KINDS[m.kind][0];
        if (p.avatar) el.style.backgroundImage = `url("${p.avatar}")`;
      });
      return el;
    }));
  }
}

function pop(m) {
  if (document.body.classList.contains("calm") || document.hidden) return;
  const stage = $("#stage"), host = stage && !stage.hidden ? $(".stage-wave-box") : $(".dock-wave");
  if (!host || host.querySelectorAll(".tg-pop").length > 12) return;
  const el = document.createElement("span");
  el.className = "tg-pop";
  el.style.left = Math.min(98, Math.max(2, (m.at / (player.duration || 1)) * 100)) + "%";
  el.innerHTML = `<i></i>${icon(m.kind)}`;
  person(String(m.user)).then((p) => { if (p.avatar) el.firstChild.style.backgroundImage = `url("${p.avatar}")`; });
  host.append(el);
  el.animate([
    { opacity: 0, transform: "translate(-50%, 6px) scale(.6)" },
    { opacity: 1, transform: "translate(-50%, -6px) scale(1)", offset: 0.18 },
    { opacity: 1, transform: "translate(-50%, -14px) scale(1)", offset: 0.78 },
    { opacity: 0, transform: "translate(-50%, -20px) scale(.9)" },
  ], { duration: 2200, easing: "ease-out" }).finished.finally(() => el.remove());
}

export function init(p, toast, sender, user, onChange) {
  player = p; say = toast; send = sender; me = user; changed = onChange;
  player.addEventListener("track", () => { lastTime = 0; drawMarks(); changed(); });
  let known = 0;
  player.addEventListener("time", () => {
    if (!on || !marks.length || !player.current) { lastTime = player.time; return; }
    const d = Math.round(player.duration);
    if (d !== known) { known = d; drawMarks(); }
    const now = player.time, id = tid(player.current);
    // only what playback has just walked over; a seek walks over nothing
    if (player.playing && now > lastTime && now - lastTime < 1.5) {
      for (const m of marks) if (String(m.id) === id && m.at > lastTime && m.at <= now) pop(m);
    }
    lastTime = now;
  });
}
