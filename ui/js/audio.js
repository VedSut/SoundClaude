// Sound path (Web Audio): two decks for transitions, even loudness, equaliser.
//
//   deck: <audio> → level → fade ┐
//   deck: <audio> → level → fade ┴ bus → [equaliser → limiter] → master → out
//                └→ K-weighting → analyser (loudness of the playing deck)
//
// The <audio> elements always stay at full volume: volume, mute and the sleep
// timer act on `master`, so they never disturb the loudness measurement.

export const BANDS = [60, 150, 400, 1000, 2400, 15000];
const TARGET = -12;          // LUFS every track is brought to
const TYPICAL = -9;          // assumed until a track has been measured
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const fromDb = (db) => Math.pow(10, db / 20);

export class Engine {
  constructor() {
    const ctx = this.ctx = new AudioContext({ latencyHint: "playback" });
    this.bus = ctx.createGain();
    this.master = ctx.createGain();
    this.master.connect(ctx.destination);
    this.out = ctx.createGain();       // the finished sound, before the volume (clips record it)
    this.out.connect(this.master);
    this.bass = ctx.createBiquadFilter();
    this.bass.type = "lowshelf"; this.bass.frequency.value = 110; this.bass.gain.value = 0;
    this.bassOn = false;
    this.eq = BANDS.map((f, i) => {
      const b = ctx.createBiquadFilter();
      b.type = i === 0 ? "lowshelf" : i === BANDS.length - 1 ? "highshelf" : "peaking";
      b.frequency.value = i === BANDS.length - 1 ? 9000 : f;
      b.Q.value = 0.9;
      return b;
    });
    this.pre = ctx.createGain();       // headroom for boosted bands
    const lim = this.limiter = ctx.createDynamicsCompressor();
    lim.threshold.value = -2; lim.knee.value = 0; lim.ratio.value = 20;
    lim.attack.value = 0.002; lim.release.value = 0.12;
    const trim = ctx.createGain();     // undoes the make-up gain browsers add
    trim.gain.value = fromDb(-1.2);
    [this.pre, ...this.eq, this.bass, lim, trim, this.out].reduce((a, b) => (a.connect(b), b));

    // BS.1770-style weighting, only for measuring
    this.weigh = ctx.createBiquadFilter();
    this.weigh.type = "highshelf"; this.weigh.frequency.value = 1500; this.weigh.gain.value = 4;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass"; hp.frequency.value = 38; hp.Q.value = 0.5;
    this.meter = ctx.createAnalyser();
    this.meter.fftSize = 32768;        // 0.7 s: one look a second is enough
    this.samples = new Float32Array(this.meter.fftSize);
    this.weigh.connect(hp).connect(this.meter);

    this.even = true;
    this.gains = BANDS.map(() => 0);
    this.route();
  }

  /** With nothing switched on the sound goes straight through, untouched. */
  route() {
    const on = this.even || this.bassOn || this.gains.some((g) => g !== 0);
    if (on === this.processed) return;
    this.processed = on;
    this.bus.disconnect();
    this.bus.connect(on ? this.pre : this.out);
    if (this.scope) this.bus.connect(this.scope);     // disconnect() dropped it too
    if (this.wetOn) this.bus.connect(this.verb);
  }

  /** Echo of a large room on top of the sound; 0 switches it off. */
  setReverb(amount) {
    const ctx = this.ctx, t = ctx.currentTime;
    if (amount && !this.verb) {
      const len = Math.round(ctx.sampleRate * 2.8), ir = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
      }
      this.verb = ctx.createConvolver(); this.verb.buffer = ir;
      this.wet = ctx.createGain(); this.wet.gain.value = 0;
      this.verb.connect(this.wet).connect(this.out);
    }
    if (!this.verb) return;
    clearTimeout(this.dry);
    this.wet.gain.setTargetAtTime(amount, t, 0.08);
    if (amount && !this.wetOn) { this.wetOn = true; this.bus.connect(this.verb); }
    else if (!amount && this.wetOn) {
      // a convolver costs CPU: take it out once the fade is over
      this.dry = setTimeout(() => { this.wetOn = false; try { this.bus.disconnect(this.verb); } catch {} }, 800);
    }
  }

  /** A side branch the visualizer listens on; made when first asked for. */
  tap() {
    if (!this.scope) {
      this.scope = this.ctx.createAnalyser();
      this.scope.fftSize = 1024;
      this.scope.smoothingTimeConstant = 0.7;
      this.bus.connect(this.scope);
    }
    return this.scope;
  }

  setEq(gains) {
    this.gains = BANDS.map((_, i) => clamp(+gains?.[i] || 0, -12, 12));
    const t = this.ctx.currentTime;
    this.eq.forEach((b, i) => b.gain.setTargetAtTime(this.gains[i], t, 0.03));
    this.headroom();
    this.route();
  }

  setBass(on) {
    this.bassOn = !!on;
    this.bass.gain.setTargetAtTime(on ? 9 : 0, this.ctx.currentTime, 0.05);
    this.headroom();
    this.route();
  }

  headroom() {
    const boost = Math.max(0, ...this.gains) + (this.bassOn ? 6 : 0);
    this.pre.gain.setTargetAtTime(fromDb(-boost * 0.7), this.ctx.currentTime, 0.03);
  }

  setMaster(v, smooth = 0.015) { this.master.gain.setTargetAtTime(v, this.ctx.currentTime, smooth); }

  /** The audio thread stops while nothing plays. */
  wake() { clearTimeout(this.nap); if (this.ctx.state !== "running") this.ctx.resume().catch(() => {}); }
  rest() { clearTimeout(this.nap); this.nap = setTimeout(() => this.ctx.suspend().catch(() => {}), 1500); }

  listen(deck) {
    if (this.heard === deck) return;
    this.heard?.source.disconnect(this.weigh);
    deck.source.connect(this.weigh);
    this.heard = deck;
  }

  /** Mean square of the last 0.7 s, both channels together. */
  power() {
    this.meter.getFloatTimeDomainData(this.samples);
    let s = 0;
    for (const v of this.samples) s += v * v;
    return (2 * s) / this.samples.length;
  }
}

