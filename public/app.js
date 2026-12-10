// notes.xqnder.xyz: shared real-time whiteboard client.
// Plain ES module with no build step. The server is src/worker.js.

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const PALETTE = ["#ffe36e", "#ff9ed8", "#c6b3ff", "#8fd8ff", "#9ff0b5", "#ffb38a", "#ffffff"];
const PEER_COLORS = ["#ff4fd8", "#8b5cff", "#5ec8ff", "#23d18b", "#ffb020", "#ff6b6b", "#f4eef2"];
const TEXT_SIZES = { 2: 18, 4: 28, 9: 48 };
const MIN_Z = 0.1, MAX_Z = 4;

// ---------------------------------------------------------------- storage
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const getProfile = () => store.get("xn.profile", null);
const setProfile = (p) => store.set("xn.profile", p);
const getBoards = () => store.get("xn.boards", {});
function saveBoard(id, patch) {
  const all = getBoards();
  all[id] = { ...(all[id] || {}), ...patch, opened: Date.now() };
  store.set("xn.boards", all);
}
function forgetBoard(id) {
  const all = getBoards();
  delete all[id];
  store.set("xn.boards", all);
}

// ---------------------------------------------------------------- helpers
const uid = (n = 12) => {
  const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  return [...crypto.getRandomValues(new Uint8Array(n))].map((b) => a[b % a.length]).join("");
};
const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const initials = (n) => (n || "?").trim().split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
function throttle(fn, ms) {
  let last = 0, timer = null, args = null;
  return (...a) => {
    args = a;
    const now = performance.now();
    if (now - last >= ms) { last = now; fn(...args); }
    else if (!timer) timer = setTimeout(() => { timer = null; last = performance.now(); fn(...args); }, ms - (now - last));
  };
}
function timeAgo(t) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
let toastTimer;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast("Link copied"); }
  catch { toast("Couldn't copy, select the link and copy it"); }
}

// ---------------------------------------------------------------- modal
function openModal(html, onMount) {
  $("#modal-body").innerHTML = html;
  $("#modal").hidden = false;
  onMount?.($("#modal-body"));
}
function closeModal() { $("#modal").hidden = true; $("#modal-body").innerHTML = ""; }
$("#modal").addEventListener("pointerdown", (e) => { if (e.target.id === "modal" && !$("#modal").dataset.locked) closeModal(); });

function askProfile({ locked = false } = {}) {
  return new Promise((resolve) => {
    const p = getProfile() || { name: "", color: PEER_COLORS[Math.floor(Math.random() * PEER_COLORS.length)] };
    let color = p.color;
    $("#modal").dataset.locked = locked ? "1" : "";
    openModal(
      `<h3>What should people call you?</h3>
       <p>Your name and color show next to your cursor on shared boards.</p>
       <form id="pf">
         <div class="field"><label for="pf-name">Display name</label>
           <div class="row"><input id="pf-name" class="input" maxlength="24" required autocomplete="nickname" value="${esc(p.name)}"></div></div>
         <div class="field"><label>Color</label><div class="colors">${PEER_COLORS.map((c) =>
           `<button type="button" data-c="${c}" style="background:${c}" class="${c === color ? "active" : ""}" aria-label="${c}"></button>`).join("")}</div></div>
         <div class="modal-actions">${locked ? "" : '<button type="button" class="btn ghost" id="pf-cancel">Cancel</button>'}<button class="btn primary">Save</button></div>
       </form>`,
      (root) => {
        const input = $("#pf-name", root);
        input.focus(); input.select();
        $$(".colors button", root).forEach((b) => b.addEventListener("click", () => {
          color = b.dataset.c;
          $$(".colors button", root).forEach((x) => x.classList.toggle("active", x === b));
        }));
        $("#pf-cancel", root)?.addEventListener("click", () => { closeModal(); resolve(null); });
        $("#pf", root).addEventListener("submit", (e) => {
          e.preventDefault();
          const name = input.value.trim().slice(0, 24);
          if (!name) return;
          const prof = { name, color };
          setProfile(prof);
          $("#modal").dataset.locked = "";
          closeModal();
          resolve(prof);
        });
      },
    );
  });
}

// ================================================================= HOME
function renderHome() {
  document.title = "notes · xqnder";
  $("#home").hidden = false;
  $("#board").hidden = true;
  document.body.style.overflow = "auto";
  $("#home-name").textContent = getProfile()?.name || "not set";

  const list = $("#board-list");
  const boards = Object.entries(getBoards()).sort((a, b) => b[1].opened - a[1].opened);
  $("#board-empty").hidden = boards.length > 0;
  list.innerHTML = boards.map(([id, b]) => `
    <li>
      <a class="open" href="/b/${id}">
        <span class="t">${esc(b.title || "Untitled board")}</span>
        <span class="d">opened ${timeAgo(b.opened)}</span>
      </a>
      <span class="role ${b.editKey ? "edit" : ""}">${b.editKey ? "can edit" : "view only"}</span>
      <button class="forget" data-id="${id}" title="Remove from this list">
        <svg viewBox="0 0 24 24" width="16" height="16"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
      </button>
    </li>`).join("");
  $$(".forget", list).forEach((b) => b.addEventListener("click", () => { forgetBoard(b.dataset.id); renderHome(); }));
  $$("a.open", list).forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); navigate(a.getAttribute("href")); }));
}

$("#new-board").addEventListener("click", async () => {
  if (!getProfile()) { if (!(await askProfile())) return; }
  const btn = $("#new-board");
  btn.disabled = true;
  try {
    const res = await fetch("/api/boards", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "Untitled board" }) });
    if (!res.ok) throw new Error(await res.text());
    const b = await res.json();
    saveBoard(b.id, { title: b.title, editKey: b.editKey, viewKey: b.viewKey });
    navigate(`/b/${b.id}`);
  } catch (e) {
    toast("Couldn't create a board. Try again.");
    console.error(e);
  } finally { btn.disabled = false; }
});
$("#edit-name").addEventListener("click", async () => { await askProfile(); renderHome(); });

