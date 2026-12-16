// A vertical video of a part of the track, for TikTok or Shorts: cover, wave,
// title, and the sound exactly as it plays (speed, reverb, bass). Recorded in
// real time from a canvas and the audio graph.

import { invoke, art, fmtTime, esc } from "./api.js";

const W = 1080, H = 1920, MAX = 60;
const MIME = ["video/mp4;codecs=avc1.640028,mp4a.40.2", "video/mp4;codecs=avc1,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm"];

function load(src) {
  return new Promise((res) => {
    if (!src) return res(null);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => res(img);
    img.onerror = () => res(null);
    img.src = src;
  });
}

function fit(g, text, max) {
  if (g.measureText(text).width <= max) return text;
  while (text.length > 1 && g.measureText(text + "…").width > max) text = text.slice(0, -1);
  return text + "…";
}

function backdrop(t, img) {
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d");
  g.fillStyle = "#111318"; g.fillRect(0, 0, W, H);
  if (img) {
    g.filter = "blur(70px)";
    g.drawImage(img, (W - H) / 2 - 140, -140, H + 280, H + 280);
    g.filter = "none";
    g.fillStyle = "rgba(10,11,14,.58)"; g.fillRect(0, 0, W, H);
    const s = 800, x = (W - s) / 2, y = 300;
    g.save(); g.beginPath(); g.roundRect(x, y, s, s, 48); g.clip();
    g.drawImage(img, x, y, s, s); g.restore();
  }
  g.textAlign = "center";
  g.fillStyle = "#fff";
  g.font = '600 62px "Unbounded", sans-serif';
  g.fillText(fit(g, t.title || "", 940), W / 2, 1240);
  g.fillStyle = "rgba(255,255,255,.66)";
  g.font = '500 42px "Onest", sans-serif';
  g.fillText(fit(g, t.user?.username || "", 900), W / 2, 1312);
  return c;
}

function frame(g, bg, peaks, p) {
  g.drawImage(bg, 0, 0);
  const n = peaks.length, x0 = 100, w = W - 200, step = w / n, mid = 1500, h = 220;
  for (let i = 0; i < n; i++) {
    const bh = Math.max(10, peaks[i] * h);
    g.fillStyle = (i + 0.5) / n <= p ? "#FF5500" : "rgba(255,255,255,.28)";
    g.beginPath(); g.roundRect(x0 + i * step + step * 0.22, mid - bh / 2, step * 0.56, bh, step * 0.28); g.fill();
  }
}

function slice(all, from, to, n = 64) {
  return Array.from({ length: n }, (_, i) => {
    if (!all?.length) return 0.25;
    const a = Math.floor((from + (to - from) * i / n) * all.length), b = Math.max(a + 1, Math.floor((from + (to - from) * (i + 1) / n) * all.length));
    let m = 0;
    for (let j = a; j < b && j < all.length; j++) m = Math.max(m, all[j]);
    return m;
  });
}

const toBase64 = (blob) => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result).slice(String(r.result).indexOf(";base64,") + 8));
  r.onerror = () => rej(r.error);
  r.readAsDataURL(blob);
});

let dialog = null;

export async function open(player, say) {
  if (dialog) return;
  const t = player.current;
  if (!t || !player.attached || !player.duration) return say("Сначала включите трек");
  const dur = player.duration;
  let a, b;
  if (player.loop?.b != null) ({ a, b } = player.loop);
  else { a = Math.min(player.time, Math.max(0, dur - 15)); b = Math.min(dur - 0.3, a + 15); }
  b = Math.min(b, a + MAX * player.rate);
  const seconds = Math.round((b - a) / player.rate);

  const d = dialog = document.createElement("dialog");
  d.className = "clip";
  d.innerHTML = `<canvas width="${W}" height="${H}"></canvas>
    <div class="clip-side"><h3>Клип</h3>
      <p>${esc(fmtTime(a))} – ${esc(fmtTime(b))}, ${seconds} с. Чтобы выбрать другой кусок, закройте окно и выделите его кнопкой A–B или Shift и мышью по волне.</p>
      <p class="clip-note" role="status">Запись идёт в реальном времени, трек проиграется один раз.</p>
      <div class="ask-actions"><button class="btn btn-ghost" type="button" data-x>Отмена</button><button class="btn btn-signal" type="button" data-go>Записать</button></div>
    </div>`;
  document.querySelector("#app").append(d);
  const canvas = d.querySelector("canvas"), g = canvas.getContext("2d");
  const note = d.querySelector(".clip-note"), go = d.querySelector("[data-go]");
  let stop = null, closed = false;
  d.addEventListener("keydown", (e) => e.stopPropagation());
  d.addEventListener("close", () => { closed = true; stop?.(false); d.remove(); dialog = null; });
  d.querySelector("[data-x]").addEventListener("click", () => d.close());
  d.showModal();

  const [img, all] = await Promise.all([
    load(art(t)),
    t.waveform_url ? invoke("waveform", { url: t.waveform_url, bars: 800 }).catch(() => null) : null,
    document.fonts.ready,
  ]);
  if (closed) return;
  const bg = backdrop(t, img), peaks = slice(all, a / dur, b / dur);
  frame(g, bg, peaks, 0);

  go.addEventListener("click", async () => {
    if (player.current !== t || !player.attached) { note.textContent = "Трек уже сменился. Откройте клип заново."; return; }
    go.disabled = true;
    note.textContent = "Записываю…";
    const mime = MIME.find((m) => MediaRecorder.isTypeSupported(m));
    const eng = player.engine, dest = eng.ctx.createMediaStreamDestination();
    player.hold = true;
    player.clearLoop();
    player.pause();
    player.setTime(a);
    eng.out.connect(dest);
    const stream = new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...dest.stream.getAudioTracks()]);
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6e6, audioBitsPerSecond: 192e3 });
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    let timer = 0, finished = false;
    const end = () => {
      clearInterval(timer);
      player.pause();
      player.hold = false;
      try { eng.out.disconnect(dest); } catch {}
      stream.getTracks().forEach((x) => x.stop());
    };
    stop = (keep) => {
      if (finished) return;
      finished = true;
      if (rec.state === "inactive") { end(); return; }
      rec.onstop = async () => {
        end();
        if (!keep) return;
        note.textContent = "Сохраняю…";
        try {
          const blob = new Blob(chunks, { type: mime });
          const name = `${t.user?.username || "SoundClaude"} - ${t.title || "clip"}`;
          const path = await invoke("save_clip", { name, ext: mime.startsWith("video/mp4") ? "mp4" : "webm", data: await toBase64(blob) });
          note.textContent = "Готово. Видео лежит в папке: " + path;
          say("Клип сохранён");
          d.querySelector("[data-x]").textContent = "Закрыть";
        } catch (e) { note.textContent = "Не получилось сохранить видео: " + e; }
      };
      rec.stop();
    };
    try {
      await player.play();
    } catch { stop(false); note.textContent = "Не получилось включить трек для записи."; go.disabled = false; return; }
    if (closed) { stop(false); return; }
    rec.start(500);
    const began = performance.now();
    const tick = () => {
      if (finished) return;
      if (player.current !== t) { stop(false); note.textContent = "Трек сменился, запись остановлена."; return; }
      const now = player.time;
      frame(g, bg, peaks, (now - a) / (b - a));
      if (now >= b || player.audio.ended || performance.now() - began > (MAX + 15) * 1000) return stop(true);
    };
    // a timer, not animation frames: those stop as soon as the window is covered
    timer = setInterval(tick, 33);
  });
}
