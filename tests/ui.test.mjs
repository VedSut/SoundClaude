// node --test tests/ui.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { pick, back } from "../ui/js/capsule.js";
import { keyOf, seal, open } from "../ui/js/seal.js";

// match.js and what it needs reach for the page's window as they load
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
const { compare, blend } = await import("../ui/js/match.js");

test("two tastes", () => {
  const t = (id, user, genre) => ({ id, genre, user: { id: user, username: "u" + user } });
  const a = [t(1, 1, "x"), t(2, 2, "x"), t(3, 3, "y")], b = [t(1, 1, "x"), t(4, 2, "x"), t(5, 4, "z")];
  assert.equal(compare(a, a).percent, 100);
  assert.equal(compare(a, [t(9, 9, "q")]).percent, 0);
  assert.equal(compare([], b).percent, 0);
  const r = compare(a, b);
  assert.equal(r.percent, 92); // also in MatchTest.kt
  assert.deepEqual([r.tracks.map((x) => x.id), r.artists.map((x) => x.user.id)], [[1], [1, 2]]);
  assert.deepEqual(blend(a, b, r).map((x) => x.id), [1, 2, 4, 3, 5]);
  assert.equal(blend(a, b, r, 3).length, 3);
});

const { remoteRows } = await import("../ui/js/playlists.js");
test("the add dialog never hides a failed load", () => {
  const list = [{ id: 7, title: "a<b", track_count: 2 }];
  assert.match(remoteRows(list, false), /data-pick="sc:7".*a&lt;b/);
  assert.doesNotMatch(remoteRows(list, false), /не загрузилась/);
  assert.match(remoteRows(list, true), /data-pick="sc:7".*не загрузилась/);
  assert.match(remoteRows([], true), /не загрузилась/);
  assert.equal(remoteRows([], false), "");
});

const track = (id) => ({ id, title: "t" + id });
const ids = (s) => s.tracks.map((t) => t.id);

test("the same day in shorter months", () => {
  const d = back(new Date(2027, 2, 31), 1);
  assert.deepEqual([d.getFullYear(), d.getMonth(), d.getDate()], [2027, 1, 28]);
  assert.equal(back(new Date(2026, 0, 15), 3).getFullYear(), 2025);
});

test("near days first, the whole month only when they are empty", () => {
  const stats = { days: { "2025-12-17": { 1: 100, 2: 400, 3: 5 }, "2025-12-02": { 4: 900 } }, tracks: { 1: track(1), 2: track(2), 3: track(3), 4: track(4) } };
  const likes = [
    { at: new Date(2025, 11, 20, 12).toISOString(), track: track(5) }, { at: new Date(2025, 11, 17, 12).toISOString(), track: track(1) },
    { at: new Date(2023, 11, 1, 12).toISOString(), track: track(6) }, { at: "rubbish", track: track(7) }, { at: new Date(2023, 11, 1, 12).toISOString(), track: null },
  ];
  const got = pick(stats, likes, new Date(2026, 11, 18));
  assert.deepEqual(got.map((s) => s.name), ["Год назад", "3 года назад"]);
  assert.deepEqual(ids(got[0]), [2, 1, 5]);
  assert.deepEqual([got[0].heard, got[0].liked], [500, 2]);
  assert.deepEqual(ids(got[1]), [6]);
});

test("nothing known, nothing shown", () => assert.deepEqual(pick({ days: {}, tracks: {} }, [], new Date()), []));

// the same text stands in android/…/RemoteTest.kt: the two apps must not drift apart
const SEALED = "AgICAgICAgICAgICJQZ2mMqHeS1hHAkZ3oXCccllJcxP4SuUNfXZnaoV";
test("sealed as on the phone", async () => {
  const key = await keyOf(new Uint8Array(32).fill(1));
  const text = await seal(key, "pc", "привет", new Uint8Array(12).fill(2));
  assert.equal(text, SEALED);
  assert.equal(await open(key, "pc", text), "привет");
  await assert.rejects(open(key, "phone", text));
  await assert.rejects(open(key, "pc", text.slice(0, 20) + (text[20] === "A" ? "B" : "A") + text.slice(21)));
});

// the same numbers stand in android/…/YearTest.kt
const { count, yearOf } = await import("../ui/js/year.js");
const { isDynasty } = await import("../ui/js/boss.js");
test("boss trigger matches Dynasty by VILLIAN only", () => {
  assert.equal(isDynasty({ title: "Династия", user: { username: "VILLIAN" } }), true);
  assert.equal(isDynasty({ title: "VILLIAN - Династия (prod.)", user: { username: "reupload" } }), true);
  assert.equal(isDynasty({ title: "Dynasty", user: { username: "villain" } }), true);
  assert.equal(isDynasty({ title: "Династия", user: { username: "Other" } }), false);
  assert.equal(isDynasty({ title: "Other", user: { username: "VILLIAN" } }), false);
  assert.equal(isDynasty(null), false);
});
test("the year counted", () => {
  const t = (id, user) => ({ id, title: "t" + id, user: { id: user, username: "u" + user } });
  const stats = { days: { "2025-12-31": { 1: 999 }, "2026-03-05": { 1: 100, 2: 50 }, "2026-12-14": { 2: 300, 9: 70 } }, tracks: { 1: t(1, 1), 2: t(2, 2) } };
  const likes = [["2026-06-01T10:00:00Z", t(5, 7)], ["2026-06-02T10:00:00Z", t(6, 7)], ["2026-06-03T10:00:00Z", null], ["2025-06-01T10:00:00Z", t(8, 8)]].map(([at, track]) => ({ at, track }));
  const y = count(stats, likes, 2026);
  assert.deepEqual([y.sec, y.months[2], y.months[11], y.since, y.best.day, y.liked, y.loved.user.id, y.loved.n], [450, 150, 300, "2026-03-05", "2026-12-14", 3, 7, 2]);
  assert.deepEqual([y.tracks.map((x) => x.track.id), y.artists.map((x) => x.user.id)], [[2, 1], [2, 1]]);
  assert.deepEqual([yearOf(new Date(2027, 0, 5)), yearOf(new Date(2026, 11, 18))], [2026, 2026]);
});
