// Audio engine: queue, stream resolution (MP3 or HLS), media keys.

import { invoke, tid, art, playable } from "./api.js";

export class Player extends EventTarget {
  constructor() {
    super();
    this.audio = new Audio();
    this.audio.preload = "auto";
    this.hls = null;
    this.queue = [];
    this.index = -1;
    this.current = null;
    this.loading = false;
    this.token = 0;
    this.pendingSeek = null;
    this.shuffle = localStorage.getItem("sc.shuffle") === "1";
    this.repeat = localStorage.getItem("sc.repeat") || "off";   // off | all | one
    this.history = [];                                          // indices played while shuffling

    const vol = parseFloat(localStorage.getItem("sc.volume") ?? "0.8");
    this.audio.volume = isFinite(vol) ? vol : 0.8;
    this.audio.muted = localStorage.getItem("sc.muted") === "1";

    const a = this.audio;
    a.addEventListener("timeupdate", () => this.emit("time"));
    a.addEventListener("durationchange", () => this.emit("time"));
    a.addEventListener("play", () => this.emit("state"));
    a.addEventListener("pause", () => this.emit("state"));
    a.addEventListener("playing", () => { this.loading = false; this.emit("state"); });
    a.addEventListener("waiting", () => { this.loading = true; this.emit("state"); });
    a.addEventListener("loadedmetadata", () => {
      if (this.pendingSeek != null && isFinite(a.duration)) { a.currentTime = this.pendingSeek * a.duration; this.pendingSeek = null; }
    });
    a.addEventListener("ended", () => this.next(true));
    a.addEventListener("error", () => { if (this.current) { this.loading = false; this.emit("error", "no_stream"); this.emit("state"); } });

    if ("mediaSession" in navigator) {
      const ms = navigator.mediaSession;
      ms.setActionHandler("play", () => this.audio.play());
      ms.setActionHandler("pause", () => this.audio.pause());
      ms.setActionHandler("previoustrack", () => this.prev());
      ms.setActionHandler("nexttrack", () => this.next());
      try { ms.setActionHandler("seekto", (d) => { this.audio.currentTime = d.seekTime; }); } catch {}
    }
  }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  get playing() { return !this.audio.paused; }
  get duration() {
    const d = this.audio.duration;
    return isFinite(d) && d > 0 ? d : (this.current?.duration || 0) / 1000;
  }
  get time() { return this.audio.currentTime || 0; }
  get progress() { const d = this.duration; return d ? this.time / d : 0; }

  async playList(list, i, seek = null) {
    this.source = list;           // the page's live array: it can grow while playing
    this.queue = list.slice();
    this.history = [];
    await this.playIndex(i, seek);
  }

  /** A list that is playing got more tracks (infinite scroll): extend the queue. */
  extend(list, more) {
    if (list !== this.source || !more.length) return;
    this.queue.push(...more);
    this.emit("queue");
  }

  /** Start a list at a random playable track with shuffle on. */
  playShuffled(list) {
    const ok = list.map((t, i) => (playable(t) ? i : -1)).filter((i) => i >= 0);
    if (!ok.length) return;
    this.setShuffle(true);
    this.playList(list, ok[Math.floor(Math.random() * ok.length)]);
  }

  setShuffle(on) {
    this.shuffle = on; this.history = [];
    localStorage.setItem("sc.shuffle", on ? "1" : "0");
    this.emit("modes");
  }

  cycleRepeat() {
    this.repeat = { off: "all", all: "one", one: "off" }[this.repeat] || "off";
    localStorage.setItem("sc.repeat", this.repeat);
    this.emit("modes");
  }

  /** Indices that will play after the current one, in order (best guess while shuffling). */
  upcoming(n = 30) {
    const out = [];
    for (let i = this.index + 1; i < this.queue.length && out.length < n; i++) if (playable(this.queue[i])) out.push(i);
    return out;
  }

