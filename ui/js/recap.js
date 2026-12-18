// Pictures to keep or send to friends: the last 30 days and the whole year.
// Drawn here from the local statistics and the likes; nothing is uploaded.

import { invoke, page, plural, art, trackOf } from "./api.js";
import { roundBar } from "./wave.js";
import * as stats from "./stats.js";
import { count, yearOf } from "./year.js";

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

// ---------------------------------------------------------------- the year, as pages for stories
const SW = 1080, SH = 1920, LETTERS = "ЯФМАМИИАСОНД";
function time(sec) {
  const min = Math.max(1, Math.round(sec / 60)), long = min >= 120, n = long ? Math.round(min / 60) : min;
  return [n, long ? plural(n, ["час", "часа", "часов"]) : plural(n, ["минута", "минуты", "минут"])];
}
const dayName = (key) => new Date(key + "T12:00").toLocaleDateString("ru", { day: "numeric", month: "long" });

async function drawYear(y) {
  await Promise.all([document.fonts.load('800 64px "Unbounded"', "Итоги"), document.fonts.load('600 32px "Onest"', "Итоги")]);
  const un = (w, px) => `${w} ${px}px "Unbounded"`, on = (w, px) => `${w} ${px}px "Onest"`;
  const face = (u) => image((u.avatar_url || "").replace("-large", "-t500x500"));
  const out = [];
  const sheet = (back, ink, one, two) => {
    const c = document.createElement("canvas");
    c.width = SW; c.height = SH;
    const g = c.getContext("2d");
    const text = (str, x, y, font, color = ink) => { g.font = font; g.fillStyle = color; g.fillText(fit(g, str, SW - x - 60), x, y); };
    const pic = (img, x, y, size, r) => {
      g.save(); g.beginPath(); g.roundRect(x, y, size, size, r); g.clip();
      g.fillStyle = "#C9CDD2"; g.fillRect(x, y, size, size);
      if (img) g.drawImage(img, x, y, size, size);
      g.restore();
    };
    g.fillStyle = back; g.fillRect(0, 0, SW, SH);
    text(one, 72, 350, un(800, 104)); text(two, 72, 470, un(800, 104));
    text("SoundClaude", 72, 1680, un(600, 34));
    out.push(c);
    return { g, text, pic };
  };

  if (y.sec >= 60) {
    const { g, text } = sheet(SIGNAL, INK, `Мой ${y.year}`, "в музыке"), [n, unit] = time(y.sec), [dn, du] = time(y.best.sec);
    text(n, 60, 860, un(800, 300)); text(unit, 72, 950, un(600, 60));
    const most = Math.max(...y.months), step = (SW - 144) / 12;
    y.months.forEach((sec, i) => {
      const h = Math.max(14, (sec / most) * 280);
      g.fillStyle = INK; roundBar(g, 72 + i * step + step * 0.2, 1200 - h / 2, step * 0.6, h);
      g.font = on(700, 32); g.textAlign = "center"; g.fillText(LETTERS[i], 72 + (i + 0.5) * step, 1400); g.textAlign = "left";
    });
    text(`Самый музыкальный день: ${dayName(y.best.day)}, ${dn} ${du}`, 72, 1510, on(600, 36));
    if (y.since > y.year + "-01-07") text(`Считаем с ${dayName(y.since)}`, 72, 1565, on(500, 34));
  }

  const chart = async (head, rows, back, ink, soft, r) => {
    if (!rows.length) return;
    const { text, pic } = sheet(back, ink, head, "года"), pics = await Promise.all(rows.map((x) => x.pic));
    rows.forEach((x, i) => {
      const at = 560 + i * 205;
      pic(pics[i], 72, at, 165, r);
      text(x.name, 275, at + 74, on(700, 50)); text(x.sub, 275, at + 128, on(500, 38), soft);
    });
  };
  await chart("Артисты", y.artists.slice(0, 5).map((a) => ({ pic: face(a.user), name: a.user.username, sub: time(a.sec).join(" ") })), INK, "#FFFFFF", "#A9AFB6", 83);
  await chart("Треки", y.tracks.slice(0, 5).map((x) => ({ pic: image(art(x.track, "t300x300")), name: x.track.title, sub: x.track.user?.username || "" })), "#E6E8EB", INK, "#5A616A", 24);

  if (y.liked) {
    const { text, pic } = sheet(SIGNAL, INK, "Лайки", "года");
    text(y.liked, 60, 840, un(800, 300)); text(plural(y.liked, ["лайк", "лайка", "лайков"]), 72, 930, un(600, 60));
    if (y.loved?.n > 1) {
      pic(await face(y.loved.user), 72, 1090, 300, 150);
      text("Больше всего сердец", 420, 1190, on(600, 38)); text(y.loved.user.username, 420, 1262, un(700, 54)); text(`Лайков: ${y.loved.n}`, 420, 1325, on(600, 38));
    }
  }
  return out;
}

