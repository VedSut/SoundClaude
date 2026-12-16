// Mini player window. It holds no audio: the hidden main window plays, sends
// "np" / "pstate" / "ptime" events here and takes "mini-cmd" events back.

import { Wave, reduceMotion } from "./wave.js";

const T = window.__TAURI__;
const $ = (s) => document.querySelector(s);
const card = $(".card");
const calm = () => reduceMotion();
document.body.classList.toggle("calm", localStorage.getItem("sc.calm") === "1");

const PLAY_D = "M8 5.5 L13.2 8.7 L13.2 15.3 L8 18.5 Z M13.2 8.7 L18.5 12 L18.5 12 L13.2 15.3 Z";
const PAUSE_D = "M7 5.5 L10.6 5.5 L10.6 18.5 L7 18.5 Z M13.4 5.5 L17 5.5 L17 18.5 L13.4 18.5 Z";

const send = (act, value) => T?.event.emit("mini-cmd", { act, value });
const invoke = (cmd, args) => (T ? T.core.invoke(cmd, args) : Promise.reject("no_backend"));

const fmt = (sec) => {
  if (!isFinite(sec) || sec < 0) sec = 0;
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
};

function waveBase() { return getComputedStyle(document.documentElement).getPropertyValue("--shade").trim(); }
const wave = new Wave($(".m-wave"), { bar: 2.5, gap: 1.6, minH: 2, interactive: true,
  colors: { base: waveBase(), played: "#FF5500", hover: "rgba(255,85,0,.45)" },
  onSeek: (p) => send("seek", p) });
document.addEventListener("themechange", () => { paintWave(); });
function paintWave() {
  const signal = getComputedStyle(document.documentElement).getPropertyValue("--signal").trim();
  Object.assign(wave.colors, { base: waveBase(), played: signal, hover: signal + "80" });
  wave.draw();
}
paintWave();

let current = null;      // id of the shown track
let duration = 0;

function swap(el) { if (calm()) return; el.classList.remove("swap"); void el.offsetWidth; el.classList.add("swap"); }

/** Long titles drift sideways to show their end. */
function fitTitle() {
  const clip = $(".m-title-clip"), t = $(".m-title");
  clip.classList.remove("long");
  const over = t.scrollWidth - clip.clientWidth;
  if (over > 4 && !calm()) {
    clip.style.setProperty("--drift", `${-over}px`);
    clip.style.setProperty("--drift-t", `${Math.max(4, over / 22)}s`);
    clip.classList.add("long");
  }
}

function showTrack(np) {
  const t = np?.track;
  card.classList.toggle("empty", !t);
  if (np?.ambient) document.documentElement.style.setProperty("--ambient", np.ambient);
  if (!t) {
    current = null;
    const r = np?.resume;
    card.classList.toggle("resume", !!r);
    $(".m-title").textContent = r ? r.title : "Ничего не играет";
    $(".m-artist").textContent = r ? `Продолжить: ${r.artist}` : "Выберите трек в SoundClaude";
    $(".m-art img").src = r?.art || "";
    wave.setPeaks(null, false);
    fitTitle();
    return;
  }
  card.classList.remove("resume");
  $(".like-btn").setAttribute("aria-pressed", !!t.liked);
  if (t.id === current) { if (np.peaks && !wave.source) wave.setPeaks(np.peaks, true); return; }
  current = t.id;
  duration = t.duration || 0;
  $(".m-title").textContent = t.title;
  $(".m-artist").textContent = t.artist;
  $(".m-dur").textContent = fmt(duration);
  const img = $(".m-art img");
  img.src = t.art || "";
  swap(img); swap($(".m-meta"));
  wave.setProgress(0);
  wave.setPeaks(np.peaks || new Array(40).fill(0.06), !!np.peaks);
  fitTitle();
}

function showState(s) {
  const path = $(".play-btn .pp");
  path.style.d = `path("${s.playing ? PAUSE_D : PLAY_D}")`;
  $(".play-btn").setAttribute("aria-label", s.playing ? "Пауза" : "Слушать");
  $(".play-btn").classList.toggle("loading", !!s.loading);
}

