import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { qrMatrix, qrSvg } from "../src/qr.js";

const golden = JSON.parse(readFileSync(new URL("./fixtures/qr_phone_link.json", import.meta.url)));

test("the phone link's QR code matches the one OpenCV decoded", () => {
  assert.deepEqual(qrMatrix(golden.text).map((r) => r.map((d) => (d ? 1 : 0)).join("")), golden.rows);
});

test("versions grow with the text, finder patterns sit in three corners", () => {
  assert.equal(qrMatrix("hello").length, 21); // version 1
  const m = qrMatrix("x".repeat(200));
  assert.ok(m.length > 41 && (m.length - 17) % 4 === 0);
  for (const [x, y] of [[0, 0], [m.length - 7, 0], [0, m.length - 7]]) {
    assert.ok(m[y][x] && m[y + 6][x + 6] && !m[y + 1][x + 1] && m[y + 3][x + 3], `finder at ${x},${y}`);
  }
  assert.throws(() => qrMatrix("x".repeat(3000)), /too long/);
});

test("the SVG has a quiet zone and one path", () => {
  const svg = qrSvg("hello");
  assert.match(svg, /viewBox="0 0 29 29"/);
  assert.equal((svg.match(/<path /g) || []).length, 1);
});
