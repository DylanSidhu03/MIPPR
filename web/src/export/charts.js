// "At a glance" charts: particles by size class, colour and shape, as horizontal bar charts in plain SVG.
// Used on the page (under the downloads) and in summary.html. Rejected particles are left out, as in summary.csv.
// One series each, so one hue each and no legend; every bar carries its count; the colour chart's bars show the
// colour they stand for (a swatch outline keeps white and clear visible); a table view comes with every chart.
import { COLOR_CLASSES } from "../color/rules.js";
import { MORPHOLOGY_CLASSES } from "../morphology/rules.js";

export const SIZE_CLASSES = ["<0.5", "0.5-1", "1-2", "2-5", ">5"];

/** What each colour class's bar is filled with. */
export const SWATCHES = {
  clear: "#dcebee", white: "#ffffff", black: "#1d1d1d", grey: "#8d9399", blue: "#2f6fd0", green: "#3c9a4a", red: "#d23c32",
  yellow: "#e8c51e", orange: "#e8831e", brown: "#8a5a2b", pink: "#e77fb3", purple: "#8a4fc0", multicolor: "#9c8fb3", unknown: "#c3c9cd",
};

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const nice = (k) => String(k).replaceAll("_", " ");

/** [[category, count]] in the given order; zero categories dropped unless keepZero. */
export function counts(rows, key, order, { keepZero = false } = {}) {
  const kept = rows.filter((r) => r.review_status !== "rejected");
  const c = new Map(order.map((k) => [k, 0]));
  for (const r of kept) {
    const v = r[key] || "unknown";
    c.set(v, (c.get(v) ?? 0) + 1);
  }
  return [...c].filter(([, n]) => keepZero || n > 0);
}

/** One horizontal bar chart as an SVG string. `fill(category)` gives a bar colour, or null for the default class. */
export function barChart(title, data, { fill = () => null, unit = "particles" } = {}) {
  const max = Math.max(1, ...data.map(([, n]) => n));
  const rowH = 26, labelW = 118, barW = 210, valueW = 44, top = 4;
  const h = top + data.length * rowH;
  const w = labelW + barW + valueW;
  const bars = data.map(([k, n], i) => {
    const y = top + i * rowH;
    const len = n ? Math.max(4, (n / max) * barW) : 0;
    const f = fill(k);
    const paint = f ? `fill="${f}" stroke="#9aaab3" stroke-width="1"` : `class="bar"`;
    return `<g><title>${esc(nice(k))}: ${n} ${unit}</title>
      <text class="label" x="${labelW - 10}" y="${y + rowH / 2}" text-anchor="end" dominant-baseline="middle">${esc(nice(k))}</text>
      <rect ${paint} x="${labelW}" y="${y + 5}" width="${len.toFixed(1)}" height="${rowH - 10}" rx="4"/>
      <text class="value" x="${labelW + len + 6}" y="${y + rowH / 2}" dominant-baseline="middle">${n}</text></g>`;
  }).join("");
  const table = `<details><summary>Show as a table</summary><table><thead><tr><th>${esc(title)}</th><th>Particles</th></tr></thead><tbody>${
    data.map(([k, n]) => `<tr><td>${esc(nice(k))}</td><td>${n}</td></tr>`).join("")}</tbody></table></details>`;
  return `<figure class="chart"><figcaption>${esc(title)}</figcaption>
    <svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="${esc(title)}: ${esc(data.map(([k, n]) => `${nice(k)} ${n}`).join(", "))}">
      <line class="axis" x1="${labelW}" y1="0" x2="${labelW}" y2="${h}"/>${bars}</svg>${table}</figure>`;
}

/** The three charts for these rows (all photos), or a note when nothing is left to count. */
export function chartsHtml(rows) {
  const kept = rows.filter((r) => r.review_status !== "rejected");
  if (!kept.length) return `<p class="hint">No particles to count yet.</p>`;
  const sizeKey = (r) => r.size_class;
  return `<div class="charts">
    ${barChart("Size class (mm)", counts(rows.map((r) => ({ ...r, size_class: sizeKey(r) })), "size_class", SIZE_CLASSES, { keepZero: true }))}
    ${barChart("Colour", counts(rows, "color_label", COLOR_CLASSES), { fill: (k) => SWATCHES[k] ?? SWATCHES.unknown })}
    ${barChart("Shape", counts(rows, "morphology_label", MORPHOLOGY_CLASSES))}
  </div>
  <p class="hint">${kept.length} particle${kept.length === 1 ? "" : "s"} counted; rejected ones are left out, as in summary.csv.
    Hover over a bar for its count.</p>`;
}

/** The charts' CSS for summary.html, which has no site stylesheet. */
export const CHART_CSS = `.charts { display: flex; flex-wrap: wrap; gap: 8px 32px; } .chart { margin: 0; flex: 1 1 300px; max-width: 420px; }
  .chart figcaption { font-weight: 600; margin-bottom: 4px; } .chart .bar { fill: #2c7480; } .chart .axis { stroke: #c9d6dc; }
  .chart .label { font-size: 12px; fill: #4b6273; } .chart .value { font-size: 12px; fill: #0b2a42; font-weight: 600; }
  .chart details { font-size: 0.85rem; color: #4b6273; } .chart details table td { text-align: left; }`;
