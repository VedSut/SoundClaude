// First-launch intro. One orchestrated sequence, about 3.8 s:
//  1. a black line draws itself across a full-bleed orange screen
//  2. the line breaks into a waveform; every bar springs up from the centre out
//  3. the wordmark rises from a mask while a playhead "plays" the wave white
//  4. the app opens as a circle from the end of the wave, and the bars fly
//     into their place on the next screen, where they stay.

import { Spring, reduceMotion, roundBar } from "./wave.js";

const easeOutExpo = (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeInOutQuart = (t) => (t < 0.5 ? 8 * t ** 4 : 1 - Math.pow(-2 * t + 2, 4) / 2);
const clamp01 = (t) => Math.max(0, Math.min(1, t));
const lerp = (a, b, t) => a + (b - a) * t;
const mix = (c1, c2, t) => {
  const p = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const a = p(c1), b = p(c2);
  return `rgb(${a.map((v, i) => Math.round(lerp(v, b[i], t))).join(",")})`;
};

const T = { line: 0, bars: 560, word: 950, sweep: 1500, sweepEnd: 2700, exit: 2850, fly: 820, end: 3800 };

/**
 * @param {{peaks:number[], target?:HTMLCanvasElement, targetWave?:import('./wave.js').Wave, targetColor?:string, onReveal?:()=>void, speed?:number}} o
 *   speed: 1 on the first launch, a little faster on later ones.
 * @returns {Promise<void>}
 */
export function playIntro(o) {
  const intro = document.getElementById("intro");
  const canvas = document.getElementById("intro-canvas");
  const skip = document.querySelector(".intro-skip");
  const app = document.getElementById("app");
  const body = document.body;
  const k = o.speed || 1;              // playback rate of the whole sequence
  const ms = (v) => v / k;            // a duration at that rate

  const finish = () => {
    intro.remove(); canvas.remove(); skip.remove();
    body.classList.remove("intro-running", "intro-ready", "booting");
    app.getAnimations().forEach((a) => a.cancel());   // or the circle stays, sized for the window at launch
    app.style.clipPath = "";
    if (o.target) o.target.style.visibility = "";
  };

  if (reduceMotion()) {
    o.onReveal && o.onReveal();
    finish();
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    body.classList.add("intro-running");
    const ctx = canvas.getContext("2d");
    const dpr = devicePixelRatio || 1;
    const W = innerWidth, H = innerHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const peaks = o.peaks;
    const n = peaks.length;
    // intro geometry
    const ix = W * 0.07, iw = W * 0.86, ih = Math.min(H * 0.36, 340), icy = H * 0.38;
    const istep = iw / n, ibw = Math.max(2, istep * 0.52);
    // landing geometry (measured while the app is laid out but hidden)
    let land = null;
    if (o.target) {
      const r = o.target.getBoundingClientRect();
      if (r.width > 0) {
        const tstep = r.width / n;
        land = { x: r.left, w: r.width, h: r.height, cy: r.top + r.height / 2, step: tstep,
          bw: Math.max(1, Math.min(o.targetWave?.bar ?? 4, tstep - (o.targetWave?.gap ?? 2) * 0.6)),
          minH: o.targetWave?.minH ?? 2 };
        o.target.style.visibility = "hidden";
      }
    }
    const springs = peaks.map((p) => { const s = new Spring(0, 125, 8.5); s.t = p; return s; });
    const kicked = new Array(n).fill(false);

    // wordmark letters
    const word = intro.querySelector(".intro-letters");
    const text = word.textContent;
    word.textContent = "";
    const letters = [...text].map((ch) => { const s = document.createElement("span"); s.className = "ch"; s.textContent = ch; word.append(s); return s; });

    let t0 = performance.now();
    let revealed = false, exited = false, wordShown = false;
    const originX = ix + iw, originY = icy;

    const showWord = () => {
      wordShown = true;
      letters.forEach((s, i) => s.animate([{ transform: "translateY(110%)" }, { transform: "translateY(0)" }],
        { duration: ms(760), delay: ms(i * 42), easing: "cubic-bezier(.16,1,.3,1)", fill: "forwards" }));
    };
    const hideWord = () => {
      letters.forEach((s, i) => s.animate([{ transform: "translateY(0)" }, { transform: "translateY(-115%)" }],
        { duration: ms(420), delay: ms(i * 22), easing: "cubic-bezier(.7,0,.84,0)", fill: "forwards" }));
    };
    const reveal = () => {
      revealed = true;
      body.classList.remove("booting");
      o.onReveal && o.onReveal();
      const R = Math.hypot(Math.max(originX, W - originX), Math.max(originY, H - originY));
      app.animate([{ clipPath: `circle(0px at ${originX}px ${originY}px)` }, { clipPath: `circle(${R}px at ${originX}px ${originY}px)` }],
        { duration: ms(900), easing: "cubic-bezier(.65,0,.35,1)", fill: "forwards" });
    };

    const skipTo = () => { const now = performance.now(); if ((now - t0) * k < T.exit) t0 = now - ms(T.exit); };
    skip.onclick = skipTo;
    addEventListener("keydown", skipTo, { once: true });
    setTimeout(() => body.classList.add("intro-ready"), ms(700));

    let last = performance.now();
    const frame = (now) => {
      const t = (now - t0) * k;          // timeline time: T.* stay in first-launch units
      const dt = Math.min(0.033, (now - last) / 1000) * k; last = now;
      ctx.clearRect(0, 0, W, H);

      if (t >= T.word && !wordShown) showWord();
      if (t >= T.exit && !exited) { exited = true; if (!wordShown) showWord(); hideWord(); }
      if (t >= T.exit + 60 && !revealed) reveal();

      // 1. the line
      if (t < T.bars + 120) {
        const half = easeOutExpo(clamp01((t - T.line) / 700)) * iw / 2;
        ctx.fillStyle = "#000";
        roundBar(ctx, ix + iw / 2 - half, icy - 2, half * 2, 4);
        if (t < T.bars) { frame.raf = requestAnimationFrame(frame); return; }
      }

      // 2..4. bars
      const playX = ix + iw * easeInOutCubic(clamp01((t - T.sweep) / (T.sweepEnd - T.sweep)));
      for (let i = 0; i < n; i++) {
        const s = springs[i];
        const dist = Math.abs(i - (n - 1) / 2) / ((n - 1) / 2);
        if (t >= T.bars + dist * 380) s.step(dt);
        const bx = ix + i * istep + (istep - ibw) / 2;
        if (!kicked[i] && t > T.sweep && bx <= playX) { kicked[i] = true; s.v += 2.4 * s.t; }
      }
      const flyT = clamp01((t - T.exit - 80) / T.fly);
      for (let i = 0; i < n; i++) {
        const s = springs[i];
        const v = Math.max(0, s.x);
        let x = ix + i * istep + (istep - ibw) / 2;
        let bw = ibw;
        let bh = Math.max(4, v * ih);
        let cy = icy;
        let color = x + bw / 2 <= playX && t > T.sweep ? "#FFFFFF" : "#000000";
        if (flyT > 0) {
          const local = easeInOutQuart(clamp01((flyT * (T.fly + 160) - (i / n) * 160) / T.fly));
          if (land) {
            const tx = land.x + i * land.step + (land.step - land.bw) / 2;
            const th = Math.max(land.minH, Math.min(land.h, peaks[i] * land.h));
            x = lerp(x, tx, local); bw = lerp(bw, land.bw, local);
            bh = lerp(bh, th, local); cy = lerp(cy, land.cy, local);
            color = mix("#FFFFFF", o.targetColor || "#2A2D33", clamp01(local * 1.4 - 0.2));
          } else {
            ctx.globalAlpha = 1 - local;
            cy = lerp(cy, H + 40, local);
          }
        }
        ctx.fillStyle = color;
        roundBar(ctx, x, cy - bh / 2, bw, bh);
      }
      ctx.globalAlpha = 1;
      // playhead
      if (t > T.sweep && t < T.sweepEnd + 120) {
        ctx.fillStyle = "#000";
        ctx.globalAlpha = 1 - clamp01((t - T.sweepEnd) / 120);
        ctx.fillRect(playX - 1, icy - ih / 2 - 18, 2, ih + 36);
        ctx.globalAlpha = 1;
      }

      if (t < T.end) frame.raf = requestAnimationFrame(frame);
      else { finish(); resolve(); }
    };
    frame.raf = requestAnimationFrame(frame);
  });
}
