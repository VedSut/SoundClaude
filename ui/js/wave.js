// Waveform renderer: rounded bars on a canvas, each bar driven by a spring
// so new data, hover and seeking all move physically instead of snapping.

// Motion follows the app's own "Сдержанные анимации" setting only. Windows'
// "Show animations" switch is often turned off by PC tune-up tools for speed,
// and following it left the app with no animation at all.
export const reduceMotion = () => localStorage.getItem("sc.calm") === "1";

// Deterministic "song-shaped" peaks used by the intro and the sign-in screen.
export function signaturePeaks(n) {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const out = [];
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1);
    const env = Math.min(1, x * 5) * Math.min(1, (1 - x) * 3.2);   // fade in / out
    const phrase = 0.62 + 0.38 * Math.sin(x * Math.PI * 3.1 - 0.6);  // verses and drops
    const v = env * phrase * (0.42 + 0.58 * rnd());
    out.push(Math.max(0.05, Math.min(1, v)));
  }
  return out;
}

export class Spring {
  constructor(x = 0, k = 170, c = 15) { this.x = x; this.v = 0; this.t = x; this.k = k; this.c = c; }
  step(dt) {
    const a = this.k * (this.t - this.x) - this.c * this.v;
    this.v += a * dt; this.x += this.v * dt;
    if (Math.abs(this.v) < 0.0004 && Math.abs(this.t - this.x) < 0.0004) { this.x = this.t; this.v = 0; return false; }
    return true;
  }
}

