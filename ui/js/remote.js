// The phone as a remote: the music plays here, the phone shows the queue and
// sends what was pressed. Both meet in a room of the listen-together server,
// which sees only sealed messages (seal.js). The room and the key are made once,
// shown as a QR code and kept in remote.json until "Отключить телефоны".
//
//   phone → { n, sid, do, … }    n only grows; sid is this connection's, so a
//   here  → { n, sid, … state }  recorded message cannot be played again

import { invoke, esc, tid, art, explain } from "./api.js";
import { server } from "./together.js";
import { svg } from "./phone.js";
import { b64, unb64, keyOf, seal, open as unseal } from "./seal.js";

const ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
// the server answers this one by itself, without waking the room up
const PING = '{"t":"ping"}', PING_EVERY = 50e3;

let player, on, conf = null, key = null;
let sock = null, peers = 0, sid = "", sent = 0, retry = 0, delay = 5e3, ping = 0, heard = 0, pushing = 0;
let last = new Map();        // phone → its newest n
let dialog = null;

const save = () => invoke("data_save", { name: "remote", value: conf && conf.used ? conf : null }).catch(() => {});

async function use(c) {
  conf = c;
  key = c && await keyOf(unb64(c.key));
  clearTimeout(retry); delay = 5e3;
  const was = sock; sock = null; was?.close();
  clearInterval(ping); peers = 0;
  if (c) connect();
}

async function connect() {
  clearTimeout(retry);
  const mine = conf;
  if (!mine || sock) return;
  const again = () => { if (conf !== mine) return; clearTimeout(retry); retry = setTimeout(connect, delay); delay = Math.min(delay * 2, 300e3); };
  let base;
  try { base = await server(); } catch (e) { note(e === "not_deployed" ? "Сервер для связи с телефоном не включён." : "Нет интернета."); return again(); }
  if (conf !== mine || sock) return;
  const s = sock = new WebSocket(`${base}/room/${mine.room}`);
  sid = b64(crypto.getRandomValues(new Uint8Array(9)));
  last = new Map();
  s.onopen = () => {
    if (sock !== s) return;
    delay = 5e3; heard = Date.now();
    clearInterval(ping);
    ping = setInterval(() => {
      if (Date.now() - heard > PING_EVERY * 2.5) return s.close();     // the computer slept, the line is dead
      s.send(PING);
    }, PING_EVERY);
    note();
  };
  s.onmessage = async (e) => {
    if (sock !== s) return;
    heard = Date.now();
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.t === "peers") { peers = m.n; note(); if (peers > 1) push(); return; }
    const p = m.t === "state" && m.track?.p;
    if (typeof p !== "string") return;
    let c; try { c = await unseal(key, "phone", p); } catch { return; }
    if (sock === s) command(c);
  };
  s.onclose = () => { if (sock !== s) return; sock = null; clearInterval(ping); peers = 0; note(); again(); };
}

const num = (v, a, b) => (typeof v === "number" && isFinite(v) ? Math.max(a, Math.min(b, v)) : null);

function command(c) {
  if (!conf.used) { conf.used = true; save(); note(); }
  if (c.do === "hi") return push();
  if (c.sid !== sid || !(c.n > (last.get(c.from) || 0))) return;
  last.set(c.from, c.n);
  if (!on.signedIn()) return;
  const t = player.current;
  if (c.do === "play") { if (t && !!c.on !== player.playing) { if (c.on) player.toggle(); else player.pause(); } }
  else if (c.do === "next") player.next();
  else if (c.do === "prev") player.prev();
  else if (c.do === "seek") { const v = num(c.at, 0, 864e2); if (t && tid(t) === c.id && v != null) player.setTime(v); }
  else if (c.do === "vol") { const v = num(c.v, 0, 1); if (v != null) on.volume(v); }
  else if (c.do === "like") { if (t && tid(t) === c.id && on.isLiked(t) !== !!c.on) on.like(t); }
  else if (c.do === "go") {
    // the queue may have moved since the phone saw it: the track decides, not the place
    const i = player.queue[c.i] && tid(player.queue[c.i]) === c.id ? c.i : player.upcoming(60).find((k) => tid(player.queue[k]) === c.id);
    if (i != null) player.playIndex(i);
  }
  push();
}

