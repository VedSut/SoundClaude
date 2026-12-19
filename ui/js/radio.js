// Friends' radio. Whoever turns theirs on gets a code for friends; those who
// have it see what plays here and can listen along in one click. It is a room of
// the listen-together server with sealed messages (seal.js), so the server does
// not learn who listens to what. The phone's side: android/…/features/Radio.kt.
//
//   here → { n, id, playing, pos }    at every change, and once a minute
//
// The code is the whole secret: it is made here and changes with "Новый код".

import { invoke, esc, get, tid, art } from "./api.js";
import { server, tune, untune, tuned, STALE } from "./together.js";
import { svg } from "./phone.js";
import { b64, unb64, keyOf, seal, open as unseal } from "./seal.js";

const CODE = /^SOUNDCLAUDE-RADIO1\.([A-Z2-9]{8})\.([A-Za-z0-9_-]{43})\.(\d{1,20})$/;
const ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const BEAT = 60e3, MOST = 15;      // the server lets one address open 30 lines a minute

/** One line to a room, opened again whenever it breaks. */
class Line {
  constructor(room, heard) { this.room = room; this.heard = heard; this.delay = 5e3; this.open(); }
  async open() {
    let base;
    try { base = await server(); } catch { return this.again(); }
    if (this.over) return;
    const s = this.sock = new WebSocket(`${base}/room/${this.room}`);
    s.onopen = () => {
      this.delay = 5e3; this.at = Date.now();
      s.send(JSON.stringify({ t: "ping", c: Date.now() }));           // once, for the server's clock
      this.ping = setInterval(() => { if (Date.now() - this.at > 125e3) s.close(); else s.send('{"t":"ping"}'); }, 50e3);
    };
    s.onmessage = (e) => {
      this.at = Date.now();
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (!this.over) this.heard(m);
    };
    s.onclose = () => { clearInterval(this.ping); if (!this.over) { this.heard({ t: "peers", n: 0 }); this.again(); } };
  }
  again() { if (this.over) return; this.timer = setTimeout(() => this.open(), this.delay); this.delay = Math.min(this.delay * 2, 300e3); }
  send(m) { if (this.sock?.readyState === 1) this.sock.send(JSON.stringify(m)); }
  close() { this.over = true; clearTimeout(this.timer); clearInterval(this.ping); this.sock?.close(); }
}

let player, on;
let conf = { on: false, room: "", key: "", friends: [] };
let line = null, key = null, peers = 0, sent = 0, pushing = 0;
let redraw = null;                  // the page, while it is open
let loaded;
const ready = new Promise((r) => { loaded = r; });

const save = () => invoke("data_save", { name: "radio", value: conf }).catch(() => {});

// ---------------------------------------------------------------- my radio
function fresh() {
  conf.room = [...crypto.getRandomValues(new Uint8Array(8))].map((v) => ABC[v % ABC.length]).join("");
  conf.key = b64(crypto.getRandomValues(new Uint8Array(32)));
}

async function air() {
  line?.close(); line = null; peers = 0;
  if (!conf.on) return;
  const room = conf.room, k = await keyOf(unb64(conf.key));
  if (!conf.on || conf.room !== room || line) return;
  key = k;
  line = new Line(room, (m) => { if (m.t === "peers") { peers = m.n; push(); redraw?.(); } });
}

function push() {
  if (pushing || !line || peers < 2) return;
  pushing = setTimeout(async () => {
    pushing = 0;
    const to = line;
    if (!to) return;
    // somebody else's radio is not passed on: two friends tuned to each other would go in circles
    const t = on.user() && !tuned() && player.current?.sharing !== "private" ? player.current : null;
    sent = Math.max(sent + 1, Date.now());
    const p = await seal(key, "radio", { n: sent, id: t ? tid(t) : null, playing: !!t && (player.playing || player.loading), pos: Math.round(player.time * 100) / 100 });
    if (line === to) to.send({ t: "state", track: { id: 0, p }, playing: false, pos: 0 });
  }, 250);
}

const myCode = () => `SOUNDCLAUDE-RADIO1.${conf.room}.${conf.key}.${on.user().id}`;
const onLine = () => (peers > 1 ? "Друзья на связи" : "Пока никто не подключён");

