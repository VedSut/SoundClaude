// The time capsule: what was listened to and liked around this very day in
// earlier months and years. Only picks; app.js draws the page.

const NEAR = 3, MOST = 30;          // days to each side; tracks in one part
const AGO = [[1, "Месяц назад"], [3, "Три месяца назад"], [6, "Полгода назад"], [12, "Год назад"]];

const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const years = (n) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? "год" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? "года" : "лет"} назад`;

/** The same day `n` months earlier; the 31st becomes the last day of a shorter month. */
export function back(now, n) {
  const y = now.getFullYear(), m = now.getMonth() - n;
  return new Date(y, m, Math.min(now.getDate(), new Date(y, m + 1, 0).getDate()));
}

/**
 * `stats`: { days: { "2026-12-13": { id: seconds } }, tracks: { id: track } };
 * `likes`: [{ at: ISO date, track }]. When those few days are empty, the whole month is taken.
 */
export function pick(stats, likes, now) {
  const liked = likes.filter((l) => l.track && !isNaN(new Date(l.at))).map((l) => ({ day: key(new Date(l.at)), track: l.track }));
  const first = Math.min(...liked.map((l) => +l.day.slice(0, 4)),
    ...Object.keys(stats.days).map(day => +day.slice(0, 4)).filter(Number.isFinite), now.getFullYear());
  const ago = [...AGO];
  for (let n = 2; n <= now.getFullYear() - first; n++) ago.push([n * 12, years(n)]);

  const part = (from, to) => {
    const a = key(from), b = key(to), found = new Map();
    let heard = 0, hearts = 0;
    for (const [day, list] of Object.entries(stats.days)) {
      if (day < a || day > b) continue;
      for (const [id, sec] of Object.entries(list)) {
        const track = stats.tracks[id];
        if (!track || sec < 15) continue;
        heard += sec;
        const x = found.get(id) || { track, sec: 0 };
        x.sec += sec; found.set(id, x);
      }
    }
    for (const l of liked) {
      if (l.day < a || l.day > b) continue;
      hearts++;
      const id = String(l.track.id);
      if (!found.has(id)) found.set(id, { track: l.track, sec: 0 });
    }
    return { tracks: [...found.values()].sort((x, y) => y.sec - x.sec).slice(0, MOST).map((x) => x.track), heard, liked: hearts };
  };

  return ago.map(([months, name]) => {
    const d = back(now, months), day = (n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
    const say = (x, o) => x.toLocaleDateString("ru", o);
    const near = part(day(-NEAR), day(NEAR));
    if (near.tracks.length) return { name, ...near, dates: `${say(day(-NEAR), { day: "numeric", month: "long" })} – ${say(day(NEAR), { day: "numeric", month: "long", year: "numeric" })}` };
    return { name, ...part(new Date(d.getFullYear(), d.getMonth(), 1), new Date(d.getFullYear(), d.getMonth() + 1, 0)), dates: say(d, { month: "long", year: "numeric" }) };
  }).filter((s) => s.tracks.length);
}