function showTime(p) {
  if (p.d) duration = p.d;
  if (!wave.dragging) wave.setProgress(duration ? p.t / duration : 0);
  $(".m-cur").textContent = fmt(p.t);
  $(".m-dur").textContent = fmt(duration);
}

// ---------------------------------------------------------------- input
document.addEventListener("click", (e) => {
  const c = e.target.closest("[data-cmd]");
  if (c) {
    if (c.dataset.cmd === "like" && card.classList.contains("empty")) return;
    if (c.dataset.cmd === "like") {
      const on = c.getAttribute("aria-pressed") !== "true";
      c.setAttribute("aria-pressed", on);
      c.classList.remove("pop"); void c.offsetWidth; if (on) c.classList.add("pop");
    }
    send(c.dataset.cmd);
    return;
  }
  const w = e.target.closest("[data-win-cmd]")?.dataset.winCmd;
  if (w === "pin") {
    const on = localStorage.getItem("sc.pin") === "0";
    localStorage.setItem("sc.pin", on ? "1" : "0");
    syncPin();
    invoke("set_pinned", { pinned: on }).catch(() => {});
  } else if (w === "full") full();
  else if (w === "close") invoke("mini_close").catch(() => window.close());
});
$(".m-art").addEventListener("dblclick", full);
$(".m-art").addEventListener("click", (e) => { if (e.detail === 1 && card.classList.contains("empty")) full(); });

function full() { invoke("mini_hide").catch(() => {}); }

function syncPin() { $(".pin-btn").setAttribute("aria-pressed", localStorage.getItem("sc.pin") !== "0"); }
syncPin();

// the wheel changes the volume, shown as a small pill on the artwork
let volTimer;
card.addEventListener("wheel", (e) => {
  e.preventDefault();
  send("vol", e.deltaY < 0 ? 0.05 : -0.05);
}, { passive: false });
function showVolume(v) {
  const pill = $(".m-vol");
  pill.textContent = `${Math.round(v * 100)}%`;
  pill.classList.add("show");
  clearTimeout(volTimer); volTimer = setTimeout(() => pill.classList.remove("show"), 900);
}

addEventListener("keydown", (e) => {
  if (e.code === "Space") { e.preventDefault(); send("toggle"); }
  else if (e.key === "ArrowRight") send(e.shiftKey ? "next" : "nudge", 5);
  else if (e.key === "ArrowLeft") send(e.shiftKey ? "prev" : "nudge", -5);
  else if (e.key === "Escape") full();
});

// a few words in place of the artist: this window has no toasts
let noteTimer, noteOver = null;
function showNote(text) {
  const el = $(".m-artist");
  noteOver ??= { id: current, text: el.textContent };
  el.textContent = text;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => { if (noteOver.id === current) el.textContent = noteOver.text; noteOver = null; }, 2800);
}

// remember where the user put the card
if (T) {
  const win = T.window.getCurrentWindow();
  let moveTimer;
  win.onMoved(({ payload }) => {
    clearTimeout(moveTimer);
    moveTimer = setTimeout(() => localStorage.setItem("sc.miniPos", JSON.stringify({ x: payload.x, y: payload.y })), 300);
  });
  T.event.listen("np", (e) => showTrack(e.payload));
  T.event.listen("pstate", (e) => showState(e.payload));
  T.event.listen("ptime", (e) => showTime(e.payload));
  T.event.listen("pvol", (e) => showVolume(e.payload));
  T.event.listen("pnote", (e) => showNote(e.payload));
  // replay the entrance whenever the window is shown again
  T.event.listen("mini-shown", () => {
    syncPin();
    if (!calm()) card.animate([{ opacity: 0, transform: "translateY(10px) scale(.97)" }, { opacity: 1, transform: "none" }],
      { duration: 450, easing: "cubic-bezier(.16,1,.3,1)" });
  });
  T.event.emit("mini-ready");
}
showState({ playing: false });
