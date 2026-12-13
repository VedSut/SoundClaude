// Audio engine: queue, stream resolution (MP3 or HLS), media keys.

import { invoke, tid, art, playable } from "./api.js";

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
    this.audio = new Audio();
    this.audio.preload = "auto";
    this.hls = null;
    this.queue = [];            // always in the order it will play, shuffled or not
    this.original = null;       // the list's own order while shuffle is on
    this.source = null;         // the page's live array: it can grow while playing
    this.similar = new WeakSet();   // tracks added by autoplay, not by the user
    this.index = -1;
    this.current = null;
    this.loading = false;
    this.token = 0;
    this.attached = false;      // the audio element holds the current track
    this.startAt = null;        // position (s) to start from once the stream is there
    this.stopAfter = false;     // sleep timer: stop when this track ends
    this.refill = null;         // async () => true if tracks were added (set by the app)
    this.failures = 0;
    this.shuffle = localStorage.getItem("sc.shuffle") === "1";
    this.repeat = localStorage.getItem("sc.repeat") || "off";   // off | all | one

    const vol = parseFloat(localStorage.getItem("sc.volume") ?? "0.8");
    this.volume = isFinite(vol) ? Math.max(0, Math.min(1, vol)) : 0.8;
    this.fade = 1;              // sleep timer fade, on top of the chosen volume
    this.audio.volume = this.volume;
    this.audio.muted = localStorage.getItem("sc.muted") === "1";

    const a = this.audio;
    a.addEventListener("timeupdate", () => this.emit("time"));
    a.addEventListener("durationchange", () => this.emit("time"));
    a.addEventListener("play", () => this.emit("state"));
    a.addEventListener("pause", () => this.emit("state"));
    a.addEventListener("playing", () => { this.loading = false; this.failures = 0; this.emit("state"); });
    a.addEventListener("waiting", () => { this.loading = true; this.emit("state"); });
    a.addEventListener("loadedmetadata", () => {
      if (!this.attached) return;
      if (this.startAt > 0) a.currentTime = this.startAt;
      this.startAt = null;
    });
    a.addEventListener("ended", () => { if (this.attached) this.next(true); });
    a.addEventListener("error", () => { if (this.current && this.attached) this.lost(); });

    if ("mediaSession" in navigator) {
      const ms = navigator.mediaSession;
      ms.setActionHandler("play", () => { if (!this.playing) this.toggle(); });
      ms.setActionHandler("pause", () => this.pause());
      ms.setActionHandler("previoustrack", () => this.prev());
      ms.setActionHandler("nexttrack", () => this.next());
      try { ms.setActionHandler("seekto", (d) => this.setTime(d.seekTime)); } catch {}
    }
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
    this.queue = [cur, ...shuffled(this.queue.filter((_, k) => k !== i))].filter(Boolean);
    return cur ? 0 : -1;
  }

  /** A list that is playing got more tracks (infinite scroll): extend the queue. */
  extend(list, more) {
    if (list !== this.source || !more.length) return;
    // keep autoplay's suggestions behind the list itself
    let end = this.queue.length;
    while (end - 1 > this.index && this.similar.has(this.queue[end - 1])) end--;
    if (this.original) {
      const rest = shuffled([...this.queue.slice(this.index + 1, end), ...more]);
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
  park(i, at = 0) {
    const t = this.queue[i];
    if (!t) return;
    this.token++;
    this.index = i;
    this.current = t;
    this.attached = false;
    this.loading = false;
    this.startAt = at;
    this.audio.pause();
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

  async playIndex(i, { at = 0, auto = false } = {}) {
    const t = this.queue[i];
    if (!t) return;
    if (!playable(t)) { this.emit("error", "no_stream"); return; }
    this.park(i, at);
    await this.load(auto);
  }

  /** Gets the stream of the current track and plays it from `startAt`. */
  async load(auto = false) {
    const t = this.current;
    const token = ++this.token;
    this.attached = false;
    this.startAt ??= 0;
    this.loading = true;
    this.emit("state");
    if (this.upcoming(3).length < 3) this.refill?.();
    try {
      const s = await invoke("resolve_stream", { id: tid(t) });
      if (token !== this.token) return;
      this.attach(s);
      await this.audio.play();
    } catch (e) {
      if (token !== this.token) return;
      if (e && e.name === "AbortError") { this.loading = false; this.emit("state"); return; }   // paused right away
      const code = typeof e === "string" ? e : "no_stream";
      this.loading = false;
      this.attached = false;
      this.emit("state");
      // music that runs by itself steps over a track that will not play
      if (auto && ["no_stream", "http_403", "http_404"].includes(code) && ++this.failures < 5) { this.next(true); return; }
      this.emit("error", code);
    }
  }

  attach(s) {
    if (this.hls) { this.hls.destroy(); this.hls = null; }
    this.attached = true;
    if (s.kind === "hls") {
      if (window.Hls && window.Hls.isSupported()) {
        const hls = this.hls = new window.Hls({
          enableWorker: false, startLevel: -1,
          // hls.js keeps everything already played (backBufferLength: Infinity)
          // and reads up to 10 min ahead. For 160 kbps audio 30 s each way is
          // plenty: seeking back a little stays instant, memory stays flat.
          backBufferLength: 30, maxBufferLength: 30, maxMaxBufferLength: 60, maxBufferSize: 8 * 1000 * 1000,
        });
        hls.on(window.Hls.Events.ERROR, (_, d) => { if (d.fatal && this.hls === hls) this.lost(); });
        hls.loadSource(s.url);
        hls.attachMedia(this.audio);
      } else if (this.audio.canPlayType("application/vnd.apple.mpegurl")) {
        this.audio.src = s.url;
      } else {
        throw "no_hls";
      }
    } else {
      this.audio.src = s.url;
    }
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
    if (was && Date.now() - (this.lostAt || 0) > 15e3) { this.lostAt = Date.now(); this.load(true); return; }
    this.emit("state");
    if (was) this.emit("error", "network");
  }

  toggle() {
    if (!this.current) return;
    if (!this.attached) {
      if (!this.loading) { this.load(); return; }
      this.token++; this.loading = false; this.emit("state");   // changed their mind while it was loading
      return;
    }
    if (this.audio.paused) this.audio.play().catch(() => {}); else this.audio.pause();
  }

  pause() {
    if (this.attached) this.audio.pause(); else if (this.loading) this.toggle();
  }

  async next(auto = false) {
    if (!this.current) return;
    if (auto && this.stopAfter) {
      this.stopAfter = false;
      const up = this.upcoming(1)[0];
      if (up != null && this.repeat !== "one") this.park(up); else this.park(this.index);
      this.emit("slept");
      return;
    }
    if (auto && this.repeat === "one" && !this.failures) { this.setTime(0); this.audio.play().catch(() => {}); return; }
    let up = this.upcoming(1)[0];
    if (up == null && this.refill) {
      const token = this.token;
      await this.refill();
      if (token !== this.token) return;      // something else was started meanwhile
      up = this.upcoming(1)[0];
    }
    if (up != null) return this.playIndex(up, { auto });
    if (this.repeat === "all" || !auto) {
      // around again; a shuffled list gets a new order
      if (this.original) this.queue = shuffled(this.queue);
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
    if (this.startAt != null) this.startAt = s; else this.audio.currentTime = s;
    this.emit("time");
    this.emit("seek");
  }

  setVolume(v) {
    this.volume = v; this.audio.muted = v === 0;
    this.setFade(this.fade);
    localStorage.setItem("sc.volume", String(v));
    localStorage.setItem("sc.muted", this.audio.muted ? "1" : "0");
  }

  setFade(k) { this.fade = k; this.audio.volume = Math.max(0, Math.min(1, this.volume * k)); }

  toggleMute() {
    this.audio.muted = !this.audio.muted;
    localStorage.setItem("sc.muted", this.audio.muted ? "1" : "0");
  }

  stop() {
    this.token++;
    this.audio.pause();
    if (this.hls) { this.hls.destroy(); this.hls = null; }
    this.attached = false;
    this.audio.removeAttribute("src");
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
