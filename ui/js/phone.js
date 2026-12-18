// Connecting a phone with a QR code: this computer signs the phone in, or the
// phone signs this computer in. The keys and the session stay in Rust
// (pair.rs); this page only carries sealed pieces to the relay and back, shows
// the code and merges the playlists that come along.

import { invoke, esc, explain } from "./api.js";
import { server } from "./together.js";
import * as lists from "./playlists.js";
import * as folders from "./folders.js";
import * as stats from "./stats.js";
import * as blocked from "./blocked.js";

const RENEW = 120_000;              // a code on the screen is replaced after this
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let open = false;

const WHY = {
  network: "Нет интернета.", offline: "Нет интернета.", not_deployed: "Сервер для связи с телефоном не включён.",
  denied: "На телефоне нажали «Отмена».", pair_broken: "Не получилось прочитать ответ телефона. Отсканируйте новый код.",
};
const why = (e) => WHY[e] || explain(e);

async function library() {
  return { playlists: await lists.raw(), folders: await folders.raw(), stats: await stats.raw(), blocked: await blocked.raw() };
}
async function merge(d) {
  if (!d || typeof d !== "object") return;
  await lists.merge(d.playlists); await folders.merge(d.folders); await stats.merge(d.stats); await blocked.merge(d.blocked);
}

export function svg({ size, cells }) {
  let p = "";
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (cells[y * size + x] === "1") p += `M${x} ${y}h1v1h-1z`;
  return `<svg class="ph-qr" viewBox="-3 -3 ${size + 6} ${size + 6}" role="img" aria-label="QR-код для телефона" shape-rendering="crispEdges"><path d="${p}"/></svg>`;
}

