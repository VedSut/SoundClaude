import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pick } from "../ui/js/capsule.js";

test("playlist changes wait for the initial disk read", async () => {
  let release;
  const loaded = new Promise(r => { release = r; });
  globalThis.__playlistAuditInvoke = (cmd) => cmd === "data_load" ? loaded : Promise.resolve();
  const source = (await readFile(new URL("../ui/js/playlists.js", import.meta.url), "utf8"))
    .replace(/^import .*$/mg, "");
  const module = await import("data:text/javascript;base64," + Buffer.from(
    "const invoke=(...a)=>globalThis.__playlistAuditInvoke(...a); const slim=x=>x; const page=()=>{}; const art=()=>{}; const esc=x=>x;\n" + source
  ).toString("base64"));
  let finished = false;
  const changing = module.addTo("a", { id: 2 }).then(() => { finished = true; });
  await Promise.resolve();
  assert.equal(finished, false);
  release([{ id: "a", title: "saved", tracks: [] }]);
  await changing;
  assert.equal((await module.open("a")).tracks[0].id, 2);
  delete globalThis.__playlistAuditInvoke;
});

test("Last.fm preserves scrobbles added while an earlier send is pending", async () => {
  let release, started;
  const gate = new Promise(r => { release = r; });
  const sending = new Promise(r => { started = r; });
  let disk = [];
  const sent = [];
  globalThis.__lastfmAuditInvoke = async (cmd, args) => {
    if (cmd === "lastfm_status") return null;
    if (cmd === "data_load") return structuredClone(disk);
    if (cmd === "data_save") { disk = structuredClone(args.value); return; }
    if (cmd === "lastfm_send") {
      if (sent.length === 0) { started(); await gate; }
      sent.push(args.play.track);
    }
  };
  const source = (await readFile(new URL("../ui/js/lastfm.js", import.meta.url), "utf8"))
    .replace(/^import .*$/mg, "");
  const m = await import("data:text/javascript;base64," + Buffer.from(
    "const invoke=(...a)=>globalThis.__lastfmAuditInvoke(...a); const esc=x=>x, explain=x=>x, names=x=>x;\n" +
    source + "\nexport {flush};"
  ).toString("base64"));
  const first = m.flush({ track: "first" });
  await sending;
  const second = m.flush({ track: "second" });
  const third = m.flush({ track: "third" });
  release();
  await Promise.all([first, second, third]);
  assert.deepEqual(sent, ["first", "second", "third"]);
  assert.deepEqual(disk, []);
  delete globalThis.__lastfmAuditInvoke;
});

test("hidden waveform keeps its latest logical progress", async () => {
  const source = await readFile(new URL("../ui/js/wave.js", import.meta.url), "utf8");
  const body = source.match(/  setProgress\(p\) \{([\s\S]*?)\n  \}/)[1];
  const wave = { progress: 0, c: { clientWidth: 0 }, draw() {} };
  new Function("p", body).call(wave, 0.7);
  assert.equal(wave.progress, 0.7);
});

test("Dig animation cannot start a track after its page is replaced", async () => {
  const source = await readFile(new URL("../ui/js/dig.js", import.meta.url), "utf8");
  const body = source.match(/  const go = \(\) => \{([\s\S]*?)\n  \};/)[1];
  const go = new Function("root", "owner", "deck", "at", "t", "play", "player", "more", body);
  const track = { id: 1 }, deck = [track, { id: 2 }], played = [];
  const owner = { isConnected: false };
  go(owner, owner, deck, 0, track, i => played.push(i));
  assert.deepEqual(played, []);
  owner.isConnected = true;
  go({ isConnected: true }, owner, deck, 0, track, i => played.push(i));
  assert.deepEqual(played, []);
  go(owner, owner, deck, 0, track, i => played.push(i));
  assert.deepEqual(played, [1]);
});

test("time capsule includes years known only from listening history", () => {
  const result = pick({ days: { "2023-12-19": { 1: 120 } },
    tracks: { 1: { id: 1, title: "old" } } }, [], new Date(2026, 11, 19));
  assert.ok(result.some(x => JSON.stringify(x).includes("old")));
});
