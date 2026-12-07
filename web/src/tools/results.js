// Tools on finished results (tools.html): read particles.csv or session files back, combine several, compare two
// reviewers, and check the app against the lab's own labels. Pure functions, so they are tested in Node
// (web/tests/tools.test.mjs); the page is web/src/tools/page.js.
import { COLUMNS, FLAGS } from "../export/csv.js";
import { COLOR_CLASSES } from "../color/rules.js";
import { MORPHOLOGY_CLASSES } from "../morphology/rules.js";

// ── Reading particles.csv back ───────────────────────────────────────────────

/** RFC 4180 CSV (as Python's csv module and the app write it): quoted cells, "" inside quotes, CRLF or LF. */
export function parseCsv(text) {
  const out = [];
  let row = [], cell = "", quoted = false, i = 0;
  const t = text.replace(/^﻿/, "");
  while (i < t.length) {
    const c = t[i];
    if (quoted) {
      if (c === '"' && t[i + 1] === '"') (cell += '"'), (i += 2);
      else if (c === '"') (quoted = false), i++;
      else (cell += c), i++;
    } else if (c === '"') (quoted = true), i++;
    else if (c === ",") row.push(cell), (cell = ""), i++;
    else if (c === "\r" || c === "\n") {
      row.push(cell), out.push(row), (row = []), (cell = "");
      i += c === "\r" && t[i + 1] === "\n" ? 2 : 1;
    } else (cell += c), i++;
  }
  if (cell !== "" || row.length) row.push(cell), out.push(row);
  return out.filter((r) => r.length > 1 || r[0] !== "");
}

const BOOLEAN = new Set([...FLAGS, "outline_edited", "tar_like"]);
const TEXT = new Set(["sample_id", "picture_label", "image_id", "photo_file", "particle_id", "particle_ref", "crop_file",
  "date", "operator", "lab", "setup", "site", "sample_type", "sample_amount", "sample_unit", "size_length_source",
  "size_class", "color_hex", "color_secondary", "color_label", "morphology_label", "morphology_source",
  "morphology_runner_up", "review_reason", "review_status", "color_label_original", "morphology_label_original",
  "derived_from", "note", "reviewed_by", "reviewer_role", "reviewed_at", "polymer_confirmed", "polymer_method",
  "background_type", "scale_source", "app_version", "color_rules_version", "model_version", "processed_at"]);

/** One CSV cell as the app holds it in memory: True/False as booleans, numbers as numbers, text as text. */
function typed(column, v) {
  if (v === "") return "";
  if (BOOLEAN.has(column)) return v === "True" ? true : v === "False" ? false : v;
  if (TEXT.has(column) || !COLUMNS.includes(column)) return v;
  const n = v === "nan" ? NaN : v === "inf" ? Infinity : v === "-inf" ? -Infinity : Number(v);
  return Number.isNaN(n) && v !== "nan" ? v : n;
}

/**
 * The rows of a particles.csv, typed as the app holds them, with every current column (older files lack some:
 * they are left empty). Throws if it isn't a particles.csv.
 */
export function rowsFromCsv(text) {
  const [head, ...body] = parseCsv(text);
  if (!head || !head.includes("particle_ref") || !head.includes("review_status")) {
    throw new Error("This isn't a MIPPR particles.csv (no particle_ref and review_status columns).");
  }
  return body.map((cells) => {
    const r = Object.fromEntries(COLUMNS.map((c) => [c, ""]));
    head.forEach((c, k) => { r[c] = typed(c, cells[k] ?? ""); });
    return r;
  });
}

/** Rows from several files ({name, rows}), each particle once: a particle_ref of the same photo seen again is skipped. */
export function combine(files) {
  const seen = new Map(), rows = [], duplicates = [];
  for (const f of files) {
    for (const r of f.rows) {
      const key = `${r.image_id}\u0000${r.particle_ref}`;
      if (seen.has(key)) duplicates.push({ ref: r.particle_ref, file: f.name, first: seen.get(key) });
      else seen.set(key, f.name), rows.push(r);
    }
  }
  return { rows, duplicates };
}

// ── Agreement ────────────────────────────────────────────────────────────────

/** Cohen's kappa for paired labels: agreement beyond chance (1 = perfect, 0 = chance). null with no pairs. */
export function kappa(pairs) {
  const n = pairs.length;
  if (!n) return null;
  const a = new Map(), b = new Map();
  let same = 0;
  for (const [x, y] of pairs) {
    if (x === y) same++;
    a.set(x, (a.get(x) || 0) + 1);
    b.set(y, (b.get(y) || 0) + 1);
  }
  const po = same / n;
  let pe = 0;
  for (const [k, v] of a) pe += (v / n) * ((b.get(k) || 0) / n);
  return pe === 1 ? (po === 1 ? 1 : 0) : (po - pe) / (1 - pe);
}