/** `want`: the phone signs this computer in. Resolves to the account then, or null. */
export function connect(want) {
  if (open) return Promise.resolve(null);
  open = true;
  return new Promise((resolve) => {
    const d = document.createElement("dialog");
    d.className = "ask phone";
    d.innerHTML = `<form method="dialog"><h3>${want ? "Войти через телефон" : "Подключить телефон"}</h3><div class="ph-body" aria-live="polite"></div></form>`;
    const body = d.querySelector(".ph-body");
    let ws = null, step = "", renew = 0, patience = 0, me = null, chain = Promise.resolve(), sent = [], closed = false, share = false;

    const show = (s, html, close = "Отмена") => {
      step = s;
      body.innerHTML = `${html}${close ? `<div class="ask-actions"><button class="btn btn-ghost" value="">${close}</button>${s === "failed" ? `<button class="btn btn-signal" type="button" data-again>Новый код</button>` : ""}</div>` : ""}`;
    };
    const hang = () => { clearTimeout(renew); clearTimeout(patience); const w = ws; ws = null; w?.close(); };
    const fail = (e) => { if (closed || step === "done") return; hang(); invoke("pair_stop").catch(() => {}); show("failed", `<p>${esc(why(e))}</p>`, "Закрыть"); };
    const limit = (ms, text) => { clearTimeout(patience); patience = setTimeout(() => { WHY.late = text; fail("late"); }, ms); };
    const done = (text) => { hang(); invoke("pair_stop").catch(() => {}); show("done", `<p>${esc(text)}</p>`, "Готово"); };

    // the relay drops what comes faster than ten messages a second after the first forty
    async function send(frames) {
      for (const p of frames) {
        sent = sent.filter((t) => Date.now() - t < 4000);
        if (sent.length >= 30) await wait(4100 - (Date.now() - sent[0]));
        if (ws?.readyState !== 1) return;
        sent.push(Date.now());
        ws.send(JSON.stringify({ t: "state", track: { id: 0, p }, playing: false, pos: 0 }));
      }
    }

    async function start() {
      hang();
      sent = []; chain = Promise.resolve();
      if (!body.querySelector(".ph-qr")) show("wait", `<p>Готовлю код…</p>`);
      try {
        const [url, code] = await Promise.all([server(), invoke("pair_start", { want })]);
        if (closed) return;
        const sock = ws = new WebSocket(`${url}/room/${code.room}`);
        sock.onopen = () => {
          if (ws !== sock) return;
          show("wait", `${svg(code)}<p>${want
            ? "На телефоне, где вы уже вошли, откройте SoundClaude → «Ещё» → «Войти на компьютере» и наведите камеру."
            : "Откройте SoundClaude на телефоне, нажмите «Войти через компьютер» и наведите камеру."}</p>
            <p class="tg-note">Не показывайте код другим. Он меняется каждые две минуты.</p>`);
          renew = setTimeout(() => { if (step === "wait") start(); }, RENEW);
        };
        sock.onmessage = (e) => {
          let m; try { m = JSON.parse(e.data); } catch { return; }
          if (ws !== sock) return;
          if (m.t === "peers" && m.n < 2 && ["confirm", "code", "work"].includes(step)) return fail("gone");
          const p = m.t === "state" && m.track?.p;
          // one after another: every piece has its number
          if (typeof p === "string") chain = chain.then(() => ws === sock && frame(p)).catch((err) => ws === sock && fail(err));
        };
        sock.onclose = () => { if (ws === sock) { if (step === "wait" && body.querySelector(".ph-qr")) start(); else fail("gone"); } };
      } catch (e) { fail(e); }
    }

    async function frame(p) {
      const ev = await invoke("pair_frame", { frame: p });
      if (!ev || closed) return;
      if (ev.kind === "hello") {
        clearTimeout(renew);
        const code = `<p class="ph-code">${esc(ev.code)}</p>`;
        if (want) {
          show("code", `<p>${esc(ev.device)} на связи. На нём должен быть этот код:</p>${code}<p class="tg-note">Если код совпал, нажмите «Разрешить» на телефоне.</p>`);
        } else {
          show("confirm", `<p>Разрешить вход на «${esc(ev.device)}»? На нём должен быть этот код:</p>${code}
            <label class="ph-check"><input type="checkbox" checked> <span>Перенести плейлисты, папки, статистику и скрытые треки</span></label>
            <p class="tg-note">Телефон получит полный доступ к вашему аккаунту SoundCloud. Разрешайте только свой.</p>
            <div class="ask-actions"><button class="btn btn-ghost" type="button" data-deny>Отмена</button><button class="btn btn-signal" type="button" data-allow>Разрешить</button></div>`, "");
        }
        limit(125_000, "Время вышло. Отсканируйте новый код.");
        await send(ev.send);
      } else if (ev.kind === "no") fail(ev.why || "pair_broken");
      else if (ev.kind === "failed") { await send(ev.send); fail(ev.why); }
      else if (ev.kind === "session") {
        me = ev.me;
        await send(ev.send);
        if (!ev.library) { await wait(400); return done(`Готово. Вы вошли как ${me.username}.`); }
        show("work", `<p>Вы вошли как ${esc(me.username)}. Переношу плейлисты и статистику…</p>`, "Закрыть");
        limit(180_000, "Вход выполнен, но перенос данных не закончился.");
      } else if (ev.kind === "library") {
        await merge(ev.data);
        await send(await invoke("pair_send", { kind: "done" }));
        await wait(400);
        done(`Готово. Вы вошли как ${me?.username || ""}, плейлисты и статистика перенесены.`);
      } else if (ev.kind === "ok" && !want) {
        if (!share) return done("Готово. Телефон вошёл в ваш аккаунт.");
        show("work", "<p>Телефон вошёл. Переношу плейлисты и статистику…</p>", "Закрыть");
        limit(180_000, "Телефон вошёл, но перенос данных не закончился.");
        await send(await invoke("pair_send", { kind: "library", data: await library() }));
      } else if (ev.kind === "done" && !want) done("Готово. Телефон вошёл в ваш аккаунт, плейлисты и статистика уже там.");
    }

    d.addEventListener("keydown", (e) => e.stopPropagation());
    d.addEventListener("click", async (e) => {
      if (e.target.closest("[data-again]")) { body.innerHTML = ""; start(); }
      else if (e.target.closest("[data-allow]") && step === "confirm") {
        share = body.querySelector(".ph-check input").checked;
        show("work", "<p>Передаю вход…</p>");
        limit(60_000, "Телефон не ответил. Попробуйте ещё раз.");
        try { await send(await invoke("pair_allow", { library: share })); } catch (err) { fail(err); }
      } else if (e.target.closest("[data-deny]")) {
        try { await send(await invoke("pair_send", { kind: "no" })); await wait(200); } catch { /* it is closing anyway */ }
        d.close();
      }
    });
    d.addEventListener("close", () => { closed = true; open = false; hang(); invoke("pair_stop").catch(() => {}); d.remove(); resolve(me); });
    WHY.gone = "Связь с телефоном прервалась. Проверьте интернет и попробуйте ещё раз.";
    document.querySelector("#app").append(d);
    d.showModal();
    start();
  });
}
