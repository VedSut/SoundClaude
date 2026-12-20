import test from "node:test";
import assert from "node:assert/strict";

globalThis.window = Object.assign(new EventTarget(), { NowPlaying: {} });
Object.defineProperty(navigator, "onLine", { value: false, writable: true });
const { Player } = await import("../ui/js/player.js");
const { setupAndroid, forgetProfile, libraryPage } = await import("../ui/js/android.js");

function disconnectedPlayer() {
  const deck = { audio: { currentTime: 42, paused: false, pause() { this.paused = true; } } };
  const p = Object.assign(Object.create(Player.prototype), {
    deck, decks: [deck, {}], token: 0, current: { id: 1 }, attached: true,
    emit() {}, loads: [], load() { this.cancelReconnect(); this.loads.push(this.startAt); },
  });
  p.lost();
  return p;
}

test("reconnect once at the interrupted position", () => {
  const p = disconnectedPlayer();
  assert.equal(p.loading, true);
  window.dispatchEvent(new Event("online"));
  window.dispatchEvent(new Event("online"));
  assert.deepEqual(p.loads, [42]);
});

test("pause cancels pending reconnect", () => {
  const p = disconnectedPlayer();
  p.pause();
  window.dispatchEvent(new Event("online"));
  assert.deepEqual(p.loads, []);
  assert.equal(p.loading, false);
});

test("changing tracks cancels the previous reconnect", () => {
  const p = disconnectedPlayer();
  p.queue = [p.current, { id: 2 }];
  p.clearLoop = p.updateSession = () => {};
  p.park(1);
  window.dispatchEvent(new Event("online"));
  assert.equal(p.current.id, 2);
  assert.deepEqual(p.loads, []);
});

test("offline timeout stops waiting and does not play later", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const p = disconnectedPlayer();
  t.mock.timers.tick(60001);
  window.dispatchEvent(new Event("online"));
  assert.equal(p.loading, false);
  assert.deepEqual(p.loads, []);
});

function library(t) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const key = "sc.websiteLibrary";
  const saved = { id: "website:test", username: "test", website: true,
    songs: [{ id: 1, permalink_url: "https://soundcloud.com/a/b" }], sets: [] };
  const store = new Map([[key, JSON.stringify(saved)]]);
  globalThis.localStorage = { getItem: k => store.get(k), setItem: (k,v) => store.set(k,v), removeItem: k => store.delete(k) };
  const node = { hidden: true, append() {} };
  globalThis.document = Object.assign(new EventTarget(), {
    body: { classList: { add() {} } }, querySelector: () => node, createElement: () => ({}),
  });
  window.AccountBrowser = { postMessage() {} };
  const alerts = [], entered = [];
  const profile = setupAndroid({ enter: p => entered.push(p), notify: msg => alerts.push(msg), error() {} });
  assert.deepEqual(profile, saved);
  return {
    alerts, entered, read: () => JSON.parse(store.get(key) || "null"),
    send: data => window.AccountBrowser.onmessage({ data: JSON.stringify({ automatic: true, ...data }) }),
  };
}

test("website sign-in opens the account before any library results arrive", async t => {
  const lib = library(t);
  const requests = [];
  window.AccountBrowser.postMessage = msg => requests.push(msg);
  globalThis.history = { replaceState() {} };
  navigator.onLine = true;
  await lib.send({ automatic: false, signedIn: true, name: "another" });
  assert.equal(lib.entered[0].username, "another");
  assert.deepEqual(lib.read().songs, []);
  assert.deepEqual(requests, []);
  t.mock.timers.tick(600);
  assert.deepEqual(requests, ["refresh"]);
  navigator.onLine = false;
});

test("incomplete website scan retains previous likes and retries later", async t => {
  const lib = library(t);
  window.__SC_MOCK__ = async () => ({ id: 2, kind: "track" });
  await lib.send({ name: "test", likes: ["/a/c"], playlists: [], partial: true });
  assert.deepEqual(lib.read().songs.map(t => t.id), [2, 1]);
  assert.equal(lib.read().fingerprint, undefined);
});

test("expired session and incomplete refresh preserve the cached library", async t => {
  const lib = library(t);
  await lib.send({ requiresLogin: true });
  assert.equal(lib.alerts.length, 1);
  await lib.send({ name: "test", likes: [] });
  assert.equal(lib.read().songs.length, 1);
});

test("partial network failure cannot replace a saved library", async t => {
  const lib = library(t);
  window.__SC_MOCK__ = async () => { throw "network"; };
  await lib.send({ name: "test", likes: ["/a/b", "/a/c"], playlists: [], automatic: false });
  assert.equal(lib.read().fingerprint, undefined);
  assert.equal(lib.read().songs.length, 1);
  assert.match(lib.alerts.at(-1), /Нет соединения/);
});

test("logout invalidates a refresh already resolving links", async t => {
  const lib = library(t);
  window.__SC_MOCK__ = async () => ({ id: 2, kind: "track" });
  const refresh = lib.send({ name: "test", likes: ["/a/c"], playlists: [] });
  forgetProfile();
  await refresh;
  assert.equal(lib.read(), null);
});

test("a confirmed empty library removes the last like", async t => {
  const lib = library(t);
  await lib.send({ name: "test", likes: [], playlists: [] });
  assert.deepEqual(lib.read().songs, []);
});

test("offline snapshot is scoped to the account and never masks authorization errors", async t => {
  library(t);
  navigator.onLine = true;
  const page = { items: [{ track: { id: 8, kind: "track", title: "Test" } }], next: "cursor" };
  assert.equal(await libraryPage(1, "likes", async () => page), page);
  await assert.rejects(libraryPage(1, "likes", async () => { throw "http_401"; }), e => e === "http_401");
  navigator.onLine = false;
  const cached = await libraryPage(1, "likes", assert.fail);
  assert.equal(cached.offline, true);
  assert.equal(cached.items[0].id, 8);
  assert.equal(cached.next, null);
  await assert.rejects(libraryPage(2, "likes", assert.fail), e => e === "network");
});
