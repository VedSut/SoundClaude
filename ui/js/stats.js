// Listening statistics. Counted on this computer, kept in stats.json next to
// the session, never sent anywhere.
//   { days: { "2026-12-13": { trackId: seconds } }, tracks: { trackId: {…} } }

import { invoke, esc, tid } from "./api.js";
import { slim } from "./resume.js";

let data = null;
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const loading = invoke("data_load", { name: "stats" }).catch(() => null).then((d) => {
  data = d?.days && d?.tracks ? d : { days: {}, tracks: {} };
  // days older than about a year go, and then tracks nobody refers to
  const old = dayKey(new Date(Date.now() - 400 * 864e5));
  for (const k of Object.keys(data.days)) if (k < old) delete data.days[k];
  const used = new Set(Object.values(data.days).flatMap((day) => Object.keys(day)));
  for (const k of Object.keys(data.tracks)) if (!used.has(k)) delete data.tracks[k];
});

export function watch(player) {
  let last = 0, unsaved = 0;
  const save = () => { if (unsaved && data) { unsaved = 0; invoke("data_save", { name: "stats", value: data }).catch(() => {}); } };
  player.addEventListener("time", () => {
    const now = Date.now(), dt = (now - last) / 1000;
    last = now;
    const t = player.current;
    if (!data || !t || !player.playing || player.startAt != null || dt <= 0 || dt > 2) return;
    const id = tid(t), day = (data.days[dayKey(new Date())] ||= {});
    day[id] = Math.round(((day[id] || 0) + dt) * 100) / 100;
    data.tracks[id] ||= slim(t);
    if ((unsaved += dt) > 30) save();
  });
  player.addEventListener("state", () => { if (!player.playing) save(); });
}

/** Every track listened to in this app, for searching. */
export async function heard() { await loading; return Object.values(data.tracks); }

/** Ids of tracks listened to (at least a little) in the last `days` days. */
export async function recent(days) {
  await loading;
  const from = dayKey(new Date(Date.now() - days * 864e5)), out = new Set();
  for (const [day, list] of Object.entries(data.days)) {
    if (day < from) continue;
    for (const [id, sec] of Object.entries(list)) if (sec > 15) out.add(id);
  }
  return out;
}

/** For the phone. A day counted on both sides keeps the longer time, so that
    connecting twice does not add it up twice. */
export async function raw() { await loading; return data; }
export async function merge(other) {
  await loading;
  for (const [day, l] of Object.entries(other?.days || {})) {
    if (!/^\d{4}-\d\d-\d\d$/.test(day)) continue;
    const mine = (data.days[day] ||= {});
    for (const [id, sec] of Object.entries(l || {})) if (other.tracks?.[id] && sec > 0 && sec <= 86400) mine[id] = Math.max(mine[id] || 0, sec);
  }
  for (const [id, t] of Object.entries(other?.tracks || {})) if (t?.id) data.tracks[id] ||= slim(t);
  await invoke("data_save", { name: "stats", value: data });
}

export async function clear() { await loading; data = { days: {}, tracks: {} }; await invoke("data_save", { name: "stats", value: data }); }

/** Everything the page shows for "week" | "month" | "all". */
export async function summary(period) {
  await loading;
  const now = new Date(), bars = [];
  if (period === "all") {
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      bars.push({ key: dayKey(d).slice(0, 7), sec: 0, label: d.toLocaleDateString("ru", { month: "short" }).replace(".", ""), name: d.toLocaleDateString("ru", { month: "long", year: "numeric" }) });
    }
  } else {
    const n = period === "week" ? 7 : 30;
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      bars.push({ key: dayKey(d), sec: 0, label: n === 7 ? d.toLocaleDateString("ru", { weekday: "short" }) : i % 5 === 0 ? String(d.getDate()) : "",
        name: d.toLocaleDateString("ru", { weekday: "long", day: "numeric", month: "long" }) });
    }
  }
  const perTrack = new Map();
  for (const [day, list] of Object.entries(data.days)) {
    const bar = bars.find((b) => day.startsWith(b.key));
    if (!bar) continue;
    for (const [id, sec] of Object.entries(list)) { bar.sec += sec; perTrack.set(id, (perTrack.get(id) || 0) + sec); }
  }
  const tracks = [...perTrack].map(([id, sec]) => ({ sec, track: data.tracks[id] })).filter((x) => x.track).sort((a, b) => b.sec - a.sec);
  const artists = new Map();
  for (const { sec, track } of tracks) {
    const u = track.user; if (!u) continue;
    const a = artists.get(u.id) || { user: u, sec: 0 };
    a.sec += sec; artists.set(u.id, a);
  }
  return { bars, tracks, artists: [...artists.values()].sort((a, b) => b.sec - a.sec), total: bars.reduce((s, b) => s + b.sec, 0) };
}

const NICE = [4, 10, 20, 30, 60, 120, 180, 240, 360, 480, 720, 1440, 2880, 6000, 12000, 24000, 48000];   // minutes

/** One series, so no legend: the heading names it. Values on hover and focus. */
export function chart(bars, fmt) {
  const top = (NICE.find((m) => m * 60 >= Math.max(...bars.map((b) => b.sec))) || 60000) * 60;
  return `<div class="chart" role="list" aria-label="Время прослушивания">
    <span class="chart-line" style="bottom:100%"><i>${esc(fmt(top))}</i></span><span class="chart-line" style="bottom:50%"><i>${esc(fmt(top / 2))}</i></span>
    ${bars.map((b) => `<div class="chart-col" role="listitem" tabindex="0" aria-label="${esc(b.name)}: ${b.sec ? esc(fmt(b.sec)) : "тишина"}">
      <i style="height:${b.sec ? Math.max(1.5, (b.sec / top) * 100) : 0}%"></i><span class="chart-tip"><b>${b.sec ? esc(fmt(b.sec)) : "Тишина"}</b>${esc(b.name)}</span><small>${esc(b.label)}</small></div>`).join("")}</div>`;
}
