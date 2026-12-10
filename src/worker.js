import { DurableObject } from "cloudflare:workers";

// ---------------------------------------------------------------------------
// Limits. They keep a single board inside the Cloudflare free plan and stop
// one client from flooding everybody else.
// ---------------------------------------------------------------------------
const MAX_ITEMS = 5000;          // items per board
const MAX_ITEM_BYTES = 64_000;   // one serialized item (long strokes, long text)
const MAX_MSG_BYTES = 512_000;   // one incoming WebSocket message
const MAX_PEERS = 50;            // simultaneous connections per board
const TITLE_MAX = 80;
const NAME_MAX = 24;

const ID_RE = /^[a-z0-9]{10}$/;
const ITEM_ID_RE = /^[A-Za-z0-9_-]{1,32}$/;
const ITEM_TYPES = new Set(["note", "text", "stroke"]);

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

function randomString(len, alphabet = "abcdefghijklmnopqrstuvwxyz0123456789") {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  let out = "";
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const clean = (s, max) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, max);
const safeColor = (c) => (/^#[0-9a-fA-F]{6}$/.test(c) ? c : "#ff4fd8");

// ---------------------------------------------------------------------------
// Worker: routes /api/*; everything else is served from ./public.
// ---------------------------------------------------------------------------
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const parts = url.pathname.split("/").filter(Boolean); // ["api", ...]

    if (parts[0] !== "api") return env.ASSETS.fetch(request);

    // POST /api/boards -> create a board, returns its id and both keys
    if (parts.length === 2 && parts[1] === "boards" && request.method === "POST") {
      let title = "Untitled board";
      try {
        const body = await request.json();
        if (body && body.title) title = clean(body.title, TITLE_MAX) || title;
      } catch {}
      const id = randomString(10);
      const editKey = randomString(24);
      const viewKey = randomString(24);
      const stub = env.BOARD.getByName(id);
      await stub.init(editKey, viewKey, title);
      return json({ id, editKey, viewKey, title }, 201);
    }

    // GET /api/boards/:id?key=... -> { role, title } (used to explain failed connections)
    if (parts.length === 3 && parts[1] === "boards" && request.method === "GET") {
      const id = parts[2];
      if (!ID_RE.test(id)) return json({ error: "bad board id" }, 400);
      const res = await env.BOARD.getByName(id).check(url.searchParams.get("key") || "");
      return json(res, res.status || 200);
    }

    // GET /api/boards/:id/ws?key=...  -> WebSocket into the board's Durable Object
    if (parts.length === 4 && parts[1] === "boards" && parts[3] === "ws") {
      const id = parts[2];
      if (!ID_RE.test(id)) return json({ error: "bad board id" }, 400);
      if (request.headers.get("Upgrade") !== "websocket") return json({ error: "expected websocket" }, 426);
      return env.BOARD.getByName(id).fetch(request);
    }

    return json({ error: "not found" }, 404);
  },
};

