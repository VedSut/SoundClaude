// Full-screen visualizer: the cover in a circle and a ring of bars driven by
// the sound. The ring is also the progress: played bars are signal orange.
// Draws only while it is on screen and there is something moving.

import { art } from "./api.js";
import { roundBar } from "./wave.js";

const N = 128;

export class Visualizer {
  constructor(player, canvas, isOpen) {
    Object.assign(this, { player, c: canvas, isOpen, on: false, raf: 0, bars: new Float32Array(N), img: null, src: "" });
    this.ctx = canvas.getContext("2d");
    ["state", "track", "seek"].forEach((ev) => player.addEventListener(ev, () => this.kick()));
    new ResizeObserver(() => this.kick()).observe(canvas);
    document.addEventListener("themechange", () => { this.ink = this.signal = ""; this.kick(); });
  }

  toggle(on = !this.on) {
    this.on = on;
    this.c.hidden = !on;
    if (on) { this.analyser = this.player.engine.tap(); this.data = new Uint8Array(this.analyser.frequencyBinCount); this.kick(); }
  }

  kick() {
    if (this.raf || !this.on) return;
    const frame = () => {
      this.raf = 0;
      if (!this.on || !this.isOpen()) return;
      if (this.draw()) this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  cover() {
    const t = this.player.current, src = t ? art(t) : "";
    if (src !== this.src) {
      this.src = src; this.img = null;
      if (src) { const i = new Image(); i.onload = () => { if (this.src === src) { this.img = i; this.kick(); } }; i.src = src; }
    }
    return this.img;
  }

  /** One frame; true while another one is worth drawing. */
  draw() {
    const { ctx, c, player } = this;
    const dpr = devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
    if (!w || !h) return false;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const playing = player.playing;
    if (playing) this.analyser.getByteFrequencyData(this.data);
    let moving = playing, bass = 0;
    for (let i = 0; i < 12; i++) bass += playing ? this.data[i + 1] / 255 : 0;
    bass /= 12;

    // low notes at the top, mirrored down both sides
    for (let i = 0; i < N; i++) {
      const side = i < N / 2 ? i : N - 1 - i;
      const bin = Math.floor(1 + Math.pow(side / (N / 2), 1.6) * 220);
      const want = playing ? Math.pow(this.data[bin] / 255, 1.7) : 0;
      const k = want > this.bars[i] ? 0.55 : 0.12;
      this.bars[i] += (want - this.bars[i]) * k;
      if (this.bars[i] > 0.004) moving = true;
    }

    const ink = (this.ink ||= getComputedStyle(document.documentElement).getPropertyValue("--ink").trim());
    const signal = (this.signal ||= getComputedStyle(document.documentElement).getPropertyValue("--signal").trim());
    const cx = w / 2, cy = h / 2, base = Math.min(w, h);
    const calm = localStorage.getItem("sc.calm") === "1";
    const r = base * 0.24 * (calm ? 1 : 1 + bass * 0.1);
    const inner = r + 14, reach = base * 0.2;
    const bw = Math.max(2, (2 * Math.PI * inner) / N * 0.55);

    ctx.save();
    ctx.translate(cx, cy);
    for (let i = 0; i < N; i++) {
      ctx.save();
      ctx.rotate((i / N) * Math.PI * 2);
      ctx.fillStyle = i / N <= player.progress ? signal : ink;
      const len = bw + this.bars[i] * reach;
      roundBar(ctx, -bw / 2, -inner - len, bw, len);
      ctx.restore();
    }
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.closePath();
    const img = this.cover();
    if (img) { ctx.clip(); ctx.drawImage(img, -r, -r, r * 2, r * 2); }
    else { ctx.fillStyle = signal; ctx.fill(); }
    ctx.restore();
    return moving;
  }
}
