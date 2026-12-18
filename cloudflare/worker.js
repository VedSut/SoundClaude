// SoundClaude "listen together" server: one Durable Object per room. It passes
// "which track, playing or not, what second" between the people in a room and
// remembers the last such message for whoever joins later. It also keeps the
// room's shared queue with its votes, and the reactions people left on tracks.
// Tracks and people are only numbers here; names and pictures every app gets
// from SoundCloud itself.

const MAX_PEERS = 12;
const MAX_MESSAGE = 4096;
// messages one connection may send: a burst, then a steady rate per second
const BURST = 40, PER_SECOND = 10;
const MAX_QUEUE = 50, MAX_REACTIONS = 200, KINDS = 5;

const isId = (v) => /^\d{1,20}$/.test(String(v ?? ""));

export default {
  async fetch(request, env) {
    const m = new URL(request.url).pathname.match(/^\/room\/([A-Z2-9]{8})$/);
    if (!m) return new Response("SoundClaude listen-together server");
    if (request.headers.get("Upgrade") !== "websocket") return new Response("expected a websocket", { status: 426 });
    if (env.JOINS) {
      const { success } = await env.JOINS.limit({ key: request.headers.get("CF-Connecting-IP") || "unknown" });
      if (!success) return new Response("too many connections, try again in a minute", { status: 429 });
    }
    return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(request);
  },
};

export class Room {
  constructor(ctx) {
    this.ctx = ctx;
    this.buckets = new WeakMap();
    // a computer waiting for its remote stays on the line for days: its pings
    // (exactly this text, see ui/js/remote.js) are answered without waking the room
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
  }

  allowed(ws) {
    const now = Date.now();
    const b = this.buckets.get(ws) || { left: BURST, at: now };
    b.left = Math.min(BURST, b.left + ((now - b.at) / 1000) * PER_SECOND) - 1;
    b.at = now;
    this.buckets.set(ws, b);
    if (b.left < -BURST * 4) try { ws.close(1008, "too many messages"); } catch {}
    return b.left >= 0;
  }

  async fetch() {
    if (this.ctx.getWebSockets().length >= MAX_PEERS) return new Response("room is full", { status: 429 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ c: crypto.randomUUID() });
    server.send(JSON.stringify({ t: "hello", v: 2 }));
    const last = await this.ctx.storage.get("state");
    if (last) server.send(last);
    const reacts = await this.ctx.storage.get("reacts");
    if (reacts?.length) server.send(JSON.stringify({ t: "reacts", list: reacts }));
    this.count();
    await this.room();
    return new Response(null, { status: 101, webSocket: client });
  }

  count(leaving) {
    const all = this.ctx.getWebSockets().filter((ws) => ws !== leaving);
    const msg = JSON.stringify({ t: "peers", n: all.length });
    for (const ws of all) try { ws.send(msg); } catch {}
    return all.length;
  }

  id(ws) { return ws.deserializeAttachment()?.c; }

  /** Tells everybody how the queue and the skip vote look, from where they sit. */
  async room(leaving) {
    const all = this.ctx.getWebSockets().filter((ws) => ws !== leaving);
    const q = (await this.ctx.storage.get("queue")) || [];
    const skip = (await this.ctx.storage.get("skip")) || [];
    const here = new Set(all.map((ws) => this.id(ws)));
    const votes = skip.filter((c) => here.has(c));
    for (const ws of all) {
      const me = this.id(ws);
      try {
        ws.send(JSON.stringify({
          t: "room",
          q: q.map((x) => ({ k: x.k, id: x.id, n: x.votes.length, mine: x.votes.includes(me) })),
          skip: { n: votes.length, need: Math.floor(all.length / 2) + 1, mine: votes.includes(me) },
        }));
      } catch {}
    }
  }

  async state(out, except) {
    const before = await this.ctx.storage.get("state");
    await this.ctx.storage.put("state", out);
    for (const other of this.ctx.getWebSockets()) {
      if (other !== except) try { other.send(out); } catch {}
    }
    const id = (s) => { try { return String(JSON.parse(s).track.id); } catch { return ""; } };
    if (before && id(before) !== id(out)) {
      await this.ctx.storage.delete(["skip", "cant"]);
      await this.room();
    }
  }

  async playing() {
    try { return String(JSON.parse(await this.ctx.storage.get("state")).track.id); } catch { return ""; }
  }

  /** The most wanted track of the queue starts for everybody. */
  async advance() {
    const q = (await this.ctx.storage.get("queue")) || [];
    if (!q.length) return false;
    let best = 0;
    q.forEach((x, i) => { if (x.votes.length > q[best].votes.length) best = i; });
    const [x] = q.splice(best, 1);
    await this.ctx.storage.put("queue", q);
    await this.ctx.storage.delete("skip");
    await this.state(JSON.stringify({ t: "state", track: { id: x.id }, playing: true, pos: 0, at: Date.now() }));
    await this.room();
    return true;
  }

