// The review screen's batch views: every particle of every photo in one filterable table, or as a gallery of
// thumbnails, with "confirm all unflagged shown" (app.js records it as one undoable step). Clicking a particle
// opens it on its photo. Thumbnails are cut from the photo's flattened grid along the particle's current outline,
// so they also exist for split, merged and redrawn particles.
import { displayStatus } from "./screen.js";

const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const fmt = (v) => (typeof v === "number" && Number.isFinite(v) ? v.toFixed(2) : v === "" || v == null ? "–" : String(v));
const flagsOf = (r) => (r.review_reason ? r.review_reason.split(";") : []);

/** [{photoIndex, rowIndex, row, photo}] for every particle, in photo order then box order. */
export function allParticles(photos) {
  const box = (id) => { // "B12-2" -> [1, 12, 2]
    const m = /^([A-Z])(\d+)(?:-(\d+))?$/.exec(id) || [];
    return [m[1] ? m[1].charCodeAt(0) : 0, Number(m[2] || 0), Number(m[3] || 0)];
  };
  return photos.flatMap((photo, photoIndex) => photo.rows.map((row, rowIndex) => ({ photo, photoIndex, row, rowIndex })))
    .sort((a, b) => a.photoIndex - b.photoIndex || box(a.row.particle_id).reduce((d, v, i) => d || v - box(b.row.particle_id)[i], 0));
}

export const STATUS_FILTERS = {
  all: "Any status", open: "Still to check", flagged: "Flagged", confirmed: "Confirmed", corrected: "Corrected", rejected: "Rejected",
};

/** Does this particle pass the filters {status, flag, color, shape, photo}? */
export function passes(p, f) {
  const st = displayStatus(p.row);
  if (f.status === "open" && p.row.review_status !== "auto") return false;
  if (!["all", "open"].includes(f.status ?? "all") && st !== f.status) return false;
  const flags = flagsOf(p.row);
  if (f.flag === "none" && flags.length) return false;
  if (f.flag && !["any", "none"].includes(f.flag) && !flags.includes(f.flag)) return false;
  if (f.color && f.color !== "all" && p.row.color_label !== f.color) return false;
  if (f.shape && f.shape !== "all" && p.row.morphology_label !== f.shape) return false;
  if (f.photo != null && f.photo !== "all" && String(p.photoIndex) !== String(f.photo)) return false;
  return true;
}

/** The shown particles a bulk confirm applies to: not yet reviewed and with no flag. */
export const bulkConfirmable = (shown) => shown.filter((p) => p.row.review_status === "auto" && !p.row.review_reason);

const thumbCache = new WeakMap(); // photo -> {base canvas, thumbs: Map(ref + outline -> canvas)}

/** A thumbnail canvas of one particle: its outline's area of the flattened grid, the rest transparent. */
export function thumbnail(photo, rowIndex, size = 96) {
  let c = thumbCache.get(photo);
  if (!c) {
    const { width, height, rgba } = photo.display;
    const base = document.createElement("canvas");
    Object.assign(base, { width, height });
    base.getContext("2d").putImageData(new ImageData(rgba, width, height), 0, 0);
    c = { base, thumbs: new Map() };
    thumbCache.set(photo, c);
  }
  const polys = photo.outlines[rowIndex] || [];
  const key = `${photo.rows[rowIndex].particle_ref}|${polys.map((p) => p.length + ":" + p[0]).join("/")}`;
  if (c.thumbs.has(key)) return c.thumbs.get(key);
  const pts = polys.flat();
  const out = document.createElement("canvas");
  Object.assign(out, { width: size, height: size });
  if (pts.length) {
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const pad = 4;
    const x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad;
    const side = Math.max(Math.max(...xs) - x0, Math.max(...ys) - y0) + pad + 1;
    const s = size / side;
    const ctx = out.getContext("2d");
    ctx.save();
    ctx.scale(s, s);
    ctx.translate(-x0, -y0);
    ctx.beginPath();
    for (const poly of polys) poly.forEach(([x, y], k) => (k ? ctx.lineTo(x + 0.5, y + 0.5) : ctx.moveTo(x + 0.5, y + 0.5)));
    ctx.closePath();
    ctx.lineWidth = 2 / s;
    ctx.save();
    ctx.clip("evenodd");
    ctx.drawImage(c.base, 0, 0);
    ctx.restore();
    ctx.restore();
  }
  c.thumbs.set(key, out);
  return out;
}

/**
 * Render the batch view into `container`.
 * opts: {mode: "table" | "gallery", filters (kept and changed in place), onOpen(photoIndex, particleRef),
 *        onBulkConfirm(particles), labels: photo index -> label}
 */
