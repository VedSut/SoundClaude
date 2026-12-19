// The SoundClaude site: one small player, written out in code (no audio files),
// drives the window, the sound panel, the phone and the mini player.
(() => {
"use strict";
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const root = document.documentElement;
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));

// ---------------------------------------------------------------- motion
// "Reduce motion" in the system drops the big things: the intro, smooth scrolling,
// the pop of the mini player. The switch in the footer stills the waves as well.
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
let calm = store.get("site.calm") === "1";
function setCalm(on) { calm = on; root.classList.toggle("calm", on); $("#calm").setAttribute("aria-pressed", on); }
$("#calm").onclick = () => { setCalm(!calm); store.set("site.calm", calm ? "1" : "0"); };
setCalm(calm);

// ---------------------------------------------------------------- tunes
// 16 bars of 16 steps. Degrees are semitones from the tune's root.
const BARS = 16, STEPS = BARS * 16;
const TUNES = [
  { name: "Бетон", about: "Тяжёлый бит и холодные аккорды", bpm: 92, root: 41, chords: [[0, 3, 7, 10], [-4, 0, 3, 7], [-2, 2, 5, 8], [-5, -2, 2, 5]], kick: "x.....x...x.....", snare: "....x.......x..x", hat: "x.x.x.x.x.x.xxx.", bass: "x..x..x...x..x..", lead: "x.....x..x..x...", mel: [12, 15, 10, 7, 12, 17, 15, 10] },
  { name: "Ночная смена", about: "Медленный лоу-фай для последнего автобуса", bpm: 76, root: 38, chords: [[0, 4, 7, 11], [-3, 0, 4, 7], [-7, -3, 0, 4], [-5, -1, 2, 5]], kick: "x......x..x.....", snare: "....x.......x...", hat: "x.x.x.xx.x.x.x.x", bass: "x.....x.....x...", lead: "..x...x.....x...", mel: [16, 14, 11, 7, 9, 11, 14, 11] },
  { name: "Сигнал", about: "Быстрый, чтобы проверить колонки", bpm: 128, root: 45, chords: [[0, 3, 7], [0, 3, 8], [-2, 3, 7], [-4, 0, 3]], kick: "x...x...x...x...", snare: "....x.......x...", hat: "..x...x...x...xx", bass: "..xx..xx..xx..xx", lead: "x..x..x.x..x..x.", mel: [12, 15, 19, 15, 12, 10, 12, 22] },
];
// which parts play in each of the four 4-bar sections
const FORM = [{ chord: 1, hat: 1 }, { chord: 1, hat: 1, kick: 1, snare: 1, bass: 1 }, { chord: 1, hat: 1, kick: 1, snare: 1, bass: 1, lead: 1 }, { chord: 1, bass: 1, lead: 1, kick: 1 }];
const LOUD = [.38, .72, 1, .62];
function peaksOf(k, n) {
  let seed = 7 + k * 31;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  return Array.from({ length: n }, (_, i) => {
    const x = i / n, sec = LOUD[Math.min(3, Math.floor(x * 4))];
    const edge = Math.min(1, x * 14 + .25, (1 - x) * 9 + .06);
    return Math.max(.05, sec * edge * (.45 + .55 * rnd()) * (i % 4 ? .85 : 1));
  });
}
const PEAKS = TUNES.map((_, k) => peaksOf(k, 200));

// ---------------------------------------------------------------- engine
const P = { tune: 0, pos: 0, playing: false, rate: 1, verb: 0, bass: 0, vol: .7, moved: false, used: false };
let ac, bus, master, shelf, wet, thin, meter, bins, noise, anchorT = 0, next = 0, timer = 0;
const stepLen = () => 60 / TUNES[P.tune].bpm / 4 / P.rate;
const now = () => P.playing && ac ? P.pos + Math.max(0, ac.currentTime - anchorT) / stepLen() : P.pos;
const duration = (k = P.tune) => STEPS * 60 / TUNES[k].bpm / 4;

