// The site's Cloudflare Worker. It serves the static site (dist/, Cloudflare's asset handling, with _headers), and
// one small extra: the relay behind "Use my phone as the camera" (decided December 2, 2026).
//
// The computer and the phone each open a WebSocket to /relay/<code>/computer and /relay/<code>/phone, where <code>
// is the random pairing code in the QR code. Both land in the same Durable Object (a "room", one per code), which
// passes every message from one side to the other. Nothing is stored: photos only pass through, in pieces.
// The room uses WebSocket hibernation, so while it waits it costs nothing; on Cloudflare's free plan the daily
// limits (100,000 requests, 13,000 GB-s) are far above this use, and the free plan never bills.
import { DurableObject } from "cloudflare:workers";

const ROUTE = /^\/relay\/([A-HJ-NP-Z2-9]{10})\/(computer|phone)$/;
const MAX_MESSAGE = 1024 * 1024; // the app sends photos in 256 KB pieces
const ROOM_LIFETIME_MS = 2 * 60 * 60 * 1000; // a room is closed two hours after it opens

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const m = ROUTE.exec(url.pathname);
    if (!m) return env.ASSETS.fetch(request);
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected a WebSocket.", { status: 426 });
    const origin = request.headers.get("Origin");
    if (origin && new URL(origin).host !== url.host) return new Response("Not from this site.", { status: 403 });
    const room = env.RELAY.get(env.RELAY.idFromName(m[1]));
    return room.fetch(request);
  },
};

const other = (role) => (role === "phone" ? "computer" : "phone");

export class Relay extends DurableObject {
  async fetch(request) {
    const role = ROUTE.exec(new URL(request.url).pathname)[2];
    const opened = (await this.ctx.storage.get("opened")) ?? Date.now();
    if (Date.now() - opened > ROOM_LIFETIME_MS) return new Response("This pairing code has expired.", { status: 410 });
    await this.ctx.storage.put("opened", opened);
    await this.ctx.storage.setAlarm(opened + ROOM_LIFETIME_MS);
    for (const old of this.ctx.getWebSockets(role)) old.close(4000, "Replaced by a newer connection.");
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, [role]);
    const peers = this.ctx.getWebSockets(other(role));
    for (const p of peers) p.send(JSON.stringify({ type: "peer", role, connected: true }));
    if (peers.length) server.send(JSON.stringify({ type: "peer", role: other(role), connected: true }));
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, message) {
    const size = typeof message === "string" ? message.length : message.byteLength;
    if (size > MAX_MESSAGE) return ws.close(1009, "Message too large.");
    const [role] = this.ctx.getTags(ws);
    const peers = this.ctx.getWebSockets(other(role));
    if (!peers.length) {
      if (typeof message === "string") ws.send(JSON.stringify({ type: "error", message: `The ${other(role)} isn't connected.` }));
      return;
    }
    for (const p of peers) p.send(message);
  }

  async webSocketClose(ws, code, reason) {
    const [role] = this.ctx.getTags(ws);
    for (const p of this.ctx.getWebSockets(other(role))) p.send(JSON.stringify({ type: "peer", role, connected: false }));
    try {
      ws.close(code, reason);
    } catch {
      /* already closed */
    }
  }

  async webSocketError(ws) {
    await this.webSocketClose(ws, 1011, "Connection error.");
  }

  /** Two hours after a room opens: close it and forget it. */
  async alarm() {
    for (const ws of this.ctx.getWebSockets()) ws.close(4001, "This pairing code has expired.");
    await this.ctx.storage.deleteAll();
  }
}