// ================================================================= ROUTER
function navigate(path) { history.pushState(null, "", path); route(); }
window.addEventListener("popstate", route);

function route() {
  const m = location.pathname.match(/^\/b\/([a-z0-9]{10})\/?$/);
  if (board) { board.destroy(); board = null; }
  if (!m) { renderHome(); return; }
  const id = m[1];
  // Invite keys live in the URL hash, so they never reach server logs.
  // Store the key, then drop it from the address bar.
  const hash = new URLSearchParams(location.hash.slice(1));
  if (hash.get("e")) saveBoard(id, { editKey: hash.get("e") });
  else if (hash.get("v")) saveBoard(id, { viewKey: hash.get("v") });
  if (location.hash) history.replaceState(null, "", `/b/${id}`);
  const saved = getBoards()[id];
  if (!saved || !(saved.editKey || saved.viewKey)) {
    renderHome();
    openModal(`<h3>No access to this board</h3><p>Open the full invite link someone shared with you. It includes the key after the <b>#</b>.</p><div class="modal-actions"><button class="btn primary" id="ok">OK</button></div>`,
      (r) => $("#ok", r).addEventListener("click", closeModal));
    history.replaceState(null, "", "/");
    return;
  }
  board = new BoardView(id, saved.editKey || saved.viewKey);
}

// ================================================================= BOARD
let board = null;

class BoardView {
  constructor(id, key) {
    this.id = id;
    this.key = key;
    this.items = new Map();     // id -> item
    this.els = new Map();       // id -> element (div or path)
    this.bboxCache = new Map(); // stroke id -> bbox
    this.peers = new Map();     // uid -> peer
    this.cursorEls = new Map();
    this.selection = new Set();
    this.view = { x: 0, y: 0, z: 1 };
    this.tool = "select";
    this.color = PALETTE[0];
    this.size = 4;
    this.role = null;
    this.me = null;
    this.undoStack = [];
    this.redoStack = [];
    this.outbox = [];
    this.editing = null;
    this.pointers = new Map();
    this.action = null;
    this.spaceDown = false;
    this.retry = 0;
    this.alive = true;
    this.lastTap = { id: null, t: 0 };
    this.ac = new AbortController();

    $("#home").hidden = true;
    $("#board").hidden = false;
    document.body.style.overflow = "hidden";
    $("#items").innerHTML = "";
    $("#strokes").innerHTML = "";
    $("#cursors").innerHTML = "";
    $("#peers").innerHTML = "";
    $("#live-stroke").setAttribute("d", "");
    $("#title").value = getBoards()[id]?.title || "";
    this.setConn("connecting");

    const savedView = store.get(`xn.view.${id}`, null);
    if (savedView) this.view = savedView;
    else this.view = { x: innerWidth / 2, y: innerHeight / 2, z: 1 };
    this.applyView();

    this.buildToolbar();
    this.bindEvents();
    this.start();
  }

  async start() {
    if (!getProfile()) await askProfile({ locked: true });
    this.connect();
  }

  destroy() {
    this.alive = false;
    this.finishEditing();
    this.ac.abort();
    clearInterval(this.pingTimer);
    clearTimeout(this.retryTimer);
    try { this.ws?.close(); } catch {}
    store.set(`xn.view.${this.id}`, this.view);
  }

  // ----------------------------------------------------------- network
  connect() {
    if (!this.alive) return;
    const p = getProfile();
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const qs = new URLSearchParams({ key: this.key, name: p.name, color: p.color });
    const ws = new WebSocket(`${proto}//${location.host}/api/boards/${this.id}/ws?${qs}`);
    this.ws = ws;
    let opened = false;
    ws.onopen = () => { opened = true; this.retry = 0; };
    ws.onmessage = (e) => { try { this.onMessage(JSON.parse(e.data)); } catch (err) { console.error(err); } };
    ws.onclose = () => {
      clearInterval(this.pingTimer);
      this.ready = false;
      if (!this.alive) return;
      this.setConn("bad");
      if (!opened && this.retry >= 2) return this.checkAccess();
      const delay = Math.min(10000, 600 * 2 ** this.retry++);
      this.retryTimer = setTimeout(() => this.connect(), delay);
    };
  }

  // Called after repeated failed connects: find out whether the link is wrong.
  async checkAccess() {
    try {
      const res = await fetch(`/api/boards/${this.id}?key=${encodeURIComponent(this.key)}`);
      if (res.status === 404 || res.status === 403) {
        const msg = res.status === 404 ? "This board doesn't exist (or was deleted)." : "This invite link isn't valid anymore.";
        openModal(`<h3>Can't open board</h3><p>${msg}</p><div class="modal-actions"><button class="btn ghost" id="forget">Remove from my boards</button><button class="btn primary" id="home-btn">Go home</button></div>`, (r) => {
          $("#home-btn", r).onclick = () => { closeModal(); navigate("/"); };
          $("#forget", r).onclick = () => { forgetBoard(this.id); closeModal(); navigate("/"); };
        });
        return;
      }
    } catch {}
    this.retryTimer = setTimeout(() => this.connect(), 5000);
  }

  send(msg) {
    if (this.role !== "edit" && msg.t !== "cursor" && msg.t !== "profile") return;
    if (this.ws?.readyState === 1 && this.ready) this.ws.send(JSON.stringify(msg));
    else if (msg.t !== "cursor") this.outbox.push(msg);
  }