function build() {
  ac = new (window.AudioContext || window.webkitAudioContext)();
  bus = ac.createGain(); shelf = ac.createBiquadFilter(); shelf.type = "lowshelf"; shelf.frequency.value = 110;
  thin = ac.createBiquadFilter(); thin.type = "highpass"; thin.frequency.value = 20;
  const room = ac.createConvolver(), len = ac.sampleRate * 2.8, ir = ac.createBuffer(2, len, ac.sampleRate);
  for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2.6; }
  room.buffer = ir; wet = ac.createGain();
  const limit = ac.createDynamicsCompressor(); limit.threshold.value = -10; limit.ratio.value = 12; limit.release.value = .12;
  master = ac.createGain(); meter = ac.createAnalyser(); meter.fftSize = 256; meter.smoothingTimeConstant = .7; bins = new Uint8Array(meter.frequencyBinCount);
  bus.connect(shelf); shelf.connect(thin); shelf.connect(room); room.connect(wet); wet.connect(thin);
  thin.connect(limit); limit.connect(meter); limit.connect(master); master.connect(ac.destination);
  noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
  const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  tune();
}
/** Puts the sliders' values into the graph. */
function tune() {
  if (!ac) return;
  const t = ac.currentTime, to = (p, v) => p.setTargetAtTime(v, t, .04);
  to(master.gain, P.vol ** 2); to(wet.gain, P.verb / 100 * .5); to(shelf.gain, P.bass);
  to(thin.frequency, P.moved ? 520 : 20);      // a phone's speaker has no bass
}
const hz = (n) => 440 * 2 ** ((n - 69) / 12) * P.rate;
function voice(type, f, t, len, vol, cut, glide) {
  const o = ac.createOscillator(), g = ac.createGain(), q = ac.createBiquadFilter();
  o.type = type; o.frequency.setValueAtTime(f, t); if (glide) o.frequency.exponentialRampToValueAtTime(glide, t + len * .45);
  q.type = "lowpass"; q.frequency.value = cut;
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + .006); g.gain.exponentialRampToValueAtTime(.0008, t + len);
  o.connect(q); q.connect(g); g.connect(bus); o.start(t); o.stop(t + len + .02);
}
function hiss(t, len, vol, type, f) {
  const s = ac.createBufferSource(), g = ac.createGain(), q = ac.createBiquadFilter();
  s.buffer = noise; s.playbackRate.value = P.rate; q.type = type; q.frequency.value = f * P.rate;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0008, t + len);
  s.connect(q); q.connect(g); g.connect(bus); s.start(t, Math.random() * .5, len + .02);
}
function strike(n, t) {
  const u = TUNES[P.tune], bar = Math.floor(n / 16), i = n % 16, on = FORM[Math.floor(bar / 4)], ch = u.chords[bar % 4], s = stepLen();
  if (on.kick && u.kick[i] === "x") voice("sine", 150 * P.rate, t, .32, .95, 4000, 44 * P.rate);
  if (on.snare && u.snare[i] === "x") { hiss(t, .17, .34, "bandpass", 1900); voice("triangle", 190 * P.rate, t, .1, .3, 3000); }
  if (on.hat && u.hat[i] === "x") hiss(t, i % 4 === 2 ? .07 : .035, .13, "highpass", 7500);
  if (on.bass && u.bass[i] === "x") voice("triangle", hz(u.root + ch[0]), t, s * 2.6, .5, 520);
  if (on.chord && i === 0) for (const k of ch) for (const d of [-.06, .06]) voice("sawtooth", hz(u.root + 12 + k + d), t, s * 15.5, .06, 950);
  if (on.lead && u.lead[i] === "x") voice("square", hz(u.root + 12 + u.mel[(bar * 3 + (i >> 1)) % 8]), t, s * 3, .07, 1700);
}
function pump() {
  if (!P.playing) return;
  const ahead = document.hidden ? 1.6 : .14;                   // a hidden page gets one timer tick a second
  for (;;) {
    if (next >= STEPS) { if (now() >= STEPS - .05) { pick(P.tune + 1, true); } return; }
    const t = anchorT + (next - P.pos) * stepLen();
    if (t > ac.currentTime + ahead) return;
    if (t >= ac.currentTime - .05) strike(next, Math.max(t, ac.currentTime));
    next++;
  }
}
function anchor(pos) { P.pos = pos; if (ac) anchorT = ac.currentTime + .03; next = Math.ceil(pos - .001); }
async function play(on = !P.playing) {
  if (on === P.playing) return;
  if (on) {
    if (!ac) build();
    await ac.resume(); P.used = true; anchor(P.pos); P.playing = true; clearInterval(timer); timer = setInterval(pump, 30); pump();
  } else { P.pos = now() % STEPS; P.playing = false; clearInterval(timer); ac.suspend(); }
  paint();
}
function pick(k, start) { P.tune = (k + TUNES.length) % TUNES.length; anchor(0); paint(); if (start) play(true); }
function seek(x) { anchor(clamp(x, 0, .999) * STEPS); }
function setRate(r) { anchor(now() % STEPS); P.rate = r; }

