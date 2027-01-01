// Listening together: people in one room hear the same track at the same second.
// Only "which track, playing or not, what second" goes through the server (see
// cloudflare/worker.js); everybody streams the music from SoundCloud themselves.

import { esc, get, tid, playable } from "./api.js";
import { slim } from "./resume.js";
import * as plus from "./roomplus.js";
import { keyOf, open as unseal, unb64 } from "./seal.js";

// The server's address lives in the repository, so it can change without a new release.
const CONFIG = "https://raw.githubusercontent.com/VedSut/SoundClaude/main/together.json";
/** A radio speaks at least once a minute; silence longer than this means nobody is there. */
export const STALE = 150e3;
const ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

let player, say, dialog = null;
let ws = null, code = "", peers = 0, host = false, offset = 0, syncedClock = false, clockWaiters = [], pingTimer = 0;
let applying = false, incoming = null, sendTimer = 0, knownPlaying = false;
// a friend's radio (radio.js) is a room where only the friend leads: { room, key, name, n }
let radio = null;
let held = false, dumb = "";   // paused here on purpose; the radio's track that does not play here

let last = null;           // the room's latest state, to catch up after the sleep timer

const send = (m) => { if (!radio && ws?.readyState === 1) ws.send(JSON.stringify(m)); };
// while the room has a queue, the server says what comes next, for the host too
const follow = () => { player.follow = !!ws && (!!radio || (!host && peers > 1) || plus.queued() > 0); };

export const tuned = () => (ws && radio ? radio.room : "");
export const inRoom = () => !!ws && plus.ready();
export const addToRoom = (t) => plus.add(t);