  setConn(state) {
    const c = $("#conn");
    c.className = state === "ok" ? "ok" : state === "bad" ? "bad" : "";
    c.title = state === "ok" ? "Connected, changes sync live" : state === "bad" ? "Offline, reconnecting…" : "Connecting…";
  }

  onMessage(m) {
    switch (m.t) {
      case "init": {
        this.ready = true;
        this.setConn("ok");
        this.me = m.you;
        this.role = m.you.role;
        $("#board").classList.toggle("ro", this.role !== "edit");
        $("#role-badge").hidden = this.role === "edit";
        $("#title").readOnly = this.role !== "edit";
        if (this.role !== "edit" && ["note", "text", "pen", "eraser"].includes(this.tool)) this.setTool("hand");
        if (this.role !== "edit" && this.tool === "select") this.setTool("hand");
        this.setTitle(m.title);
        if (m.viewKey) saveBoard(this.id, { viewKey: m.viewKey });
        // Server state is the source of truth; replay anything made offline on top.
        const editingId = this.editing?.id;
        for (const id of [...this.items.keys()]) if (id !== editingId) this.removeLocal(id);
        for (const it of m.items) this.upsertLocal(it);
        const pending = this.outbox.splice(0);
        for (const msg of pending) {
          if (msg.t === "upsert") msg.items.forEach((it) => this.upsertLocal(it));
          if (msg.t === "delete") msg.ids.forEach((id) => this.removeLocal(id));
          this.send(msg);
        }
        this.peers.clear();
        $("#cursors").innerHTML = "";
        this.cursorEls.clear();
        m.peers.forEach((p) => this.peers.set(p.uid, p));
        this.renderPeers();
        this.pingTimer = setInterval(() => { if (this.ws?.readyState === 1) this.ws.send('{"t":"ping"}'); }, 25000);
        if (!store.get(`xn.view.${this.id}`, null) && m.items.length) this.zoomToFit();
        break;
      }
      case "upsert":
        m.items.forEach((it) => this.upsertLocal(it));
        break;
      case "delete":
        m.ids.forEach((id) => this.removeLocal(id));
        break;
      case "title":
        this.setTitle(m.title);
        break;
      case "join":
        this.peers.set(m.peer.uid, m.peer);
        this.cursorEls.get(m.peer.uid)?.remove();
        this.cursorEls.delete(m.peer.uid);
        this.renderPeers();
        break;
      case "leave":
        this.peers.delete(m.uid);
        this.cursorEls.get(m.uid)?.remove();
        this.cursorEls.delete(m.uid);
        this.renderPeers();
        break;
      case "cursor":
        this.moveCursor(m.uid, m.x, m.y);
        break;
      case "error":
        toast(m.message);
        break;
    }
  }

  setTitle(t) {
    if (document.activeElement !== $("#title")) $("#title").value = t;
    document.title = `${t} · notes`;
    saveBoard(this.id, { title: t });
  }

  renderPeers() {
    const me = this.me ? [{ ...this.me, name: getProfile()?.name || this.me.name, color: getProfile()?.color || this.me.color, isMe: true }] : [];
    const all = [...me, ...this.peers.values()];
    const shown = all.slice(0, 6);
    $("#peers").innerHTML =
      shown.map((p) => `<div class="avatar ${p.isMe ? "me" : ""}" style="background:${esc(p.color)}" title="${esc(p.name)}${p.isMe ? " (you)" : ""}${p.role === "view" ? ", viewing" : ""}">${esc(initials(p.name))}</div>`).join("") +
      (all.length > 6 ? `<div class="avatar more">+${all.length - 6}</div>` : "");
    $(".avatar.me", $("#peers"))?.addEventListener("click", async () => {
      const p = await askProfile();
      if (p) { this.send({ t: "profile", name: p.name, color: p.color }); this.renderPeers(); }
    });
  }

  moveCursor(id, x, y) {
    const peer = this.peers.get(id);
    if (!peer) return;
    let el = this.cursorEls.get(id);
    if (!el) {
      el = document.createElement("div");
      el.className = "rcursor";
      el.innerHTML = `<svg width="18" height="20" viewBox="0 0 18 20"><path d="M1 1l15 8-6.5 1.6L6.5 17z" fill="${esc(peer.color)}" stroke="#0b0710" stroke-width="1.4" stroke-linejoin="round"/></svg><span style="background:${esc(peer.color)}">${esc(peer.name)}</span>`;
      $("#cursors").appendChild(el);
      this.cursorEls.set(id, el);
    }
    // Keep cursor labels the same size on screen at any zoom.
    el.style.transform = `translate(${x}px,${y}px) scale(${1 / this.view.z})`;
    el.style.transformOrigin = "0 0";
    el.dataset.x = x; el.dataset.y = y;
  }

  sendCursor = throttle((x, y) => {
    if (this.peers.size && this.ws?.readyState === 1 && this.ready) this.ws.send(JSON.stringify({ t: "cursor", x, y }));
  }, 70);

  // ----------------------------------------------------------- items
  upsertLocal(item) {
    this.items.set(item.id, item);
    this.renderItem(item);
  }

  removeLocal(id) {
    this.items.delete(id);
    this.els.get(id)?.remove();
    this.els.delete(id);
    this.bboxCache.delete(id);
    this.selection.delete(id);
    if (this.editing?.id === id) this.editing = null;
  }

  maxZ() {
    let z = 0;
    for (const it of this.items.values()) if (it.z > z) z = it.z;
    return z;
  }

