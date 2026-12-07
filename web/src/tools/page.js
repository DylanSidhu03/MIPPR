// tools.html: combine results, compare two reviewers, check against the lab's labels (logic in results.js).
import { chartsHtml } from "../export/charts.js";
import { buildSummary, concentrationsCsv, particlesCsv, summaryCsv, toCsv } from "../export/csv.js";
import { fromArchive } from "../storage/session.js";
import { COLOR_ORDER, SHAPE_ORDER, checkAgainstLabels, combine, confusion, labelsFromCsv, reviewerAgreement,
  rowsFromCsv } from "./results.js";

const $ = (s) => document.querySelector(s);
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const pct = (x) => (x === null ? "–" : `${Math.round(100 * x)}%`);
const k2 = (x) => (x === null ? "–" : x.toFixed(2));
const sig = (x) => (x === "" || x === null || x === undefined ? "–" : Number(Number(x).toPrecision(3)).toString());

function download(name, text, type = "text/csv") {
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** {name, rows} from a particles.csv or a session file. */
async function readResults(file) {
  if (/\.zip$/i.test(file.name) || file.type === "application/zip") {
    const photos = await fromArchive(new Uint8Array(await file.arrayBuffer()));
    return { name: file.name, rows: photos.flatMap((p) => p.rows) };
  }
  return { name: file.name, rows: rowsFromCsv(await file.text()) };
}

async function readAll(files, out) {
  const got = [];
  for (const f of files) {
    try {
      got.push(await readResults(f));
    } catch (e) {
      out.insertAdjacentHTML("beforeend", `<p class="warn">${esc(f.name)}: ${esc(e.message)}</p>`);
    }
  }
  return got;
}

function buttons(container, files) {
  const bar = document.createElement("div");
  bar.className = "buttons";
  for (const [name, make] of files) {
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: name });
    b.dataset.download = name;
    b.addEventListener("click", () => download(name, make()));
    bar.append(b);
  }
  container.append(bar);
}

// ── Combine ──────────────────────────────────────────────────────────────────

$("#combine-files").addEventListener("change", async (e) => {
  const out = $("#combine-out");
  out.replaceChildren();
  const files = await readAll([...e.target.files], out);
  e.target.value = "";
  if (!files.length) return;
  const { rows, duplicates } = combine(files);
  const summary = buildSummary(rows);
  const perFile = files.map((f) => `<tr><td>${esc(f.name)}</td><td>${esc([...new Set(f.rows.map((r) => r.sample_id))].join(", "))}</td>
    <td>${f.rows.length}</td></tr>`).join("");
  const perSample = summary.map((s) => `<tr><td>${esc(s.sample_id)}${s.sample_type === "blank" ? ' <span class="kind kind-review">blank</span>' : ""}</td>
    <td>${s.n_images}</td><td>${s.n_particles}</td>
    <td>${s.particles_per_unit === "" ? "–" : `${sig(s.particles_per_unit)} per ${esc(s.sample_unit)}`}</td>
    <td>${s.n_particles_blank_corrected === "" ? "–" : sig(s.n_particles_blank_corrected)}</td>
    <td>${s.particles_per_unit_blank_corrected === "" ? "–" : `${sig(s.particles_per_unit_blank_corrected)} per ${esc(s.sample_unit)}`}</td></tr>`).join("");
  out.insertAdjacentHTML("beforeend", `
    <p class="result-line"><strong>${rows.length}</strong> particles from ${files.length} file${files.length === 1 ? "" : "s"},
      ${summary.length} sample${summary.length === 1 ? "" : "s"}.${duplicates.length ? ` ${duplicates.length} particle${duplicates.length === 1 ? " was" : "s were"} in more than one file and counted once.` : ""}</p>
    <h3>Files</h3>
    <div class="particles"><table><thead><tr><th>File</th><th>Samples</th><th>Particles</th></tr></thead><tbody>${perFile}</tbody></table></div>
    <h3>Samples</h3>
    <div class="particles"><table><thead><tr><th>Sample</th><th>Photos</th><th>Particles kept</th><th>Per unit</th><th>Blank-corrected</th><th>Blank-corrected per unit</th></tr></thead>
      <tbody>${perSample}</tbody></table></div>
    <h3>At a glance</h3>
    <div id="combine-charts">${chartsHtml(rows)}</div>
    <h3>Download the combined files</h3>`);
  buttons(out, [["particles.csv", () => particlesCsv(rows)], ["summary.csv", () => summaryCsv(rows)],
    ["concentrations.csv", () => concentrationsCsv(rows)]]);
});