  async playIndex(i, seek = null) {
    const t = this.queue[i];
    if (!t) return;
    if (!playable(t)) { this.emit("error", "no_stream"); return; }
    this.index = i;
    this.current = t;
    this.pendingSeek = seek;
    const token = ++this.token;
    this.loading = true;
    this.audio.pause();
    this.emit("track", t);
    this.emit("state");
    this.updateSession(t);
    try {
      const s = await invoke("resolve_stream", { id: tid(t) });
      if (token !== this.token) return;
      this.attach(s);
      await this.audio.play();
    } catch (e) {
      if (token !== this.token) return;
      if (e && e.name === "AbortError") return;
      this.loading = false;
      this.emit("error", typeof e === "string" ? e : "no_stream");
      this.emit("state");
    }
  }

  attach(s) {
    if (this.hls) { this.hls.destroy(); this.hls = null; }
    if (s.kind === "hls") {
      if (window.Hls && window.Hls.isSupported()) {
        this.hls = new window.Hls({
          enableWorker: false, startLevel: -1,
          // hls.js keeps everything already played (backBufferLength: Infinity)
          // and reads up to 10 min ahead. For 160 kbps audio 30 s each way is
          // plenty: seeking back a little stays instant, memory stays flat.
          backBufferLength: 30, maxBufferLength: 30, maxMaxBufferLength: 60, maxBufferSize: 8 * 1000 * 1000,
        });
        this.hls.loadSource(s.url);
        this.hls.attachMedia(this.audio);
      } else if (this.audio.canPlayType("application/vnd.apple.mpegurl")) {
        this.audio.src = s.url;
      } else {
        throw "no_hls";
      }
    } else {
      this.audio.src = s.url;
    }
  }

  toggle() {
    if (!this.current) return;
    if (this.audio.paused) this.audio.play().catch(() => {}); else this.audio.pause();
  }

  next(auto = false) {
    if (auto && this.repeat === "one" && this.current) { this.audio.currentTime = 0; this.audio.play().catch(() => {}); return; }
    if (this.shuffle) {
      const ok = this.queue.map((t, i) => (playable(t) && i !== this.index ? i : -1)).filter((i) => i >= 0);
      if (!ok.length) { if (auto) this.emit("state"); return; }
      const fresh = ok.filter((i) => !this.history.includes(i));
      const pool = fresh.length ? fresh : (this.repeat === "all" || !auto ? ok : []);
      if (!pool.length) { this.emit("state"); return; }
      if (!fresh.length) this.history = [];
      this.history.push(this.index);
      return this.playIndex(pool[Math.floor(Math.random() * pool.length)]);
    }
    for (let i = this.index + 1; i < this.queue.length; i++) {
      if (playable(this.queue[i])) return this.playIndex(i);
    }
    if (this.repeat === "all" || !auto) {
      for (let i = 0; i < this.index; i++) if (playable(this.queue[i])) return this.playIndex(i);
    }
    if (auto) this.emit("state");
  }

  prev() {
    if (this.time > 3) { this.audio.currentTime = 0; return; }
    if (this.shuffle && this.history.length) return this.playIndex(this.history.pop());
    if (this.index <= 0) { this.audio.currentTime = 0; return; }
    for (let i = this.index - 1; i >= 0; i--) if (playable(this.queue[i])) return this.playIndex(i);
  }

  seek(p) {
    const d = this.duration;
    if (!d) { this.pendingSeek = p; return; }
    this.audio.currentTime = Math.max(0, Math.min(d - 0.25, p * d));
    this.emit("time");
  }

  nudge(sec) { if (this.current) this.audio.currentTime = Math.max(0, Math.min(this.duration, this.time + sec)); }

  setVolume(v) {
    this.audio.volume = v; this.audio.muted = v === 0;
    localStorage.setItem("sc.volume", String(v));
    localStorage.setItem("sc.muted", this.audio.muted ? "1" : "0");
  }

  toggleMute() {
    this.audio.muted = !this.audio.muted;
    localStorage.setItem("sc.muted", this.audio.muted ? "1" : "0");
  }

  stop() {
    this.token++;
    this.audio.pause();
    if (this.hls) { this.hls.destroy(); this.hls = null; }
    this.audio.removeAttribute("src");
    this.queue = []; this.history = []; this.index = -1; this.current = null; this.loading = false;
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
