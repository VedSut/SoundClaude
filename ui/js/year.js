// "Итоги года": what the year was made of. Only counts; recap.js draws it.
// The same numbers as android/…/features/Year.kt.

/** In January people still look back at the year that has just ended. */
export const yearOf = (now) => now.getFullYear() - (now.getMonth() === 0 ? 1 : 0);

const top = (map, by) => [...map.values()].sort((a, b) => b[by] - a[by]);

/**
 * `stats`: { days: { "2026-12-13": { id: seconds } }, tracks: { id: track } };
 * `likes`: [{ at: ISO date, track }].
 */
export function count(stats, likes, year) {
  const months = Array(12).fill(0), tracks = new Map(), artists = new Map(), liked = new Map();
  let sec = 0, hearts = 0, best = null, since = null;
  for (const [day, list] of Object.entries(stats.days)) {
    if (!day.startsWith(year + "-")) continue;
    let all = 0;
    for (const [id, s] of Object.entries(list)) {
      const track = stats.tracks[id];
      if (!track) continue;
      all += s;
      const t = tracks.get(id) || { track, sec: 0 };
      t.sec += s; tracks.set(id, t);
      if (!track.user) continue;
      const a = artists.get(track.user.id) || { user: track.user, sec: 0 };
      a.sec += s; artists.set(track.user.id, a);
    }
    if (!all) continue;
    sec += all; months[+day.slice(5, 7) - 1] += all;
    if (!best || all > best.sec) best = { day, sec: all };
    if (!since || day < since) since = day;
  }
  for (const l of likes) {
    if (new Date(l.at).getFullYear() !== year) continue;
    hearts++;
    const user = l.track?.user;
    if (!user) continue;
    const a = liked.get(user.id) || { user, n: 0 };
    a.n++; liked.set(user.id, a);
  }
  return { year, sec, months, best, since, tracks: top(tracks, "sec"), artists: top(artists, "sec"), liked: hearts, loved: top(liked, "n")[0] || null };
}
