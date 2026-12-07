// The results tools (web/src/tools/results.js): reading particles.csv back, combining files, reviewer agreement
// and the check against the lab's labels.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { COLUMNS, buildSummary, particlesCsv } from "../src/export/csv.js";
import { checkAgainstLabels, combine, confusion, kappa, labColor, labShape, labelsFromCsv, parseCsv, reviewerAgreement,
  rowsFromCsv } from "../src/tools/results.js";

const NONFINITE = { nan: NaN, inf: Infinity, "-inf": -Infinity };
const ref = JSON.parse(readFileSync(new URL("fixtures/export_rows.json", import.meta.url)),
  (_, v) => (v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 1 && "float" in v ? NONFINITE[v.float] : v));

test("parseCsv reads quoted cells, doubled quotes and line breaks inside quotes", () => {
  assert.deepEqual(parseCsv('a,b\r\n"x, y","say ""hi"""\r\n"two\nlines",\r\n'), [["a", "b"], ["x, y", 'say "hi"'], ["two\nlines", ""]]);
});

test("particles.csv reads back to the same rows: writing them again gives the same file", () => {
  for (const run of ref.runs) {
    const rows = rowsFromCsv(run.csv);
    assert.equal(rows.length, run.rows.length);
    assert.equal(particlesCsv(rows), run.csv, run.args.picture_label);
    rows.forEach((r) => assert.deepEqual(Object.keys(r), [...COLUMNS]));
  }
  // and the summary from read-back rows equals the summary from the original rows
  const all = ref.runs.flatMap((r) => rowsFromCsv(r.csv));
  const orig = ref.runs.flatMap((r) => r.rows);
  assert.deepEqual(buildSummary(all), buildSummary(orig.map((r) => ({ ...r }))));
});

