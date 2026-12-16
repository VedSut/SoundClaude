// SoundClaude "listen together" server: one Durable Object per room. It passes
// "which track, playing or not, what second" between the people in a room and
// remembers the last such message for whoever joins later. Nothing else.

const MAX_PEERS = 12;
const MAX_MESSAGE = 4096;

export default {
  async fetch(request, env) {
    const m = new URL(request.url).pathname.match(/^\/room\/([A-Z2-9]{8})$/);
    if (!m) return new Response("SoundClaude listen-together server");
    if (request.headers.get("Upgrade") !== "websocket") return new Response("expected a websocket", { status: 426 });
    return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(request);
  },
};

export class Room {
  constructor(ctx) {
    this.ctx = ctx;
  }

  async fetch() {
    if (this.ctx.getWebSockets().length >= MAX_PEERS) return new Response("room is full", { status: 429 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    const last = await this.ctx.storage.get("state");
    if (last) server.send(last);
    this.count();
    return new Response(null, { status: 101, webSocket: client });
  }

  count(leaving) {
    const all = this.ctx.getWebSockets().filter((ws) => ws !== leaving);
    const msg = JSON.stringify({ t: "peers", n: all.length });
    for (const ws of all) try { ws.send(msg); } catch {}
    return all.length;
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== "string" || raw.length > MAX_MESSAGE) return;
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (m?.t === "ping") {
      ws.send(JSON.stringify({ t: "pong", c: m.c, now: Date.now() }));
    } else if (m?.t === "state" && m.track && typeof m.track === "object") {
      const out = JSON.stringify({ t: "state", track: m.track, playing: !!m.playing, pos: +m.pos || 0, at: Date.now() });
      await this.ctx.storage.put("state", out);
      for (const other of this.ctx.getWebSockets()) {
        if (other !== ws) try { other.send(out); } catch {}
      }
    }
  }

  async webSocketClose(ws) {
    try { ws.close(); } catch {}
    if (this.count(ws) === 0) await this.ctx.storage.deleteAll();
  }

  async webSocketError(ws) {
    await this.webSocketClose(ws);
  }
}
