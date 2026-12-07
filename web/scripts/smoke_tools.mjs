// Browser test of the tools page (web/tools.html): combine two particles.csv files, compare two reviewers, check
// against a box-label sheet. Uses the export fixture's particles.csv files.
//   node web/scripts/smoke_tools.mjs     (serves web/ itself; needs Playwright with Chromium)
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";

const web = new URL("../", import.meta.url).pathname;
const ref = JSON.parse(readFileSync(join(web, "tests/fixtures/export_rows.json"), "utf8"));
const tmp = mkdtempSync(join(tmpdir(), "mippr-tools-"));
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".csv": "text/csv" };
const server = createServer((req, res) => {
  try {
    const path = join(web, decodeURIComponent(new URL(req.url, "http://x").pathname));
    res.writeHead(200, { "Content-Type": types[extname(path)] ?? "application/octet-stream" });
    res.end(readFileSync(path));
  } catch {
    res.writeHead(404).end();
  }
}).listen(0);
const base = `http://127.0.0.1:${server.address().port}`;

const write = (name, text) => (writeFileSync(join(tmp, name), text), join(tmp, name));
const a = write("sample_a.csv", ref.runs[0].csv);
const b = write("sample_b.csv", ref.runs[1].csv);
// Reviewer B: the same file with one colour changed and one particle rejected.
const [head, ...lines] = ref.runs[0].csv.trim().split("\r\n");
const cols = head.split(",");
const edit = (line, col, v) => { const c = line.split(","); c[cols.indexOf(col)] = v; return c.join(","); };
const linesB = lines.map((l, i) => (i === 0 ? edit(l, "color_label", "purple") : i === 1 ? edit(l, "review_status", "rejected") : l));
const revB = write("reviewer_b.csv", [head, ...linesB].join("\r\n") + "\r\n");
// Lab labels for the first file's photo: two boxes right, one wrong shape, one box with nothing in it.
const photo = "photo_a.jpg"; // the fixture has no photo file names: give it one
const withPhoto = write("sample_a_photo.csv", [head, ...lines.map((l) => edit(l, "photo_file", photo))].join("\r\n") + "\r\n");
const rows = lines.map((l) => Object.fromEntries(l.split(",").map((v, i) => [cols[i], v])));
const labelLines = ["photo,sheet,box,morphology,colour,second_colour,tar_like,length_mm,width_mm,labeller,notes",
  `${photo},black_grid,${rows[0].particle_id},${rows[0].morphology_label},${rows[0].color_label},,,,,AB,`,
  `${photo},black_grid,${rows[1].particle_id},${rows[1].morphology_label === "film" ? "fiber" : "film"},${rows[1].color_label},,,,,AB,`,
  `${photo},black_grid,Z99,fragment,blue,,,,,AB,`];
const labels = write("labels.csv", labelLines.join("\n") + "\n");

const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ acceptDownloads: true });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(`${base}/tools.html`);

  // Combine: both files, plus the first again (counted once).
  await page.setInputFiles("#combine-files", [a, b, a]);
  await page.waitForSelector("#combine-out .result-line");
  const total = ref.runs[0].rows.length + ref.runs[1].rows.length;
  assert.match(await page.textContent("#combine-out .result-line"), new RegExp(`^${total} particles from 3 files`));
  assert.match(await page.textContent("#combine-out .result-line"), new RegExp(`${ref.runs[0].rows.length} particles were in more than one file`));
  const [d] = await Promise.all([page.waitForEvent("download"), page.click('#combine-out [data-download="particles.csv"]')]);
  await d.saveAs(join(tmp, "combined.csv"));
  assert.equal(readFileSync(join(tmp, "combined.csv"), "utf8"), ref.runs[0].csv + ref.runs[1].csv.split("\r\n").slice(1).join("\r\n"));
  assert.match(await page.textContent("#combine-charts"), /particles? counted/);

  // Two reviewers.
  await page.setInputFiles("#rev-a", a);
  await page.setInputFiles("#rev-b", revB);
  await page.waitForSelector("#rev-out .result-line");
  assert.match(await page.textContent("#rev-out .result-line"), new RegExp(`^${lines.length} particles in both`));
  assert.match(await page.textContent("#rev-out"), /Disagreements \(2\)/);
  assert.match(await page.textContent("#rev-out"), /purple/);

  // The lab's labels.
  await page.setInputFiles("#lab-results", withPhoto);
  await page.setInputFiles("#lab-labels", labels);
  await page.waitForSelector("#lab-out .result-line");
  const line = await page.textContent("#lab-out .result-line");
  assert.match(line, /^3 labelled boxes: 2 found, 1 missed/);
  const shapeRow = await page.textContent("#lab-out tbody tr:first-child");
  assert.match(shapeRow, /Shape\s*2\s*1\s*50%/);
  const [d2] = await Promise.all([page.waitForEvent("download"), page.click('#lab-out [data-download="label_check.csv"]')]);
  await d2.saveAs(join(tmp, "label_check.csv"));
  assert.match(readFileSync(join(tmp, "label_check.csv"), "utf8"), /Z99,missed/);
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, "tools.png"), fullPage: true });
  assert.deepEqual(errors, []);
  console.log("tools smoke test passed: combine (duplicates counted once, same particles.csv back), two reviewers, lab labels");
} finally {
  await browser.close();
  server.close();
}
