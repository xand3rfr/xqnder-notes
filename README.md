# notes.xqnder.xyz

A shared, real-time whiteboard for notes and ideas: sticky notes, text and freehand drawing, with live cursors.
Sponsored by [sir.gg](https://sir.gg/).

## How it works

- **One Cloudflare Worker** (`src/worker.js`) serves the app in `public/` and the API under `/api/*`.
- **One Durable Object per board** (`Board`) stores the board's items in SQLite and relays live edits and cursors over WebSockets. It uses the Hibernation API, so idle boards cost nothing. Everything runs on the **Workers Free plan**.
- **Invite links, no accounts.** Each board has an *edit* key and a *view-only* key. The key goes in the link's `#hash`, so it never appears in server logs, and the browser saves it so the board shows up under "Your boards".

## Run locally

```bash
npm install
```

```bash
npm run dev
```

Then open http://localhost:8787.

## Deploy

```bash
npx wrangler login
```

```bash
npm run deploy
```

`wrangler.jsonc` attaches the Worker to the custom domain `notes.xqnder.xyz`. The `xqnder.xyz` zone must be on the same Cloudflare account. Wrangler creates the DNS record and certificate.

## Shortcuts

| Key | Action |
| --- | --- |
| V / H | Select / pan (or hold Space, or use the middle mouse button) |
| N / T / P / E | Sticky note / text / pen / eraser |
| Double-click or Enter | Edit a note or text |
| Delete | Delete selection |
| Ctrl+Z / Ctrl+Shift+Z | Undo / redo |
| Ctrl+D | Duplicate |
| Ctrl+scroll, pinch | Zoom; `0` fits the board to the screen |

## Free plan limits

Durable Objects Free: 100k requests a day (incoming WebSocket messages count 20:1), 5 GB storage. Cursor updates are throttled and only sent when someone else is on the board. A board holds up to 5,000 items and 50 people at once (see the top of `src/worker.js`).

## Roadmap

- Discord login (sign in, sync "Your boards" across devices, invite by Discord user)
- Boxes and arrows, images
