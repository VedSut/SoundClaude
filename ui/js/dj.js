// Beat-matched transitions: finds the tempo of the playing and the next track,
// and plans a hand-over that starts on a beat with both tracks at one tempo.

import { invoke, tid } from "./api.js";

const SR = 11025, HOP = 128, FPS = SR / HOP;

/** Onset strength per frame: how much louder (mostly in the bass) it just got. */
function onsets(x) {
  const n = Math.floor(x.length / HOP), out = new Float32Array(n);
  let low = 0, pl = 0, pf = 0;
  const k = 1 - Math.exp(-2 * Math.PI * 180 / SR);
  for (let i = 0; i < n; i++) {
    let el = 0, ef = 0;
    for (let j = i * HOP; j < (i + 1) * HOP; j++) { low += k * (x[j] - low); el += low * low; ef += x[j] * x[j]; }
    const l = Math.log1p(el * 40), f = Math.log1p(ef * 10);
    if (i) out[i] = Math.max(0, l - pl) + 0.5 * Math.max(0, f - pf);
    pl = l; pf = f;
  }
  return out;
}

const at = (o, i) => { const a = Math.floor(i), f = i - a; return a + 1 < o.length ? o[a] * (1 - f) + o[a + 1] * f : 0; };

function comb(o, period) {
  let best = 0, phase = 0;
  for (let p = 0; p < period; p += 0.5) {
    let s = 0, n = 0;
    for (let i = p; i < o.length - 1; i += period) { s += at(o, i); n++; }
    if (n && s / n > best) { best = s / n; phase = p; }
  }
  return { score: best, phase };
}

/** { bpm, conf, beat } for a stretch of mono audio; beat = seconds to its first beat. */
export function tempo(x) {
  const o = onsets(x);
  if (o.length < FPS * 8) return null;
  let mean = 0;
  for (const v of o) mean += v;
  mean /= o.length;
  if (!(mean > 1e-6)) return null;
  const min = Math.floor(FPS * 60 / 185), max = Math.ceil(FPS * 60 / 68);
  const ac = new Float32Array(max * 2 + 2);
  for (let lag = min; lag <= max * 2 + 1; lag++) {
    let s = 0;
    for (let i = 0; i + lag < o.length; i++) s += (o[i] - mean) * (o[i + lag] - mean);
    ac[lag] = s / (o.length - lag);
  }
  let lag = 0, best = -Infinity;
  for (let l = min; l <= max; l++) {
    const bpm = 60 * FPS / l;
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 128) / 0.9, 2));
    const s = (ac[l] + 0.5 * ac[2 * l]) * prior;
    if (s > best) { best = s; lag = l; }
  }
  if (!lag || best <= 0) return null;
  // the comb over the whole stretch settles the period far more precisely
  let period = lag, top = comb(o, lag);
  for (let p = lag - 1; p <= lag + 1; p += 0.02) {
    const c = comb(o, p);
    if (c.score > top.score) { top = c; period = p; }
  }
  return { bpm: 60 * FPS / period, conf: top.score / mean, beat: (top.phase + 0.5) / FPS };
}

async function analyse(t) {
  const buf = await invoke("track_audio", { id: tid(t) });
  const ctx = new OfflineAudioContext(1, 1, SR);
  const audio = await ctx.decodeAudioData(buf instanceof ArrayBuffer ? buf : new Uint8Array(buf).buffer);
  const x = audio.getChannelData(0), win = 50 * SR;
  const head = tempo(x.subarray(0, win));
  const from = Math.max(0, x.length - win - 4 * SR);
  const tail = tempo(x.subarray(from));
  return {
    head: head && { bpm: head.bpm, conf: head.conf, beat: head.beat },
    tail: tail && { bpm: tail.bpm, conf: tail.conf, beat: from / SR + tail.beat },
  };
}

const SURE = 2.2;

export class Dj {
  constructor(player) {
    this.player = player;
    this.known = new Map();     // id -> analysis, or null if it failed
    this.busy = null;
  }

  get on() { return localStorage.getItem("sc.dj") === "1"; }

  want(t) {
    const id = tid(t);
    if (this.known.has(id)) return this.known.get(id);
    if (!this.busy && (t.duration || 0) < 15 * 60e3) {
      this.busy = id;
      analyse(t).catch((e) => { console.warn("dj:", e); return null; }).then((r) => {
        if (this.known.size > 300) this.known.clear();
        this.known.set(id, r);
        this.busy = null;
      });
    }
    return undefined;
  }

  /** { track, lead, sec, offset, ratio } or null: an ordinary transition. */
  plan(cur, next, duration, time) {
    if (!this.on || duration < 60 || this.player.follow) return null;
    const a = this.want(cur), b = a !== undefined ? this.want(next) : undefined;
    const out = a?.tail, inn = b?.head;
    if (!out || !inn || out.conf < SURE || inn.conf < SURE) return null;
    let ratio = out.bpm / inn.bpm;
    while (ratio > 1.42) ratio /= 2;
    while (ratio < 0.71) ratio *= 2;
    if (Math.abs(ratio - 1) > 0.08) return null;
    const beat = 60 / out.bpm;
    const start = out.beat + Math.floor((duration - 16 * beat - 0.4 - out.beat) / beat) * beat;
    if (start < time - 0.2) return null;
    const lead = duration - start;
    return { track: next, lead, sec: lead - 0.3, offset: inn.beat, ratio };
  }

  /** Starts `audio` on its first beat at the other track's tempo, then eases it back to its own. */
  land(audio, plan, rate) {
    audio.currentTime = plan.offset;
    audio.playbackRate = plan.ratio * rate;
    let set = audio.playbackRate;
    const t0 = performance.now() + plan.sec * 1000;
    const timer = setInterval(() => {
      if (this.player.audio !== audio || Math.abs(audio.playbackRate - set) > 0.002) { clearInterval(timer); return; }
      const k = Math.min(1, Math.max(0, (performance.now() - t0) / 5000));
      audio.playbackRate = set = plan.ratio * rate + (this.player.rate - plan.ratio * rate) * k;
      if (k === 1) clearInterval(timer);
    }, 120);
  }
}
