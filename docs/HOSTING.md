# Hosting the app on Cloudflare Pages

The app is a static site: every photo is processed in the visitor's browser, so Cloudflare only serves files. It stays on the project owner's GitHub and Cloudflare accounts (decided November 18, 2026), and OpenCV.js is served with the site rather than from a CDN.

**Live:** https://mippr.dgsidhu.workers.dev (since November 24, 2026; deployed as a Worker from `claude/repo-access-600pt5`, see below).

## One-time setup (Cloudflare dashboard)

1. Cloudflare dashboard → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**, and pick this repository.
2. Build settings:

   | Setting | Value |
   |---|---|
   | Production branch | the branch to publish (e.g. `main`) |
   | Framework preset | None |
   | Build command | `node scripts/build_site.mjs` |
   | Build output directory | `dist` |
   | Environment variable | `NODE_VERSION` = `22` |

3. Save and deploy. Every push to the production branch publishes; other branches get preview URLs.

### If the project was created as a Worker instead

Cloudflare's **Create** screen now defaults to Workers. A Worker project runs `npx wrangler deploy` and skips the build unless one is set, failing with "Could not detect a directory containing static files". The repo's `wrangler.jsonc` makes it work as a Worker serving `dist/` (the `_headers` file applies there too):

1. The Worker's name in the dashboard must match `"name"` in `wrangler.jsonc` (`mippr`); change either one.
2. Worker → **Settings** → **Build** → **Build configuration**: Build command `node scripts/build_site.mjs`, Deploy command `npx wrangler deploy`, Root directory empty (`/`). Under **Build variables** add `NODE_VERSION` = `22`.
3. Set **Settings** → **Build** → **Branch control** → Production branch to the branch that has the app (`claude/repo-access-600pt5` until it is merged into `main`; `main` does not have `scripts/build_site.mjs` yet). Changing the branch does not start a build, and retrying an old build reuses its old commit: the next push to the branch builds it.
4. Push to that branch (or retry a build made from it). The site is at `https://mippr.<your-subdomain>.workers.dev`.

No secrets or environment variables are needed: the site has no backend. Optional Google sign-in needs only a public OAuth client ID in `web/src/config.js` ([STORAGE.md](STORAGE.md)).

## What the build does

`scripts/build_site.mjs` makes `dist/`:
- `index.html` (main page), `app.html` (measure your own photos), `help.html`, `style.css` and `src/`: the site, as in `web/`, with the background links pointing at `backgrounds/`
- `examples/`: the two photos behind "Try an example"
- `vendor/opencv-4.10.0.js`: downloaded from the pinned npm package and checked against its sha256 (`web/scripts/fetch_opencv.mjs`); 10.4 MB, under Cloudflare's 25 MiB per-file limit
- `backgrounds/*.pdf`: the six printable sheets (three backgrounds, Letter and A4), all with the colour patches
- `_headers`: a strict Content-Security-Policy (only the site's own files; `'unsafe-eval'` and `'wasm-unsafe-eval'`, which OpenCV.js needs: its glue code builds functions from strings and it compiles WebAssembly), `nosniff`, no referrer, and caching (OpenCV.js a year, since its file name carries its version; the PDFs a day; the app's own files revalidated). Cloudflare joins the headers of every rule a path matches, so each path gets its `Cache-Control` from one rule only

Try the built site locally: `node scripts/build_site.mjs && SMOKE_ROOT=dist node web/scripts/smoke_ui.mjs` runs the whole app in a browser with those headers applied (CI does the same). To test the deployed site itself: `SMOKE_URL=https://mippr.dgsidhu.workers.dev/ node web/scripts/smoke_ui.mjs` (passed November 24, 2026).

## Limits

- Photos up to 60 MB and 60 megapixels (`web/src/limits.js`); larger ones are refused with a message, because they would exhaust the browser's memory. Phone photos are 12–50 MP.
- Cloudflare Pages' free plan: 500 builds a month, 20,000 files and 25 MiB per file. The site is about 11 MB in 70 files.
- How many photos one batch can take depends on the visitor's computer; each photo is processed and released in turn.

## The relay (Use my phone as the camera)

Since December 2, 2026 the Worker is more than static files: `worker/index.js` adds a relay for "Use my phone as the camera". Requests to `/relay/<code>/computer` and `/relay/<code>/phone` (WebSocket only; `<code>` is the 10-character pairing code from the QR code) go to a Durable Object named after the code, which passes each message from one side to the other. Everything else is served from `dist/` as before, with `_headers`.

- **Nothing is stored:** photos go across in 256 KB pieces and are only passed on. A room remembers only when it opened, and closes two hours later (an alarm deletes it).
- **Free:** the Workers Free plan includes SQLite-backed Durable Objects. The daily limits are 100,000 requests and 13,000 GB-s of running time; incoming WebSocket messages count 20 to 1, and the room uses WebSocket hibernation, so it costs nothing while it waits. A pairing session is a few requests per photo. If a limit were ever reached, pairing would stop until midnight UTC; the rest of the site keeps working, and the free plan never bills. (Cloudflare's Durable Objects pricing and limits pages, December 2026.)
- **Checks:** only well-formed codes, only WebSocket upgrades (426 otherwise), only from the site's own pages (the Origin header), messages up to 1 MB, one computer and one phone per room (a newer connection replaces an older one).
- `wrangler.jsonc` declares the `RELAY` Durable Object binding and its migration (`new_sqlite_classes`); the first deploy creates it. Nothing needs setting in the dashboard.
- Tests: `web/scripts/smoke_relay.mjs` runs the real Worker locally in `wrangler dev` (CI does too), or against the deployed site with `RELAY_URL=https://mippr.dgsidhu.workers.dev`.
