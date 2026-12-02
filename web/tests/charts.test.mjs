import assert from "node:assert/strict";
import test from "node:test";
import { SIZE_CLASSES, barChart, chartsHtml, counts } from "../src/export/charts.js";

const rows = [
  { review_status: "auto", size_class: "1-2", color_label: "blue", morphology_label: "fragment" },
  { review_status: "confirmed", size_class: "1-2", color_label: "white", morphology_label: "pellet" },
  { review_status: "rejected", size_class: ">5", color_label: "black", morphology_label: "fiber" },
  { review_status: "corrected", size_class: "2-5", color_label: "blue", morphology_label: "fragment" },
];

test("counts leave out rejected particles, keep the class order, and drop empty classes unless asked", () => {
  assert.deepEqual(counts(rows, "size_class", SIZE_CLASSES, { keepZero: true }),
    [["<0.5", 0], ["0.5-1", 0], ["1-2", 2], ["2-5", 1], [">5", 0]]);
  assert.deepEqual(counts(rows, "color_label", ["white", "black", "blue"]), [["white", 1], ["blue", 2]]);
});

test("a bar chart has one bar and one count per class, a tooltip and a table view", () => {
  const svg = barChart("Shape", [["fragment", 2], ["pellet", 1]]);
  assert.equal((svg.match(/<rect /g) || []).length, 2);
  assert.match(svg, /<title>fragment: 2 particles<\/title>/);
  assert.match(svg, /<details><summary>Show as a table<\/summary>/);
  assert.match(svg, /aria-label="Shape: fragment 2, pellet 1"/);
});

test("the charts say so when nothing is left to count", () => {
  assert.match(chartsHtml([rows[2]]), /No particles to count yet/);
  assert.match(chartsHtml(rows), /3 particles counted/);
});