// ---------------------------------------------------------------- friends
const known = new Map();
function once(path) {
  if (!known.has(path)) known.set(path, get(path).catch(() => { known.delete(path); return null; }));
  return known.get(path);
}

function add(text) {
  const m = text.trim().match(CODE);
  if (!m) return "Это не код радио. Он начинается с SOUNDCLAUDE-RADIO1.";
  const [, room, k, user] = m;
  if (room === conf.room || user === String(on.user().id)) return "Это ваш собственный код. Отправьте его другу.";
  const rest = conf.friends.filter((f) => f.user !== user);       // a new code of the same friend replaces the old one
  if (rest.length >= MOST) return `Можно добавить до ${MOST} друзей.`;
  conf.friends = [...rest, { room, key: k, user }];
  save();
  return "";
}

/** Who is on the air right now: a line to every friend while the page is open. */
function watch(f, changed) {
  const x = { f, offset: 0, n: 0, now: null }, k = keyOf(unb64(f.key));
  x.line = new Line(f.room, async (m) => {
    if (m.t === "pong" && m.c) x.offset = m.now - (m.c + Date.now()) / 2;
    else if (m.t === "peers" && m.n < 2) { x.now = null; changed(); }
    else if (m.t === "state") {
      let p; try { p = await unseal(await k, "radio", m.track.p); } catch { return; }
      if (!(p.n >= x.n)) return;                // the last one comes again after a broken line
      x.n = p.n;
      const t = /^\d{1,20}$/.test(p.id ?? "") ? await once(`/tracks/${p.id}`) : null;
      if (x.n !== p.n) return;
      x.now = { at: m.at, playing: !!p.playing, track: t?.title && t.sharing !== "private" ? t : null };
      changed();
    }
  });
  x.live = () => (x.now && Date.now() + x.offset - x.now.at < STALE ? x.now : null);
  return x;
}