  renderItem(it) {
    let el = this.els.get(it.id);
    if (it.type === "stroke") {
      if (!el) {
        el = document.createElementNS("http://www.w3.org/2000/svg", "path");
        el.dataset.id = it.id;
        $("#strokes").appendChild(el);
        this.els.set(it.id, el);
      }
      el.setAttribute("d", strokePath(it.points));
      el.setAttribute("stroke", it.color);
      el.setAttribute("stroke-width", it.width);
      el.classList.toggle("sel", this.selection.has(it.id));
      this.bboxCache.delete(it.id);
      return;
    }
    if (!el) {
      el = document.createElement("div");
      el.className = `item ${it.type === "note" ? "note" : "textitem"}`;
      el.dataset.id = it.id;
      el.innerHTML = `<div class="body"></div>${it.type === "note" ? '<div class="handle"></div>' : ""}`;
      $("#items").appendChild(el);
      this.els.set(it.id, el);
    }
    el.style.left = `${it.x}px`;
    el.style.top = `${it.y}px`;
    el.style.zIndex = it.z || 1;
    const body = el.firstElementChild;
    if (it.type === "note") {
      el.style.width = `${it.w}px`;
      el.style.height = `${it.h}px`;
      el.style.background = it.color;
    } else {
      el.style.color = it.color;
      el.style.fontSize = `${it.size}px`;
    }
    if (this.editing?.id !== it.id && body.textContent !== it.text) body.textContent = it.text;
    el.classList.toggle("selected", this.selection.has(it.id));
  }

  bbox(it) {
    if (it.type === "note") return { x: it.x, y: it.y, w: it.w, h: it.h };
    if (it.type === "text") {
      const el = this.els.get(it.id);
      return { x: it.x, y: it.y, w: el?.offsetWidth || 40, h: el?.offsetHeight || it.size * 1.3 };
    }
    let b = this.bboxCache.get(it.id);
    if (!b) {
      let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
      for (let i = 0; i < it.points.length; i += 2) {
        const x = it.points[i], y = it.points[i + 1];
        if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y;
      }
      const pad = it.width / 2;
      b = { x: x1 - pad, y: y1 - pad, w: x2 - x1 + pad * 2, h: y2 - y1 + pad * 2 };
      this.bboxCache.set(it.id, b);
    }
    return b;
  }

  hitStroke(wx, wy, slop) {
    const items = [...this.items.values()].filter((i) => i.type === "stroke").reverse();
    for (const it of items) {
      const b = this.bbox(it), r = slop + it.width / 2;
      if (wx < b.x - r || wx > b.x + b.w + r || wy < b.y - r || wy > b.y + b.h + r) continue;
      const p = it.points;
      if (p.length === 2 && Math.hypot(wx - p[0], wy - p[1]) <= r) return it;
      for (let i = 0; i < p.length - 2; i += 2) {
        if (distToSeg(wx, wy, p[i], p[i + 1], p[i + 2], p[i + 3]) <= r) return it;
      }
    }
    return null;
  }

  // ----------------------------------------------------------- history
  // Each history entry is a list of {id, before, after}, where null means absent.
  commit(changes) {
    changes = changes.filter((c) => JSON.stringify(c.before) !== JSON.stringify(c.after));
    if (!changes.length) return;
    this.undoStack.push(changes);
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack.length = 0;
  }
  applyChanges(changes, dir) {
    const ups = [], dels = [];
    for (const c of changes) {
      const v = clone(dir === "undo" ? c.before : c.after);
      if (v) { this.upsertLocal(v); ups.push(v); }
      else { this.removeLocal(c.id); dels.push(c.id); }
    }
    if (ups.length) this.send({ t: "upsert", items: ups });
    if (dels.length) this.send({ t: "delete", ids: dels });
  }
  undo() {
    if (this.role !== "edit") return;
    this.finishEditing();
    const c = this.undoStack.pop();
    if (!c) return;
    this.applyChanges(c, "undo");
    this.redoStack.push(c);
  }
  redo() {
    if (this.role !== "edit") return;
    const c = this.redoStack.pop();
    if (!c) return;
    this.applyChanges(c, "redo");
    this.undoStack.push(c);
  }

  // Create, update or delete items locally, sync them and record undo history.
  createItems(items) {
    items.forEach((it) => this.upsertLocal(it));
    this.send({ t: "upsert", items });
    this.commit(items.map((it) => ({ id: it.id, before: null, after: clone(it) })));
  }
  updateItems(items, { record = true, before } = {}) {
    const changes = items.map((it) => ({ id: it.id, before: before?.get(it.id) ?? clone(this.items.get(it.id)), after: clone(it) }));
    items.forEach((it) => this.upsertLocal(it));
    this.send({ t: "upsert", items });
    if (record) this.commit(changes);
  }
  deleteItems(ids) {
    ids = ids.filter((id) => this.items.has(id));
    if (!ids.length) return;
    const changes = ids.map((id) => ({ id, before: clone(this.items.get(id)), after: null }));
    ids.forEach((id) => this.removeLocal(id));
    this.send({ t: "delete", ids });
    this.commit(changes);
  }

  // ----------------------------------------------------------- selection
  select(ids, add = false) {
    if (!add) this.selection.clear();
    ids.forEach((id) => this.selection.add(id));
    this.refreshSelection();
  }
  clearSelection() { this.selection.clear(); this.refreshSelection(); }
  refreshSelection() {
    for (const [id, el] of this.els) {
      const on = this.selection.has(id);
      if (el instanceof SVGElement) el.classList.toggle("sel", on);
      else el.classList.toggle("selected", on);
    }
  }

