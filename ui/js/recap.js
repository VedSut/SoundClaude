// A picture of the last 30 days, to keep or send to friends. Drawn here from
// the local statistics; nothing is uploaded.

import { invoke, plural, esc, art } from "./api.js";
import { roundBar } from "./wave.js";
import * as stats from "./stats.js";

const W = 1080, H = 1350, INK = "#000000", SIGNAL = "#FF5500";

const image = (src) => new Promise((res) => {
  if (!src) return res(null);
  const i = new Image();
  i.crossOrigin = "anonymous";          // or the canvas cannot be exported
  i.onload = () => res(i); i.onerror = () => res(null);
  i.src = src;
});

function fit(ctx, text, max) {
  let s = String(text);
  if (ctx.measureText(s).width <= max) return s;
  while (s.length > 1 && ctx.measureText(s + "…").width > max) s = s.slice(0, -1);
  return s + "…";
}

export async function draw(s) {
  // the Cyrillic font files load only when first used
  await Promise.all([document.fonts.load('800 64px "Unbounded"', "Итоги"), document.fonts.load('600 32px "Onest"', "Итоги")]);
  const artists = s.artists.slice(0, 3), tracks = s.tracks.slice(0, 3);
  const faces = await Promise.all(artists.map((a) => image((a.user.avatar_url || "").replace("-large", "-t300x300"))));
  const covers = await Promise.all(tracks.map((x) => image(art(x.track, "t300x300"))));

  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d");
  const text = (str, x, y, font, color = INK) => { g.font = font; g.fillStyle = color; g.fillText(str, x, y); };
  g.fillStyle = SIGNAL; g.fillRect(0, 0, W, H);

  text("SoundClaude", 72, 96, '600 30px "Unbounded"');
  text("30 дней в музыке", 72, 196, '800 66px "Unbounded"');

  const min = Math.round(s.total / 60), big = min >= 120 ? Math.round(min / 60) : min;
  const unit = min >= 120 ? plural(big, ["час", "часа", "часов"]) : plural(big, ["минута", "минуты", "минут"]);
  text(String(big), 64, 420, '800 220px "Unbounded"');
  text(unit, 72, 480, '600 44px "Unbounded"');

  // the month as a waveform: one bar a day
  const top = Math.max(1, ...s.bars.map((b) => b.sec)), step = (W - 144) / s.bars.length;
  g.fillStyle = INK;
  s.bars.forEach((b, i) => {
    const h = Math.max(10, (b.sec / top) * 170);
    roundBar(g, 72 + i * step + step * 0.2, 610 - h / 2, step * 0.6, h);
  });

  g.fillStyle = "#FFFFFF";
  g.beginPath(); g.roundRect(40, 730, W - 80, 580, 36); g.fill();

  const column = (head, rows, pics, x, round) => {
    text(head, x, 806, '600 34px "Unbounded"');
    rows.forEach((row, i) => {
      const y = 850 + i * 140;
      g.save();
      g.beginPath(); g.roundRect(x, y, 108, 108, round ? 54 : 16); g.clip();
      g.fillStyle = "#E6E8EB"; g.fillRect(x, y, 108, 108);
      if (pics[i]) g.drawImage(pics[i], x, y, 108, 108);
      g.restore();
      g.font = '700 30px "Onest"';
      text(fit(g, row[0], 312), x + 128, y + 50, '700 30px "Onest"');
      g.font = '500 26px "Onest"';
      text(fit(g, row[1], 312), x + 128, y + 90, '500 26px "Onest"', "#697079");
    });
  };
  const mins = (sec) => `${Math.max(1, Math.round(sec / 60))} мин`;
  column("Исполнители", artists.map((a) => [a.user.username, mins(a.sec)]), faces, 80, true);
  column("Треки", tracks.map((x) => [x.track.title, x.track.user?.username || ""]), covers, 580, false);
  text(`Всего треков: ${s.tracks.length}, исполнителей: ${s.artists.length}`, 80, 1282, '600 30px "Onest"');
  return c;
}

/** The card in a dialog with "copy" and "save". */
export async function open(toast) {
  const s = await stats.summary("month");
  if (s.total < 60) return toast("Пока мало данных для карточки. Послушайте что-нибудь.");
  const canvas = await draw(s);
  const d = document.createElement("dialog");
  d.className = "dlg recap";
  d.setAttribute("aria-label", "Карточка месяца");
  d.innerHTML = `<img src="${esc(canvas.toDataURL())}" alt="Ваши 30 дней в музыке">
    <div class="dlg-end"><button class="btn btn-ghost" type="button" data-r="close">Закрыть</button>
    <button class="btn btn-ink" type="button" data-r="save">Сохранить</button>
    <button class="btn btn-signal btn-sm" type="button" data-r="copy">Скопировать</button></div>`;
  document.querySelector("#app").append(d);
  d.addEventListener("keydown", (e) => e.stopPropagation());
  d.addEventListener("close", () => d.remove());
  d.addEventListener("click", async (e) => {
    const what = e.target.closest("[data-r]")?.dataset.r;
    if (e.target === d || what === "close") return d.close();
    try {
      if (what === "copy") {
        const blob = await new Promise((r) => canvas.toBlob(r, "image/png"));
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        toast("Карточка скопирована, вставьте её в чат");
      } else if (what === "save") {
        const path = await invoke("save_picture", { name: `soundclaude-${new Date().toISOString().slice(0, 10)}`, png: canvas.toDataURL().split(",")[1] });
        toast("Сохранено: " + path);
      }
    } catch (err) { toast("Не получилось: " + err); }
  });
  d.showModal();
}
