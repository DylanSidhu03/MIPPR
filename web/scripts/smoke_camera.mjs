// Smoke test of taking photos in the app: Chrome's fake camera plays a photo of a printed sheet, the live view
// must find all four corner markers, and the photo taken must land in the form's photo list.
//
//   node web/scripts/smoke_camera.mjs      # needs Playwright with Chromium and web/vendor/ (fetch_opencv.mjs)
import assert from "node:assert/strict";
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { extname, join, normalize } from "node:path";

const root = new URL("../../", import.meta.url).pathname;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".jpg": "image/jpeg", ".png": "image/png" };
const server = createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, "http://x").pathname);
  let file = normalize(join(root, url));
  if (file.endsWith("/")) file = join(file, "index.html");
  if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory()) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
  `--use-file-for-fake-video-capture=${join(root, "web/tests/fixtures/camera_white_grid.mjpeg")}`] });
try {
  const ctx = await browser.newContext({ permissions: ["camera"] });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(`http://127.0.0.1:${server.address().port}/web/app.html`);
  await page.waitForFunction(() => !document.querySelector("#run").disabled, null, { timeout: 120000 });
  await page.click("#cam-open");
  await page.waitForFunction(() => /All four corners found/.test(document.querySelector("#cam-tip").textContent), null, { timeout: 120000 });
  assert.equal(await page.locator(".corner.ok").count(), 4);
  assert.match(await page.textContent("#cam-tip"), /white grid/);
  await page.click("#cam-shoot");
  await page.waitForSelector("#shots li");
  assert.match(await page.textContent("#shots li"), /all four corners ✓/);
  assert.equal(await page.evaluate(() => document.querySelector("input[name=files]").files.length), 1);
  await page.click("#cam-close");
  assert.equal(await page.isHidden("#camera"), true);
  // The photo taken measures like any other.
  await page.fill("input[name=sampleId]", "CAM");
  await page.click("#run");
  await page.waitForFunction(() => /particles/.test(document.querySelector("#status").textContent), null, { timeout: 300000 });
  assert.match(await page.textContent("#status"), /photo-.*\.jpg: \d+ particles/);
  assert.deepEqual(errors, []);
  console.log("camera smoke test passed: live corner check, take a photo, measure it");
} finally {
  await browser.close();
  server.close();
}
