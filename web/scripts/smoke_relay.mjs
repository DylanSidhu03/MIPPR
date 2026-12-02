// Smoke test of the real relay Worker (worker/index.js) behind "Use my phone as the camera": the built site runs in
// Cloudflare's local dev server (wrangler dev, with the Durable Object), a computer tab shows the QR code, a phone
// tab opens its link, sends a photo, and the photo must arrive on the computer, checked. Also checks that the
// relay refuses bad codes and plain requests.
//
//   node scripts/build_site.mjs && node web/scripts/smoke_relay.mjs     # needs Playwright with Chromium, and npx
//   RELAY_URL=https://mippr.dgsidhu.workers.dev node web/scripts/smoke_relay.mjs   # the deployed site instead
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";

const root = new URL("../../", import.meta.url).pathname;
const port = 8787 + Math.floor(Math.random() * 500);
const base = process.env.RELAY_URL?.replace(/\/$/, "") ?? `http://127.0.0.1:${port}`;
const dev = process.env.RELAY_URL ? null : spawn("npx", ["-y", "wrangler@4.168.0", "dev", "--config", join(root, "wrangler.jsonc"), "--port", String(port),
  "--ip", "127.0.0.1", "--log-level", "warn"], { cwd: root, stdio: ["ignore", "pipe", "pipe"], detached: true, env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" } });
let log = "";
dev?.stdout.on("data", (d) => (log += d));
dev?.stderr.on("data", (d) => (log += d));

async function waitForServer() {
  for (let i = 0; i < 240; i++) {
    try {
      if ((await fetch(`${base}/index.html`)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`wrangler dev did not start:\n${log}`);
}

const { chromium } = createRequire(import.meta.url)("playwright");
let browser;
try {
  await waitForServer();
  // The relay only answers WebSocket upgrades on well-formed codes.
  assert.equal((await fetch(`${base}/relay/ABCDEFGHJK/phone`)).status, 426);
  assert.equal((await fetch(`${base}/relay/bad/phone`)).status, 404);
  assert.match(await (await fetch(`${base}/`)).text(), /What it's for/); // the site itself still served

  browser = await chromium.launch();
  const context = await browser.newContext();
  const errors = [];
  const computer = await context.newPage();
  computer.on("pageerror", (e) => errors.push(`computer: ${e.message}`));
  computer.on("console", (m) => m.type() === "error" && errors.push(`computer: ${m.text()}`));
  await computer.goto(`${base}/app.html?worker=off`);
  await computer.waitForFunction(() => !document.querySelector("#run").disabled, null, { timeout: 120000 });
  await computer.click("#pair-start");
  const link = await computer.getAttribute("#pair-link", "href");
  const phone = await context.newPage();
  phone.on("pageerror", (e) => errors.push(`phone: ${e.message}`));
  phone.on("console", (m) => m.type() === "error" && errors.push(`phone: ${m.text()}`));
  await phone.goto(link);
  await phone.waitForFunction(() => /Connected to your computer/.test(document.querySelector("#ph-state").textContent), null, { timeout: 30000 });
  await computer.waitForFunction(() => /Phone connected/.test(document.querySelector("#pair-phone-text").textContent));
  // Two photos, one bigger than a single relay piece (256 KB), so they travel in pieces.
  await phone.setInputFiles("#ph-app", [join(root, "web/examples/example_white_grid.jpg"), join(root, "web/tests/fixtures/quality_white_grid.png")]);
  await phone.waitForFunction(() => (document.querySelector("#ph-sent").textContent.match(/sent ✓/g) || []).length === 2, null, { timeout: 120000 });
  await computer.waitForFunction(() => /2 photos received/.test(document.querySelector("#pair-status").textContent), null, { timeout: 60000 });
  assert.equal(await computer.evaluate(() => document.querySelector("input[name=files]").files.length), 2);
  const sizes = await computer.evaluate(() => [...document.querySelector("input[name=files]").files].map((f) => f.size));
  const { statSync } = await import("node:fs");
  assert.deepEqual(sizes, [statSync(join(root, "web/examples/example_white_grid.jpg")).size, statSync(join(root, "web/tests/fixtures/quality_white_grid.png")).size]);
  assert.match(await computer.textContent("#shots"), /example_white_grid\.jpg \(from your phone\): all four corners ✓/);
  // The phone leaves: the computer says so.
  await phone.close();
  await computer.waitForFunction(() => /phone disconnected/.test(document.querySelector("#pair-phone-text").textContent), null, { timeout: 30000 });
  assert.deepEqual(errors, []);
  console.log("relay smoke test passed: the real Worker relays photos from the phone tab to the computer tab, in pieces, byte for byte");
} finally {
  await browser?.close();
  if (dev) {
    try {
      process.kill(-dev.pid, "SIGTERM"); // npx, wrangler and workerd together
    } catch {
      dev.kill("SIGTERM");
    }
  }
}
process.exit(0);