// ---------------------------------------------------------------------------
// Board: one Durable Object per board. It stores the items in SQLite and relays
// changes and cursors between connected clients. It uses the WebSocket
// Hibernation API, so an idle board costs nothing.
// ---------------------------------------------------------------------------
export class Board extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    // Keep-alive pings are answered without waking the object (and without billing).
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
    this.sql.exec(`CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated INTEGER NOT NULL)`);
  }

  getMeta(k) {
    const row = this.sql.exec(`SELECT v FROM meta WHERE k = ?`, k).toArray()[0];
    return row ? row.v : null;
  }
  setMeta(k, v) {
    this.sql.exec(`INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`, k, v);
  }

  // RPC, called once when the board is created.
  async init(editKey, viewKey, title) {
    if (this.getMeta("editKey")) throw new Error("board already exists");
    this.setMeta("editKey", editKey);
    this.setMeta("viewKey", viewKey);
    this.setMeta("title", title);
    this.setMeta("created", String(Date.now()));
  }

  roleFor(key) {
    if (safeEqual(key, this.getMeta("editKey"))) return "edit";
    if (safeEqual(key, this.getMeta("viewKey"))) return "view";
    return null;
  }

  // RPC: does this key open this board?
  async check(key) {
    if (!this.getMeta("editKey")) return { status: 404, error: "board not found" };
    const role = this.roleFor(key);
    if (!role) return { status: 403, error: "invalid link" };
    return { role, title: this.getMeta("title") };
  }

  async fetch(request) {
    const url = new URL(request.url);
    const editKey = this.getMeta("editKey");
    if (!editKey) return json({ error: "board not found" }, 404);

    const role = this.roleFor(url.searchParams.get("key") || "");
    if (!role) return json({ error: "invalid link" }, 403);

    if (this.ctx.getWebSockets().length >= MAX_PEERS) return json({ error: "board is full" }, 503);

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    const peer = {
      uid: randomString(8),
      role,
      name: clean(url.searchParams.get("name"), NAME_MAX) || "Guest",
      color: safeColor(url.searchParams.get("color")),
    };
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(peer);

    const items = this.sql
      .exec(`SELECT data FROM items`)
      .toArray()
      .map((r) => JSON.parse(r.data));
    const peers = this.ctx
      .getWebSockets()
      .filter((ws) => ws !== server)
      .map((ws) => ws.deserializeAttachment())
      .filter(Boolean);

    server.send(
      JSON.stringify({
        t: "init",
        you: peer,
        title: this.getMeta("title") || "Untitled board",
        items,
        peers,
        viewKey: role === "edit" ? this.getMeta("viewKey") : undefined,
      }),
    );
    this.broadcast({ t: "join", peer }, server);

    return new Response(null, { status: 101, webSocket: client });
  }

  broadcast(msg, except) {
    const data = typeof msg === "string" ? msg : JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      try { ws.send(data); } catch {}
    }
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== "string" || raw.length > MAX_MSG_BYTES) return;
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    const peer = ws.deserializeAttachment();
    if (!peer || !msg || typeof msg !== "object") return;

    switch (msg.t) {
      case "cursor": {
        const x = Number(msg.x), y = Number(msg.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        this.broadcast({ t: "cursor", uid: peer.uid, x: Math.round(x), y: Math.round(y) }, ws);
        return;
      }

      case "upsert": {
        if (peer.role !== "edit" || !Array.isArray(msg.items)) return;
        const accepted = [];
        let count = this.sql.exec(`SELECT COUNT(*) AS n FROM items`).one().n;
        for (const item of msg.items.slice(0, 500)) {
          if (!item || !ITEM_ID_RE.test(item.id) || !ITEM_TYPES.has(item.type)) continue;
          const data = JSON.stringify(item);
          if (data.length > MAX_ITEM_BYTES) continue;
          const exists = this.sql.exec(`SELECT 1 FROM items WHERE id = ?`, item.id).toArray().length > 0;
          if (!exists && count >= MAX_ITEMS) {
            ws.send(JSON.stringify({ t: "error", message: `This board is full (${MAX_ITEMS} items).` }));
            break;
          }
          this.sql.exec(
            `INSERT INTO items (id, data, updated) VALUES (?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated = excluded.updated`,
            item.id, data, Date.now(),
          );
          if (!exists) count++;
          accepted.push(item);
        }
        if (accepted.length) this.broadcast({ t: "upsert", items: accepted, by: peer.uid }, ws);
        return;
      }

      case "delete": {
        if (peer.role !== "edit" || !Array.isArray(msg.ids)) return;
        const ids = msg.ids.filter((id) => typeof id === "string" && ITEM_ID_RE.test(id)).slice(0, 1000);
        for (const id of ids) this.sql.exec(`DELETE FROM items WHERE id = ?`, id);
        if (ids.length) this.broadcast({ t: "delete", ids, by: peer.uid }, ws);
        return;
      }

      case "title": {
        if (peer.role !== "edit") return;
        const title = clean(msg.title, TITLE_MAX) || "Untitled board";
        this.setMeta("title", title);
        this.broadcast({ t: "title", title }, ws);
        return;
      }

      case "profile": {
        peer.name = clean(msg.name, NAME_MAX) || peer.name;
        peer.color = safeColor(msg.color);
        ws.serializeAttachment(peer);
        this.broadcast({ t: "join", peer }, ws);
        return;
      }
    }
  }

  async webSocketClose(ws) {
    this.leave(ws);
  }
  async webSocketError(ws) {
    this.leave(ws);
  }
  leave(ws) {
    const peer = ws.deserializeAttachment();
    try { ws.close(); } catch {}
    if (peer) this.broadcast({ t: "leave", uid: peer.uid }, ws);
  }
}
