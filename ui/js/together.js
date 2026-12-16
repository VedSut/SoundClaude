// Listening together: people in one room hear the same track at the same second.
// Only "which track, playing or not, what second" goes through the server (see
// cloudflare/worker.js); everybody streams the music from SoundCloud themselves.

import { esc, tid } from "./api.js";
import { slim } from "./resume.js";

// The server's address lives in the repository, so it can change without a new release.
const CONFIG = "https://raw.githubusercontent.com/VedSut/SoundClaude/main/together.json";
const ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

let player, say, dialog = null;
let ws = null, code = "", peers = 0, host = false, offset = 0, pingTimer = 0;
let applying = false, incoming = null, sendTimer = 0;

async function server() {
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

function clean(t) {
  if (!t || !/^\d+$/.test(String(t.id)) || typeof t.title !== "string") return null;
  const s = slim(t);
  const img = (u) => (typeof u === "string" && /^https:\/\/[a-z0-9.-]+\.sndcdn\.com\//.test(u) ? u : null);
  s.artwork_url = img(s.artwork_url);
  s.waveform_url = img(s.waveform_url);
  s.permalink_url = typeof s.permalink_url === "string" && s.permalink_url.startsWith("https://soundcloud.com/") ? s.permalink_url : null;
  if (s.user) s.user = { id: /^\d+$/.test(String(s.user.id)) ? s.user.id : null, username: String(s.user.username || ""), avatar_url: img(s.user.avatar_url) };
  return s;
}

function share() {
  clearTimeout(sendTimer);
  sendTimer = setTimeout(() => {
    const t = player.current;
    if (!ws || ws.readyState !== 1 || applying || !t || t.sharing === "private") return;
    const s = slim(t);
    if (String(s.artwork_url || "").startsWith("data:")) s.artwork_url = null;
    ws.send(JSON.stringify({ t: "state", track: s, playing: player.playing || player.loading, pos: Math.round(player.time * 100) / 100 }));
  }, 150);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const where = (m) => m.pos + (m.playing ? Math.max(0, (Date.now() + offset - m.at) / 1000) : 0);

async function apply() {
  if (applying) return;
  applying = true;
  clearTimeout(sendTimer);
  try {
    while (incoming && ws) {
      const m = incoming;
      incoming = null;
      const track = clean(m.track);
      if (!track || !isFinite(m.pos) || !isFinite(m.at)) continue;
      if (!player.current || tid(player.current) !== tid(track)) {
        player.playList([track], 0);
        for (let i = 0; i < 60 && ws && !incoming && (player.loading || !player.attached); i++) await wait(250);
        if (incoming) continue;
        if (!player.attached) { say("Этот трек у вас не включается"); continue; }
      }
      const at = where(m);
      if (Math.abs(player.time - at) > 0.8) player.setTime(at);
      if (m.playing && !player.playing) {
        if (player.attached) player.play().catch(() => {}); else player.toggle();
      } else if (!m.playing && player.playing) player.pause();
    }
    // our own player events from all this must not go back out as news
    await wait(700);
  } finally {
    applying = false;
    if (incoming && ws) apply();
  }
}

function leave(message) {
  const was = ws;
  ws = null; code = ""; peers = 0; incoming = null;
  clearInterval(pingTimer);
  player.follow = false;
  was?.close();
  if (message) say(message);
  sync();
}

async function connect(room, asHost) {
  let base;
  try { base = await server(); } catch (e) { return show(WHY[e] || WHY.failed); }
  leave();
  show("Подключаюсь…");
  const sock = new WebSocket(`${base}/room/${room}`);
  ws = sock; code = room; host = asHost;
  player.follow = !asHost;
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
    if (m.t === "pong") offset = m.now - (m.c + Date.now()) / 2;
    else if (m.t === "peers") {
      if (peers && m.n > peers) say("К вам присоединились");
      peers = m.n;
      player.follow = !host && peers > 1;
      sync();
    } else if (m.t === "state") { incoming = m; apply(); }
  };
  sock.onclose = () => { if (ws === sock) leave(peers ? "Связь с комнатой пропала" : WHY.failed); };
}

function sync() {
  document.querySelectorAll(".together-btn").forEach((b) => b.setAttribute("aria-pressed", !!ws));
  show();
}

function show(message = "") {
  if (!dialog) return;
  const box = dialog.querySelector(".tg-body");
  if (ws && ws.readyState === 1) {
    box.innerHTML = `<p>Код комнаты. Отправьте его другу:</p>
      <button class="tg-code" type="button" data-copy title="Скопировать">${esc(code)}</button>
      <p class="tg-note" role="status">${peers > 1 ? `Слушают: ${peers}` : "Пока вы здесь одни"}</p>
      <p class="tg-note">Включайте, ставьте на паузу и перематывайте как обычно, у остальных будет то же самое.</p>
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
      const r = crypto.getRandomValues(new Uint8Array(8));
      connect([...r].map((v) => ABC[v % ABC.length]).join(""), true);
    } else if (e.target.closest("[data-join]")) {
      const v = d.querySelector(".tg-join input").value.trim().toUpperCase();
      if (/^[A-Z2-9]{8}$/.test(v)) connect(v, false); else show("В коде восемь букв и цифр.");
    } else if (e.target.closest("[data-leave]")) leave("Вы вышли из комнаты");
    else if (e.target.closest("[data-copy]")) navigator.clipboard.writeText(code).then(() => say("Код скопирован"), () => {});
  });
  document.querySelector("#app").append(d);
  show();
  d.showModal();
}

export function init(p, toast) {
  player = p; say = toast;
  let playing = false;
  player.addEventListener("track", (e) => {
    if (!e.detail) { if (ws) leave(); return; }
    if (ws && !applying) share();
  });
  player.addEventListener("seek", () => { if (ws && !applying) share(); });
  player.addEventListener("state", () => {
    if (player.loading || player.startAt != null) return;
    if (player.playing === playing) return;
    playing = player.playing;
    if (ws && !applying && !player.audio.ended) share();
  });
}