// ---------------------------------------------------------------- the same state, everywhere
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
$("#tracks").innerHTML = TUNES.map((t, k) => `<li><button type="button" data-k="${k}"><svg class="art" aria-hidden="true"><use href="#c-${k}"/></svg><span><b>${t.name}</b><small>${t.about}</small></span><time>${clock(duration(k))}</time></button></li>`).join("");
function paint() {
  const t = TUNES[P.tune];
  $$("[data-title]").forEach((e) => e.textContent = t.name);
  $$("[data-art] use").forEach((e) => e.setAttribute("href", "#c-" + P.tune));
  $$("[data-play]").forEach((b) => { b.setAttribute("aria-label", P.playing ? "Пауза" : "Слушать"); $("use", b).setAttribute("href", P.playing ? "#i-pause" : "#i-play"); });
  $$("#tracks button").forEach((b, k) => { b.classList.toggle("on", k === P.tune); if (k === P.tune) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current"); });
  $("[data-dur]").textContent = clock(duration());
  mini();
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  if ("play" in b.dataset) play();
  else if ("next" in b.dataset) pick(P.tune + 1, P.playing);
  else if ("prev" in b.dataset) now() > 16 ? seek(0) : pick(P.tune - 1, P.playing);
  else if (b.dataset.k) +b.dataset.k === P.tune ? play() : pick(+b.dataset.k, true);
});
const fill = (r) => r.style.setProperty("--p", (r.value - r.min) / (r.max - r.min) * 100 + "%");
const vols = $$("[data-vol]");
vols.forEach((v) => v.oninput = () => { P.vol = v.value / 100; vols.forEach((x) => { x.value = v.value; fill(x); }); tune(); });

// sound panel
const kr = $("#k-rate"), kv = $("#k-verb"), kb = $("#k-bass");
function fx() {
  if (+kr.value !== P.rate) setRate(+kr.value);
  P.verb = +kv.value; P.bass = +kb.value;
  $("#o-rate").textContent = String(P.rate).replace(".", ",") + "×"; $("#o-verb").textContent = P.verb + "%"; $("#o-bass").textContent = (P.bass ? "+" : "") + P.bass + " дБ";
  [kr, kv, kb].forEach(fill);
  $$("#presets button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.fx === [P.rate, P.verb, P.bass].join()));
  tune();
}
[kr, kv, kb].forEach((k) => k.oninput = fx);
$("#presets").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; [kr.value, kv.value, kb.value] = b.dataset.fx.split(","); fx(); play(true); };

// phone
$("#move").onclick = () => {
  P.moved = !P.moved; tune();
  $("#move").textContent = P.moved ? "Вернуть на компьютер" : "Продолжить на телефоне"; $("#move").setAttribute("aria-pressed", P.moved);
  $("#where").textContent = P.moved ? "Играет на телефоне" : "Играет на компьютере"; $(".stage2").classList.toggle("moved", P.moved);
  play(true);
};

// ---------------------------------------------------------------- waves
let ink = {};
const readInk = () => { const c = getComputedStyle(root); ink = { base: c.getPropertyValue("--wave").trim(), played: c.getPropertyValue("--signal").trim() }; };
readInk();
const shown = new WeakMap();
const eye = new IntersectionObserver((es) => es.forEach((e) => { const w = shown.get(e.target); w.on = e.isIntersecting; if (w.on) kick(); }));
class Wave {
  constructor(id, o = {}) {
    this.c = $(id); this.g = this.c.getContext("2d"); this.o = o; this.x = []; this.v = []; this.near = -1; this.on = false;
    shown.set(this.c, this); eye.observe(this.c);
    new ResizeObserver(() => { this.size(); kick(); }).observe(this.c); this.size();
    this.c.addEventListener("pointermove", (e) => { this.near = e.offsetX / this.w; if (this.drag) seek(this.near); kick(); });
    this.c.addEventListener("pointerleave", () => { this.near = -1; });
    if (o.seek) {
      this.c.addEventListener("pointerdown", (e) => { this.drag = true; this.c.setPointerCapture(e.pointerId); seek(e.offsetX / this.w); kick(); });
      for (const n of ["pointerup", "pointercancel"]) this.c.addEventListener(n, () => { this.drag = false; });
      this.c.addEventListener("keydown", (e) => { const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (d) { e.preventDefault(); seek(now() / STEPS + d * .05); kick(); } });
    }
  }
  size() {
    const r = this.c.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1);
    this.w = r.width; this.h = r.height; this.c.width = r.width * d; this.c.height = r.height * d; this.g.setTransform(d, 0, 0, d, 0, 0);
    this.n = Math.max(1, Math.floor(this.w / (this.o.step || 6)));
    while (this.x.length < this.n) { this.x.push(0); this.v.push(0); }
  }
  /** Returns whether anything still moves. */
  draw(dt, at) {
    const { g, n, w, h } = this, step = w / n, bar = step * .58, pk = PEAKS[P.tune];
    let busy = false;
    g.clearRect(0, 0, w, h);
    for (let i = 0; i < n; i++) {
      let to = pk[Math.floor(i / n * pk.length)] * .86;
      if (P.playing && !calm) to *= .72 + .62 * bins[2 + Math.floor(Math.abs(i / n - at) * 90) % 60] / 255;
      if (this.near >= 0 && !calm) to += .3 * Math.max(0, 1 - Math.abs(i / n - this.near) * w / 60);
      to = Math.min(1, to);
      if (calm) this.x[i] = to;
      else {
        this.v[i] += (150 * (to - this.x[i]) - 14 * this.v[i]) * dt; this.x[i] += this.v[i] * dt;
        if (Math.abs(this.v[i]) > .002 || Math.abs(to - this.x[i]) > .002) busy = true;
      }
      const b = Math.max(Math.min(3, h), clamp(this.x[i]) * h);
      g.fillStyle = i / n < at ? this.o.played || ink.played : this.o.base || ink.base;
      g.beginPath(); g.roundRect(i * step, (h - b) / 2, bar, b, Math.min(bar, b) / 2); g.fill();
    }
    return busy;
  }
}
if (!CanvasRenderingContext2D.prototype.roundRect) CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h) { this.rect(x, y, w, h); };
const waves = [new Wave("#w-card"), new Wave("#w-dock", { seek: true, step: 5 }), new Wave("#w-sound", { step: 8 }), new Wave("#w-pc", { step: 5 }), new Wave("#w-mini", { step: 5 }), new Wave("#w-get", { step: 12, base: "#000", played: "#fff" })];
let raf = 0, last = 0, lastSec = -1;
function kick() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } }
function frame(t) {
  raf = 0;
  const dt = Math.min(.033, (t - last) / 1000), at = clamp(now() / STEPS); last = t;
  if (P.playing) meter.getByteFrequencyData(bins);
  let busy = false;
  for (const w of waves) if (w.on) busy = w.draw(dt, at) || busy;
  const sec = Math.floor(at * duration());
  if (sec !== lastSec) { lastSec = sec; $("[data-time]").textContent = clock(sec); const s = $("#w-dock"); s.setAttribute("aria-valuenow", Math.round(at * 100)); s.setAttribute("aria-valuetext", `${clock(sec)} из ${clock(duration())}`); }
  if (P.playing || busy) raf = requestAnimationFrame(frame);
}