  // ----------------------------------------------------------- text editing
  startEditing(id) {
    if (this.role !== "edit") return;
    const it = this.items.get(id), el = this.els.get(id);
    if (!it || !el || it.type === "stroke") return;
    this.finishEditing();
    this.select([id]);
    const body = el.firstElementChild;
    el.classList.add("editing");
    try { body.contentEditable = "plaintext-only"; } catch { body.contentEditable = "true"; }
    if (body.contentEditable !== "plaintext-only") body.contentEditable = "true";
    this.editing = { id, before: clone(it) };
    body.focus();
    const r = document.createRange();
    r.selectNodeContents(body);
    r.collapse(false);
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(r);
    const push = throttle(() => {
      const cur = this.items.get(id);
      if (!cur) return;
      const next = { ...cur, text: body.innerText.replace(/\n$/, "").slice(0, 5000) };
      this.items.set(id, next);
      this.send({ t: "upsert", items: [next] });
    }, 250);
    body.oninput = push;
    body.onblur = () => this.finishEditing();
    body.onkeydown = (e) => {
      if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) { e.preventDefault(); body.blur(); }
      e.stopPropagation();
    };
  }

  finishEditing() {
    const ed = this.editing;
    if (!ed) return;
    this.editing = null;
    const el = this.els.get(ed.id);
    const cur = this.items.get(ed.id);
    if (el) {
      const body = el.firstElementChild;
      el.classList.remove("editing");
      body.contentEditable = "false";
      body.oninput = body.onblur = body.onkeydown = null;
      if (cur) {
        const next = { ...cur, text: body.innerText.replace(/\n$/, "").slice(0, 5000) };
        if (next.type === "text" && !next.text.trim()) {
          // Empty text boxes are removed; history skips straight from "nothing" to "nothing".
          this.removeLocal(ed.id);
          this.send({ t: "delete", ids: [ed.id] });
          this.commit([{ id: ed.id, before: ed.before.text ? ed.before : null, after: null }]);
          return;
        }
        this.items.set(ed.id, next);
        this.send({ t: "upsert", items: [next] });
        this.commit([{ id: ed.id, before: ed.before.__new ? null : ed.before, after: clone(next) }]);
      }
    }
    getSelection()?.removeAllRanges();
  }

  // ----------------------------------------------------------- view
  applyView() {
    const { x, y, z } = this.view;
    $("#world").style.transform = `translate(${x}px,${y}px) scale(${z})`;
    let g = 24 * z;
    while (g < 12) g *= 2;
    const vp = $("#viewport");
    vp.style.backgroundSize = `${g}px ${g}px`;
    vp.style.backgroundPosition = `${x}px ${y}px`;
    $("#zoom-level").textContent = `${Math.round(z * 100)}%`;
    for (const el of this.cursorEls.values()) el.style.transform = `translate(${el.dataset.x}px,${el.dataset.y}px) scale(${1 / z})`;
    this.saveView();
  }
  saveView = throttle(() => store.set(`xn.view.${this.id}`, this.view), 500);
  toWorld(sx, sy) { return { x: (sx - this.view.x) / this.view.z, y: (sy - this.view.y) / this.view.z }; }
  zoomAt(sx, sy, factor) {
    const z = clamp(this.view.z * factor, MIN_Z, MAX_Z);
    const w = this.toWorld(sx, sy);
    this.view = { z, x: sx - w.x * z, y: sy - w.y * z };
    this.applyView();
  }
  zoomToFit() {
    if (!this.items.size) { this.view = { x: innerWidth / 2, y: innerHeight / 2, z: 1 }; return this.applyView(); }
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const it of this.items.values()) {
      const b = this.bbox(it);
      x1 = Math.min(x1, b.x); y1 = Math.min(y1, b.y); x2 = Math.max(x2, b.x + b.w); y2 = Math.max(y2, b.y + b.h);
    }
    const pad = 80, W = innerWidth, H = innerHeight;
    const z = clamp(Math.min((W - pad * 2) / (x2 - x1 || 1), (H - pad * 2) / (y2 - y1 || 1)), MIN_Z, 1.5);
    this.view = { z, x: W / 2 - ((x1 + x2) / 2) * z, y: H / 2 - ((y1 + y2) / 2) * z };
    this.applyView();
  }

  // ----------------------------------------------------------- toolbar
  buildToolbar() {
    $("#swatches").innerHTML = PALETTE.map((c) => `<button data-color="${c}" style="background:${c}" title="${c}"></button>`).join("");
    this.setTool(this.tool);
    this.setColor(this.color, false);
    this.setSize(this.size, false);
  }
  setTool(t) {
    if (this.role && this.role !== "edit" && !["select", "hand"].includes(t)) return;
    this.tool = t;
    $$("#toolbar [data-tool]").forEach((b) => b.classList.toggle("active", b.dataset.tool === t));
    const vp = $("#viewport");
    vp.className = `tool-${t}`;
    if (t !== "select") { this.finishEditing(); this.clearSelection(); }
  }
  setColor(c, apply = true) {
    this.color = c;
    $$("#swatches button").forEach((b) => b.classList.toggle("active", b.dataset.color === c));
    if (apply && this.selection.size && this.role === "edit") {
      const items = [...this.selection].map((id) => this.items.get(id)).filter(Boolean).map((it) => ({ ...it, color: c }));
      this.updateItems(items);
    }
  }
  setSize(s, apply = true) {
    this.size = s;
    $$("#sizes button").forEach((b) => b.classList.toggle("active", +b.dataset.size === s));
    if (apply && this.selection.size && this.role === "edit") {
      const items = [...this.selection].map((id) => this.items.get(id)).filter((it) => it && it.type !== "note")
        .map((it) => (it.type === "text" ? { ...it, size: TEXT_SIZES[s] } : { ...it, width: s }));
      if (items.length) this.updateItems(items);
    }
  }

  // ----------------------------------------------------------- events
  bindEvents() {
    const sig = { signal: this.ac.signal };
    const vp = $("#viewport");

    $$("#toolbar [data-tool]").forEach((b) => b.addEventListener("click", () => this.setTool(b.dataset.tool), sig));
    $("#swatches").addEventListener("click", (e) => { const c = e.target.dataset?.color; if (c) this.setColor(c); }, sig);
    $("#sizes").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) this.setSize(+b.dataset.size); }, sig);
    $("#undo").addEventListener("click", () => this.undo(), sig);
    $("#redo").addEventListener("click", () => this.redo(), sig);
    $("#zoom-in").addEventListener("click", () => this.zoomAt(innerWidth / 2, innerHeight / 2, 1.2), sig);
    $("#zoom-out").addEventListener("click", () => this.zoomAt(innerWidth / 2, innerHeight / 2, 1 / 1.2), sig);
    $("#zoom-level").addEventListener("click", () => this.zoomToFit(), sig);
    $("#zoom-level").title = "Fit to content";
    $("#back").addEventListener("click", (e) => { e.preventDefault(); navigate("/"); }, sig);
    $("#share-btn").addEventListener("click", () => this.openShare(), sig);

    const title = $("#title");
    title.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === "Escape") title.blur(); e.stopPropagation(); }, sig);
    title.addEventListener("change", () => {
      if (this.role !== "edit") return;
      const t = title.value.trim().slice(0, 80) || "Untitled board";
      title.value = t;
      this.send({ t: "title", title: t });
      this.setTitle(t);
    }, sig);

    vp.addEventListener("wheel", (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) this.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0025) * (e.ctrlKey && !e.metaKey ? 4 : 1)));
      else { this.view.x -= e.deltaX; this.view.y -= e.deltaY; this.applyView(); }
    }, { passive: false, signal: this.ac.signal });

    vp.addEventListener("pointerdown", (e) => this.onDown(e), sig);
    window.addEventListener("pointermove", (e) => this.onMove(e), sig);
    window.addEventListener("pointerup", (e) => this.onUp(e), sig);
    window.addEventListener("pointercancel", (e) => this.onUp(e, true), sig);
    window.addEventListener("keydown", (e) => this.onKey(e), sig);
    window.addEventListener("keyup", (e) => {
      if (e.code === "Space") { this.spaceDown = false; vp.classList.remove("panning"); }
    }, sig);
    window.addEventListener("beforeunload", () => store.set(`xn.view.${this.id}`, this.view), sig);
    $("#items").addEventListener("dblclick", (e) => e.preventDefault(), sig);
  }

  onKey(e) {
    const ae = document.activeElement;
    if (!$("#modal").hidden || this.editing || ae?.tagName === "INPUT" || ae?.isContentEditable) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); return; }
    if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); this.redo(); return; }
    if (mod && e.key.toLowerCase() === "a" && this.role === "edit") { e.preventDefault(); this.setTool("select"); this.select([...this.items.keys()]); return; }
    if (mod && e.key.toLowerCase() === "d" && this.role === "edit") { e.preventDefault(); this.duplicate(); return; }
    if (mod) return;
    if (e.code === "Space") { e.preventDefault(); this.spaceDown = true; $("#viewport").classList.add("panning"); return; }
    if ((e.key === "Delete" || e.key === "Backspace") && this.selection.size && this.role === "edit") {
      e.preventDefault(); this.deleteItems([...this.selection]); return;
    }
    if (e.key === "Enter" && this.selection.size === 1) { e.preventDefault(); this.startEditing([...this.selection][0]); return; }
    if (e.key === "Escape") { this.clearSelection(); this.setTool(this.role === "edit" ? "select" : "hand"); return; }
    const map = { v: "select", h: "hand", n: "note", t: "text", p: "pen", e: "eraser" };
    const t = map[e.key.toLowerCase()];
    if (t) this.setTool(t);
    if (e.key === "=" || e.key === "+") this.zoomAt(innerWidth / 2, innerHeight / 2, 1.2);
    if (e.key === "-") this.zoomAt(innerWidth / 2, innerHeight / 2, 1 / 1.2);
    if (e.key === "0") this.zoomToFit();
  }

  duplicate() {
    const top = this.maxZ();
    const copies = [...this.selection].map((id) => this.items.get(id)).filter(Boolean).map((it, i) => {
      const c = clone(it);
      c.id = uid();
      if (c.type === "stroke") c.points = c.points.map((v) => v + 24);
      else { c.x += 24; c.y += 24; c.z = top + 1 + i; }
      return c;
    });
    if (!copies.length) return;
    this.createItems(copies);
    this.select(copies.map((c) => c.id));
  }

  onDown(e) {
    const vp = $("#viewport");
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // A second touch turns any gesture into a pinch (zoom and pan).
    if (this.pointers.size === 2) {
      this.cancelAction();
      const [a, b] = [...this.pointers.values()];
      this.action = { type: "pinch", dist: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
      return;
    }
    if (this.pointers.size > 2) return;

    const target = e.target;
    const itemEl = target.closest?.(".item");
    const id = itemEl?.dataset.id;

    // Clicks inside the box being edited stay native (caret, text selection).
    if (this.editing && itemEl && id === this.editing.id && !target.classList.contains("handle")) return;
    this.finishEditing();
    if (document.activeElement === $("#title")) $("#title").blur();
    e.preventDefault();
    vp.setPointerCapture?.(e.pointerId);
    const w = this.toWorld(e.clientX, e.clientY);
    const canEdit = this.role === "edit";

    if (e.button === 1 || this.spaceDown || this.tool === "hand" || (!canEdit && this.tool === "select")) {
      this.action = { type: "pan", sx: e.clientX, sy: e.clientY, vx: this.view.x, vy: this.view.y };
      vp.classList.add("panning");
      return;
    }
    if (e.button !== 0) return;
    if (!canEdit) return;

    switch (this.tool) {
      case "note": {
        const it = { id: uid(), type: "note", x: Math.round(w.x - 100), y: Math.round(w.y - 100), w: 200, h: 200, color: this.color === "#ffffff" ? "#ffe36e" : this.color, text: "", z: this.maxZ() + 1 };
        this.upsertLocal(it);
        this.send({ t: "upsert", items: [it] });
        this.setTool("select");
        this.startEditing(it.id);
        this.editing.before = { ...clone(it), __new: true };
        return;
      }
      case "text": {
        if (itemEl) { this.setTool("select"); this.startEditing(id); return; }
        const size = TEXT_SIZES[this.size] || 28;
        const it = { id: uid(), type: "text", x: Math.round(w.x), y: Math.round(w.y - size * 0.65), text: "", color: this.color, size, z: this.maxZ() + 1 };
        this.upsertLocal(it);
        this.setTool("select");
        this.startEditing(it.id);
        this.editing.before = { ...clone(it), __new: true };
        return;
      }
      case "pen": {
        this.action = { type: "draw", points: [round1(w.x), round1(w.y)] };
        this.updateLiveStroke();
        return;
      }
      case "eraser": {
        this.action = { type: "erase", erased: [] };
        this.eraseAt(w);
        return;
      }
    }

    // select tool
    if (target.classList.contains("handle") && id) {
      const it = this.items.get(id);
      this.action = { type: "resize", id, sx: w.x, sy: w.y, w0: it.w, h0: it.h, before: new Map([[id, clone(it)]]) };
      return;
    }
    let hitId = id;
    if (!hitId) hitId = this.hitStroke(w.x, w.y, 6 / this.view.z)?.id;
    if (hitId) {
      // Double-tap or double-click edits the text.
      const now = performance.now();
      if (this.lastTap.id === hitId && now - this.lastTap.t < 350 && this.items.get(hitId)?.type !== "stroke") {
        this.lastTap = { id: null, t: 0 };
        this.startEditing(hitId);
        return;
      }
      this.lastTap = { id: hitId, t: now };
      if (e.shiftKey) {
        if (this.selection.has(hitId)) { this.selection.delete(hitId); this.refreshSelection(); return; }
        this.select([hitId], true);
      } else if (!this.selection.has(hitId)) this.select([hitId]);
      const before = new Map([...this.selection].map((sid) => [sid, clone(this.items.get(sid))]));
      this.action = { type: "move", sx: w.x, sy: w.y, before, moved: false };
      return;
    }
    if (!e.shiftKey) this.clearSelection();
    this.action = { type: "marquee", sx: w.x, sy: w.y, ssx: e.clientX, ssy: e.clientY, base: new Set(this.selection) };
  }

  onMove(e) {
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (e.target.closest?.("#viewport") || this.action) {
      const w = this.toWorld(e.clientX, e.clientY);
      this.sendCursor(w.x, w.y);
    }
    const a = this.action;
    if (!a) return;
    const w = this.toWorld(e.clientX, e.clientY);

    switch (a.type) {
      case "pinch": {
        if (this.pointers.size < 2) return;
        const [p, q] = [...this.pointers.values()];
        const dist = Math.hypot(p.x - q.x, p.y - q.y);
        const cx = (p.x + q.x) / 2, cy = (p.y + q.y) / 2;
        this.view.x += cx - a.cx; this.view.y += cy - a.cy;
        this.zoomAt(cx, cy, dist / (a.dist || dist));
        a.dist = dist; a.cx = cx; a.cy = cy;
        return;
      }
      case "pan":
        this.view.x = a.vx + (e.clientX - a.sx);
        this.view.y = a.vy + (e.clientY - a.sy);
        this.applyView();
        return;
      case "draw": {
        const evs = e.getCoalescedEvents?.() || [e];
        const minD = 1.2 / this.view.z;
        for (const ev of evs) {
          const p = this.toWorld(ev.clientX, ev.clientY);
          const n = a.points.length;
          if (Math.hypot(p.x - a.points[n - 2], p.y - a.points[n - 1]) >= minD) a.points.push(round1(p.x), round1(p.y));
        }
        // Very long strokes are split so each fits the server's per-item limit.
        if (a.points.length > 6000) {
          const tail = a.points.slice(-2);
          this.commitStroke(a.points);
          a.points = tail;
        }
        this.updateLiveStroke();
        return;
      }
      case "erase":
        this.eraseAt(w);
        return;
      case "move": {
        const dx = Math.round(w.x - a.sx), dy = Math.round(w.y - a.sy);
        if (!a.moved && Math.abs(dx) + Math.abs(dy) < 2) return;
        a.moved = true;
        const items = [];
        for (const [id, orig] of a.before) {
          if (!orig || !this.items.has(id)) continue;
          const it = clone(orig);
          if (it.type === "stroke") it.points = orig.points.map((v, i) => round1(v + (i % 2 ? dy : dx)));
          else { it.x = orig.x + dx; it.y = orig.y + dy; }
          this.upsertLocal(it);
          items.push(it);
        }
        a.last = items;
        this.sendMove(items);
        return;
      }
      case "resize": {
        const it = { ...this.items.get(a.id) };
        it.w = Math.max(80, Math.round(a.w0 + (w.x - a.sx)));
        it.h = Math.max(60, Math.round(a.h0 + (w.y - a.sy)));
        this.upsertLocal(it);
        a.last = [it];
        this.sendMove([it]);
        return;
      }
      case "marquee": {
        const m = $("#marquee");
        const x = Math.min(a.ssx, e.clientX), y = Math.min(a.ssy, e.clientY);
        Object.assign(m.style, { left: `${x}px`, top: `${y}px`, width: `${Math.abs(e.clientX - a.ssx)}px`, height: `${Math.abs(e.clientY - a.ssy)}px` });
        m.hidden = false;
        const r = { x: Math.min(a.sx, w.x), y: Math.min(a.sy, w.y), w: Math.abs(w.x - a.sx), h: Math.abs(w.y - a.sy) };
        this.selection = new Set(a.base);
        for (const it of this.items.values()) {
          const b = this.bbox(it);
          if (b.x < r.x + r.w && b.x + b.w > r.x && b.y < r.y + r.h && b.y + b.h > r.y) this.selection.add(it.id);
        }
        this.refreshSelection();
        return;
      }
    }
  }

  sendMove = throttle((items) => this.send({ t: "upsert", items }), 60);

  onUp(e, cancelled = false) {
    this.pointers.delete(e.pointerId);
    const a = this.action;
    if (!a) return;
    if (a.type === "pinch") { if (this.pointers.size < 2) this.action = null; return; }
    if (cancelled && a.type !== "pan") { this.cancelAction(); return; }
    this.action = null;
    $("#viewport").classList.remove("panning");
    switch (a.type) {
      case "draw":
        this.commitStroke(a.points);
        $("#live-stroke").setAttribute("d", "");
        break;
      case "erase":
        if (a.erased.length) this.commit(a.erased.map((it) => ({ id: it.id, before: it, after: null })));
        break;
      case "move":
      case "resize":
        if (a.last) {
          this.send({ t: "upsert", items: a.last });
          this.commit(a.last.map((it) => ({ id: it.id, before: a.before.get(it.id), after: clone(it) })));
        }
        break;
      case "marquee":
        $("#marquee").hidden = true;
        break;
    }
  }

  cancelAction() {
    const a = this.action;
    this.action = null;
    if (!a) return;
    if (a.type === "draw") $("#live-stroke").setAttribute("d", "");
    if (a.type === "marquee") $("#marquee").hidden = true;
    if ((a.type === "move" || a.type === "resize") && a.last) {
      const restore = [...a.before.values()].filter(Boolean);
      restore.forEach((it) => this.upsertLocal(it));
      this.send({ t: "upsert", items: restore });
    }
  }

  updateLiveStroke() {
    const a = this.action, ls = $("#live-stroke");
    ls.setAttribute("d", strokePath(a.points));
    ls.setAttribute("stroke", this.color);
    ls.setAttribute("stroke-width", this.size);
  }

  commitStroke(points) {
    if (points.length < 2) return;
    const it = { id: uid(), type: "stroke", points: simplify(points, 0.4 / this.view.z), color: this.color, width: this.size };
    this.createItems([it]);
  }

  eraseAt(w) {
    const hit = this.hitStroke(w.x, w.y, 8 / this.view.z);
    if (!hit) return;
    this.action.erased.push(clone(hit));
    this.removeLocal(hit.id);
    this.send({ t: "delete", ids: [hit.id] });
  }

  // ----------------------------------------------------------- share
  openShare() {
    const saved = getBoards()[this.id] || {};
    const base = `${location.origin}/b/${this.id}`;
    const edit = this.role === "edit" && saved.editKey ? `${base}#e=${saved.editKey}` : null;
    const view = saved.viewKey ? `${base}#v=${saved.viewKey}` : null;
    const row = (label, url, hint) => `
      <div class="field"><label>${label}</label>
        <div class="row"><input class="input" readonly value="${esc(url)}"><button class="btn copy" data-url="${esc(url)}">Copy</button></div>
        <span class="muted small">${hint}</span></div>`;
    openModal(
      `<h3>Invite people</h3>
       <p>Anyone with a link can join right away, no account needed. Only share the edit link with people you trust.</p>
       ${edit ? row("Edit link", edit, "Can add, move and delete everything.") : ""}
       ${view ? row("View-only link", view, "Can watch live but can't change anything.") : ""}
       <div class="modal-actions"><button class="btn ghost" id="share-close">Done</button></div>`,
      (r) => {
        $$(".copy", r).forEach((b) => b.addEventListener("click", () => copy(b.dataset.url)));
        $$("input", r).forEach((i) => i.addEventListener("focus", () => i.select()));
        $("#share-close", r).addEventListener("click", closeModal);
      },
    );
  }
}

