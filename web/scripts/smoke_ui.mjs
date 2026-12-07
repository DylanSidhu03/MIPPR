// Smoke test of the app in a real browser: upload two sheet photos and one photo without a sheet,
// measure them, review a few particles with the keyboard, split one and redraw another, and check the downloads.
//
//   node web/scripts/fetch_opencv.mjs   # once
//   node web/scripts/smoke_ui.mjs       # needs Playwright with Chromium (not an npm dependency of the repo)
import assert from "node:assert/strict";
import { createReadStream, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { deflateSync } from "node:zlib";

const root = new URL("../../", import.meta.url).pathname;
const fixtures = join(root, "web/tests/fixtures");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".png": "image/png", ".pdf": "application/pdf", ".json": "application/json" };

// SMOKE_ROOT=dist serves the built site (scripts/build_site.mjs) at / with its Cloudflare _headers applied,
// so the security policy is tested too; by default the repo is served and the app is at /web/.
const siteRoot = process.env.SMOKE_ROOT ? join(root, process.env.SMOKE_ROOT) + "/" : root;
const appPath = process.env.SMOKE_ROOT ? "/" : "/web/";

/** Cloudflare Pages _headers: [[path pattern, {header: value}]] (patterns are exact or end in *). */
function readHeaders() {
  const file = join(siteRoot, "_headers");
  if (!process.env.SMOKE_ROOT || !existsSync(file)) return [];
  const rules = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    if (!/^\s/.test(line)) rules.push([line.trim(), {}]);
    else {
      const i = line.indexOf(":");
      rules[rules.length - 1][1][line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
  }
  return rules;
}
const headerRules = readHeaders();

function serve() {
  const server = createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const path = normalize(join(siteRoot, url));
    const file = path.endsWith("/") ? join(path, "index.html") : path;
    if (!file.startsWith(siteRoot) || !existsSync(file) || statSync(file).isDirectory()) return res.writeHead(404).end();
    const headers = { "content-type": TYPES[extname(file)] ?? "application/octet-stream" };
    for (const [pattern, h] of headerRules) {
      if (!(pattern.endsWith("*") ? url.startsWith(pattern.slice(0, -1)) : url === pattern)) continue;
      for (const [k, v] of Object.entries(h)) headers[k] = headers[k] ? `${headers[k]}, ${v}` : v; // joined, as Cloudflare does
    }
    res.writeHead(200, headers);
    createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

/** A plain grey PNG with no sheet on it. */
function blankPng(path, w = 400, h = 300) {
  const crcTable = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crcTable(body));
    return Buffer.concat([len, body, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0), ihdr.writeUInt32BE(h, 4), (ihdr[8] = 8), (ihdr[9] = 0);
  const raw = Buffer.alloc((w + 1) * h, 200);
  for (let y = 0; y < h; y++) raw[y * (w + 1)] = 0;
  writeFileSync(path, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}

const { chromium } = createRequire(import.meta.url)("playwright");
// SMOKE_URL=https://... runs the test against a deployed site instead of a local server.
const server = process.env.SMOKE_URL ? null : await serve();
const siteUrl = process.env.SMOKE_URL ?? `http://127.0.0.1:${server.address().port}${appPath}`;
const pageUrl = (pageName) => siteUrl + pageName + (process.env.SMOKE_QUERY ?? ""); // SMOKE_QUERY="?worker=off": on the page
const LAB = "lab@example.org";

/**
 * Google, stood in for: the site's config gets a test client ID and lab account, Google Identity Services
 * signs in at once with a test token, and the Drive API records what is created, uploaded and shared.
 */
/**
 * The relay behind "Use my phone as the camera" (worker/index.js), stood in for: WebSockets to /relay/<code>/<role>
 * are answered here, and each message is passed to the other side of the same code, as the Durable Object does.
 * (web/scripts/smoke_relay.mjs tests the real Worker.)
 */
async function fakeRelay(context) {
  const rooms = new Map();
  await context.routeWebSocket(/\/relay\/[A-Z0-9]{10}\/(computer|phone)$/, (ws) => {
    const [, code, role] = new URL(ws.url()).pathname.match(/^\/relay\/([^/]+)\/(\w+)$/);
    const room = rooms.get(code) ?? {};
    rooms.set(code, room);
    const other = role === "phone" ? "computer" : "phone";
    room[role] = ws;
    if (room[other]) {
      room[other].send(JSON.stringify({ type: "peer", role, connected: true }));
      ws.send(JSON.stringify({ type: "peer", role: other, connected: true }));
    }
    ws.onMessage((m) => room[other]?.send(m));
    ws.onClose(() => {
      if (room[role] !== ws) return;
      delete room[role];
      room[other]?.send(JSON.stringify({ type: "peer", role, connected: false }));
    });
  });
}

async function fakeGoogle(target) {
  const drive = { folders: [], uploads: [], shares: [], feedback: [] };
  await target.route(/\/src\/config\.js(\?.*)?$/, (r) => r.fulfill({ contentType: "text/javascript",
    body: `export const GOOGLE_CLIENT_ID = "test.apps.googleusercontent.com"; export const LAB_SHARE_EMAIL = "${LAB}";
      export const FEEDBACK_FORM = { action: "https://docs.google.com/forms/d/e/TEST/formResponse",
        fields: { type: "entry.1", message: "entry.2", email: "entry.3", page: "entry.4", version: "entry.5" } };` }));
  await target.route("https://docs.google.com/forms/d/e/TEST/formResponse", (r) => {
    drive.feedback.push(Object.fromEntries(new URLSearchParams(r.request().postData())));
    return r.fulfill({ status: 200, body: "" });
  });
  await target.route("https://accounts.google.com/gsi/client", (r) => r.fulfill({ contentType: "text/javascript", body: `
    window.google = { accounts: { oauth2: {
      initTokenClient: (o) => ({ requestAccessToken: () => setTimeout(() => o.callback({ access_token: "test-token", expires_in: 3599 }), 10) }),
      revoke: (t, done) => done && done() } } };` }));
  // A small in-memory Drive: folders and files with parents, contents and appProperties.
  const files = new Map(); // id -> {id, name, mimeType, parents, appProperties, createdTime, data, trashed}
  let nextId = 1;
  const create = (meta, data = null) => {
    const id = meta.mimeType === "application/vnd.google-apps.folder" ? `folder${nextId++}` : `file${nextId++}`;
    const f = { id, name: meta.name, mimeType: meta.mimeType || "application/octet-stream", parents: meta.parents || ["root"],
      appProperties: meta.appProperties, createdTime: new Date(Date.now() + nextId).toISOString(), data, trashed: false };
    files.set(id, f);
    return f;
  };
  const matches = (f, query) => {
    if (/trashed = false/.test(query) && f.trashed) return false;
    const name = query.match(/name = '((?:[^'\\]|\\.)*)'/);
    if (name && f.name !== name[1].replace(/\\(.)/g, "$1")) return false;
    const mime = query.match(/mimeType = '([^']*)'/);
    if (mime && f.mimeType !== mime[1]) return false;
    const prop = query.match(/appProperties has \{ key='(\w+)' and value='([^']*)' \}/);
    if (prop && f.appProperties?.[prop[1]] !== prop[2]) return false;
    const parents = [...query.matchAll(/'([^']+)' in parents/g)].map((m) => m[1]);
    if (parents.length && !parents.some((pid) => f.parents.includes(pid))) return false;
    return true;
  };
  const meta = (f) => ({ id: f.id, name: f.name, mimeType: f.mimeType, parents: f.parents, createdTime: f.createdTime,
    size: f.data ? String(f.data.length) : undefined, appProperties: f.appProperties,
    webViewLink: `https://drive.google.com/drive/folders/${f.id}` });
  await target.route("https://www.googleapis.com/**", async (r) => {
    const req = r.request(), url = new URL(req.url());
    assert.equal(req.headers().authorization, "Bearer test-token");
    const ok = (o) => r.fulfill({ contentType: "application/json", body: JSON.stringify(o), headers: { "access-control-allow-origin": "*" } });
    if (url.pathname === "/oauth2/v3/userinfo") return ok({ name: "Test Person", email: "test@example.org" });
    if (url.pathname === "/drive/v3/files" && req.method() === "GET") {
      return ok({ files: [...files.values()].filter((f) => matches(f, url.searchParams.get("q") || "")).map(meta) });
    }
    if (url.pathname === "/drive/v3/files" && req.method() === "POST") {
      const m = JSON.parse(req.postData());
      drive.folders.push(m);
      return ok(meta(create(m)));
    }
    if (url.pathname === "/upload/drive/v3/files" && url.searchParams.get("uploadType") === "multipart") {
      const body = req.postDataBuffer();
      const text = body.toString("latin1");
      const m = JSON.parse(text.match(/\r\n\r\n(\{.*?\})\r\n/)[1]);
      const boundary = text.slice(2, text.indexOf("\r\n"));
      const start = text.indexOf("\r\n\r\n", text.indexOf(`--${boundary}`, 10)) + 4;
      const end = text.lastIndexOf(`\r\n--${boundary}--`);
      drive.uploads.push(m);
      return ok(meta(create(m, body.subarray(start, end))));
    }
    const one = url.pathname.match(/^\/drive\/v3\/files\/([^/]+)$/);
    if (one && req.method() === "GET" && url.searchParams.get("alt") === "media") {
      return r.fulfill({ body: files.get(one[1]).data, headers: { "access-control-allow-origin": "*" } });
    }
    if (one && req.method() === "PATCH") {
      Object.assign(files.get(one[1]), JSON.parse(req.postData()));
      return ok({ id: one[1] });
    }
    const share = url.pathname.match(/^\/drive\/v3\/files\/([^/]+)\/permissions$/);
    if (share) {
      drive.shares.push({ folder: share[1], ...JSON.parse(req.postData()) });
      return ok({ id: "perm1" });
    }
    return r.fulfill({ status: 404, body: `unexpected ${req.method()} ${url.pathname}` });
  });
  drive.files = files;
  return drive;
}
const tmp = mkdtempSync(join(tmpdir(), "mippr-smoke-"));
blankPng(join(tmp, "not_a_sheet.png"));
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 1300, height: 950 }, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  if (!process.env.SMOKE_QUERY) page.on("console", (m) => m.type() === "warning" && /Processing on the page/.test(m.text()) && errors.push(m.text()));
  const drive = await fakeGoogle(page.context()); // shared by every tab, like one Google account
  await fakeRelay(page.context());
  await page.goto(pageUrl("app.html"));
  await page.waitForFunction(() => !document.querySelector("#run").disabled, null, { timeout: 120000 });
  // The first-time tour: four steps, each pointing at its part of the page; Done remembers it.
  assert.match(await page.textContent("#tour"), /1 of 4/);
  assert.equal(await page.$$eval(".tour-target", (els) => els.length), 1);
  for (let i = 0; i < 3; i++) await page.click('#tour [data-tour="next"]');
  assert.match(await page.textContent("#tour"), /4 of 4/);
  assert.equal(await page.getAttribute("#run", "class") ?? "", "tour-target");
  await page.click('#tour [data-tour="done"]');
  assert.equal(await page.isHidden("#tour"), true);
  assert.equal(await page.$$eval(".tour-target", (els) => els.length), 0);
  await page.fill("input[name=sampleId]", "S042");
  await page.fill("input[name=sample_amount]", "20");
  await page.selectOption("select[name=sample_unit]", "L");
  await page.setInputFiles("input[name=files]", [join(fixtures, "quality_white_grid.png"), join(tmp, "not_a_sheet.png"),
    join(fixtures, "quality_black_grid.png")]);
  await page.click("#run");
  await page.waitForSelector(".particles tbody tr", { timeout: 300000 });
  const status = await page.$$eval("#status li", (ls) => ls.map((l) => [l.className, l.textContent]));
  assert.equal(status.length, 3);
  assert.match(status[0][1], /3 particles/);
  assert.equal(status[1][0], "refused");
  assert.match(status[1][1], /printed MIPPR backgrounds/);

  await page.keyboard.press("a");
  assert.match(await page.textContent(".panel .error"), /Enter your name/);
  await page.fill("#reviewer", "Tester");
  await page.click("#review h2");
  await page.keyboard.press("a"); // confirm the first particle in the review order
  await page.selectOption('[data-relabel="color"]', "grey"); // relabel the next one
  await page.click("#review h2");
  await page.keyboard.press("x"); // and reject it

  await page.locator("canvas").scrollIntoViewIfNeeded();
  const box = await page.locator("canvas").boundingBox();
  const [cw, ch] = await page.evaluate(() => [document.querySelector("canvas").width, document.querySelector("canvas").height]);
  const b = cw / 12; // B2 is the box in row 2, column 2
  await page.mouse.click(box.x + (1.5 * b * box.width) / cw, box.y + (1.5 * b * box.height) / ch);
  assert.match(await page.textContent(".panel h3"), /^B2/);
  const at = (bx, by) => [box.x + (bx * b * box.width) / cw, box.y + (by * b * box.height) / ch];
  // The photos were measured in the background worker, so the first outline tool loads the photo's context on
  // the page; wait for the tool's hint.
  const tool = async (key, hint) => {
    await page.keyboard.press(key);
    await page.waitForFunction((h) => document.querySelector(".panel .error")?.textContent.startsWith(h), hint,
      { timeout: 120000 });
  };

  // Split B2 with a cut line across it: two new rows, B2-1 and B2-2.
  await tool("s", "Drag a line");
  let [x, y] = at(1.5, 1.2);
  await page.mouse.move(x, y);
  await page.mouse.down();
  [x, y] = at(1.5, 1.8);
  await page.mouse.move(x, y, { steps: 5 });
  await page.mouse.up();
  assert.match(await page.textContent(".panel h3"), /^B2-1/);

  // Merge the two pieces back: one particle, B2-3 (B2, B2-1 and B2-2 stay in the file as rejected).
  await tool("g", "Click the other");
  for (const bx of [1.42, 1.58]) await page.mouse.click(...at(bx, 1.5)); // one of the two is B2-1 itself
  assert.match(await page.textContent(".panel h3"), /^B2-3/);

  // Redraw K9's outline (row K, column 9) by drawing round it.
  [x, y] = at(8.5, 10.5);
  await page.mouse.click(x, y);
  assert.match(await page.textContent(".panel h3"), /^K9/);
  await tool("r", "Draw round");
  const ring = Array.from({ length: 24 }, (_, k) => at(8.5 + 0.3 * Math.cos((k * Math.PI) / 12), 10.5 + 0.3 * Math.sin((k * Math.PI) / 12)));
  await page.mouse.move(...ring[0]);
  await page.mouse.down();
  for (const p of ring.slice(1)) await page.mouse.move(...p);
  await page.mouse.up();
  assert.match(await page.textContent(".panel h3"), /^K9 .*corrected/);

  // The measuring tool: two boxes across is 24 mm (boxes are 12 mm); it changes nothing.
  const csvBefore = await page.evaluate(() => document.querySelector(".particles tbody").textContent);
  await page.keyboard.press("d");
  [x, y] = at(1, 3.5);
  await page.mouse.move(x, y);
  await page.mouse.down();
  [x, y] = at(3, 3.5);
  await page.mouse.move(x, y, { steps: 4 });
  await page.mouse.up();
  const measured = Number((await page.textContent(".panel .error")).match(/^([\d.]+) mm/)[1]);
  assert.ok(Math.abs(measured - 24) < 0.3, `measured ${measured} mm`);
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(() => document.querySelector(".particles tbody").textContent), csvBefore);

  // Undo: reject a particle, then Ctrl+Z puts it back as it was.
  await page.locator("canvas").scrollIntoViewIfNeeded();
  await page.mouse.click(...at(1.5, 1.5)); // B2-3, the merged particle
  const beforeReject = await page.textContent(".panel h3");
  await page.keyboard.press("x");
  assert.match(await page.textContent(".particles tbody"), /rejected/);
  await page.keyboard.press("Control+z");
  assert.equal(await page.textContent(".panel h3"), beforeReject);

  // All particles: every row of both photos; filter, confirm the unflagged ones at once, then undo that.
  await page.click('[data-view="table"]');
  const batchRows = () => page.locator("#batch-area tbody tr").count();
  assert.equal(await batchRows(), 9); // 6 particles, plus B2's two pieces and their merge
  await page.selectOption('#batch-area [data-filter="status"]', "open");
  const open = await batchRows();
  const bulkText = await page.textContent("#batch-area .bulk");
  const nBulk = Number(bulkText.match(/Confirm the (\d+)/)[1]);
  assert.ok(nBulk > 0 && nBulk <= open, bulkText);
  await page.click("#batch-area .bulk");
  assert.equal(await batchRows(), open - nBulk);
  await page.keyboard.press("Control+z");
  assert.equal(await batchRows(), open);
  // Gallery: a thumbnail per particle; clicking one opens it on its photo.
  await page.selectOption('#batch-area [data-filter="status"]', "all");
  await page.click('[data-view="gallery"]');
  assert.equal(await page.locator("#batch-area .tile").count(), 9);
  await page.click('#batch-area .tile[data-ref="S042-P02-K9"]');
  await page.waitForFunction(() => /^K9/.test(document.querySelector("#review-area .panel h3")?.textContent ?? ""));
  // A note on K9: saved when the box loses focus, shown in the table, and in particles.csv.
  await page.fill("#review-area [data-note]", "  possibly a paint chip\n checked twice ");
  await page.click("#review h2");
  assert.equal(await page.inputValue("#review-area [data-note]"), "possibly a paint chip checked twice");

  const download = async (name) => {
    const [d] = await Promise.all([page.waitForEvent("download"), page.click(`[data-download="${name}"]`)]);
    const p = join(tmp, name);
    await d.saveAs(p);
    return readFileSync(p, "utf8");
  };
  const lines = (await download("particles.csv")).trim().split("\r\n");
  const head = lines[0].split(",");
  const rows = lines.slice(1).map((l) => Object.fromEntries(l.split(",").map((v, i) => [head[i], v])));
  assert.equal(rows.length, 9); // 6 particles, B2 split in two, then the pieces merged
  const p2 = rows.filter((r) => r.picture_label === "S042-P02");
  assert.deepEqual(p2.filter((r) => r.derived_from === "S042-P02-B2").map((r) => r.particle_id), ["B2-1", "B2-2"]);
  assert.equal(p2.find((r) => r.particle_id === "B2-3").derived_from.split(";").sort().join(";"), "S042-P02-B2-1;S042-P02-B2-2");
  assert.equal(p2.find((r) => r.particle_id === "B2").review_status, "rejected");
  assert.equal(p2.find((r) => r.particle_id === "K9").outline_edited, "True");
  assert.equal(p2.find((r) => r.particle_id === "K9").review_status, "corrected"); // confirmed earlier, then redrawn
  assert.equal(p2.find((r) => r.particle_id === "K9").note, "possibly a paint chip checked twice");
  assert.ok(rows.every((r) => r.sample_amount === "20" && r.sample_unit === "L" && r.sample_type === ""));
  const rejected = rows.find((r) => r.review_status === "rejected" && r.color_label_original);
  assert.equal(rejected.color_label, "grey");
  assert.ok(rejected.color_label_original && rejected.reviewed_by === "Tester" && rejected.reviewer_role === "expert");
  const summary = (await download("summary.csv")).trim().split("\r\n");
  assert.equal(summary[1].split(",").slice(0, 3).join(","), "S042,2,5"); // rejected rows (F7; B2 and its pieces, replaced by B2-3) leave the summary
  const sHead = summary[0].split(","), s1 = summary[1].split(",");
  assert.equal(s1[sHead.indexOf("particles_per_unit")], "0.25"); // 5 particles from 20 L
  assert.equal(s1[sHead.indexOf("sample_type")], "sample");
  const conc = (await download("concentrations.csv")).trim().split("\r\n");
  assert.equal(conc[0], "sample_id,sample_type,category,class,count,sample_amount,sample_unit,per_unit,blank_mean,count_blank_corrected,per_unit_blank_corrected");
  assert.equal(conc[1], "S042,sample,all,all,5,20,L,0.25,,,");
  // Crops, overlays and the HTML summary.
  const binary = async (name) => {
    const [d] = await Promise.all([page.waitForEvent("download"), page.click(`[data-download="${name}"]`)]);
    const p = join(tmp, name);
    await d.saveAs(p);
    return readFileSync(p);
  };
  const entries = (z) => { // names in a ZIP's central directory
    const end = z.length - 22, n = z.readUInt16LE(end + 10);
    let p = z.readUInt32LE(end + 16);
    const names = [];
    for (let i = 0; i < n; i++) {
      const len = z.readUInt16LE(p + 28);
      names.push(z.subarray(p + 46, p + 46 + len).toString());
      p += 46 + len;
    }
    return names;
  };
  const crops = entries(await binary("crops.zip"));
  assert.deepEqual(crops.sort(), rows.map((r) => r.crop_file).filter(Boolean).sort());
  assert.deepEqual(entries(await binary("overlays.zip")).sort(), ["S042-P01_overlay.png", "S042-P02_overlay.png"]);
  const html = (await binary("summary.html")).toString();
  assert.match(html, /Sample S042/);
  assert.equal((html.match(/<img src="data:image\/jpeg/g) || []).length, 2);
  assert.match(html, /At a glance/);
  assert.equal((html.match(/<figure class="chart">/g) || []).length, 3);
  assert.equal(await page.locator("#charts figure.chart").count(), 3);
  assert.match(await page.textContent("#charts"), /5 particles counted/); // as summary.csv: F7, B2 and its two pieces rejected

  // Save to Google Drive (signing in on the way), then share the folder with the lab.
  await page.click("#drive-save");
  await page.waitForFunction(() => /Saved \d+ files/.test(document.querySelector("#drive-status").textContent), null, { timeout: 120000 });
  assert.match(await page.textContent("#account-text"), /Signed in as Test Person \(test@example\.org\)/);
  const [root, runFolder] = drive.folders;
  assert.deepEqual(root, { name: "MIPPR", mimeType: "application/vnd.google-apps.folder" });
  assert.match(runFolder.name, /^S042 \d{4}-\d\d-\d\d \d\d-\d\d$/);
  assert.deepEqual(drive.folders.slice(2).map((f) => f.name).sort(), ["crops", "overlays"]);
  const names = drive.uploads.map((u) => u.name).sort();
  for (const f of ["particles.csv", "summary.csv", "run.json", "NOTE.txt", "summary.html", "S042-P01_overlay.png",
    "quality_white_grid.png", "quality_black_grid.png", "mippr-session.zip"]) assert.ok(names.includes(f), `${f} not uploaded: ${names}`);
  assert.equal(drive.uploads.filter((u) => u.name.endsWith(".png") && u.name.startsWith("S042-P0") && !u.name.includes("overlay")).length,
    rows.filter((r) => r.crop_file).length);
  assert.equal(await page.isVisible("#share"), true);
  assert.equal(await page.isDisabled("#share-lab"), true); // until the consent box is ticked
  await page.check("#share-consent");
  await page.click("#share-lab");
  await page.waitForFunction(() => /Shared/.test(document.querySelector("#share-status").textContent));
  assert.deepEqual(drive.shares, [{ folder: "folder2", type: "user", role: "reader", emailAddress: LAB }]);

  // Feedback after the results: sent to the Google Form with the page and version.
  const appFeedback = page.locator('form.feedback[data-page="app"]');
  await appFeedback.locator("select[name=type]").selectOption("A result looks wrong");
  await appFeedback.locator("textarea").fill("B2 was two particles.");
  await appFeedback.locator("button[type=submit]").click();
  await page.waitForFunction(() => /Thank you/.test(document.querySelector('form.feedback[data-page="app"] .feedback-status').textContent));
  assert.match(drive.feedback[0]["entry.5"], /^\d+\.\d+\.\d+$/);
  assert.deepEqual({ ...drive.feedback[0], "entry.5": "v" },
    { "entry.1": "A result looks wrong", "entry.2": "B2 was two particles.", "entry.3": "", "entry.4": "app", "entry.5": "v" });

  // Save and resume: after a reload the session is offered, and resuming gives back the same results, with the
  // outline tools working (they need the saved photo).
  const before = await download("particles.csv");
  const sessionPath = join(tmp, "mippr-session.zip");
  {
    const [d] = await Promise.all([page.waitForEvent("download"), page.click('[data-download="mippr-session.zip"]')]);
    await d.saveAs(sessionPath);
  }
  await page.waitForTimeout(800); // the last decision's save
  await page.reload();
  await page.waitForSelector("#resume:not([hidden])", { timeout: 120000 });
  assert.match(await page.textContent("#resume-text"), /2 photos, 9 particles, [1-9]\d* reviewed/);
  await page.waitForFunction(() => !document.querySelector("#run").disabled, null, { timeout: 120000 });
  await page.click("#resume-yes");
  await page.waitForSelector(".particles tbody tr", { timeout: 120000 });
  assert.equal(await page.locator("#photo-tabs button").count(), 2);
  assert.match(await page.textContent("#saved"), /Saved in this browser/);
  assert.equal(await download("particles.csv"), before);
  await page.click("#review h2");
  await tool("s", "Drag a line");
  await page.keyboard.press("Escape");

  // Start over clears the session.
  page.once("dialog", (d) => d.accept());
  await Promise.all([page.waitForEvent("load"), page.click("#start-over")]);
  await page.waitForFunction(() => !document.querySelector("#run").disabled, null, { timeout: 120000 });
  assert.equal(await page.isHidden("#resume"), true);

  // Pick up where you left off, 1: the session saved to Google Drive, opened from the Drive list.
  const startOver = async () => {
    page.once("dialog", (d) => d.accept());
    await Promise.all([page.waitForEvent("load"), page.click("#start-over")]);
    await page.waitForFunction(() => !document.querySelector("#run").disabled, null, { timeout: 120000 });
  };
  await page.click("#open-drive");
  await page.waitForSelector("#drive-list .saved-item");
  const saved = page.locator("#drive-list .saved-item", { hasText: /^S042 / });
  await saved.locator("button", { hasText: "Open" }).click();
  await page.waitForFunction(() => document.querySelectorAll("#photo-tabs button").length === 2, null, { timeout: 120000 });
  assert.equal(await download("particles.csv"), before);
  await startOver();
  // 2: the downloaded session file; the outline tools work again (the photo is inside it).
  await page.setInputFiles("#open-file", sessionPath);
  await page.waitForFunction(() => document.querySelectorAll("#photo-tabs button").length === 2, null, { timeout: 120000 });
  assert.equal(await download("particles.csv"), before);
  await page.click("#review h2");
  await tool("s", "Drag a line");
  await page.keyboard.press("Escape");
  await startOver();
  // 3: photos sent from a phone to the Drive inbox, then measured from the list on "another device".
  await page.fill("input[name=sampleId]", "PHONE1");
  await page.fill("input[name=operator]", "Phone person");
  await page.setInputFiles("input[name=files]", [join(fixtures, "quality_white_grid.png")]);
  await page.click("#send-drive");
  await page.waitForFunction(() => /Sent 1 photo/.test(document.querySelector("#status").textContent));
  const sent = drive.uploads.at(-1);
  assert.equal(sent.name, "quality_white_grid.png");
  assert.equal(sent.appProperties.sampleId, "PHONE1");
  assert.equal(sent.appProperties.operator, "Phone person");
  await page.fill("input[name=sampleId]", "");
  await page.click("#open-drive");
  const phone = page.locator("#drive-list .saved-item", { hasText: "PHONE1: 1 photo" });
  await phone.waitFor();
  await phone.locator("button", { hasText: "Measure these" }).click();
  await page.waitForFunction(() => /3 particles/.test(document.querySelector("#status").textContent), null, { timeout: 300000 });
  assert.match(await page.textContent("#photo-tabs"), /PHONE1-P01/);
  assert.equal(await page.inputValue("input[name=operator]"), "Phone person");
  page.once("dialog", (d) => d.accept());
  await phone.locator("button", { hasText: "Remove from Drive" }).click();
  await phone.waitFor({ state: "detached" });
  assert.ok([...drive.files.values()].filter((f) => f.name === "quality_white_grid.png" && f.appProperties?.sampleId).every((f) => f.trashed));
  await startOver();

  // 4: Use my phone as the camera: the computer shows a QR code; a second tab plays the phone (no sign-in) and
  // sends a photo through the relay; it appears on the computer by itself, checked, and measures.
  await page.click("#pair-start");
  await page.waitForSelector("#pair-qr svg");
  const phoneLink = await page.getAttribute("#pair-link", "href");
  assert.match(phoneLink, /app\.html\?phone=[A-Z0-9]{10}$/);
  const phonePage = await page.context().newPage();
  phonePage.on("pageerror", (e) => errors.push(`phone: ${e.message}`));
  phonePage.on("console", (m) => m.type() === "error" && errors.push(`phone: ${m.text()}`));
  await phonePage.goto(phoneLink);
  assert.equal(await phonePage.textContent("header h1"), "Phone camera");
  assert.equal(await phonePage.isHidden("#measure"), true);
  assert.equal(await phonePage.isHidden("#account"), true); // no sign-in on the phone
  await phonePage.waitForFunction(() => /Connected to your computer/.test(document.querySelector("#ph-state").textContent));
  await page.waitForFunction(() => /Phone connected/.test(document.querySelector("#pair-phone-text").textContent));
  await phonePage.setInputFiles("#ph-app", [join(fixtures, "quality_black_grid.png")]);
  await phonePage.waitForFunction(() => /sent ✓ \(all four corners ✓\)/.test(document.querySelector("#ph-sent").textContent), null, { timeout: 120000 });
  await page.waitForFunction(() => /1 photo received/.test(document.querySelector("#pair-status").textContent), null, { timeout: 60000 });
  assert.match(await page.textContent("#shots"), /quality_black_grid\.png \(from your phone\): all four corners ✓/);
  await phonePage.close();
  await page.waitForFunction(() => /phone disconnected/.test(document.querySelector("#pair-phone-text").textContent));
  await page.fill("input[name=sampleId]", "PAIRED");
  await page.click("#run");
  await page.waitForFunction(() => /quality_black_grid\.png: \d+ particles/.test(document.querySelector("#status").textContent), null, { timeout: 300000 });
  await page.click("#pair-stop");
  // A procedural blank measured in the same session: its count is taken off PAIRED in summary.csv.
  await page.fill("input[name=sampleId]", "BLANK1");
  await page.check("input[name=sample_type]");
  await page.setInputFiles("#upload-photos", [join(fixtures, "quality_white_grid.png")]);
  await page.click("#run"); // straight away: Measure waits for the photo's corner check
  await page.waitForFunction(() => /quality_white_grid\.png: \d+ particles/.test(document.querySelector("#status").textContent), null, { timeout: 300000 });
  const bs = (await download("summary.csv")).trim().split("\r\n").map((l) => l.split(","));
  const col = (r, c) => r[bs[0].indexOf(c)];
  const paired = bs.find((r) => r[0] === "PAIRED"), blank = bs.find((r) => r[0] === "BLANK1");
  assert.equal(col(blank, "sample_type"), "blank");
  assert.equal(col(blank, "n_particles_blank_corrected"), "");
  assert.equal(Number(col(paired, "blank_mean_particles")), Number(col(blank, "n_particles")));
  assert.equal(Number(col(paired, "n_particles_blank_corrected")),
    Math.max(0, Number(col(paired, "n_particles")) - Number(col(blank, "n_particles"))));
  await page.uncheck("input[name=sample_type]");
  // The list is empty after measuring; adding the blank's photo again warns, and a second copy isn't added.
  assert.equal(await page.evaluate(() => document.querySelector("input[name=files]").files.length), 0);
  await page.setInputFiles("#upload-photos", [join(fixtures, "quality_white_grid.png")]);
  await page.waitForFunction(() => /Already measured in this session as BLANK1-P01/.test(document.querySelector("#shots").textContent));
  await page.setInputFiles("#upload-photos", [join(fixtures, "quality_white_grid.png")]);
  await page.waitForFunction(() => /already in the list, so it wasn't added again/.test(document.querySelector("#shots").textContent));
  assert.equal(await page.evaluate(() => document.querySelector("input[name=files]").files.length), 1);
  await page.click('#shots button:has-text("Remove")');
  assert.equal(await page.evaluate(() => document.querySelector("input[name=files]").files.length), 0);
  await startOver();

  // The main page: the example measures the two built-in photos and shows them in the review screen,
  // without saving anything (the app page then has nothing to resume).
  await page.goto(pageUrl("index.html"));
  assert.match(await page.textContent("#about"), /What it's for/);
  assert.match(await page.textContent("#account-text"), /Signed in as Test Person/); // the sign-in carries across pages
  // Feedback from the main page, with an email for a reply.
  await page.fill('form.feedback[data-page="home"] textarea', "Could it count fibers too?");
  await page.fill('form.feedback[data-page="home"] input[name=email]', "someone@example.org");
  await page.click('form.feedback[data-page="home"] button[type=submit]');
  await page.waitForFunction(() => /Thank you/.test(document.querySelector('form.feedback[data-page="home"] .feedback-status').textContent));
  assert.equal(drive.feedback[1]["entry.2"], "Could it count fibers too?");
  assert.equal(drive.feedback[1]["entry.3"], "someone@example.org");
  assert.equal(drive.feedback[1]["entry.4"], "home");
  await page.click("#example");
  await page.waitForFunction(() => document.querySelectorAll("#status li").length === 2 &&
    ![...document.querySelectorAll("#status li")].some((l) => /measuring/.test(l.textContent)), null, { timeout: 300000 });
  const ex = await page.$$eval("#status li", (ls) => ls.map((l) => [l.className, l.textContent]));
  assert.ok(ex.every(([c]) => c !== "refused"), JSON.stringify(ex));
  assert.match(ex[0][1], /example_white_grid\.jpg: 16 particles/);
  assert.match(ex[1][1], /example_black_grid\.jpg: 11 particles/);
  await page.waitForSelector(".particles tbody tr");
  assert.equal(await page.locator("#photo-tabs button").count(), 2);
  assert.match(await page.textContent("#photo-tabs"), /EXAMPLE-P01/);
  const exCsv = (await download("particles.csv")).trim().split("\r\n");
  assert.equal(exCsv.length - 1, 27);
  await page.waitForTimeout(800);
  await page.goto(pageUrl("app.html"));
  await page.waitForFunction(() => !document.querySelector("#run").disabled, null, { timeout: 120000 });
  assert.equal(await page.isHidden("#resume"), true);
  assert.equal(await page.isHidden("#tour"), true); // finished once, not shown again
  await page.click("#sign-out");
  assert.match(await page.textContent("#account-text"), /Not signed in/);

  // The help page, with the version in its footer.
  await page.goto(pageUrl("help.html"));
  assert.match(await page.textContent("footer"), /MIPPR v\d+\.\d+\.\d+/);
  assert.match(await page.textContent("blockquote"), /version \d+\.\d+\.\d+/);
  // The good and bad photos: every picture loads.
  await page.locator(".tips").scrollIntoViewIfNeeded();
  await page.waitForFunction(() => [...document.querySelectorAll(".tips img")].every((i) => i.complete), null, { timeout: 10000 });
  assert.equal(await page.$$eval(".tips img", (imgs) => imgs.filter((i) => i.naturalWidth > 0).length), 8);
  // The privacy page (for Google's consent screen), linked from the help page's footer.
  await page.click('footer a[href="privacy.html"]');
  await page.waitForSelector("h3#google");
  assert.match(await page.textContent("footer"), /MIPPR v\d+\.\d+\.\d+/);
  assert.match(await page.textContent("main"), /Limited Use/);
  assert.deepEqual(errors, []);
  console.log("smoke test passed: measure, refuse a photo without a sheet, review with keys and clicks, split, merge, redraw, " +
    "undo, all-particles table, bulk confirm, gallery, charts, download, save to Google Drive and share (Google stood in for), " +
    "the measuring tool, concentrations, a note, a procedural blank, duplicate photos, reopen from Drive and from a session file, send from a phone and measure elsewhere, the phone as the camera (QR), feedback, resume after a reload, start over, the first-time tour, the main page's example, the help page and its photo examples, the privacy page");
} finally {
  await browser.close();
  server?.close();
}