/** Likes with their dates, newest first, back to the start of that year. */
async function likesOf(userId, year) {
  const out = [];
  let p = await page(`/users/${userId}/track_likes`, { linked_partitioning: "1", limit: "200" });
  for (let n = 0; ; n++) {
    out.push(...p.items.map((x) => ({ at: x.created_at, track: trackOf(x) })));
    if (!p.next || n > 60 || new Date(out.at(-1)?.at).getFullYear() < year) return out;
    p = await page(p.next);
  }
}

/** The card in a dialog with "copy" and "save". */
export async function open(toast) {
  const s = await stats.summary("month");
  if (s.total < 60) return toast("Пока мало данных для карточки. Послушайте что-нибудь.");
  show([await draw(s)], "Ваши 30 дней в музыке", `soundclaude-${new Date().toISOString().slice(0, 10)}`, toast);
}

export async function openYear(userId, toast) {
  const year = yearOf(new Date());
  // without a connection what was listened to here is still known
  const likes = await likesOf(userId, year).catch(() => null);
  const pages = await drawYear(count(await stats.raw(), likes || [], year));
  if (!pages.length) return toast(likes ? "Пока мало данных для итогов. Послушайте что-нибудь." : "Не удалось загрузить лайки. Проверьте интернет.");
  if (!likes) toast("Лайки не загрузились, итоги собраны без них");
  show(pages, `Итоги ${year} года`, `soundclaude-${year}`, toast);
}

function show(pages, name, file, toast) {
  const d = document.createElement("dialog"), many = pages.length > 1;
  let at = 0;
  d.className = pages[0].height === SH ? "dlg recap recap-year" : "dlg recap";
  d.setAttribute("aria-label", name);
  d.innerHTML = `<img alt="">${many ? '<div class="recap-nav"><button class="btn btn-ghost" type="button" data-r="prev">Назад</button><span role="status"></span><button class="btn btn-ghost" type="button" data-r="next">Дальше</button></div>' : ""}
    <div class="dlg-end"><button class="btn btn-ghost" type="button" data-r="close">Закрыть</button>
    <button class="btn btn-ink" type="button" data-r="save">${many ? "Сохранить все" : "Сохранить"}</button>
    <button class="btn btn-signal btn-sm" type="button" data-r="copy">Скопировать</button></div>`;
  const img = d.querySelector("img");
  const turn = (to) => {
    at = Math.max(0, Math.min(pages.length - 1, to));
    img.src = pages[at].toDataURL();
    img.alt = many ? `${name}, карточка ${at + 1} из ${pages.length}` : name;
    if (!many) return;
    d.querySelector(".recap-nav span").textContent = `${at + 1} из ${pages.length}`;
    d.querySelector('[data-r="prev"]').disabled = !at;
    d.querySelector('[data-r="next"]').disabled = at === pages.length - 1;
  };
  turn(0);
  document.querySelector("#app").append(d);
  d.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "ArrowRight") turn(at + 1); else if (e.key === "ArrowLeft") turn(at - 1); });
  d.addEventListener("close", () => d.remove());
  d.addEventListener("click", async (e) => {
    const what = e.target.closest("[data-r]")?.dataset.r;
    if (e.target === d || what === "close") return d.close();
    if (what === "prev" || what === "next") return turn(at + (what === "next" ? 1 : -1));
    try {
      if (what === "copy") {
        const blob = await new Promise((r) => pages[at].toBlob(r, "image/png"));
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        toast("Карточка скопирована, вставьте её в чат");
      } else if (what === "save") {
        let path = "";
        for (const [i, c] of pages.entries()) path = await invoke("save_picture", { name: many ? `${file}-${i + 1}` : file, png: c.toDataURL().split(",")[1] });
        toast(many ? "Карточки сохранены в папку «Изображения»" : "Сохранено: " + path);
      }
    } catch (err) { toast("Не получилось: " + err); }
  });
  d.showModal();
}
