# xqnder-notes

Shared, real-time whiteboard notes app served at **notes.xqnder.xyz**.
It is a sibling of the main site (repo `xand3rfr/xand3r`, xqnder.xyz), on its own subdomain through Cloudflare.

## Decisions so far

- **Hosting:** one Cloudflare Worker that serves the static app (Workers static assets) *and* the real-time sync. Custom domain `notes.xqnder.xyz`.
- **Cost:** must stay on the **free** Cloudflare plan.
- **Real-time:** a SQLite-backed Durable Object per board, using the WebSocket Hibernation API. Durable Objects are on the Workers Free plan (since April 2025): 100k requests/day, 13,000 GB-s/day, 5 GB storage per account. Over a free limit, operations fail rather than bill. Each WebSocket message counts as a request, so batch or throttle cursor and drawing updates.
- **Sharing:** invite links for now (pick a display name, share the board link). **Discord login later.**
- **v1 tools:** sticky notes, text, freehand pen (plus eraser). Boxes, arrows and images are not in v1.
- **Invite links:** each board has an edit link and a separate view-only link. The key sits in the URL hash (`/b/<id>#e=KEY` or `#v=KEY`) and the browser saves it in localStorage.
- **Home page:** lists the boards saved in this browser (localStorage `xn.boards`). Discord login will sync them later.
- **Style:** matches xqnder.xyz: Lexend font, accent `#ff4fd8`, accent2 `#8b5cff`, dark gradient background, glassy cards.
- **Sponsor:** "Sponsored by sir.gg" appears in two places: a corner badge on every board, and a sponsor section on the home/board-list page.

## Layout

- `src/worker.js`: the Worker (`/api/*` routes) and the `Board` Durable Object
- `public/`: static client (`index.html`, `style.css`, `app.js`), no build step
- `wrangler.jsonc`: config, including the custom domain route

## Sponsor: sir.gg

- **What it is:** a free link shortener and vanity-link service for Discord servers and creators. Users claim `sir.gg/<name>`, which redirects anywhere, typically to a Discord invite.
- **Features:** backup links for when an invite dies, Discord unfurl previews, click stats, webhooks, and profile pages at `sir.gg/@name`. Everything is free, with no paid tiers.
- **Branding:** name "sir.gg". Tagline **"Your name. Free forever."** Page title "sir.gg · Your name, free forever".
- **Logo:** https://sir.gg/logo.png?v=3
- **Brand colors:** unknown (not checked yet). Confirm before styling the sponsor section.
- **Official links:**
  - Home: https://sir.gg/
  - Dashboard: https://app.sir.gg/ (login `/login/`, sign up `/register/`)
  - Browse: https://browse.sir.gg/
  - Discord: https://discord.sir.gg/
  - Wiki: https://wiki.sir.gg/
  - Team: https://team.sir.gg/
  - Watermark checker: https://watermark.sir.gg/
  - Terms: https://terms.sir.gg/ · Privacy: https://privacy.sir.gg/
- **Notes:** the only official Discord contacts are discord.sir.gg and admin.sir.gg. `sir.gg/<name>` paths are user-made links, not official pages. No social media accounts (X, YouTube and so on) are listed on the site.