export async function server() {
  let url = localStorage.getItem("sc.togetherServer") || "";
  if (!url) {
    try { url = (await (await fetch(CONFIG, { cache: "no-store" })).json()).url || ""; }
    catch { throw "offline"; }
  }
  if (!url) throw "not_deployed";
  url = url.replace(/\/+$/, "").replace(/^https:/, "wss:");
  if (!/^wss:\/\//.test(url) && !/^ws:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url)) throw "not_deployed";
  return url;
}

const WHY = {
  offline: "Нет интернета.",
  not_deployed: "Сервер для совместного прослушивания ещё не включён.",
  failed: "Не получилось подключиться к комнате. Проверьте интернет и код.",
};

/** The track another person named. Only its id is taken from them: the title,
    the author and the rest come from SoundCloud, so nobody in the room can put
    their own text into our player, Discord status or scrobbles. */
async function fetchTrack(sent) {
  const id = String(sent?.id ?? "");
  if (!/^\d{1,20}$/.test(id)) return null;
  if (player.current && tid(player.current) === id) return player.current;
  const t = await get(`/tracks/${id}`).catch(() => null);
  return t && String(t.id) === id && t.title && t.sharing !== "private" ? slim(t) : null;
}

function share() {
  clearTimeout(sendTimer);
  sendTimer = setTimeout(() => {
    const t = player.current;
    if (!ws || radio || ws.readyState !== 1 || applying || !t || t.sharing === "private") return;
    const s = slim(t);
    if (String(s.artwork_url || "").startsWith("data:")) s.artwork_url = null;
    ws.send(JSON.stringify({ t: "state", track: s, playing: player.playing || player.loading, pos: Math.round(player.time * 100) / 100 }));
  }, 150);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const waitForClock = () => syncedClock ? Promise.resolve() : new Promise((res) => {
  clockWaiters.push(res);
  setTimeout(res, 1500);
});
const where = (m) => {
  if (!m.playing || !syncedClock) return Math.max(0, m.pos || 0);
  return Math.max(0, (m.pos || 0) + Math.max(0, (Date.now() + offset - m.at) / 1000));
};

async function apply() {
  if (applying) return;
  applying = true;
  clearTimeout(sendTimer);
  try {
    await waitForClock();
    while (incoming && ws) {
      const m = incoming;
      incoming = null;
      if (!isFinite(m.pos) || !isFinite(m.at)) continue;
      const track = await fetchTrack(m.track);
      if (incoming || !ws) continue;
      if (player.asleep || held) continue;  // the sleep timer stopped us: the room plays on without us

      if (!track || !playable(track)) { player.pause(); cant(m); continue; }
      const dur = (track.duration || 0) / 1000;
      let at = where(m);
      // Stale room state past the track's end must not seek to duration - 0.25s and die at once.
      const staleEnded = dur > 0 && at >= dur - 0.5;
      if (staleEnded) at = 0;
      const shouldPlay = !!m.playing && !staleEnded;

      const sameTrack = player.current && tid(player.current) === tid(track);
      if (!sameTrack) {
        player.source = [track];
        player.queue = [track];
        player.original = null;
        if (!shouldPlay) {
          player.park(0, at);
          continue;
        }
        await player.playIndex(0, { at });
        if (incoming || !ws || player.asleep) continue;
        if (!player.attached) { cant(m); continue; }
      } else {
        if (Math.abs(player.time - at) > 0.8) player.setTime(at);
        if (shouldPlay && !player.playing) {
          if (player.attached) await player.play().catch(() => {}); else player.toggle();
        } else if (!shouldPlay && player.playing) {
          player.pause();
        }
      }
    }
    // our own player events from all this must not go back out as news
    await wait(700);
  } finally {
    knownPlaying = player.playing;
    applying = false;
    if (incoming && ws) apply();
  }
}

/** The room's track does not play here: the server moves on once nobody can play it. */
function cant(m) {
  if (radio) { if (dumb === m.track.id) return; dumb = m.track.id; }      // the radio repeats itself every minute
  say("Этот трек у вас не включается");
  if (/^\d{1,20}$/.test(String(m.track?.id ?? ""))) send({ t: "cant", id: String(m.track.id) });
}

function leave(message) {
  const was = ws;
  ws = null; code = ""; peers = 0; incoming = null; last = null; syncedClock = false;
  while (clockWaiters.length) clockWaiters.pop()();
  radio = null; held = false; dumb = "";

  clearInterval(pingTimer);
  plus.reset();
  player.follow = false;
  was?.close();
  if (message) say(message);
  sync();
}

/** A friend's radio: { room, key, name }. */
export async function tune(friend) {
  const key = await keyOf(unb64(friend.key));
  return connect(friend.room, false, { ...friend, key, n: 0 });
}
export const untune = () => { if (radio) leave("Радио выключено"); };

/** What the friend's app sealed, as an ordinary room state. */
async function fromRadio(m, sock) {
  let p;
  try { p = await unseal(radio.key, "radio", m.track.p); } catch { return; }
  if (ws !== sock || !radio || !p.id || !(p.n > radio.n)) return;
  radio.n = p.n;
  if (Date.now() + offset - m.at > STALE) return;      // left over from before the friend went away
  last = incoming = { track: { id: String(p.id) }, playing: !!p.playing, pos: +p.pos, at: m.at };
  apply();
}

async function connect(room, asHost, friend = null) {
  let base;
  try { base = await server(); } catch (e) { if (friend) say(WHY[e] || WHY.failed); return show(WHY[e] || WHY.failed); }
  leave();
  show("Подключаюсь…");
  const sock = new WebSocket(`${base}/room/${room}`);
  ws = sock; code = room; host = asHost; radio = friend;
  follow();
  const ping = () => sock.readyState === 1 && sock.send(JSON.stringify({ t: "ping", c: Date.now() }));
  sock.onopen = () => {
    ping();
    pingTimer = setInterval(ping, 25e3);
    if (asHost) share();
    sync();
  };
  sock.onmessage = (e) => {
    if (ws !== sock) return;
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    if (m.t === "pong") {
      offset = m.now - (m.c + Date.now()) / 2;
      syncedClock = true;
      while (clockWaiters.length) clockWaiters.pop()();
    }
    else if (radio) {
      if (m.t === "state") fromRadio(m, sock);
      else if (m.t === "peers") { if (m.n < 2 && peers !== m.n) say(`${radio.name}: сейчас не в сети`); peers = m.n; sync(); }
    } else if (m.t === "peers") {
      if (peers && m.n > peers) say("К вам присоединились");
      peers = m.n;
      follow();
      sync();
    } else if (m.t === "state") {
      last = incoming = m;
      plus.playing(m.track?.id);
      apply();
    }
    else if (plus.message(m)) follow();
  };
  sock.onclose = () => { if (ws === sock) leave(peers ? "Связь с комнатой пропала" : WHY.failed); };
}

function sync() {
  document.querySelectorAll(".together-btn").forEach((b) => {
    b.setAttribute("aria-pressed", !!ws);
    const n = ws && !radio ? peers : 0, badge = b.querySelector(".tg-count");
    badge.hidden = !n;
    badge.textContent = n || "";
    b.title = n ? `Слушать вместе. Участников: ${n}` : "Слушать вместе";
    b.setAttribute("aria-label", b.title);
  });
  dispatchEvent(new Event("together-change"));
  show();
}

function show(message = "") {
  if (!dialog) return;
  const box = dialog.querySelector(".tg-body");
  if (tuned()) {
    box.innerHTML = `<p>Сейчас играет радио друга: ${esc(radio.name)}. Чтобы создать комнату, сначала выключите его.</p>
      <div class="ask-actions"><button class="btn btn-ghost" type="button" data-untune>Выключить радио</button><button class="btn btn-signal" value="">Готово</button></div>`;
  } else if (ws && ws.readyState === 1) {
    box.innerHTML = `<p>Код комнаты. Отправьте его другу:</p>
      <button class="tg-code" type="button" data-copy title="Скопировать">${esc(code)}</button>
      <p class="tg-note" role="status">${peers > 1 ? `Слушают: ${peers}` : "Пока вы здесь одни"}</p>
      <p class="tg-note">Включайте, ставьте на паузу и перематывайте как обычно, у остальных будет то же самое.</p>
      ${plus.html()}
      <div class="ask-actions"><button class="btn btn-ghost" type="button" data-leave>Выйти из комнаты</button><button class="btn btn-signal" value="">Готово</button></div>`;
  } else {
    box.innerHTML = `<p>Вы с другом слышите один и тот же трек на одной секунде. У друга тоже должен быть SoundClaude.</p>
      <button class="btn btn-signal tg-create" type="button" data-create>Создать комнату</button>
      <div class="tg-join"><input type="text" maxlength="8" placeholder="Код от друга" aria-label="Код комнаты" autocomplete="off" spellcheck="false"><button class="btn btn-ink" type="button" data-join>Войти</button></div>
      <p class="tg-note" role="status">${esc(message)}</p>
      <div class="ask-actions"><button class="btn btn-ghost" value="">Закрыть</button></div>`;
  }
}

export function open() {
  if (dialog) return;
  const d = dialog = document.createElement("dialog");
  d.className = "ask together";
  d.innerHTML = `<form method="dialog"><h3>Слушать вместе</h3><div class="tg-body"></div></form>`;
  d.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter" && e.target.matches(".tg-join input")) { e.preventDefault(); d.querySelector("[data-join]").click(); }
  });
  d.addEventListener("close", () => { d.remove(); dialog = null; });
  d.addEventListener("click", (e) => {
    if (e.target.closest("[data-create]")) {
      player.engine.wake();
      const r = crypto.getRandomValues(new Uint8Array(8));
      connect([...r].map((v) => ABC[v % ABC.length]).join(""), true);
    } else if (e.target.closest("[data-join]")) {
      player.engine.wake();
      const v = d.querySelector(".tg-join input").value.trim().toUpperCase();
      if (/^[A-Z2-9]{8}$/.test(v)) connect(v, false); else show("В коде восемь букв и цифр.");
    } else if (plus.click(e)) e.preventDefault();
    else if (e.target.closest("[data-untune]")) untune();
    else if (e.target.closest("[data-leave]")) leave("Вы вышли из комнаты");
    else if (e.target.closest("[data-copy]")) navigator.clipboard.writeText(code).then(() => say("Код скопирован"), () => {});
  });
  document.querySelector("#app").append(d);
  show();
  d.showModal();
}

