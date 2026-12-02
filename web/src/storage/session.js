// Save and resume a review in this browser (IndexedDB), so a refresh or a closed tab doesn't lose work.
// Nothing leaves the computer. One session is kept: measuring new photos without resuming replaces it.
//
// Stores: "photos" (written once per photo: the photo file, for the outline tools, and the flattened grid
// and crops as PNG blobs), "edits" (rewritten after every decision: rows, outlines, decisions) and "meta"
// (which photos, in order, and when last saved). Every call may fail (private window, storage blocked or
// full); callers catch and tell the user, and the app works without it.

import { unzip, zip } from "../export/zip.js";

const DB = "mippr-session", VERSION = 1;

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = () => {
      for (const s of ["photos", "edits", "meta"]) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(stores, mode, fn) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const t = db.transaction(stores, mode);
      const out = fn(...stores.map((s) => t.objectStore(s)));
      t.oncomplete = () => resolve(out instanceof IDBRequest ? out.result : out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error ?? new Error("Saving was cancelled."));
    });
  } finally {
    db.close();
  }
}

const get = (store, key) => tx([store], "readonly", (s) => s.get(key));

async function pngBlob({ width, height, rgba }) {
  const c = new OffscreenCanvas(width, height);
  c.getContext("2d").putImageData(new ImageData(rgba, width, height), 0, 0);
  return c.convertToBlob({ type: "image/png" });
}

async function pixels(blob) {
  const bmp = await createImageBitmap(blob);
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = c.getContext("2d");
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return { width: c.width, height: c.height, rgba: ctx.getImageData(0, 0, c.width, c.height).data };
}

const EDIT_KEYS = ["rows", "outlines", "decisions"];

/** Save a newly measured photo (`photo.key` names it) and add it to the session's list. */
export async function savePhoto(photo) {
  const heavy = {
    name: photo.name, file: photo.file, lineMm: photo.lineMm ?? null,
    run: photo.run, problems: photo.problems, quality: photo.quality,
    display: await pngBlob(photo.display),
    crops: await Promise.all(photo.crops.map(async (k) => ({ ...k, rgba: undefined, png: await pngBlob(k) }))),
  };
  const meta = (await get("meta", "session")) ?? { keys: [] };
  await tx(["photos", "edits", "meta"], "readwrite", (p, e, m) => {
    p.put(heavy, photo.key);
    e.put(Object.fromEntries(EDIT_KEYS.map((k) => [k, photo[k]])), photo.key);
    m.put({ keys: [...meta.keys.filter((k) => k !== photo.key), photo.key], savedAt: new Date().toISOString() }, "session");
  });
}

/** Save the review state (rows, outlines, decisions) of these photos. */
export async function saveEdits(photos) {
  const meta = (await get("meta", "session")) ?? { keys: [] };
  await tx(["edits", "meta"], "readwrite", (e, m) => {
    for (const p of photos) e.put(Object.fromEntries(EDIT_KEYS.map((k) => [k, p[k]])), p.key);
    m.put({ ...meta, savedAt: new Date().toISOString() }, "session");
  });
}

/** What a saved session holds, without loading its images: {savedAt, photos, particles, reviewed} or null. */
export async function peek() {
  const meta = await get("meta", "session");
  if (!meta?.keys.length) return null;
  const edits = await Promise.all(meta.keys.map((k) => get("edits", k)));
  const rows = edits.flatMap((e) => e?.rows ?? []);
  return { savedAt: meta.savedAt, photos: meta.keys.length, particles: rows.length,
    reviewed: rows.filter((r) => r.review_status !== "auto").length };
}

/** The saved photos, ready for the review screen (each with its key, file, display, crops and edits). */
export async function load() {
  const meta = await get("meta", "session");
  if (!meta) return [];
  const out = [];
  for (const key of meta.keys) {
    const [heavy, edits] = [await get("photos", key), await get("edits", key)];
    if (!heavy || !edits) continue;
    const crops = await Promise.all(heavy.crops.map(async ({ png, ...k }) => ({ ...k, ...(await pixels(png)) })));
    const file = heavy.file instanceof File ? heavy.file : new File([heavy.file], heavy.name);
    out.push({ ...heavy, ...edits, key, file, display: await pixels(heavy.display), crops });
  }
  return out;
}

/** Forget the saved session. */
export async function clear() {
  await tx(["photos", "edits", "meta"], "readwrite", (p, e, m) => {
    p.clear();
    e.clear();
    m.clear();
  });
}

// ── Session files: the same session as one ZIP, to reopen later or on another computer ─────────────────
// mippr-session.zip holds session.json (rows, outlines, decisions, run details) plus, per photo, the
// original photo (for the outline tools), the flattened grid and the crops as PNG. Downloaded from the app,
// and saved with every Save to Google Drive.

export const SESSION_FILE = "mippr-session.zip";
const FORMAT = "mippr-session-1";
const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());
const safe = (s) => String(s).replace(/[^\w.-]+/g, "_");

/** The photos (as the review screen holds them) as a session file's bytes. */
export async function toArchive(photos) {
  const files = [];
  const entries = [];
  for (const [i, p] of photos.entries()) {
    const dir = `photos/${String(i + 1).padStart(3, "0")}`;
    const crops = [];
    for (const [k, c] of p.crops.entries()) {
      const name = `${dir}/crops/${k}.png`;
      files.push({ name, data: await bytesOf(await pngBlob(c)) });
      crops.push({ ...c, rgba: undefined, png: name });
    }
    files.push({ name: `${dir}/grid.png`, data: await bytesOf(await pngBlob(p.display)) });
    const photoName = p.file ? `${dir}/${safe(p.name)}` : null;
    if (p.file) files.push({ name: photoName, data: await bytesOf(p.file) });
    entries.push({ key: p.key, name: p.name, lineMm: p.lineMm ?? null, run: p.run, problems: p.problems, quality: p.quality,
      rows: p.rows, outlines: p.outlines, decisions: p.decisions ?? [], grid: `${dir}/grid.png`, photo: photoName,
      photoType: p.file?.type || "", crops });
  }
  const meta = { format: FORMAT, savedAt: new Date().toISOString(), photos: entries };
  files.unshift({ name: "session.json", data: new TextEncoder().encode(JSON.stringify(meta)) });
  return zip(files);
}

/** A session file's bytes -> photos ready for the review screen. */
export async function fromArchive(bytes) {
  const files = unzip(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  if (!files["session.json"]) throw new Error("This ZIP is not a MIPPR session file (no session.json).");
  const meta = JSON.parse(new TextDecoder().decode(files["session.json"]));
  if (meta.format !== FORMAT) throw new Error("This session file is from a different MIPPR version.");
  const blob = (name, type = "image/png") => new Blob([files[name]], { type });
  const photos = [];
  for (const e of meta.photos) {
    const crops = await Promise.all(e.crops.map(async ({ png, ...c }) => ({ ...c, ...(await pixels(blob(png))) })));
    const file = e.photo && files[e.photo] ? new File([files[e.photo]], e.name, { type: e.photoType || "image/jpeg" }) : null;
    photos.push({ key: e.key, name: e.name, lineMm: e.lineMm, run: e.run, problems: e.problems, quality: e.quality,
      rows: e.rows, outlines: e.outlines, decisions: e.decisions, file, display: await pixels(blob(e.grid)), crops });
  }
  return photos;
}
