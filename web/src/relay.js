// "Use my phone as the camera": the computer and the phone meet in a relay room on the site's own Cloudflare Worker
// (worker/index.js), named by a random pairing code from the QR code. No sign-in; nothing is stored on the way.
//
// Messages: JSON text for control, binary for photo bytes.
//   either side <- {type: "peer", role, connected}          (from the relay: the other side came or went)
//   phone -> computer: {type: "photo", id, name, mime, size}, then binary pieces, then {type: "end", id}
//   computer -> phone: {type: "received", id, note}           (the photo arrived; how many corners it shows)
//   either side <- {type: "error", message}
const CHUNK = 256 * 1024;
const ABC = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L

/** A random 10-character pairing code. */
export function pairingCode() {
  return Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => ABC[b % ABC.length]).join("");
}

export const validCode = (code) => /^[A-HJ-NP-Z2-9]{10}$/.test(code || "");

export function relayUrl(code, role, loc = location) {
  return `${loc.protocol === "https:" ? "wss" : "ws"}://${loc.host}/relay/${code}/${role}`;
}

/**
 * A connection to the room that reconnects by itself (phones drop connections when the screen sleeps).
 * handlers: {onPeer(connected), onText(msg), onBinary(ArrayBuffer), onState(text)}. Returns {send, close}.
 */
function connect(code, role, handlers) {
  let ws = null, closed = false, tries = 0, timer = null;
  const open = () => {
    ws = new WebSocket(relayUrl(code, role));
    ws.binaryType = "arraybuffer";
    ws.onopen = () => {
      tries = 0;
      handlers.onState?.("connected");
    };
    ws.onmessage = ({ data }) => {
      if (typeof data !== "string") return handlers.onBinary?.(data);
      let msg;
      try {
        msg = JSON.parse(data);
      } catch {
        return;
      }
      if (msg.type === "peer") handlers.onPeer?.(msg.connected);
      else handlers.onText?.(msg);
    };
    ws.onclose = (e) => {
      if (closed) return;
      if (e.code === 4001 || e.code === 1008) {
        handlers.onState?.("expired");
        return;
      }
      if (e.code === 4000) return; // replaced by a newer tab of the same side
      handlers.onState?.("reconnecting");
      timer = setTimeout(open, Math.min(10000, 500 * 2 ** tries++));
    };
  };
  open();
  return {
    send(data) {
      if (ws?.readyState !== WebSocket.OPEN) throw new Error("Not connected to the other device.");
      ws.send(data);
    },
    get bufferedAmount() {
      return ws?.bufferedAmount ?? 0;
    },
    close() {
      closed = true;
      clearTimeout(timer);
      ws?.close(1000, "Done");
    },
  };
}

/**
 * The computer's side. onPhoto(file, id) for each photo that arrives (return a note, e.g. the corner check, to
 * send back to the phone); onPeer(connected); onState(state).
 */
export function openRoom(code, { onPhoto, onPeer, onState }) {
  const incoming = new Map();
  let current = null;
  const conn = connect(code, "computer", {
    onPeer, onState,
    onText: async (msg) => {
      if (msg.type === "photo") {
        current = { ...msg, parts: [], got: 0 };
        incoming.set(msg.id, current);
      } else if (msg.type === "end" && incoming.has(msg.id)) {
        const p = incoming.get(msg.id);
        incoming.delete(msg.id);
        current = null;
        if (p.got !== p.size) return conn.send(JSON.stringify({ type: "received", id: p.id, ok: false, note: "arrived incomplete: take it again" }));
        const file = new File(p.parts, p.name, { type: p.mime || "image/jpeg" });
        const note = await onPhoto(file, p.id);
        try {
          conn.send(JSON.stringify({ type: "received", id: p.id, ok: true, note: note ?? "" }));
        } catch {
          /* the phone went away; the photo is here anyway */
        }
      }
    },
    onBinary: (buf) => {
      if (!current) return;
      current.parts.push(buf);
      current.got += buf.byteLength;
    },
  });
  return { close: () => conn.close() };
}

/**
 * The phone's side. sendPhoto(file) resolves with the computer's note once the computer has it.
 * onPeer(connected); onState(state).
 */
export function joinRoom(code, { onPeer, onState }) {
  const waiting = new Map();
  const conn = connect(code, "phone", {
    onPeer, onState,
    onText: (msg) => {
      if (msg.type === "received" && waiting.has(msg.id)) {
        const w = waiting.get(msg.id);
        waiting.delete(msg.id);
        clearTimeout(w.timer);
        if (msg.ok) w.resolve(msg.note);
        else w.reject(new Error(msg.note || "not received"));
      } else if (msg.type === "error") {
        for (const w of waiting.values()) w.reject(new Error(msg.message));
        waiting.clear();
      }
    },
  });
  let queue = Promise.resolve();
  const sendOne = async (file) => {
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const done = new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject, timer: setTimeout(() => {
        waiting.delete(id);
        reject(new Error("the computer didn't confirm it; check the computer and try again"));
      }, 120000) });
    });
    conn.send(JSON.stringify({ type: "photo", id, name: file.name, mime: file.type, size: bytes.length }));
    for (let i = 0; i < bytes.length; i += CHUNK) {
      while (conn.bufferedAmount > 4 * CHUNK) await new Promise((r) => setTimeout(r, 30)); // don't flood a slow link
      conn.send(bytes.subarray(i, i + CHUNK));
    }
    conn.send(JSON.stringify({ type: "end", id }));
    return done;
  };
  return {
    /** Photos go one at a time, in order. */
    sendPhoto(file) {
      const p = queue.then(() => sendOne(file));
      queue = p.catch(() => {});
      return p;
    },
    close: () => conn.close(),
  };
}
