// Comments on the waveform of the full-window player: faces where people
// commented, the text when the track gets there or the pointer is over one.

import { page, esc, fmtTime } from "./api.js";

const on = () => localStorage.getItem("sc.comments") !== "0";
const SHOW_MS = 4500;

export class Comments {
  /** `box` wraps the wave; `visible()` tells whether the stage is open. */
  constructor(player, box, visible) {
    Object.assign(this, { player, visible, marks: box.querySelector(".c-marks"), bubble: box.querySelector(".c-bubble") });
    this.list = []; this.id = null; this.last = 0; this.hover = false;
    player.addEventListener("track", () => this.load());
    player.addEventListener("time", () => this.tick());
    this.marks.addEventListener("pointerover", (e) => {
      const m = e.target.closest("[data-c]");
      if (m) { this.hover = true; this.show(this.list[+m.dataset.c], true); }
    });
    this.marks.addEventListener("pointerleave", () => { this.hover = false; this.hide(); });
    this.marks.addEventListener("click", (e) => {
      const m = e.target.closest("[data-c]");
      if (m) player.setTime(this.list[+m.dataset.c].timestamp / 1000);
    });
  }

  /** Only fetched while someone can see them. */
  async load() {
    const t = this.player.current;
    const id = t && on() && this.visible() ? t.id : null;
    if (id === this.id) return;
    this.id = id; this.list = []; this.marks.innerHTML = ""; this.hide();
    if (!id) return;
    let items = [];
    try { items = (await page(`/tracks/${id}/comments`, { threaded: "0", filter_replies: "1", limit: "200", linked_partitioning: "1" })).items; }
    catch { if (this.id === id) this.id = null; return; }
    if (this.id !== id) return;
    const len = t.duration || 1, taken = [];
    // one face per slot, so they never pile up
    this.list = items
      .filter((c) => c.timestamp != null && c.timestamp < len && c.body?.trim() && c.user)
      .sort((a, b) => a.timestamp - b.timestamp)
      .filter((c) => { const s = Math.floor((c.timestamp / len) * 48); return !taken.includes(s) && taken.push(s); });
    this.marks.innerHTML = this.list.map((c, i) =>
      `<button type="button" data-c="${i}" tabindex="-1" style="left:${(c.timestamp / len) * 100}%" aria-label="${esc(c.user.username)}, ${fmtTime(c.timestamp / 1000)}"><img loading="lazy" src="${esc(c.user.avatar_url || "")}" alt=""></button>`).join("");
  }

  tick() {
    const now = this.player.time, from = this.last;
    this.last = now;
    if (this.hover || !this.list.length || !this.visible() || now < from || now - from > 2) return;
    const c = this.list.findLast((x) => x.timestamp / 1000 > from && x.timestamp / 1000 <= now);
    if (c) this.show(c);
  }

  show(c, stay) {
    const x = (c.timestamp / (this.player.current?.duration || 1)) * 100;
    this.bubble.innerHTML = `<b>${esc(c.user.username)}</b> ${esc(c.body.trim().slice(0, 160))}`;
    this.bubble.style.left = x + "%";
    this.bubble.style.translate = `${-x}% 0`;          // stays inside the window at both ends
    this.bubble.classList.add("show");
    clearTimeout(this.timer);
    if (!stay) this.timer = setTimeout(() => this.hide(), SHOW_MS);
  }
  hide() { clearTimeout(this.timer); this.bubble.classList.remove("show"); }
}
