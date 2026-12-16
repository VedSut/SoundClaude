// Lyrics beside the full-screen player: from the track's description when the
// author put them there, otherwise from lrclib.net. Timed lyrics follow the song.

import { invoke, get, tid, esc } from "./api.js";

/** "Artist - Title (prod. X)" → who and what to look for. */
export function names(t) {
  let artist = t.user?.username || "", title = t.title || "";
  const cut = title.match(/^(.{2,60}?)\s+[-–—]\s+(.+)$/);
  if (cut) { artist = cut[1]; title = cut[2]; }
  title = title.replace(/[([{][^)\]}]*[)\]}]/g, " ").replace(/\b(feat|ft|prod)\b\.?.*$/i, " ").replace(/\s+/g, " ").trim();
  return { artist: artist.trim(), title: title || t.title };
}

/** A description that reads like lyrics: many short lines without links. */
function fromDescription(text) {
  const lines = String(text || "").replace(/\r/g, "").split("\n").map((l) => l.trim());
  const sung = lines.filter((l) => l && !/https?:|www\.|@|instagram|telegram|vk\.com|prod\.|©/i.test(l));
  const filled = lines.filter(Boolean).length;
  if (sung.length < 10 || sung.length < filled * 0.8) return null;
  if (sung.reduce((s, l) => s + l.length, 0) / sung.length > 60) return null;
  return lines.join("\n").trim();
}

function timed(lrc) {
  const out = [];
  for (const line of String(lrc || "").split("\n")) {
    const stamps = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    const words = line.replace(/\[[^\]]*\]/g, "").trim();
    for (const s of stamps) out.push({ at: +s[1] * 60 + +s[2], words });
  }
  return out.sort((a, b) => a.at - b.at);
}

const plain = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** Only a candidate that is plausibly this song: close length or same artist. */
export function pick(found, t) {
  const want = names(t), sec = (t.duration || 0) / 1000;
  const good = (found || []).filter((x) => (x.plainLyrics || x.syncedLyrics) && plain(x.trackName) === plain(want.title)
    && (Math.abs((x.duration || 0) - sec) < 8 || plain(x.artistName) === plain(want.artist)));
  const near = (x) => Math.abs((x.duration || 0) - sec);
  return good.sort((a, b) => !!b.syncedLyrics - !!a.syncedLyrics || near(a) - near(b))[0] || null;
}

export class Lyrics {
  constructor(player, box, isOpen) {
    Object.assign(this, { player, box, isOpen, on: false, shownFor: null, lines: [], at: -1, cache: new Map() });
    player.addEventListener("track", () => this.load());
    player.addEventListener("time", () => this.follow());
    box.addEventListener("click", (e) => {
      const li = e.target.closest("[data-at]");
      if (li) player.setTime(+li.dataset.at);
    });
  }

  toggle(on = !this.on) { this.on = on; this.box.hidden = !on; if (on) this.load(); }

  async find(t) {
    const full = await get(`/tracks/${tid(t)}`).catch(() => null);
    const own = fromDescription(full?.description);
    if (own) return { text: own, source: "Из описания трека" };
    const n = names(t);
    let hit = pick(await invoke("lyrics_search", { track: n.title, artist: n.artist }), t);
    // the uploader is often not the artist: ask again by title alone
    if (!hit) hit = pick(await invoke("lyrics_search", { track: n.title, artist: "" }), t);
    if (!hit) return null;
    const lines = timed(hit.syncedLyrics);
    return { text: hit.plainLyrics, lines: lines.length ? lines : null, source: `lrclib.net: ${hit.artistName} — ${hit.trackName}` };
  }

  async load() {
    const t = this.player.current;
    if (!this.on || !this.isOpen() || !t || this.shownFor === tid(t)) return;
    const id = this.shownFor = tid(t);
    this.lines = []; this.at = -1;
    this.box.innerHTML = '<div class="ly-wait"><i></i><i></i><i></i><i></i><i></i></div>';
    let res = this.cache.get(id);
    if (res === undefined) {
      try { res = await this.find(t); this.cache.set(id, res); }
      catch { if (this.shownFor === id) { this.shownFor = null; this.box.innerHTML = '<p class="ly-none">Не удалось загрузить текст. Проверьте интернет и откройте панель ещё раз.</p>'; } return; }
    }
    if (this.shownFor !== id) return;
    this.box.scrollTop = 0;
    if (!res) { this.box.innerHTML = '<p class="ly-none">Текста этой песни не нашлось ни в описании, ни в базе lrclib.net.</p>'; return; }
    this.lines = res.lines || [];
    const body = this.lines.length
      ? `<ol class="ly-timed">${this.lines.map((l) => `<li><button type="button" data-at="${l.at}">${esc(l.words) || "&nbsp;"}</button></li>`).join("")}</ol>`
      : `<div class="ly-plain">${esc(res.text)}</div>`;
    this.box.innerHTML = body + `<p class="ly-source">${esc(res.source)}</p>`;
    this.follow();
  }

  follow() {
    if (!this.on || !this.lines.length || !this.isOpen()) return;
    const now = this.player.time + 0.25;
    let i = -1;
    while (i + 1 < this.lines.length && this.lines[i + 1].at <= now) i++;
    if (i === this.at) return;
    const items = this.box.querySelectorAll(".ly-timed li");
    items[this.at]?.classList.remove("now");
    this.at = i;
    const li = items[i];
    if (!li) return;
    li.classList.add("now");
    const calm = localStorage.getItem("sc.calm") === "1";
    this.box.scrollTo({ top: li.offsetTop - this.box.clientHeight / 2 + li.offsetHeight / 2, behavior: calm ? "auto" : "smooth" });
  }

  /** The panel may have been left open while the player was closed. */
  refresh() { this.shownFor = null; this.load(); }
}