/** {labels, cells: Map("x\0y" -> count)} for a confusion table, labels in `order` first. */
export function confusion(pairs, order = []) {
  const cells = new Map();
  const present = new Set();
  for (const [x, y] of pairs) {
    cells.set(`${x}\u0000${y}`, (cells.get(`${x}\u0000${y}`) || 0) + 1);
    present.add(x), present.add(y);
  }
  const labels = [...order.filter((l) => present.has(l)), ...[...present].filter((l) => !order.includes(l)).sort()];
  return { labels, cells };
}

const kept = (r) => r.review_status !== "rejected";
const yes = (v) => v === true || v === "True";

/**
 * Two reviewers' results for the same photos (`a`, `b`: rows). Particles are matched by photo and particle_ref;
 * for each, whether both kept or rejected it and, where both kept it, the colour, shape and tags.
 */
export function reviewerAgreement(a, b) {
  const key = (r) => `${r.image_id}\u0000${r.particle_ref}`;
  const inB = new Map(b.map((r) => [key(r), r]));
  const both = [], onlyA = [], onlyB = [];
  for (const r of a) (inB.has(key(r)) ? both.push([r, inB.get(key(r))]) : onlyA.push(r));
  const inA = new Set(a.map(key));
  for (const r of b) if (!inA.has(key(r))) onlyB.push(r);
  const keptBoth = both.filter(([x, y]) => kept(x) && kept(y));
  const field = (pairs, get) => {
    const p = pairs.map(([x, y]) => [get(x), get(y)]);
    const same = p.filter(([x, y]) => x === y).length;
    return { n: p.length, agree: same, share: p.length ? same / p.length : null, kappa: kappa(p), pairs: p };
  };
  const disagreements = [];
  for (const [x, y] of both) {
    const diffs = [];
    if (kept(x) !== kept(y)) diffs.push(["kept", kept(x) ? "kept" : "rejected", kept(y) ? "kept" : "rejected"]);
    else if (kept(x)) {
      for (const [name, col] of [["colour", "color_label"], ["shape", "morphology_label"]]) {
        if (x[col] !== y[col]) diffs.push([name, x[col], y[col]]);
      }
      for (const [name, col] of [["tar-like", "tar_like"], ["fiber bundle", "flag_bundle"]]) {
        if (yes(x[col]) !== yes(y[col])) diffs.push([name, yes(x[col]) ? "yes" : "no", yes(y[col]) ? "yes" : "no"]);
      }
    }
    for (const [what, va, vb] of diffs) disagreements.push({ particle_ref: x.particle_ref, photo: x.photo_file, what, a: va, b: vb });
  }
  const reviewers = (rows) => [...new Set(rows.map((r) => r.reviewed_by).filter(Boolean))].join(", ");
  return {
    matched: both.length, onlyA, onlyB, reviewersA: reviewers(a), reviewersB: reviewers(b),
    kept: field(both, (r) => (kept(r) ? "kept" : "rejected")),
    color: field(keptBoth, (r) => r.color_label || "(none)"),
    shape: field(keptBoth, (r) => r.morphology_label || "(none)"),
    tarLike: field(keptBoth, (r) => (yes(r.tar_like) ? "yes" : "no")),
    disagreements,
  };
}

// ── Against the lab's labels ─────────────────────────────────────────────────

// The lab's names -> the app's classes, as validation/lab_sheets.py maps them. null: not compared.
const SHAPES = { fragment: "fragment", "rubbery fragment": "rubbery_fragment", fiber: "fiber", fibre: "fiber",
  line: "fiber", "line bundle": "fiber", "fiber bundle": "fiber", sphere: "pellet", pellet: "pellet", bead: "pellet",
  rubbery: "rubbery_fragment", film: "film", foam: "foam" };
const COLORS = { "multicolor (2+ colors)": "multicolor", multicolor: "multicolor", multicolour: "multicolor",
  "multi color": "multicolor", "multi colour": "multicolor", multi: "multicolor", gray: "grey", transparent: "clear",
  colorless: "clear", colourless: "clear", unknown: null, unsure: null, other: null };
const words = (s) => String(s ?? "").replace(/[_-]/g, " ").toLowerCase().split(/\s+/).filter(Boolean).join(" ");

/** The app's shape class for one of the lab's labels, or null (other, unsure, blank: not compared). */
export function labShape(name) {
  const s = words(name);
  return SHAPES[s] ?? (s.endsWith("s") ? SHAPES[s.slice(0, -1)] ?? null : null);
}

/** The app's colour class for one of the lab's labels, or null. */
export function labColor(name) {
  const s = words(name);
  return s in COLORS ? COLORS[s] : s || null;
}