/** Tells the phones how things are, a moment later and once for many changes. */
export function push() {
  if (pushing || !sock || peers < 2) return;
  pushing = setTimeout(async () => {
    pushing = 0;
    const s = sock, t = on.signedIn() ? player.current : null;
    if (!s || s.readyState !== 1) return;
    sent = Math.max(sent + 1, Date.now());
    const cut = (x) => String(x || "").slice(0, 160), pic = t ? art(t, "t500x500") : "";
    const p = await seal(key, "pc", {
      n: sent, sid, vol: player.muted ? 0 : player.volume,
      track: t && { id: tid(t), title: cut(t.title), artist: cut(t.user?.username), art: /^https:/.test(pic) && pic.length < 300 ? pic : "", liked: on.isLiked(t) },
      time: player.time, dur: player.duration, rate: player.rate, playing: player.playing, loading: player.loading,
      next: t ? player.upcoming(40).map((i) => ({ i, id: tid(player.queue[i]) })) : [],
    });
    if (sock === s && s.readyState === 1) s.send(JSON.stringify({ t: "state", track: { id: 0, p }, playing: false, pos: 0 }));
  }, 120);
}

function note(text) {
  const el = dialog?.querySelector(".rc-note");
  if (el) el.textContent = text || (!sock || sock.readyState !== 1 ? "Подключаюсь…" : peers > 1 ? "Телефон на связи." : "Жду телефон.");
}

/** The QR code that makes a phone this computer's remote. */
export async function open() {
  if (dialog) return;
  const d = dialog = document.createElement("dialog");
  d.className = "ask phone";
  d.innerHTML = `<form method="dialog"><h3>Телефон как пульт</h3><div class="ph-body"><div class="rc-qr"></div>
    <p>Откройте SoundClaude на телефоне, выберите «Ещё» → «Пульт» и наведите камеру. Это нужно один раз.</p>
    <p class="rc-note" role="status" aria-live="polite"></p>
    <p class="tg-note">Не показывайте код другим: с ним можно управлять вашим плеером. Если его кто-то увидел, отключите телефоны, и код сменится.</p>
    <div class="ask-actions"><button class="btn btn-ghost" type="button" data-reset>Отключить телефоны</button><button class="btn btn-signal" value="">Готово</button></div></div></form>`;
  const fresh = async () => {
    const r = crypto.getRandomValues(new Uint8Array(8));
    await use({ room: [...r].map((v) => ABC[v % ABC.length]).join(""), key: b64(crypto.getRandomValues(new Uint8Array(32))), used: false });
  };
  const draw = async () => {
    note();
    try { d.querySelector(".rc-qr").innerHTML = svg(await invoke("qr", { text: `SOUNDCLAUDE-REMOTE1.${conf.room}.${conf.key}` })); }
    catch (e) { note(explain(e)); }
  };
  d.addEventListener("keydown", (e) => e.stopPropagation());
  d.querySelector("[data-reset]").addEventListener("click", async () => { await fresh(); save(); draw(); on.toast("Телефоны отключены, код новый"); });
  d.addEventListener("close", () => {
    dialog = null; d.remove();
    if (conf && !conf.used) use(null);          // nobody scanned it: no need to stay on the line
  });
  document.querySelector("#app").append(d);
  d.showModal();
  if (!conf) await fresh();
  draw();
}

export function init(p, actions) {
  player = p; on = actions;
  ["track", "state", "seek", "queue"].forEach((ev) => player.addEventListener(ev, push));
  addEventListener("online", connect);
  invoke("data_load", { name: "remote" }).then((c) => { if (c?.room && c?.key && !conf) use(c); }).catch(() => {});
}