export class Wave {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{bar?:number, gap?:number, colors?:object, interactive?:boolean, onSeek?:(p:number)=>void, minH?:number}} o
   */
  constructor(canvas, o = {}) {
    this.c = canvas;
    this.ctx = canvas.getContext("2d");
    this.bar = o.bar ?? 3;
    this.gap = o.gap ?? 2;
    this.minH = o.minH ?? 2;
    this.colors = Object.assign({ base: "#AEB4BD", played: "#FF5500", hover: "#FFB892" }, o.colors);
    this.onSeek = o.onSeek;
    this.onRegion = null;     // (a, b) in 0..1: Shift + drag marks a part
    this.region = null;       // { a, b }; b null: only the start is marked
    this.select = null;
    this.peaks = [];
    this.springs = [];
    this.lift = [];
    this.progress = 0;
    this.hover = -1;      // 0..1 or -1
    this.dragging = false;
    this.raf = 0;
    this.last = 0;
    this.alpha = 1;

    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
    if (o.interactive) this.bind();
  }

  get count() {
    const w = this.c.clientWidth || 600;
    return Math.max(24, Math.floor((w + this.gap) / (this.bar + this.gap)));
  }

  resize() {
    const dpr = devicePixelRatio || 1;
    const w = this.c.clientWidth, h = this.c.clientHeight;
    if (!w || !h) return;
    this.c.width = Math.round(w * dpr);
    this.c.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.source) this.fit(false);
    this.draw();
  }

  /** Set raw peaks (any length, 0..1). `animate` springs bars in left to right. */
  setPeaks(peaks, animate = true) {
    this.source = peaks && peaks.length ? peaks : null;
    this.fit(animate && !reduceMotion());
  }

  fit(animate) {
    const n = this.count;
    const src = this.source || new Array(n).fill(0.04);
    const peaks = [];
    for (let i = 0; i < n; i++) {
      const a = Math.floor(i * src.length / n), b = Math.max(a + 1, Math.floor((i + 1) * src.length / n));
      let m = 0; for (let j = a; j < b && j < src.length; j++) m = Math.max(m, src[j]);
      peaks.push(m);
    }
    const old = this.springs;
    this.peaks = peaks;
    this.springs = peaks.map((p, i) => {
      const s = new Spring(animate ? (old[i] ? old[i].x * 0.15 : 0) : p, 190, 13 + Math.random() * 3);
      s.t = p;
      s.delay = animate ? i * (420 / n) : 0;
      return s;
    });
    this.lift = peaks.map(() => new Spring(0, 260, 20));
    this.started = performance.now();
    this.kick();
  }

  setProgress(p) {
    p = Math.max(0, Math.min(1, p || 0));
    if (this.c.clientWidth > 0 && Math.abs(p - this.progress) * this.c.clientWidth < 0.5) return;
    this.progress = p;
    if (!this.raf) this.draw();
  }

  setRegion(r) { this.region = r; if (!this.raf) this.draw(); }

  bind() {
    const pos = (e) => {
      const r = this.c.getBoundingClientRect();
      return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    };
    this.c.addEventListener("pointermove", (e) => {
      this.hover = pos(e);
      if (this.select != null) this.region = { a: Math.min(this.select, this.hover), b: Math.max(this.select, this.hover) };
      else if (this.dragging) this.progress = this.hover;
      this.updateLift(); this.kick();
    });
    this.c.addEventListener("pointerleave", () => { if (!this.dragging) { this.hover = -1; this.updateLift(); this.kick(); } });
    this.c.addEventListener("pointerdown", (e) => {
      this.c.setPointerCapture(e.pointerId);
      if (e.shiftKey && this.onRegion) { this.select = pos(e); this.before = this.region; return; }
      this.dragging = true;
      this.hover = this.progress = pos(e); this.updateLift(); this.kick();
    });
    const end = (e) => {
      if (this.select != null) {
        const a = this.select, b = pos(e);
        this.select = null;
        this.setRegion(this.before);
        if (e.type === "pointerup" && Math.abs(b - a) > 0.005) this.onRegion(Math.min(a, b), Math.max(a, b));
        return;
      }
      if (!this.dragging) return;
      this.dragging = false;
      const p = pos(e);
      this.progress = p;
      this.onSeek && this.onSeek(p);
      // a seek sends a small ripple outward from the click point
      if (!reduceMotion()) {
        const i0 = Math.round(p * (this.springs.length - 1));
        this.springs.forEach((s, i) => { const d = Math.abs(i - i0); if (d < 14) s.v -= (14 - d) * 0.18 * s.t; });
      }
      this.kick();
    };
    this.c.addEventListener("pointerup", end);
    this.c.addEventListener("pointercancel", end);
  }

  updateLift() {
    const n = this.lift.length;
    this.lift.forEach((s, i) => {
      if (this.hover < 0 || reduceMotion()) { s.t = 0; return; }
      const d = Math.abs(i / (n - 1) - this.hover) * n;
      s.t = d < 10 ? Math.cos((d / 10) * Math.PI / 2) * 0.14 : 0;
    });
  }

  kick() {
    if (this.raf) return;
    this.last = performance.now();
    const loop = (now) => {
      const dt = Math.min(0.033, (now - this.last) / 1000);
      this.last = now;
      let moving = false;
      const since = now - this.started;
      for (const s of this.springs) {
        if (since < s.delay) { moving = true; continue; }
        if (s.step(dt)) moving = true;
      }
      for (const s of this.lift) if (s.step(dt)) moving = true;
      this.draw();
      this.raf = moving ? requestAnimationFrame(loop) : 0;
    };
    this.raf = requestAnimationFrame(loop);
  }

  draw() {
    const { ctx } = this;
    const w = this.c.clientWidth, h = this.c.clientHeight;
    if (!w || !h) return;
    ctx.clearRect(0, 0, w, h);
    const n = this.springs.length;
    if (!n) return;
    const step = w / n;
    const bw = Math.max(1, Math.min(this.bar, step - this.gap * 0.6));
    const playedX = this.progress * w;
    const hoverX = this.hover >= 0 ? this.hover * w : -1;
    const reg = this.region;
    for (let i = 0; i < n; i++) {
      const x = i * step + (step - bw) / 2;
      ctx.globalAlpha = this.alpha * (reg && reg.b != null && ((i + 0.5) / n < reg.a || (i + 0.5) / n > reg.b) ? 0.32 : 1);
      const v = Math.max(0, this.springs[i].x) * (1 + (this.lift[i] ? this.lift[i].x : 0));
      const bh = Math.max(this.minH, Math.min(h, v * h));
      const y = (h - bh) / 2;
      const cx = x + bw / 2;
      ctx.fillStyle = cx <= playedX ? this.colors.played
        : (hoverX >= 0 && cx <= hoverX ? this.colors.hover : this.colors.base);
      roundBar(ctx, x, y, bw, bh);
    }
    ctx.globalAlpha = this.alpha;
    if (reg) {
      ctx.fillStyle = this.colors.played;
      for (const p of reg.b == null ? [reg.a] : [reg.a, reg.b]) ctx.fillRect(Math.min(w - 2, Math.max(0, p * w - 1)), 0, 2, h);
    }
    ctx.globalAlpha = 1;
  }
}

export function roundBar(ctx, x, y, w, h) {
  const r = Math.min(w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.fill();
}