// the window's player leaves as a mini player, like in the app
let winSeen = true;
function mini() { const m = $("#mini"), hide = winSeen || !P.used; if (m.hidden !== hide) m.hidden = hide; kick(); }
new IntersectionObserver(([e]) => { winSeen = e.isIntersecting; mini(); }).observe($("#win"));

// ---------------------------------------------------------------- themes
const THEMES = [["light", "Светлая", "Холодный бетон и оранжевый сигнал"], ["dark", "Тёмная", "Тот же бетон, но ночью"], ["oled", "OLED", "Чистый чёрный для хороших экранов"], ["sakura", "Сакура", "Розовая и круглая"], ["term", "Терминал", "Консольный плеер из девяностых"], ["xmas", "Merry Christmas", "Ёлка, золото и красный"]];
const bars = (k) => { const n = 26, p = peaksOf(k, n); return `<svg viewBox="0 0 ${n * 6} 30" preserveAspectRatio="none" aria-hidden="true">${p.map((v, i) => `<rect x="${i * 6}" y="${15 - v * 14}" width="3.400" height="${v * 28}" rx="1.500" fill="var(--${i < 11 ? "signal" : "wave"})"/>`).join("")}</svg>`; };
$("#theme-list").innerHTML = THEMES.map(([id, name, say], k) => `<button class="th" type="button" data-theme="${id}" data-set="${id}"><b>${name}</b><small>${say}</small><span class="th-dock"><i></i>${bars(k)}</span></button>`).join("");
function setTheme(id) {
  root.dataset.theme = id;
  $$("[data-set]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.set === id));
  readInk(); $("meta[name=theme-color]").content = getComputedStyle(root).getPropertyValue("--canvas").trim(); kick();
}
$("#theme-list").onclick = (e) => {
  const b = e.target.closest("[data-set]"); if (!b) return;
  // fonts change with the theme and so does the height above: keep the card under the finger
  const was = b.getBoundingClientRect().top; setTheme(b.dataset.set); store.set("site.theme", b.dataset.set);
  const keep = () => scrollBy({ top: b.getBoundingClientRect().top - was, behavior: "instant" });
  keep(); const y = scrollY; document.fonts?.ready.then(() => { if (Math.abs(scrollY - y) < 2) keep(); });
};
setTheme(root.dataset.theme);

// ---------------------------------------------------------------- two tastes
const GENRES = ["фонк", "техно", "эмбиент", "рэп", "дрейн", "метал", "хаус", "инди"];
const likes = [new Set([0, 3, 4]), new Set([0, 1, 4, 6])];
[$("#t-me"), $("#t-fr")].forEach((box, who) => {
  box.innerHTML = GENRES.map((g, i) => `<button type="button" data-g="${i}">${g}</button>`).join("");
  box.onclick = (e) => { const b = e.target.closest("[data-g]"); if (!b) return; const s = likes[who], g = +b.dataset.g; s.has(g) ? s.delete(g) : s.add(g); taste(); };
});
let pctNow = 0, pctRun = 0;
function taste() {
  const [a, b] = likes, both = [...a].filter((g) => b.has(g));
  // the same cosine the app uses for artists and genres
  const pct = a.size && b.size ? Math.round(100 * both.length / Math.sqrt(a.size * b.size)) : 0;
  [$("#t-me"), $("#t-fr")].forEach((box, who) => $$("button", box).forEach((x, g) => { x.setAttribute("aria-pressed", likes[who].has(g)); x.classList.toggle("both", a.has(g) && b.has(g)); }));
  $("#pct-say").textContent = !a.size || !b.size ? "Выберите хотя бы по одному жанру." : pct === 100 ? "Вы точно не один человек?" : pct >= 70 ? "Можно брать одни наушники на двоих." : pct >= 40 ? `Сойдётесь на этом: ${both.map((g) => GENRES[g]).join(", ")}.` : pct ? "В машине за музыку лучше не драться." : "Ничего общего. Зато есть что показать друг другу.";
  const from = pctNow, t0 = performance.now(), run = ++pctRun;
  if (calm) { pctNow = pct; $("#pct").textContent = pct + "%"; return; }
  (function tick() { if (run !== pctRun) return; const k = clamp((performance.now() - t0) / 450); pctNow = from + (pct - from) * (1 - (1 - k) ** 3); $("#pct").textContent = Math.round(pctNow) + "%"; if (k < 1) requestAnimationFrame(tick); })();
}

// ---------------------------------------------------------------- downloads
fetch("https://api.github.com/repos/VedSut/SoundClaude/releases/latest").then((r) => r.ok ? r.json() : Promise.reject()).then((r) => {
  const find = (re) => r.assets.find((a) => re.test(a.name) && a.browser_download_url.startsWith("https://github.com/VedSut/SoundClaude/"));
  const win = find(/setup\.exe$/), apk = find(/\.apk$/), mb = (a) => (a.size / 1048576).toFixed(1).replace(".", ",") + " МБ";
  if (win) $$("[data-dl=win]").forEach((a) => a.href = win.browser_download_url);
  if (apk) $$("[data-dl=apk]").forEach((a) => a.href = apk.browser_download_url);
  if (win && apk) $("#ver").textContent = `Версия ${r.tag_name.replace(/^v/, "")}. Windows: ${mb(win)}, Android: ${mb(apk)}. Дальше приложение само скажет об обновлениях.`;
}).catch(() => { /* the links already lead to the releases page */ });

// ---------------------------------------------------------------- intro: line, wave, word, the page opens as a circle
function intro() {
  if ($("#intro")) return;
  const box = document.createElement("div"); box.id = "intro"; box.setAttribute("aria-hidden", "true"); box.innerHTML = "<canvas></canvas><div></div>";
  document.body.append(box);
  const c = $("canvas", box), g = c.getContext("2d"), W = innerWidth, H = innerHeight, d = Math.min(2, devicePixelRatio || 1), n = W < 700 ? 44 : 84;
  c.width = W * d; c.height = H * d; g.scale(d, d);
  const pk = PEAKS[0], x = new Float32Array(n), v = new Float32Array(n), hit = new Uint8Array(n), L = W * .07, I = W * .86, cy = H * .4, hh = Math.min(H * .32, 320);
  const letters = [..."SoundClaude"].map((ch) => { const s = document.createElement("span"); s.textContent = ch; s.style.transform = "translateY(115%)"; $("div", box).append(s); return s; });
  letters.forEach((s, i) => s.animate([{ transform: "translateY(115%)" }, { transform: "none" }], { duration: 700, delay: 750 + i * 36, easing: "cubic-bezier(.16,1,.3,1)", fill: "forwards" }));
  const T0 = performance.now(); let skip = 0, prev = T0;
  const jump = () => { skip ||= Math.max(0, 2350 - (performance.now() - T0)); };
  box.onclick = jump; addEventListener("keydown", jump, { once: true });
  (function tick(t) {
    const ms = t - T0 + skip, dt = Math.min(.033, (t - prev) / 1000); prev = t;
    g.clearRect(0, 0, W, H);
    const line = 1 - 2 ** (-10 * clamp(ms / 500));
    const sw = clamp((ms - 1150) / 1050), played = sw < .5 ? 4 * sw ** 3 : 1 - (-2 * sw + 2) ** 3 / 2;
    if (ms < 420) { g.fillStyle = "#000"; g.fillRect(L + I / 2 * (1 - line), cy - 2, I * line, 4); }
    else for (let i = 0; i < n; i++) {
      const far = Math.abs(i / (n - 1) - .5) * 2, to = Math.max(.1, pk[Math.floor(i / n * 200)]);
      if (ms > 420 + far * 300) { v[i] += (125 * (to - x[i]) - 8.5 * v[i]) * dt; x[i] += v[i] * dt; }
      if (!hit[i] && sw > 0 && i / n <= played) { hit[i] = 1; v[i] += 2.4 * to; }
      const b = Math.max(4, x[i] * hh), w = I / n * .55;
      g.fillStyle = hit[i] ? "#fff" : "#000"; g.beginPath(); g.roundRect(L + i * I / n, cy - b / 2, w, b, w / 2); g.fill();
    }
    const out = clamp((ms - 2350) / 700);
    if (out > 0) {                       // a hole grows from the end of the wave
      const e = out < .5 ? 4 * out ** 3 : 1 - (-2 * out + 2) ** 3 / 2, r = e * Math.hypot(W, H);
      box.style.pointerEvents = "none";
      box.style.clipPath = `path(evenodd, "M0 0H${W}V${H}H0Z M${L + I - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z")`;
    }
    if (out < 1) requestAnimationFrame(tick); else box.remove();
  })(T0);
}
$("[data-intro]").addEventListener("click", intro);
let seen = null; try { seen = sessionStorage.getItem("site.intro"); sessionStorage.setItem("site.intro", "1"); } catch { /* fine */ }
if (!calm && !reduced && !seen && !location.hash) intro();

// ---------------------------------------------------------------- start
const h = new Date().getHours();
$("#hello").textContent = h < 5 ? "Доброй ночи" : h < 12 ? "Доброе утро" : h < 18 ? "Добрый день" : "Добрый вечер";
vols.forEach(fill); fx(); taste(); paint();
})();