/** One <audio> with its stream and its place in the sound path. */
export class Deck {
  constructor(engine) {
    const { ctx } = this.engine = engine;
    const a = this.audio = new Audio();
    a.preload = "auto";
    a.crossOrigin = "anonymous";       // without it Web Audio hears silence
    a.preservesPitch = true;
    this.source = ctx.createMediaElementSource(a);
    this.level = ctx.createGain();
    this.fade = ctx.createGain();
    this.source.connect(this.level).connect(this.fade).connect(engine.bus);
    this.hls = null;
    this.track = null;       // what is loaded (or being loaded) here
    this.attached = false;
  }

  attach(s, onLost) {
    this.hls?.destroy(); this.hls = null;
    this.freeBlob();
    this.attached = true;
    if (s.url.startsWith("blob:")) this.blob = s.url;
    if (s.kind !== "hls") { this.audio.src = s.url; return; }
    if (!window.Hls?.isSupported()) throw "no_hls";
    const hls = this.hls = new window.Hls({
      enableWorker: false, startLevel: -1,
      // hls.js keeps everything already played (backBufferLength: Infinity)
      // and reads up to 10 min ahead. For 160 kbps audio 30 s each way is
      // plenty: seeking back a little stays instant, memory stays flat.
      backBufferLength: 30, maxBufferLength: 30, maxMaxBufferLength: 60, maxBufferSize: 8 * 1000 * 1000,
    });
    hls.on(window.Hls.Events.ERROR, (_, d) => { if (d.fatal && this.hls === hls) onLost(); });
    hls.loadSource(s.url);
    hls.attachMedia(this.audio);
  }

  freeBlob() { if (this.blob) { URL.revokeObjectURL(this.blob); this.blob = null; } }

  release() {
    clearTimeout(this.tail); this.tail = 0;
    this.track = null; this.attached = false;
    this.audio.pause();
    this.hls?.destroy(); this.hls = null;
    if (this.audio.hasAttribute("src")) { this.audio.removeAttribute("src"); this.audio.load(); }
    this.freeBlob();
    this.full();
  }

  full() { const g = this.fade.gain; g.cancelScheduledValues(0); g.setValueAtTime(1, this.engine.ctx.currentTime); }

  /** Equal-power fade in (or out) over `sec`, run by the audio thread. */
  ramp(sec, up) {
    const n = 33, curve = new Float32Array(n), g = this.fade.gain;
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * Math.PI / 2; curve[i] = up ? Math.sin(x) : Math.cos(x); }
    g.cancelScheduledValues(0);
    g.setValueCurveAtTime(curve, this.engine.ctx.currentTime, sec);
  }

  setLevel(db, sec) {
    const g = this.level.gain, t = this.engine.ctx.currentTime;
    if (sec) g.setTargetAtTime(fromDb(db), t, sec); else { g.cancelScheduledValues(0); g.setValueAtTime(fromDb(db), t); }
  }
}

/** Measures how loud each track is and remembers it for the next time. */
export class Loudness {
  constructor(known, save) {
    this.known = known || {};          // track id -> LUFS
    this.save = save;
    this.reset(null);
  }

  reset(id) { this.id = id; this.blocks = []; this.skip = 1; }

  /** One look at the playing track; returns its loudness so far, or null. */
  add(power) {
    if (this.skip) { this.skip--; return null; }        // the meter still holds the last track
    if (power > 1e-6) this.blocks.push(power);
    if (this.blocks.length < 4) return null;
    const mean = (l) => l.reduce((a, b) => a + b, 0) / l.length;
    const gate = mean(this.blocks) / 10;                // quiet passages do not count
    return -0.691 + 10 * Math.log10(mean(this.blocks.filter((b) => b >= gate)));
  }

  gain(id) { return this.db(this.known[id] ?? TYPICAL); }
  db(lufs) { return clamp(TARGET - lufs, -14, 5); }

  keep(lufs) {
    if (this.blocks.length < 30 || this.blocks.length % 15) return;
    delete this.known[this.id];                         // newest last
    this.known[this.id] = Math.round(lufs * 10) / 10;
    const ids = Object.keys(this.known);
    if (ids.length > 3000) ids.slice(0, 500).forEach((k) => delete this.known[k]);
    this.save(this.known);
  }
}