export function init(p, toast, user) {
  player = p; say = toast;
  plus.init(p, toast, send, user, () => { if (ws?.readyState === 1) show(); });
  player.addEventListener("finished", () => {
    if (ws && plus.queued() && player.current) send({ t: "ended", id: tid(player.current) });
  });
  knownPlaying = player.playing;
  let slept = false;
  player.addEventListener("slept", () => { if (ws) slept = true; });
  player.addEventListener("track", (e) => {
    if (!e.detail) { if (ws) leave(); return; }
    if (radio && !applying) return untune();         // another track was picked here
    if (ws && !applying && !player.asleep) share();
  });
  player.addEventListener("seek", () => { if (ws && !applying && !player.asleep) share(); });
  player.addEventListener("state", () => {
    if (player.loading || player.startAt != null) return;
    if (player.playing === knownPlaying) return;
    knownPlaying = player.playing;
    if (player.asleep) return;
    if (knownPlaying && slept && ws && last) {
      // woken up after the sleep timer: back to what the room plays now
      slept = false;
      incoming = last;
      apply();
      return;
    }
    slept = false;
    if (radio) {
      if (applying || player.audio.ended) return;
      if (held && playing && last) { incoming = last; held = false; apply(); } else held = !playing;
      return;
    }
    if (ws && !applying && !player.audio.ended) share();
  });
}