// ── Two reviewers ────────────────────────────────────────────────────────────

const picked = {};
function agreementTable(r) {
  const line = (name, f, note = "") => `<tr><td>${name}</td><td>${f.n}</td><td>${f.agree}</td><td>${pct(f.share)}</td><td>${k2(f.kappa)}</td><td class="muted">${note}</td></tr>`;
  return `<div class="particles"><table><thead><tr><th>What</th><th>Compared</th><th>Agree</th><th>Agreement</th><th>Kappa</th><th></th></tr></thead><tbody>
    ${line("Kept or rejected", r.kept, "every particle in both files")}
    ${line("Colour", r.color, "particles both kept")}
    ${line("Shape", r.shape, "particles both kept")}
    ${line("Tar-like tag", r.tarLike, "particles both kept")}
  </tbody></table></div>`;
}

function confusionTable(title, pairs, order, [rowName, colName]) {
  if (!pairs.length) return "";
  const { labels, cells } = confusion(pairs, order);
  const head = labels.map((l) => `<th scope="col">${esc(l.replaceAll("_", " "))}</th>`).join("");
  const body = labels.map((x) => `<tr><th scope="row">${esc(x.replaceAll("_", " "))}</th>${labels.map((y) => {
    const n = cells.get(`${x}\u0000${y}`) || 0;
    return `<td class="${n ? (x === y ? "agree" : "disagree") : ""}">${n || ""}</td>`;
  }).join("")}</tr>`).join("");
  return `<h4>${esc(title)}</h4><p class="hint">Rows: ${esc(rowName)}. Columns: ${esc(colName)}. The diagonal is agreement.</p>
    <div class="particles confusion"><table><thead><tr><th></th>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

async function compareReviewers() {
  const out = $("#rev-out");
  out.replaceChildren();
  if (!picked.a || !picked.b) return;
  const r = reviewerAgreement(picked.a.rows, picked.b.rows);
  if (!r.matched) {
    out.innerHTML = `<p class="warn">No particle is in both files. Both reviewers must review the same photos (the same files).</p>`;
    return;
  }
  const who = (name, rev) => `${esc(name)}${rev ? ` (${esc(rev)})` : ""}`;
  out.insertAdjacentHTML("beforeend", `
    <p class="result-line"><strong>${r.matched}</strong> particles in both: A is ${who(picked.a.name, r.reviewersA)}, B is ${who(picked.b.name, r.reviewersB)}.
      ${r.onlyA.length || r.onlyB.length ? `${r.onlyA.length} only in A and ${r.onlyB.length} only in B (split or merged differently, or other photos); they aren't compared.` : ""}</p>
    ${agreementTable(r)}
    ${confusionTable("Colour", r.color.pairs, COLOR_ORDER, ["reviewer A", "reviewer B"])}
    ${confusionTable("Shape", r.shape.pairs, SHAPE_ORDER, ["reviewer A", "reviewer B"])}
    <h3>Disagreements (${r.disagreements.length})</h3>
    ${r.disagreements.length ? `<div class="particles"><table><thead><tr><th>Particle</th><th>What</th><th>A</th><th>B</th></tr></thead><tbody>
      ${r.disagreements.map((d) => `<tr><td>${esc(d.particle_ref)}</td><td>${esc(d.what)}</td><td>${esc(d.a)}</td><td>${esc(d.b)}</td></tr>`).join("")}
    </tbody></table></div>` : `<p>None: the two reviews agree on every particle compared.</p>`}`);
  if (r.disagreements.length) {
    buttons(out, [["disagreements.csv", () => toCsv(r.disagreements, ["particle_ref", "photo", "what", "a", "b"], new Set())]]);
  }
}

for (const side of ["a", "b"]) {
  $(`#rev-${side}`).addEventListener("change", async (e) => {
    const out = $("#rev-out");
    out.replaceChildren();
    const [f] = await readAll([...e.target.files], out);
    e.target.value = "";
    picked[side] = f;
    $(`#rev-${side}-name`).textContent = f ? `${f.name}: ${f.rows.length} particles` : "none chosen";
    await compareReviewers();
  });
}