// ---------------------------------------------------------------- geometry
const round1 = (v) => Math.round(v * 10) / 10;

function strokePath(p) {
  if (!p || p.length < 2) return "";
  if (p.length === 2) return `M${p[0]} ${p[1]}l0.01 0`;
  let d = `M${p[0]} ${p[1]}`;
  for (let i = 2; i < p.length - 2; i += 2) {
    const mx = round1((p[i] + p[i + 2]) / 2), my = round1((p[i + 1] + p[i + 3]) / 2);
    d += `Q${p[i]} ${p[i + 1]} ${mx} ${my}`;
  }
  return d + `L${p[p.length - 2]} ${p[p.length - 1]}`;
}

function distToSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
  t = clamp(t, 0, 1);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

// Ramer–Douglas–Peucker on a flat [x,y,x,y,…] array.
function simplify(p, eps) {
  const n = p.length / 2;
  if (n < 3) return p;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    let max = 0, idx = -1;
    for (let i = s + 1; i < e; i++) {
      const d = distToSeg(p[i * 2], p[i * 2 + 1], p[s * 2], p[s * 2 + 1], p[e * 2], p[e * 2 + 1]);
      if (d > max) { max = d; idx = i; }
    }
    if (max > eps && idx > 0) { keep[idx] = 1; stack.push([s, idx], [idx, e]); }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(p[i * 2], p[i * 2 + 1]);
  return out;
}

route();
