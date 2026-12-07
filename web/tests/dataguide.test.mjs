// The data guide (web/data.html) must describe every column the app writes, every flag and every photo check,
// so the page can't fall behind the code.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { COLUMNS, CONCENTRATION_COLUMNS, FLAGS, SUMMARY_COLUMNS } from "../src/export/csv.js";

const root = new URL("../", import.meta.url);
const html = readFileSync(new URL("data.html", root), "utf8");
const listed = new Set([...html.matchAll(/data-col="([^"]+)"/g)].flatMap((m) => m[1].split(" ")));

test("every particles.csv column has a row in the data guide", () => {
  const missing = COLUMNS.filter((c) => !listed.has(c) && !(c.startsWith("flag_") && listed.has("flag_*")));
  assert.deepEqual(missing, []);
});

test("every flag has its own row, with nothing extra", () => {
  const flagRows = [...listed].filter((c) => c.startsWith("flag_") && c !== "flag_*");
  assert.deepEqual(flagRows.sort(), [...FLAGS].sort());
});

test("every summary.csv column is covered", () => {
  const wild = [...listed].filter((c) => c.startsWith("s:") && c.endsWith("*")).map((c) => c.slice(2, -1));
  const missing = SUMMARY_COLUMNS.filter((c) => !listed.has(`s:${c}`) && !wild.some((w) => c.startsWith(w)));
  assert.deepEqual(missing, []);
});

test("every concentrations.csv column is covered", () => {
  assert.deepEqual(CONCENTRATION_COLUMNS.filter((c) => !listed.has(`c:${c}`)), []);
});

test("every photo check code is explained", () => {
  const src = readdirSync(new URL("src/capture/", root)).map((f) => readFileSync(new URL(`src/capture/${f}`, root), "utf8")).join("\n");
  const codes = new Set([...src.matchAll(/new Problem\("([a-z_]+)"/g)].map((m) => m[1]));
  assert.ok(codes.size >= 10);
  assert.deepEqual([...codes].filter((c) => !listed.has(c)), []);
});

test("nothing in the guide names a column the app doesn't write", () => {
  const known = new Set([...COLUMNS, "flag_*"]);
  const extra = [...listed].filter((c) => !c.startsWith("s:") && !c.startsWith("c:") && /_|^[a-z]+$/.test(c) && !known.has(c)
    && !/^(no_markers|marker_missing|low_resolution|blurry|too_dark|overexposed|glare|uneven_light|color_cast|printer_scaled)$/.test(c));
  assert.deepEqual(extra, []);
});