// ── Against the lab's labels ─────────────────────────────────────────────────

const lab = { results: null, labels: null };
function checkLabels() {
  const out = $("#lab-out");
  out.replaceChildren();
  if (!lab.results || !lab.labels) return;
  const r = checkAgainstLabels(lab.results.rows, lab.labels);
  if (!r.found && !r.missed.length) {
    out.innerHTML = `<p class="warn">No photo in the results matches a photo in the labels. The labels' photo column must give the photos' file names.</p>`;
    return;
  }
  const field = (name, f) => `<tr><td>${name}</td><td>${f.n}</td><td>${f.agree}</td><td>${pct(f.share)}</td><td>${k2(f.kappa)}</td></tr>`;
  const sizeLine = r.size.n
    ? `<tr><td>Length within ${Math.round(100 * r.size.tolerance)}% of the hand measurement</td><td>${r.size.n}</td><td>${r.size.within}</td><td>${pct(r.size.within / r.size.n)}</td>
       <td class="muted">median error ${pct(r.size.medianAbs)}, ${r.size.medianSigned >= 0 ? "app longer" : "app shorter"} by ${pct(Math.abs(r.size.medianSigned))} at the median</td></tr>` : "";
  out.insertAdjacentHTML("beforeend", `
    <p class="result-line">${r.labels} labelled boxes: <strong>${r.found}</strong> found, ${r.missed.length} missed,
      and ${r.extra.length} particle${r.extra.length === 1 ? "" : "s"} found in boxes with no label.
      ${r.several.length ? `${r.several.length} labelled box${r.several.length === 1 ? " has" : "es have"} more than one piece (the largest is compared).` : ""}</p>
    <div class="particles"><table><thead><tr><th>What</th><th>Compared</th><th>Agree</th><th>Agreement</th><th>Kappa</th></tr></thead><tbody>
      ${field("Shape", r.shape)}${field("Colour", r.color)}${sizeLine}
    </tbody></table></div>
    <p class="hint">Labels the app has no class for (other, unsure, blank) aren't compared. Agreement counts the app's
      answers as given in the file: measure without reviewing to test the app itself.</p>
    ${confusionTable("Shape", r.shape.pairs, SHAPE_ORDER, ["the lab", "the app"])}
    ${confusionTable("Colour", r.color.pairs, COLOR_ORDER, ["the lab", "the app"])}`);
  const perBox = r.boxes.map((b) => ({
    photo: b.label.photo, box: b.label.box, result: b.result, pieces: b.pieces ?? 0,
    lab_morphology: b.label.morphology ?? "", app_morphology: b.row?.morphology_label ?? "",
    lab_colour: b.label.colour ?? "", app_colour: b.row?.color_label ?? "",
    lab_length_mm: b.label.length_mm ?? "", app_length_mm: b.row ? b.length : "",
    length_error: b.sizeError ?? "", flags: b.row?.review_reason ?? "",
  }));
  for (const x of r.extra) {
    perBox.push({ photo: x.photo_file, box: x.particle_id, result: "extra", pieces: 1, lab_morphology: "", app_morphology: x.morphology_label,
      lab_colour: "", app_colour: x.color_label, lab_length_mm: "", app_length_mm: x.length_mm, length_error: "", flags: x.review_reason });
  }
  out.insertAdjacentHTML("beforeend", "<h3>Download</h3>");
  buttons(out, [["label_check.csv", () => toCsv(perBox, Object.keys(perBox[0]), new Set(["pieces"]))]]);
}

$("#lab-results").addEventListener("change", async (e) => {
  const out = $("#lab-out");
  out.replaceChildren();
  const files = await readAll([...e.target.files], out);
  e.target.value = "";
  lab.results = files.length ? combine(files) : null;
  $("#lab-results-name").textContent = lab.results ? `${files.map((f) => f.name).join(", ")}: ${lab.results.rows.length} particles` : "none chosen";
  checkLabels();
});
$("#lab-labels").addEventListener("change", async (e) => {
  const [f] = e.target.files;
  e.target.value = "";
  try {
    lab.labels = labelsFromCsv(await f.text());
    $("#lab-labels-name").textContent = `${f.name}: ${lab.labels.length} labelled boxes`;
  } catch (err) {
    lab.labels = null;
    $("#lab-labels-name").textContent = err.message;
  }
  checkLabels();
});
