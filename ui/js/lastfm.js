// Last.fm: "now playing" and scrobbles. The user connects their own API key;
// Rust signs and sends. A listen counts after half the track or 4 minutes.

import { invoke, esc, explain } from "./api.js";
import { names } from "./lyrics.js";

let user = null;
const ready = invoke("lastfm_status").then((n) => { user = n; }).catch(() => {});

let operations = Promise.resolve();
function flush(add) {
  operations = operations.then(() => flushQueue(add)).catch(e => console.warn("lastfm:", e));
  return operations;
}
async function flushQueue(add) {
  const list = (await invoke("data_load", { name: "lastfm-queue" }).catch(() => null)) || [];
  if (add) { list.push(add); await invoke("data_save", { name: "lastfm-queue", value: list.slice(-200) }).catch(() => {}); }
  try {
    for (;;) {
      const cur = (await invoke("data_load", { name: "lastfm-queue" })) || [];
      if (!cur.length) break;
      try { await invoke("lastfm_send", { play: cur[0], scrobble: true }); }
      catch (e) {
        // offline, rate limit or a lost session: keep it for later
        if (["network", "lastfm_off", "lastfm_9", "lastfm_11", "lastfm_16", "lastfm_29"].includes(e)) break;
        console.warn("lastfm:", e);
      }
      const now = (await invoke("data_load", { name: "lastfm-queue" })) || [];
      await invoke("data_save", { name: "lastfm-queue", value: now.slice(1) });
    }
  } catch (e) { console.warn("lastfm:", e); }
}

export function watch(player) {
  let cur = null, last = 0;
  const begin = () => {
    const t = player.current;
    cur = t && { t, heard: 0, started: 0, sent: false, told: false };
  };
  const info = () => {
    const n = names(cur.t);
    return { artist: n.artist, track: n.title, duration: Math.round(player.duration), timestamp: cur.started };
  };
  player.addEventListener("track", begin);
  player.addEventListener("time", () => {
    const now = Date.now(), dt = (now - last) / 1000;
    last = now;
    if (!user || !player.current || !player.playing || player.startAt != null) return;
    if (cur?.t !== player.current) begin();
    // the same track started over (repeat one) counts again
    if (cur.sent && player.time < 3) begin();
    if (!cur.started) cur.started = Math.floor(now / 1000);
    if (dt > 0 && dt < 2) cur.heard += dt * player.rate;
    if (!cur.told && cur.heard > 3) { cur.told = true; invoke("lastfm_send", { play: info(), scrobble: false }).catch(() => {}); }
    if (!cur.sent && player.duration > 30 && cur.heard >= Math.min(player.duration / 2, 240)) { cur.sent = true; flush(info()); }
  });
  ready.then(() => user && flush());
}

export function section() {
  return `<section class="set-group" id="lastfm"><h2>Last.fm</h2><div id="lastfm-body"></div></section>`;
}

export function bind(root, toast) {
  const box = root.querySelector("#lastfm-body");
  let waiting = false;
  const show = () => {
    if (user) {
      box.innerHTML = `<div class="set-row"><div class="set-text"><b>Подключено: ${esc(user)}</b><span>Прослушанное записывается в ваш профиль Last.fm.</span></div>
        <button class="btn btn-ghost" type="button" data-lf="off">Отключить</button></div>`;
    } else if (waiting) {
      box.innerHTML = `<div class="set-row"><div class="set-text"><b>Разрешите доступ на странице Last.fm</b><span>Нажмите там «Yes, allow access», потом вернитесь сюда.</span></div>
        <button class="btn btn-signal btn-sm" type="button" data-lf="done">Я разрешил</button></div>`;
    } else {
      box.innerHTML = `<p class="set-note">Нужны свои ключи Last.fm, это бесплатно: откройте last.fm/api/account/create, заполните название и скопируйте API key и Shared secret.</p>
        <form class="lf-form"><input class="field" name="key" placeholder="API key" autocomplete="off" spellcheck="false" aria-label="API key">
        <input class="field" name="secret" type="password" placeholder="Shared secret" autocomplete="off" aria-label="Shared secret">
        <button class="btn btn-ink" type="submit">Подключить</button></form>`;
    }
  };
  const fail = (e) => toast(e === "lastfm_keys" ? "Ключи не подходят: это две строки по 32 символа." : String(e).startsWith("lastfm_") ? `Last.fm отказал (${e}). Проверьте ключи и разрешение.` : explain(e));
  box.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    try { await invoke("lastfm_start", { key: f.get("key"), secret: f.get("secret") }); waiting = true; show(); }
    catch (e) { fail(e); }
  });
  box.addEventListener("click", async (e) => {
    const what = e.target.closest("[data-lf]")?.dataset.lf;
    if (what === "done") {
      try { user = await invoke("lastfm_finish"); waiting = false; show(); toast("Last.fm подключён"); }
      catch (err) { fail(err); }
    } else if (what === "off") {
      await invoke("lastfm_disconnect").catch(() => {});
      user = null; show();
    }
  });
  ready.then(show);
}