// ---------------------------------------------------------------- the page
export function show(box, alive, setRow) {
  box.innerHTML = `<section class="radio-friends"><div class="radio-list"></div>
      <form class="tg-join"><input type="text" placeholder="Код радио от друга" aria-label="Код радио от друга" autocomplete="off" spellcheck="false"><button class="btn btn-ink">Добавить</button></form>
      <p class="radio-note radio-bad" role="status"></p></section>
    <section class="settings radio-mine"></section>`;
  const list = box.querySelector(".radio-list"), mine = box.querySelector(".radio-mine"), bad = box.querySelector(".radio-bad"), input = box.querySelector("input");
  const people = new Map();
  let seen = [];

  const rows = () => {
    if (!alive()) return;
    if (!conf.friends.length) {
      list.innerHTML = '<div class="empty"><h3>Здесь будет видно, что слушают друзья</h3><p>Попросите друга включить своё радио и прислать код. Когда он слушает музыку, вы сможете подключиться в одно нажатие.</p></div>';
      return;
    }
    const had = document.activeElement?.closest?.(".radio-row [data-do]"), room = had?.closest(".radio-row").dataset.room;
    list.innerHTML = seen.map((x) => {
      const u = people.get(x.f.user), now = x.live(), t = now?.track;
      const what = !now ? "Не в сети" : !t ? "Ничего не играет" : `${now.playing ? "Слушает" : "На паузе"}: ${t.title} · ${t.user?.username || ""}`;
      return `<div class="radio-row" data-room="${esc(x.f.room)}"><img class="radio-face" src="${esc((u?.avatar_url || "").replace("-large", "-t120x120"))}" alt="">
        ${t ? `<img class="radio-art" src="${esc(art(t, "t120x120"))}" alt="">` : ""}
        <div class="set-text"><b>${esc(u?.username || "Друг")}</b><span>${esc(what)}</span></div>
        ${tuned() === x.f.room ? '<button class="btn btn-ink" type="button" data-do="off">Выключить</button>' : `<button class="btn btn-signal btn-sm" type="button" data-do="on" ${t ? "" : "disabled"}>Слушать</button>`}
        <button class="btn btn-ghost" type="button" data-do="drop">Убрать</button></div>`;
    }).join("");
    if (had) list.querySelector(`[data-room="${room}"] ${had.dataset.do === "drop" ? '[data-do="drop"]' : "[data-do]"}`)?.focus();
  };
  const dial = () => {
    seen.filter((x) => !conf.friends.includes(x.f)).forEach((x) => x.line.close());
    seen = conf.friends.map((f) => seen.find((x) => x.f === f) || watch(f, rows));
    for (const f of conf.friends) once(`/users/${f.user}`).then((u) => { if (u && !people.has(f.user)) { people.set(f.user, u); rows(); } });
    rows();
  };

  const own = async () => {
    mine.innerHTML = `<div class="set-group"><h2>Моё радио</h2>${setRow("radio-on", "Делиться тем, что я слушаю", "Друзья с вашим кодом увидят трек, который у вас играет, и смогут слушать вместе с вами. Без кода этого не видит никто, даже сервер.", conf.on)}
      ${conf.on ? `<div class="radio-code"><div class="radio-qr"></div><div><p>Отправьте код другу. На телефоне его можно отсканировать: «Ещё» → «Радио друзей».</p>
        <p class="radio-note" role="status">${onLine()}</p>
        <div class="radio-acts"><button class="btn btn-signal btn-sm" type="button" data-do="copy">Скопировать код</button><button class="btn btn-ghost" type="button" data-do="new">Новый код</button></div></div></div>` : ""}</div>`;
    if (!conf.on) return;
    const qr = await invoke("qr", { text: myCode() }).catch(() => null), el = mine.querySelector(".radio-qr");
    if (qr && el) el.innerHTML = svg(qr).replace("QR-код для телефона", "QR-код вашего радио");
  };
  redraw = () => { const el = mine.querySelector(".radio-code .radio-note"); if (el) el.textContent = onLine(); };

  box.querySelector("form").addEventListener("submit", (e) => {
    e.preventDefault();
    bad.textContent = add(input.value);
    if (!bad.textContent) { input.value = ""; dial(); }
  });
  list.addEventListener("click", async (e) => {
    const what = e.target.closest("[data-do]")?.dataset.do, room = e.target.closest(".radio-row")?.dataset.room;
    const f = conf.friends.find((x) => x.room === room);
    if (!what || !f) return;
    const name = people.get(f.user)?.username || "Друг";
    if (what === "on") tune({ ...f, name }).catch(() => on.toast("Не получилось подключиться"));
    else if (what === "off") untune();
    else if (await on.ask({ head: `Убрать ${name}?`, text: "Чтобы вернуть это радио, понадобится код.", ok: "Убрать", danger: true })) {
      if (tuned() === f.room) untune();
      conf.friends = conf.friends.filter((x) => x !== f);
      save(); dial();
    }
  });
  mine.addEventListener("click", async (e) => {
    const what = e.target.closest("[data-do]")?.dataset.do;
    if (what === "copy") {
      return void navigator.clipboard.writeText(myCode()).then(() => on.toast("Код скопирован, отправьте его другу"), () => on.toast("Не удалось скопировать код"));
    }
    if (e.target.closest("#radio-on")) { conf.on = !conf.on; if (conf.on && !conf.room) fresh(); }
    else if (what === "new" && await on.ask({ head: "Сменить код?", text: "Старый код перестанет работать у всех друзей. Новый нужно будет отправить заново.", ok: "Сменить", danger: true })) fresh();
    else return;
    save(); air(); own();
    mine.querySelector("#radio-on")?.focus();
  });

  addEventListener("together-change", rows);
  const old = setInterval(rows, 20e3);      // somebody may have fallen silent
  const gone = setInterval(() => {
    if (alive()) return;
    clearInterval(gone); clearInterval(old); removeEventListener("together-change", rows);
    seen.forEach((x) => x.line.close());
  }, 1000);
  ready.then(() => { if (alive()) { dial(); own(); } });
}

export function init(p, actions) {
  player = p; on = actions;
  ["track", "state", "seek"].forEach((ev) => player.addEventListener(ev, push));
  addEventListener("together-change", push);
  setInterval(push, BEAT);
  invoke("data_load", { name: "radio" }).then((c) => { if (c) conf = { ...conf, ...c }; }).catch(() => {}).then(() => { loaded(); return air(); });
}
