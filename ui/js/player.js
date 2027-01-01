// Player: queue, streams, transitions between tracks, media keys.
// The sound path itself (decks, equaliser, loudness) is in audio.js.

import { invoke, tid, art, playable } from "./api.js";
import { Engine, Deck, Loudness } from "./audio.js";
import { stream } from "./offline.js";

const discard = (s) => { if (s?.url?.startsWith("blob:")) URL.revokeObjectURL(s.url); };

function shuffled(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export class Player extends EventTarget {
  constructor() {
    super();
    this.engine = new Engine();
    this.decks = [new Deck(this.engine), new Deck(this.engine)];
    this.deck = this.decks[0];  // the one that plays; the other prepares the next track
    this.loudness = new Loudness(null, (known) => invoke("data_save", { name: "loudness", value: known }).catch(() => {}));
    invoke("data_load", { name: "loudness" }).then((k) => { if (k) this.loudness.known = { ...k, ...this.loudness.known }; }).catch(() => {});
    this.queue = [];            // always in the order it will play, shuffled or not
    this.original = null;       // the list's own order while shuffle is on
    this.source = null;         // the page's live array: it can grow while playing
    this.similar = new WeakSet();   // tracks added by autoplay, not by the user
    this.index = -1;
    this.current = null;
    this.loading = false;
    this.token = 0;
    this.attached = false;      // the deck holds the current track
    this.startAt = null;        // position (s) to start from once the stream is there
    this.stopAfter = false;     // sleep timer: stop when this track ends
    this.asleep = false;        // the sleep timer stopped the music; playing again wakes it
    this.refill = null;         // async () => true if tracks were added (set by the app)
    this.failures = 0;
    this.shuffle = localStorage.getItem("sc.shuffle") === "1";
    this.repeat = localStorage.getItem("sc.repeat") || "off";   // off | all | one

    const vol = parseFloat(localStorage.getItem("sc.volume") ?? "0.8");
    this.volume = isFinite(vol) ? Math.max(0, Math.min(1, vol)) : 0.8;
    this.muted = localStorage.getItem("sc.muted") === "1";
    this.fade = 1;              // sleep timer fade, on top of the chosen volume
    this.duck = 1;              // steps back while someone talks, on top of both
    this.crossfade = 0;         // seconds; 0: the next track starts right at the end
    this.rate = 1;
    this.tone = { rate: 1, reverb: 0, pitch: false };
    this.order = shuffled;      // how shuffle orders a list (the app may make it smarter)
    this.dj = null;             // beat-matched transitions, set by the app
    this.plan = null;           // the coming one
    this.hold = false;          // a clip is being recorded: stay on this track
    this.follow = false;        // listening to someone else's room: they pick what is next
    this.loop = null;           // { a, b } seconds; b is null while only the start is marked
    this.loopTimer = 0;
    this.armed = 0;             // timer of the coming transition
    this.applyVolume();

    for (const d of this.decks) {
      // only the playing deck speaks for the player
      const on = (ev, fn) => d.audio.addEventListener(ev, () => { if (this.deck === d) fn(d.audio); });
      on("timeupdate", () => { this.keepLoop(); this.emit("time"); this.prepare(); });
      on("durationchange", () => this.emit("time"));
      on("play", () => { this.asleep = false; this.engine.wake(); this.emit("state"); });
      // the event arrives late: by then playback may have been started again
      on("pause", (a) => { if (a.paused) this.engine.rest(); this.emit("state"); });
      on("playing", () => { this.loading = false; this.failures = 0; this.emit("state"); });
      on("waiting", () => { this.loading = true; this.emit("state"); });
      on("loadedmetadata", (a) => {
        if (!this.attached) return;
        if (this.startAt > 0) a.currentTime = this.startAt;
        this.startAt = null;
      });
      on("ended", () => {
        if (!this.attached) return;
        if (this.hold) return;
        if (this.loop?.b != null) { this.audio.currentTime = this.loop.a; this.play().catch(() => {}); return; }
        // the sleep timer comes first, in a room too
        if (this.follow && !this.stopAfter) { this.emit("state"); this.emit("finished"); return; }
        this.next(true);
      });
      on("error", () => { if (this.current && this.attached) this.lost(); });
    }
    setInterval(() => this.listen(), 1000);

    if ("mediaSession" in navigator) {
      const ms = navigator.mediaSession;
      ms.setActionHandler("play", () => { if (!this.playing) this.toggle(); });
      ms.setActionHandler("pause", () => this.pause());
      ms.setActionHandler("previoustrack", () => this.prev());
      ms.setActionHandler("nexttrack", () => this.next());
      try { ms.setActionHandler("seekto", (d) => this.setTime(d.seekTime)); } catch {}
    }
  }

  get audio() { return this.deck.audio; }
  get spare() { return this.decks[this.deck === this.decks[0] ? 1 : 0]; }
  play() { this.engine.wake(); return this.audio.play(); }

  // ------------------------------------------------------------ A-B loop
  /** Repeats a..b seconds of the current track; b = null only marks the start. */
  setLoop(a, b = null) {
    const d = this.duration;
    if (!this.current || !d) return;
    if (b == null) this.loop = { a: Math.max(0, Math.min(a, d - 1)), b: null };
    else {
      [a, b] = [Math.max(0, Math.min(a, b)), Math.min(d - 0.3, Math.max(a, b))];
      if (b - a < 0.8) return;
      this.loop = { a, b };
      clearTimeout(this.armed); this.armed = 0;
      if (this.spare.track && !this.spare.tail) this.spare.release();
      if (this.time < a || this.time >= b) this.setTime(a);
    }
    clearInterval(this.loopTimer);
    if (b != null) this.loopTimer = setInterval(() => this.keepLoop(), 40);
    this.emit("loop");
  }

  clearLoop() {
    clearInterval(this.loopTimer);
    if (!this.loop) return;
    this.loop = null;
    this.emit("loop");
  }

  keepLoop() {
    const l = this.loop;
    if (l?.b != null && this.playing && this.startAt == null && this.audio.currentTime >= l.b) this.audio.currentTime = l.a;
  }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  get playing() { return !this.audio.paused; }
  get duration() {
    const d = this.startAt == null ? this.audio.duration : NaN;
    return isFinite(d) && d > 0 ? d : (this.current?.duration || 0) / 1000;
  }
  get time() { return this.startAt ?? (this.audio.currentTime || 0); }
  get progress() { const d = this.duration; return d ? this.time / d : 0; }

  // ------------------------------------------------------------ queue
  /** Plays `list` from track `i`; `seek` is a 0..1 position in it. */
  async playList(list, i, seek = null) {
    const t = list[i];
    this.source = list;
    this.queue = list.slice();
    this.original = null;
    if (this.shuffle) i = this.mix(i);
    await this.playIndex(i, { at: seek == null ? 0 : seek * (t?.duration || 0) / 1000 });
  }

  /** Puts track `i` first and everything else behind it in random order. */
  mix(i) {
    this.original = this.queue.slice();
    const cur = this.queue[i];
    this.queue = [cur, ...this.order(this.queue.filter((_, k) => k !== i))].filter(Boolean);
    return cur ? 0 : -1;
  }

  /** A list that is playing got more tracks (infinite scroll): extend the queue. */
  extend(list, more) {
    if (list !== this.source || !more.length) return;
    // keep autoplay's suggestions behind the list itself
    let end = this.queue.length;
    while (end - 1 > this.index && this.similar.has(this.queue[end - 1])) end--;
    if (this.original) {
      const rest = this.order([...this.queue.slice(this.index + 1, end), ...more]);
      this.queue.splice(this.index + 1, end - this.index - 1, ...rest);
      this.original.push(...more);
    } else this.queue.splice(end, 0, ...more);
    this.emit("queue");
  }

  /** Adds autoplay's suggestions at the very end. */
  addSimilar(list) {
    list.forEach((t) => this.similar.add(t));
    this.queue.push(...list);
    this.original?.push(...list);
    this.emit("queue");
  }

  /** Start a list at a random playable track with shuffle on. */
  playShuffled(list) {
    const ok = list.map((t, i) => (playable(t) ? i : -1)).filter((i) => i >= 0);
    if (!ok.length) return;
    this.shuffle = true;
    localStorage.setItem("sc.shuffle", "1");
    this.emit("modes");
    this.playList(list, ok[Math.floor(Math.random() * ok.length)]);
  }

  setShuffle(on) {
    if (on !== this.shuffle && this.queue.length) {
      if (on) this.index = this.mix(this.index);
      else if (this.original) {
        this.queue = this.original;
        this.original = null;
        this.index = this.queue.indexOf(this.current);
      }
    }
    this.shuffle = on;
    localStorage.setItem("sc.shuffle", on ? "1" : "0");
    this.emit("modes");
  }

  cycleRepeat() {
    this.repeat = { off: "all", all: "one", one: "off" }[this.repeat] || "off";
    localStorage.setItem("sc.repeat", this.repeat);
    this.emit("modes");
  }

  /** Indices that will play after the current one, in order. */
  upcoming(n = 30) {
    const out = [];
    for (let i = this.index + 1; i < this.queue.length && out.length < n; i++) if (playable(this.queue[i])) out.push(i);
    return out;
  }

  // A copy, so the same song queued twice is two separate entries.
  playNext(t) { this.insert({ ...t }, this.index + 1); }

  /** To the end of what the user chose, ahead of autoplay's suggestions. */
  enqueue(t) {
    let end = this.queue.length;
    while (end - 1 > this.index && this.similar.has(this.queue[end - 1])) end--;
    this.insert({ ...t }, end);
  }

  insert(t, at) {
    if (!this.current) { this.playList([t], 0); return; }
    if (this.original) {
      const after = this.original.indexOf(this.queue[at - 1]);
      this.original.splice(after < 0 ? this.original.length : after + 1, 0, t);
    }
    this.queue.splice(at, 0, t);
    this.emit("queue");
  }

  removeAt(i) {
    if (i <= this.index || i >= this.queue.length) return;
    const [t] = this.queue.splice(i, 1);
    const k = this.original ? this.original.indexOf(t) : -1;
    if (k >= 0) this.original.splice(k, 1);
    this.emit("queue");
  }

  /** Takes everything that matches out of what is still to play. */
  drop(match) {
    const gone = new Set(this.queue.filter((t, i) => i > this.index && match(t)));
    if (!gone.size) return;
    this.queue = this.queue.filter((t) => !gone.has(t));
    if (this.original) this.original = this.original.filter((t) => !gone.has(t));
    this.emit("queue");
  }

  move(from, to) {
    if (from === to || Math.min(from, to) <= this.index || Math.max(from, to) >= this.queue.length) return;
    const [t] = this.queue.splice(from, 1);
    this.queue.splice(to, 0, t);
    this.similar.delete(t);      // placed by hand: it is the user's choice now
    this.emit("queue");
  }

  clearUpcoming() {
    this.queue.length = this.index + 1;
    this.original = this.original && this.queue.slice();
    this.source = null;          // do not let the page fill it again
    this.emit("queue");
  }

  // ------------------------------------------------------------ playback
  /** Makes track `i` current without playing it: it waits, paused, at `at` seconds. */
  park(i, at = 0, flowing = false) {
    const t = this.queue[i];
    if (!t) return;
    this.cancelReconnect();
    this.token++;
    this.clearLoop();
    this.index = i;
    this.current = t;
    this.attached = false;
    this.loading = false;
    this.startAt = at;
    clearTimeout(this.armed); this.armed = 0;
    if (!flowing) this.audio.pause();
    this.emit("track", t);
    this.emit("state");
    this.emit("time");
    this.updateSession(t);
  }

  /** Brings back a saved queue, paused where it was. */
  restore({ queue, index, time, similar }) {
    this.source = null;
    this.queue = queue;
    this.original = this.shuffle ? queue.slice() : null;
    (similar || []).forEach((i) => queue[i] && this.similar.add(queue[i]));
    this.park(index, time);
  }

  async playIndex(i, { at = 0, auto = false, flowing = false } = {}) {
    const t = this.queue[i];
    if (!t) return;
    if (!playable(t)) { this.emit("error", "no_stream"); return; }
    this.park(i, at, flowing);
    await this.load(auto, flowing);
  }

  /** Gets the stream of the current track and plays it from `startAt`.
      `flowing`: the previous track is still sounding and hands over. */
  async load(auto = false, flowing = false, retry = 0) {
    this.cancelReconnect();
    // Keep Web Audio awake across both taps and background track transitions.
    this.engine.wake();
    const t = this.current;
    const token = ++this.token;
    this.attached = false;
    this.startAt ??= 0;
    this.loading = true;
    this.emit("state");
    if (this.upcoming(3).length < 3) this.refill?.();
    try {
      if (this.spare.track === t && this.spare.attached && !this.startAt) this.takeSpare(flowing);
      else {
        this.spare.release();
        this.audio.pause();
        this.deck.full();
        const s = await stream(t);
        if (token !== this.token) { discard(s); return; }
        this.deck.track = t;
        this.deck.attach(s, () => { if (this.deck.track === t && this.current === t) this.lost(); });
        this.attached = true;
      }
      this.engine.listen(this.deck);
      this.loudness.reset(tid(t));
      this.deck.setLevel(this.engine.even ? this.loudness.gain(tid(t)) : 0);
      await this.play();
    } catch (e) {
      if (token !== this.token) return;
      if (e && e.name === "AbortError") { this.loading = false; this.emit("state"); return; }   // paused right away
      if (e && e.name === "NotAllowedError") {
        this.loading = false;
        this.emit("state");
        this.emit("error", "play_gesture");
        return;
      }
      const code = typeof e === "string" ? e : "no_stream";
      if ((code === "network" || code === "no_client_id" || !navigator.onLine) && this.reconnect(retry)) return;
      this.loading = false;
      this.attached = false;
      this.emit("state");
      // music that runs by itself steps over a track that will not play
      if (auto && ["no_stream", "access_denied", "http_403", "http_404", ...(navigator.onLine ? [] : ["network"])].includes(code) && ++this.failures < 5) { this.next(true); return; }
      this.emit("error", code);
    }
  }

  // ------------------------------------------------------------ transitions
  /** The prepared deck becomes the playing one. */
  takeSpare(flowing) {
    const old = this.deck, next = this.spare;
    const plan = flowing && this.plan?.track === next.track ? this.plan : null;
    this.plan = null;
    const sec = plan ? plan.sec : flowing ? this.overlap() : 0;
    if (plan) this.dj.land(next.audio, plan, this.rate);
    this.deck = next;
    this.attached = true;
    this.startAt = null;
    if (sec) { old.ramp(sec, false); next.ramp(sec, true); } else next.full();
    old.track = null;
    // after a hand-over without overlap the old track still plays its last moment
    if (flowing) old.tail = setTimeout(() => old.release(), sec * 1000 + 400); else old.release();
  }

  /** Overlap for this track; short tracks get a shorter one. */
  overlap() { return Math.min(this.crossfade, this.duration / 4 || 0); }

  /** Runs while playing: loads the next track ahead, then hands over on time. */
  prepare() {
    if (!this.attached || this.startAt != null || this.loop?.b != null || this.hold) return;
    const left = (this.duration - this.time) / this.rate;
    const auto = this.repeat !== "one" && !this.stopAfter && !this.follow;
    const next = auto ? this.queue[this.upcoming(1)[0]] : null;
    const d = this.spare;
    if (d.track && d.track !== next) d.release();          // the queue has changed
    if (!next || left > 25 + this.crossfade + (this.dj?.on ? 25 : 0) || d.tail) return;
    if (!d.track) {
      if (this.unready === next) return;                   // failed once: the usual path will deal with it
      d.track = next;
      stream(next).then((s) => {
        if (d.track !== next || this.deck === d) { discard(s); return; }
        d.attach(s, () => { if (this.deck === d) this.lost(); else { this.unready = next; d.release(); } });
      }).catch(() => { if (d.track === next && this.deck !== d) { this.unready = next; d.release(); } });
      return;
    }
    const plan = this.plan = this.dj && this.rate === 1 ? this.dj.plan(this.current, next, this.duration, this.time) : null;
    const lead = plan ? plan.sec : this.overlap() || 0.06;
    const wait = left - lead;
    if (this.armed || !d.attached || !this.playing || wait > 0.6) return;
    this.armed = setTimeout(() => {
      this.armed = 0;
      const late = (this.duration - this.time) / this.rate - lead;
      if (this.playing && this.spare.track === next && this.spare.audio.readyState >= 3 && late < 0.2) this.next(true, true);
    }, Math.max(0, wait * 1000));
  }

  /** A transition may not outlive what planned it. */
  unplan() { this.plan = null; }

  setCrossfade(sec) { this.crossfade = sec; }

  /** Speed, reverb, and whether the pitch follows the speed (as on a turntable). */
  setTone({ rate, reverb, pitch }) {
    this.tone = { rate, reverb, pitch };
    this.engine.setReverb(reverb);
    for (const d of this.decks) d.audio.preservesPitch = !pitch;
    this.rate = rate;
    for (const d of this.decks) { d.audio.defaultPlaybackRate = rate; d.audio.playbackRate = rate; }
    this.emit("rate");
  }

  // ------------------------------------------------------------ even loudness
  setEven(on) {
    this.engine.even = on; this.engine.route();
    if (this.current) this.deck.setLevel(on ? this.loudness.gain(tid(this.current)) : 0, 0.2);
  }

  /** Once a second: how loud is this track really? */
  listen() {
    if (!this.engine.even || !this.playing || this.loading || !this.attached || this.deck.track !== this.current) return;
    const l = this.loudness, lufs = l.add(this.engine.power());
    if (lufs == null) return;
    const known = l.known[l.id] != null;
    // Too loud is corrected at once. Too quiet waits: it may just be the intro.
    if (!known && (l.db(lufs) < l.gain(l.id) || l.blocks.length > 25)) this.deck.setLevel(l.db(lufs), 1.5);
    l.keep(lufs);
  }

  cancelReconnect() {
    this.reconnectController?.abort();
    this.reconnectController = null;
  }

  reconnect(attempt = 0) {
    if (!window.NowPlaying || attempt >= 3 || !this.current) return false;
    this.cancelReconnect();
    const { signal } = this.reconnectController = new AbortController();
    const token = ++this.token;
    this.attached = false;
    this.loading = true;
    this.audio.pause();
    const resume = () => {
      if (token === this.token && !signal.aborted) this.load(false, false, attempt + 1);
    };
    window.addEventListener("online", resume, { signal });
    const timer = setTimeout(() => {
      if (navigator.onLine) return resume();
      this.cancelReconnect();
      this.loading = false;
      this.emit("state");
      this.emit("error", "network");
    }, navigator.onLine ? [2000, 5000, 10000][attempt] : 60000);
    signal.addEventListener("abort", () => clearTimeout(timer));
    this.emit("state");
    return true;
  }

  /** The stream broke off: signed links run out after a long pause, or the
      network dropped. Get a new link once and carry on from the same second. */
  lost() {
    const was = this.playing || this.loading;
    this.startAt = this.time;
    this.attached = false;
    this.token++;
    this.audio.pause();
    this.loading = false;
    if (was && (!navigator.onLine || Date.now() - (this.lostAt || 0) <= 15e3) && this.reconnect()) return;
    if (was && Date.now() - (this.lostAt || 0) > 15e3) { this.lostAt = Date.now(); this.load(true); return; }
    this.emit("state");
    if (was) this.emit("error", "network");
  }

  toggle() {
    if (!this.current) return;
    if (!this.attached) {
      if (!this.loading) { this.load(); return; }
      this.cancelReconnect();
      this.token++; this.loading = false; this.emit("state");   // changed their mind while it was loading
      return;
    }
    if (this.audio.paused) {
      const token = this.token;
      this.play().catch(e => {
        if (token !== this.token || e?.name === "AbortError") return;
        if (e?.name === "NotAllowedError") this.emit("error", "play_gesture");
        else {
          this.startAt = this.time;
          this.attached = false;
          this.load();
        }
      });
    } else this.pause();
  }

  pause() {
    clearTimeout(this.armed); this.armed = 0;
    if (this.spare.tail) this.spare.release();      // paused in the middle of a transition
    if (this.attached) this.audio.pause(); else if (this.loading) this.toggle();
  }

  async next(auto = false, flowing = false) {
    if (!this.current) return;
    if (auto && this.stopAfter) {
      this.stopAfter = false;
      this.asleep = true;
      const up = this.follow ? null : this.upcoming(1)[0];
      if (up != null && this.repeat !== "one") this.park(up); else this.park(this.index);
      this.emit("slept");
      return;
    }
    if (auto && this.follow) return;
    if (auto && this.repeat === "one" && !this.failures) { this.setTime(0); this.play().catch(() => {}); return; }
    let up = this.upcoming(1)[0];
    if (up == null && this.refill) {
      const token = this.token;
      await this.refill();
      if (token !== this.token) return;      // something else was started meanwhile
      up = this.upcoming(1)[0];
    }
    if (up != null) return this.playIndex(up, { auto, flowing });
    if (this.repeat === "all" || !auto) {
      // around again; a shuffled list gets a new order
      if (this.original) this.queue = this.order(this.queue);
      const first = this.queue.findIndex(playable);
      if (first >= 0) return this.playIndex(first, { auto });
    }
    if (auto) this.emit("state");
  }

  prev() {
    if (!this.current) return;
    if (this.time <= 3) for (let i = this.index - 1; i >= 0; i--) if (playable(this.queue[i])) return this.playIndex(i);
    this.setTime(0);
  }

  seek(p) { if (this.duration) this.setTime(p * this.duration); }
  nudge(sec) { if (this.current) this.setTime(this.time + sec); }

  setTime(s) {
    if (!this.current) return;
    s = Math.max(0, Math.min(this.duration - 0.25, s));
    // seeking out of the repeated part means the user is done with it
    if (this.loop?.b != null && (s < this.loop.a - 0.5 || s > this.loop.b + 0.5)) this.clearLoop();
    clearTimeout(this.armed); this.armed = 0;
    if (this.startAt != null) this.startAt = s; else this.audio.currentTime = s;
    this.emit("time");
    this.emit("seek");
  }

  setVolume(v) {
    this.volume = v; this.muted = v === 0;
    this.applyVolume();
    localStorage.setItem("sc.volume", String(v));
    localStorage.setItem("sc.muted", this.muted ? "1" : "0");
  }

  applyVolume(smooth) { this.engine.setMaster(this.muted ? 0 : Math.max(0, Math.min(1, this.volume * this.fade * this.duck)), smooth); }
  setFade(k) { this.fade = k; this.applyVolume(); }
  setDuck(on) {
    const k = on ? 0.25 : 1;
    if (k === this.duck) return;
    this.duck = k;
    this.applyVolume(on ? 0.12 : 0.5);
  }

  toggleMute() {
    this.muted = !this.muted;
    this.applyVolume();
    localStorage.setItem("sc.muted", this.muted ? "1" : "0");
  }

  stop() {
    this.cancelReconnect();
    this.token++;
    this.clearLoop();
    clearTimeout(this.armed); this.armed = 0;
    this.attached = false;
    this.decks.forEach((d) => d.release());
    this.queue = []; this.original = null; this.source = null; this.index = -1; this.current = null;
    this.loading = false; this.startAt = null; this.stopAfter = false;
    this.emit("track", null); this.emit("state");
  }

  updateSession(t) {
    if (!("mediaSession" in navigator) || !window.MediaMetadata) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.title,
      artist: t.user?.username || "",
      artwork: art(t) ? [{ src: art(t), sizes: "500x500", type: "image/jpeg" }] : [],
    });
  }
}