export function renderBatch(container, photos, opts) {
  const f = opts.filters;
  const everyone = allParticles(photos);
  const present = (key) => [...new Set(everyone.map((p) => p.row[key]).filter(Boolean))].sort();
  const flags = [...new Set(everyone.flatMap((p) => flagsOf(p.row)))].sort();
  const sel = (name, options, value) => `<label>${esc(name)} <select data-filter="${esc(name.toLowerCase())}">${options
    .map(([v, t]) => `<option value="${esc(v)}"${String(v) === String(value) ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`;
  const shown = everyone.filter((p) => passes(p, f));
  const bulk = bulkConfirmable(shown);
  container.innerHTML = `
    <div class="filters">
      ${sel("Status", Object.entries(STATUS_FILTERS), f.status ?? "all")}
      ${sel("Flag", [["any", "Any flag or none"], ["none", "No flags"], ...flags.map((x) => [x, x.replaceAll("_", " ")])], f.flag ?? "any")}
      ${sel("Colour", [["all", "Any colour"], ...present("color_label").map((x) => [x, x])], f.color ?? "all")}
      ${sel("Shape", [["all", "Any shape"], ...present("morphology_label").map((x) => [x, x.replaceAll("_", " ")])], f.shape ?? "all")}
      ${photos.length > 1 ? sel("Photo", [["all", "All photos"], ...photos.map((p, i) => [i, p.run.picture_label])], f.photo ?? "all") : ""}
    </div>
    <div class="batch-bar">
      <span class="count"><strong>${shown.length}</strong> of ${everyone.length} particles shown</span>
      <button class="bulk" ${bulk.length ? "" : "disabled"}>Confirm the ${bulk.length} unflagged particle${bulk.length === 1 ? "" : "s"} shown</button>
    </div>
    ${opts.mode === "gallery" ? `<div class="gallery"></div>` : `<div class="particles"><table><thead><tr>
      ${photos.length > 1 ? "<th>Photo</th>" : ""}<th>Box</th><th>Length mm</th><th>Width mm</th><th>Colour</th><th>Shape</th><th>Flags</th><th>Status</th><th>Note</th>
    </tr></thead><tbody></tbody></table></div>`}`;
  for (const s of container.querySelectorAll("[data-filter]")) {
    s.addEventListener("change", () => {
      f[s.dataset.filter] = s.value;
      renderBatch(container, photos, opts);
    });
  }
  container.querySelector(".bulk").addEventListener("click", () => opts.onBulkConfirm(bulk));
  const open = (p) => opts.onOpen(p.photoIndex, p.row.particle_ref);
  if (opts.mode === "gallery") {
    const grid = container.querySelector(".gallery");
    for (const p of shown) {
      const st = displayStatus(p.row);
      const tile = document.createElement("button");
      tile.className = `tile ${st}`;
      tile.title = `${p.row.particle_ref}: ${fmt(p.row.length_mm)} mm, ${p.row.color_label || "no colour"} ${p.row.morphology_label}`;
      tile.dataset.ref = p.row.particle_ref;
      tile.append(thumbnail(p.photo, p.rowIndex));
      tile.insertAdjacentHTML("beforeend", `<span class="tile-id">${photos.length > 1 ? `${esc(p.photo.run.picture_label)} · ` : ""}${esc(p.row.particle_id)}</span>
        <span class="tile-labels">${esc(p.row.color_label || "–")} · ${esc(String(p.row.morphology_label).replaceAll("_", " "))}</span>
        <span class="status ${st}">${st}</span>`);
      tile.addEventListener("click", () => open(p));
      grid.append(tile);
    }
    if (!shown.length) grid.innerHTML = `<p class="hint">No particles match these filters.</p>`;
  } else {
    const tbody = container.querySelector("tbody");
    tbody.innerHTML = shown.map((p, k) => {
      const r = p.row, st = displayStatus(r);
      return `<tr data-k="${k}" class="${st}">${photos.length > 1 ? `<td>${esc(p.photo.run.picture_label)}</td>` : ""}
        <td>${esc(r.particle_id)}</td><td>${fmt(r.length_mm)}</td><td>${fmt(r.width_mm)}</td><td>${esc(r.color_label || "–")}</td>
        <td>${esc(r.morphology_label)}</td><td>${esc(flagsOf(r).join(", "))}</td><td><span class="status ${st}">${st}</span></td><td class="note-cell">${esc(r.note ?? "")}</td></tr>`;
    }).join("") || `<tr><td colspan="9" class="hint">No particles match these filters.</td></tr>`;
    tbody.addEventListener("click", (e) => {
      const tr = e.target.closest("tr[data-k]");
      if (tr) open(shown[Number(tr.dataset.k)]);
    });
  }
}