  async webSocketMessage(ws, raw) {
    if (!this.allowed(ws)) return;
    if (typeof raw !== "string" || raw.length > MAX_MESSAGE) return;
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    const s = this.ctx.storage;
    switch (m?.t) {
      case "ping":
        ws.send(JSON.stringify({ t: "pong", c: m.c, now: Date.now() }));
        break;
      case "state":
        if (!m.track || typeof m.track !== "object") break;
        await this.state(JSON.stringify({ t: "state", track: m.track, playing: !!m.playing, pos: +m.pos || 0, at: Date.now() }), ws);
        break;
      case "q-add": {
        if (!isId(m.id)) break;
        const q = (await s.get("queue")) || [];
        if (q.length >= MAX_QUEUE || q.some((x) => x.id === String(m.id))) break;
        const k = ((await s.get("seq")) || 0) + 1;
        q.push({ k, id: String(m.id), votes: [] });
        await s.put({ queue: q, seq: k });
        await this.room();
        break;
      }
      case "q-vote": {
        const q = (await s.get("queue")) || [];
        const x = q.find((x) => x.k === m.k);
        if (!x) break;
        const me = this.id(ws), i = x.votes.indexOf(me);
        if (i < 0) x.votes.push(me); else x.votes.splice(i, 1);
        await s.put("queue", q);
        await this.room();
        break;
      }
      case "q-drop": {
        const q = (await s.get("queue")) || [];
        const left = q.filter((x) => x.k !== m.k);
        if (left.length === q.length) break;
        await s.put("queue", left);
        await this.room();
        break;
      }
      case "ended":
        // several apps report the same end; only the first finds its track still on
        if (isId(m.id) && String(m.id) === (await this.playing())) await this.advance();
        break;
      case "cant": {
        // the track the room moved to does not play here; once it plays for nobody, move on
        if (!isId(m.id) || String(m.id) !== (await this.playing())) break;
        const all = this.ctx.getWebSockets();
        const here = new Set(all.map((x) => this.id(x)));
        const cant = ((await s.get("cant")) || []).filter((c) => here.has(c));
        const me = this.id(ws);
        if (!cant.includes(me)) cant.push(me);
        if (cant.length < all.length) { await s.put("cant", cant); break; }
        await s.delete("cant");
        if (!(await this.advance())) try { ws.send(JSON.stringify({ t: "next", id: String(m.id) })); } catch {}
        break;
      }
      case "skip": {
        if (!isId(m.id) || String(m.id) !== (await this.playing())) break;
        const all = this.ctx.getWebSockets();
        const here = new Set(all.map((x) => this.id(x)));
        let votes = ((await s.get("skip")) || []).filter((c) => here.has(c));
        const me = this.id(ws);
        votes = votes.includes(me) ? votes.filter((c) => c !== me) : [...votes, me];
        if (votes.length < Math.floor(all.length / 2) + 1) {
          await s.put("skip", votes);
          await this.room();
        } else if (!(await this.advance())) {
          // nothing is queued: one app is asked to go to its own next track
          await s.delete("skip");
          await this.room();
          try { ws.send(JSON.stringify({ t: "next", id: String(m.id) })); } catch {}
        }
        break;
      }
      case "react": {
        if (!isId(m.id) || !isId(m.user) || !Number.isInteger(m.kind) || m.kind < 0 || m.kind >= KINDS) break;
        const at = Math.round(+m.at * 10) / 10;
        if (!(at >= 0 && at < 86400)) break;
        // one connection speaks for one account: its first reaction says which
        const a = ws.deserializeAttachment() || {};
        if (a.u && a.u !== String(m.user)) break;
        if (!a.u) ws.serializeAttachment({ ...a, u: String(m.user) });
        const r = { id: String(m.id), user: String(m.user), kind: m.kind, at };
        const list = [...((await s.get("reacts")) || []), r].slice(-MAX_REACTIONS);
        await s.put("reacts", list);
        const out = JSON.stringify({ t: "react", ...r });
        for (const x of this.ctx.getWebSockets()) try { x.send(out); } catch {}
        break;
      }
    }
  }

  async webSocketClose(ws) {
    try { ws.close(); } catch {}
    if (this.count(ws) === 0) await this.ctx.storage.deleteAll();
    else await this.room(ws);
  }

  async webSocketError(ws) {
    await this.webSocketClose(ws);
  }
}