const norm = (h) => String(h).toLowerCase().replace(/[^a-z0-9]/g, "");
const LABEL_KEYS = {
  photo: ["photo", "photofile", "photofilename", "filename", "file", "image"], box: ["box", "boxlabel"],
  morphology: ["morphology", "shape", "particleshape"], colour: ["colour", "color", "particlecolor", "particlecolour"],
  tar_like: ["tarlike", "tar"], length_mm: ["lengthmm", "length"], width_mm: ["widthmm", "width"],
};

/** The box-label sheet (validation/templates/advisor_labels.csv): one row per labelled box. */
export function labelsFromCsv(text) {
  const [head, ...body] = parseCsv(text);
  const col = {};
  for (const [k, names] of Object.entries(LABEL_KEYS)) {
    const i = (head ?? []).findIndex((h) => names.includes(norm(h)));
    if (i >= 0) col[k] = i;
  }
  if (col.photo === undefined || col.box === undefined) {
    throw new Error("The labels file needs a photo column and a box column (as in advisor_labels.csv).");
  }
  const num = (v) => (v === undefined || String(v).trim() === "" || Number.isNaN(Number(v)) ? null : Number(v));
  return body.map((c) => ({
    photo: String(c[col.photo] ?? "").trim(), box: String(c[col.box] ?? "").trim().toUpperCase(),
    morphology: labShape(c[col.morphology]), colour: labColor(c[col.colour]),
    tar_like: /^(y|yes|true|1|x)$/i.test(String(c[col.tar_like] ?? "").trim()),
    length_mm: num(c[col.length_mm]), width_mm: num(c[col.width_mm]),
  })).filter((l) => l.photo && l.box && !/^EXAMPLE_/i.test(l.photo));
}

function median(values) {
  const v = [...values].sort((x, y) => x - y), n = v.length;
  return n ? (n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2) : null;
}

const base = (p) => String(p).split(/[\\/]/).pop().toLowerCase();
const boxOf = (pid) => String(pid).split("-")[0].toUpperCase();

/**
 * The app's rows against the lab's labels, box by box (photos matched by file name). Only photos with labels are
 * compared. Size is compared where the label has a hand-measured length.
 */
export function checkAgainstLabels(rows, labels, { tolerance = 0.1 } = {}) {
  const labelled = new Set(labels.map((l) => base(l.photo)));
  const byBox = new Map();
  for (const r of rows) {
    if (!kept(r) || !labelled.has(base(r.photo_file))) continue;
    const k = `${base(r.photo_file)}\u0000${boxOf(r.particle_id)}`;
    if (!byBox.has(k)) byBox.set(k, []);
    byBox.get(k).push(r);
  }
  const boxes = [], missed = [], several = [];
  const used = new Set();
  for (const l of labels) {
    const k = `${base(l.photo)}\u0000${l.box}`;
    used.add(k);
    const found = byBox.get(k) ?? [];
    if (!found.length) {
      missed.push(l);
      boxes.push({ label: l, row: null, result: "missed" });
      continue;
    }
    if (found.length > 1) several.push({ label: l, rows: found });
    // Several pieces in one box: compare the largest.
    const r = found.reduce((x, y) => ((Number(y.area_mm2) || 0) > (Number(x.area_mm2) || 0) ? y : x));
    const length = r.size_length_source === "fiber_length" && r.fiber_length_mm !== "" ? Number(r.fiber_length_mm) : Number(r.length_mm);
    const sizeError = l.length_mm ? (length - l.length_mm) / l.length_mm : null;
    boxes.push({ label: l, row: r, result: "found", pieces: found.length, length, sizeError });
  }
  const extra = [...byBox].filter(([k]) => !used.has(k)).flatMap(([, rs]) => rs);
  const compared = boxes.filter((b) => b.row);
  const field = (get, want) => {
    const pairs = compared.filter((b) => want(b.label) !== null && want(b.label) !== undefined).map((b) => [want(b.label), get(b.row)]);
    const same = pairs.filter(([x, y]) => x === y).length;
    return { n: pairs.length, agree: same, share: pairs.length ? same / pairs.length : null, kappa: kappa(pairs), pairs };
  };
  const sizes = compared.filter((b) => b.sizeError !== null && Number.isFinite(b.sizeError)).map((b) => b.sizeError);
  const abs = sizes.map(Math.abs).sort((x, y) => x - y);
  return {
    labels: labels.length, found: compared.length, missed, extra, several, boxes,
    shape: field((r) => r.morphology_label, (l) => l.morphology),
    color: field((r) => r.color_label, (l) => l.colour),
    size: {
      n: sizes.length, tolerance,
      within: abs.filter((e) => e <= tolerance).length,
      medianAbs: median(abs), medianSigned: median(sizes),
    },
  };
}

export const SHAPE_ORDER = MORPHOLOGY_CLASSES;
export const COLOR_ORDER = COLOR_CLASSES;