test("an older particles.csv without the newer columns reads, with them empty", () => {
  const text = ref.runs[0].csv;
  const [head, ...lines] = text.trim().split("\r\n");
  const drop = new Set(["note", "sample_type", "sample_amount", "sample_unit"]);
  const keep = head.split(",").map((c, i) => [c, i]).filter(([c]) => !drop.has(c));
  const cut = (l) => { const cells = parseCsv(l)[0]; return keep.map(([, i]) => cells[i]).map((v) => (/[",\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v)).join(","); };
  const old = [keep.map(([c]) => c).join(","), ...lines.map(cut)].join("\r\n");
  const rows = rowsFromCsv(old);
  assert.equal(rows[0].note, "");
  assert.equal(rows.length, lines.length);
  assert.throws(() => rowsFromCsv("a,b\n1,2"), /isn't a MIPPR particles.csv/);
});

test("combine keeps each particle once", () => {
  const a = rowsFromCsv(ref.runs[0].csv), b = rowsFromCsv(ref.runs[1].csv);
  const { rows, duplicates } = combine([{ name: "a.csv", rows: a }, { name: "b.csv", rows: b }, { name: "a again.csv", rows: a }]);
  assert.equal(rows.length, a.length + b.length);
  assert.equal(duplicates.length, a.length);
  assert.equal(duplicates[0].first, "a.csv");
});

test("kappa and confusion", () => {
  assert.equal(kappa([["x", "x"], ["y", "y"]]), 1);
  assert.equal(kappa([]), null);
  // 2x2 textbook case: po = 0.7, pe = 0.5 -> 0.4
  const pairs = [...Array(35).fill(["a", "a"]), ...Array(15).fill(["a", "b"]), ...Array(15).fill(["b", "a"]), ...Array(35).fill(["b", "b"])];
  assert.ok(Math.abs(kappa(pairs) - 0.4) < 1e-12);
  const c = confusion([["blue", "red"], ["blue", "blue"]], ["red", "blue"]);
  assert.deepEqual(c.labels, ["red", "blue"]);
  assert.equal(c.cells.get("blue\u0000red"), 1);
});

const row = (ref_, over = {}) => ({ ...Object.fromEntries(COLUMNS.map((c) => [c, ""])), image_id: "img", photo_file: "IMG_1.jpg",
  particle_ref: `S-P01-${ref_}`, particle_id: ref_, review_status: "confirmed", color_label: "blue", morphology_label: "fragment",
  length_mm: 2, area_mm2: 1, size_length_source: "max_feret", tar_like: "", flag_bundle: false, ...over });

test("reviewer agreement: matched particles, kept/rejected, labels, tags", () => {
  const a = [row("A1", { reviewed_by: "Ana" }), row("A2"), row("A3"), row("A4", { tar_like: true })];
  const b = [row("A1", { reviewed_by: "Ben", color_label: "red" }), row("A2", { review_status: "rejected" }), row("A3"),
    row("A4"), row("A5")];
  const r = reviewerAgreement(a, b);
  assert.equal(r.matched, 4);
  assert.equal(r.onlyB.length, 1);
  assert.equal(r.kept.agree, 3);
  assert.equal(r.color.n, 3); // A2 was rejected by B: only particles both kept are compared
  assert.equal(r.color.agree, 2);
  assert.equal(r.reviewersA, "Ana");
  assert.deepEqual(r.disagreements.map((d) => [d.particle_ref, d.what]).sort(),
    [["S-P01-A1", "colour"], ["S-P01-A2", "kept"], ["S-P01-A4", "tar-like"]]);
});

test("lab label names map to the app's classes", () => {
  assert.equal(labShape("Fibers"), "fiber");
  assert.equal(labShape("Rubbery_Fragment"), "rubbery_fragment");
  assert.equal(labShape("other"), null);
  assert.equal(labColor("Gray"), "grey");
  assert.equal(labColor("unsure"), null);
  assert.equal(labColor("Blue"), "blue");
});

test("checking against the lab's labels, box by box", () => {
  const labels = labelsFromCsv(readFileSync(new URL("../../validation/templates/advisor_labels.csv", import.meta.url), "utf8")
    .replaceAll("EXAMPLE_", "") + "white_grid_1.jpg,white_grid,C3,film,clear,,,,,AB,\nwhite_grid_1.jpg,white_grid,D4,pellet,white,,,2.0,,AB,\n");
  assert.ok(labels.length >= 4);
  const rows = [
    row("A1", { photo_file: "white_grid_1.jpg", color_label: "blue", morphology_label: "fragment" }),
    row("A2", { photo_file: "white_grid_1.jpg", color_label: "red", morphology_label: "fiber", length_mm: 5.8,
      fiber_length_mm: 6.3, size_length_source: "fiber_length" }),
    row("D4-1", { photo_file: "white_grid_1.jpg", color_label: "white", morphology_label: "pellet", length_mm: 2.1, area_mm2: 3 }),
    row("D4-2", { photo_file: "white_grid_1.jpg", area_mm2: 0.1 }),
    row("E5", { photo_file: "white_grid_1.jpg" }), // not labelled: extra
    row("F6", { photo_file: "white_grid_1.jpg", review_status: "rejected" }), // rejected: ignored
    row("A1", { photo_file: "someone_else.jpg" }), // photo without labels: ignored
  ];
  const r = checkAgainstLabels(rows, labels);
  assert.equal(r.missed.map((l) => l.box).sort().join(), "B4,C3");
  assert.deepEqual(r.extra.map((x) => x.particle_id), ["E5"]);
  assert.equal(r.several.length, 1);
  assert.equal(r.shape.n, 3); // A1, A2, D4 (B4 and C3 missed)
  assert.equal(r.shape.agree, 3);
  assert.equal(r.color.agree, 2); // A2 is multicolor in the labels, red in the app
  assert.equal(r.size.n, 2); // A2 (6.2 mm, along the fiber 6.3) and D4 (2.0 mm, app 2.1)
  assert.equal(r.size.within, 2);
  assert.ok(Math.abs(r.boxes.find((b) => b.label.box === "D4").sizeError - 0.05) < 1e-9);
});
