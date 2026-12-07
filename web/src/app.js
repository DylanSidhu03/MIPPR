// Part 8: the app. Print a background -> measure photos (in the browser) -> check the results -> download.
// Processing runs on the user's machine; Cloudflare Pages only serves these files.
import { OPENCV_LOCAL_URL, loadOpenCV } from "./opencv.js";
import { photoContext } from "./review/context.js";
import { fileProblem, pixelProblem } from "./limits.js";
import { APP_VERSION, imageIdFor, runGrid } from "./pipeline.js";
import { METADATA, NOTE, concentrationsCsv, particlesCsv, summaryCsv } from "./export/csv.js";
import { summaryHtml } from "./export/report.js";
import { zip } from "./export/zip.js";
import { drawOverlay } from "./review/screen.js";
import { renderBatch } from "./review/batch.js";
import { chartsHtml } from "./export/charts.js";
import { Camera, cornersIn, framingTip } from "./capture/camera.js";
import { qrSvg } from "./qr.js";
import { joinRoom, openRoom, pairingCode, validCode } from "./relay.js";
import { apply } from "./review/corrections.js";
import * as session from "./storage/session.js";
import * as google from "./storage/google.js";
import { setUpFeedback } from "./feedback.js";
import { setUpTour } from "./tour.js";

/** The demo photos behind "Try an example" (web/examples/, made by web/scripts/make_examples.py). */
export const EXAMPLES = ["examples/example_white_grid.jpg", "examples/example_black_grid.jpg"];

export { particlesCsv, summaryCsv };

/**
 * Run one photo through parts 1-5 in the browser.
 * `imageData` is a canvas ImageData (RGBA); `file` the uploaded File (for its name and hash).
 * Returns runGrid's result (rows, problems, quality, run, display, outlines), or throws with a
 * message for the user when the photo has no printed MIPPR sheet.
 */
export async function processPhoto(cv, imageData, file, { sampleId, photo, metadata, lineMm } = {}) {
  const imageId = await imageIdFor(file.name, await file.arrayBuffer());
  const rgba = cv.matFromImageData(imageData);
  const bgr = new cv.Mat();
  try {
    cv.cvtColor(rgba, bgr, cv.COLOR_RGBA2BGR);
    const res = runGrid(cv, bgr, { sampleId, photo, imageId, photoFile: file.name, metadata, lineMm, forDisplay: true,
      keepContext: true });
    return { ...res, problems: res.problems.map((q) => q.asDict()) };
  } finally {
    rgba.delete();
    bgr.delete();
  }
}

/**
 * The photo processor: a background worker (worker.js) when the browser allows it, else the page itself.
 * `process(file, options)` resolves with runGrid's result; `onPage` says which is in use.
 */
async function startProcessor() {
  try {
    const worker = new Worker(new URL("./worker.js", import.meta.url));
    const pending = new Map();
    let next = 0;
    await new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => (data.type === "ready" ? resolve() : reject(new Error(data.message)));
      worker.onerror = (e) => reject(new Error(e.message || "The background worker failed to start."));
      worker.postMessage({ type: "init", opencv: OPENCV_LOCAL_URL });
    });
    worker.onmessage = ({ data }) => {
      const p = pending.get(data.id);
      pending.delete(data.id);
      if (data.type === "done") p.resolve(data.result);
      else p.reject(new Error(data.message));
    };
    return {
      onPage: false,
      process: (file, options) => new Promise((resolve, reject) => {
        const id = next++;
        pending.set(id, { resolve, reject });
        worker.postMessage({ type: "process", id, file, options });
      }),
    };
  } catch (e) {
    console.warn(`Processing on the page (no background worker: ${e.message})`);
    const cv = await loadOpenCV();
    return { onPage: true, process: async (file, options) => processPhoto(cv, await readImage(file), file, options) };
  }
}

/** The photo's measuring context, built on the page from the photo itself, for the outline tools. */
async function contextFor(file, lineMm) {
  const cv = await loadOpenCV();
  const rgba = cv.matFromImageData(await readImage(file));
  const bgr = new cv.Mat();
  try {
    cv.cvtColor(rgba, bgr, cv.COLOR_RGBA2BGR);
    return photoContext(cv, bgr, { lineMm });
  } finally {
    rgba.delete();
    bgr.delete();
  }
}

async function readImage(file) {
  const tooBig = fileProblem(file);
  if (tooBig) throw new Error(tooBig);
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const px = pixelProblem(bitmap.width, bitmap.height);
  if (px) {
    bitmap.close();
    throw new Error(px);
  }
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

const nextFrame = () => new Promise((r) => setTimeout(r, 0));

function download(name, data, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function canvasBytes(canvas, type = "image/png", quality) {
  return new Uint8Array(await (await canvas.convertToBlob({ type, quality })).arrayBuffer());
}

function rgbaCanvas({ width, height, rgba }) {
  const c = new OffscreenCanvas(width, height);
  c.getContext("2d").putImageData(new ImageData(rgba, width, height), 0, 0);
  return c;
}

/** The photo's overlay (outlines coloured by review status, box labels) on a canvas. */
function overlayCanvas(photo) {
  const base = rgbaCanvas(photo.display);
  const c = new OffscreenCanvas(base.width, base.height);
  drawOverlay(c.getContext("2d"), base, photo);
  return c;
}

/** A JPEG data URL of the overlay, at most `maxWidth` px wide, for summary.html. */
async function overlayDataUrl(photo, maxWidth = 1200) {
  const full = overlayCanvas(photo);
  const s = Math.min(1, maxWidth / full.width);
  const c = new OffscreenCanvas(Math.round(full.width * s), Math.round(full.height * s));
  c.getContext("2d").drawImage(full, 0, 0, c.width, c.height);
  const blob = await c.convertToBlob({ type: "image/jpeg", quality: 0.85 });
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.readAsDataURL(blob);
  });
}

function li(text, cls = "") {
  const el = document.createElement("li");
  el.textContent = text;
  if (cls) el.className = cls;
  return el;
}

/**
 * Wire a live camera: `panel` holds a <video> and four .corner marks, `tip` shows what the check found, `shoot`
 * takes the photo. onPhoto(file) is called with each photo taken. Returns {open(), close()}.
 */
function liveCamera(panel, tip, shoot, onPhoto) {
  let camera = null;
  const close = () => {
    camera?.close();
    camera = null;
    panel.hidden = true;
    shoot.disabled = true;
  };
  shoot.addEventListener("click", async () => {
    if (!camera) return;
    shoot.disabled = true;
    try {
      await onPhoto(await camera.take());
    } catch (e) {
      tip.textContent = `The photo couldn't be taken: ${e.message}`;
    } finally {
      shoot.disabled = !camera;
    }
  });
  return {
    close,
    async open() {
      panel.hidden = false;
      if (!Camera.available()) {
        tip.textContent = "This browser can't open the camera here: use the camera app or upload the photos instead.";
        return;
      }
      tip.textContent = "Starting the camera…";
      try {
        const cv = await loadOpenCV();
        camera?.close();
        camera = new Camera(cv, panel.querySelector("video"), {
          onCheck: (r) => {
            panel.querySelectorAll(".corner").forEach((el, i) => el.classList.toggle("ok", r.found[i]));
            tip.textContent = framingTip(r);
            tip.classList.toggle("ok", r.count === 4);
          },
        });
        await camera.open();
        shoot.disabled = false;
        panel.scrollIntoView({ behavior: "smooth", block: "center" });
      } catch (e) {
        tip.textContent = `The camera couldn't start (${e.message}). Allow camera access, or use the camera app or upload the photos instead.`;
        camera = null;
      }
    },
  };
}

/** How many corners a photo shows, as a short note: "all four corners ✓" or "3 of 4 corners, missing top right". */
async function cornerNote(file) {
  try {
    const cv = await loadOpenCV();
    const bmp = await createImageBitmap(file);
    const r = cornersIn(cv, bmp, 1400);
    bmp.close();
    return { ok: r.count === 4, text: r.count === 4 ? "all four corners ✓"
      : `${r.count} of 4 corners${r.missing.length ? `, missing ${r.missing.join(", ")}` : ""}` };
  } catch {
    return { ok: false, text: "couldn't check" };
  }
}

/** Every output file of these photos as [{path, blob}]: what the download buttons give, in one folder. */
async function outputFiles(photos, { includePhotos = false } = {}) {
  const rows = photos.flatMap((p) => p.rows);
  const text = (t, type) => new Blob([t], { type });
  const files = [
    { path: "particles.csv", blob: text(particlesCsv(rows), "text/csv") },
    { path: "summary.csv", blob: text(summaryCsv(rows), "text/csv") },
    { path: "concentrations.csv", blob: text(concentrationsCsv(rows), "text/csv") },
    { path: "run.json", blob: text(runJson(photos), "application/json") },
    { path: "NOTE.txt", blob: text(`${NOTE}\n`, "text/plain") },
  ];
  const withOverlays = [];
  for (const p of photos) {
    const overlay = overlayCanvas(p);
    files.push({ path: `overlays/${p.run.picture_label}_overlay.png`, blob: await overlay.convertToBlob({ type: "image/png" }) });
    withOverlays.push({ ...p, overlay: await overlayDataUrl(p) });
    for (const k of p.crops) files.push({ path: k.file, blob: await rgbaCanvas(k).convertToBlob({ type: "image/png" }) });
    if (includePhotos && p.file) files.push({ path: p.name, blob: p.file }); // photo_file names it
  }
  files.push({ path: "summary.html", blob: text(summaryHtml(withOverlays, { appVersion: APP_VERSION }), "text/html") });
  return files;
}

const runJson = (photos) => JSON.stringify(photos.map((p) => ({ photo: p.name, ...p.run, review: p.decisions })), null, 2);

/**
 * The two pages share this script (body data-page):
 *  - "home" (index.html): what MIPPR is for, and the example, measured on demand and shown in the review screen;
 *    nothing is saved, so a session saved on the app page is left alone.
 *  - "app" (app.html): measure your own photos, review, download, and (signed in) save to Google Drive.
 * Google sign-in is optional on both (storage/google.js).
 */
async function main() {
  const $ = (s) => document.querySelector(s);
  const page = document.body.dataset.page || "app";
  const home = page === "home";
  const form = $("#measure-form"), run = $("#run"), example = $("#example"), status = $("#status");
  const state = { photos: [], active: null, screen: null, saving: !home, sessionOpen: false,
    view: "photo", filters: { status: "all", flag: "any", color: "all", shape: "all", photo: "all" }, history: [] };
  const params = new URLSearchParams(location.search);
  setUpFeedback();
  const remember = (id) => {
    const el = $(id);
    if (!el) return;
    try {
      el.value = localStorage.getItem(`mippr${id}`) ?? el.value;
      el.addEventListener("change", () => localStorage.setItem(`mippr${id}`, el.value));
    } catch {
      /* storage blocked: nothing to remember */
    }
  };
  remember("#reviewer");
  remember("#role");

  // ── Google sign-in (optional) ────────────────────────────────────────────
  const account = {
    text: $("#account-text"), signIn: $("#sign-in"), signOut: $("#sign-out"), startIn: $("#sign-in-start"),
    show() {
      const u = google.currentUser();
      if (!google.signInAvailable()) {
        this.text.textContent = "Google sign-in isn't set up on this site yet: you can measure and download.";
        this.signIn.hidden = true;
        if (this.startIn) this.startIn.hidden = true;
      } else if (u) {
        this.text.textContent = `Signed in as ${u.name || u.email}${u.name && u.email ? ` (${u.email})` : ""}.`;
        this.signIn.hidden = true;
        this.signOut.hidden = false;
        if (this.startIn) this.startIn.textContent = "Open the app";
        const reviewer = $("#reviewer");
        if (reviewer && !reviewer.value && u.name) reviewer.value = u.name;
      } else {
        this.text.textContent = "Not signed in: you can measure and download; sign in to save to Google Drive.";
        this.signIn.hidden = false;
        this.signOut.hidden = true;
      }
      drive?.show();
    },
  };
  if (google.signInAvailable()) google.loadGoogle().catch((e) => (account.text.textContent = e.message));
  const doSignIn = async () => {
    try {
      await google.signIn();
      account.show();
      return true;
    } catch (e) {
      account.text.textContent = e.message;
      return false;
    }
  };
  account.signIn.addEventListener("click", doSignIn);
  account.signOut.addEventListener("click", () => {
    google.signOut();
    account.show();
  });
  account.startIn?.addEventListener("click", async () => {
    if (google.currentUser() || (await doSignIn())) location.href = "app.html";
  });

  // ── Save to Google Drive, share with the lab (app page) ──────────────────
  const drive = $("#drive") && {
    save: $("#drive-save"), text: $("#drive-status"), photos: $("#drive-photos"),
    share: $("#share"), consent: $("#share-consent"), shareBtn: $("#share-lab"), shareText: $("#share-status"),
    saved: null,
    show() {
      const u = google.currentUser();
      this.save.textContent = u ? "Save to Google Drive" : "Sign in and save to Google Drive";
      this.save.disabled = !google.signInAvailable();
      if (!google.signInAvailable()) this.text.textContent = "Google sign-in isn't set up on this site yet; use the downloads above.";
      this.share.hidden = !(this.saved && google.labShareAvailable());
    },
  };
  if (drive) {
    $("#lab-email").textContent = google.labEmail();
    drive.save.addEventListener("click", async () => {
      if (!google.currentUser() && !(await doSignIn())) return;
      const u = google.currentUser();
      drive.save.disabled = true;
      drive.saved = null;
      drive.show();
      try {
        drive.text.textContent = "Preparing the files…";
        const files = await outputFiles(state.photos, { includePhotos: drive.photos.checked });
        // The session file, so the review can be reopened later or on another device (without the photos if unticked).
        const forSession = drive.photos.checked ? state.photos : state.photos.map((p) => ({ ...p, file: null }));
        files.push({ path: session.SESSION_FILE, blob: new Blob([await session.toArchive(forSession)], { type: "application/zip" }) });
        const samples = [...new Set(state.photos.map((p) => p.run.sample_id))].join(", ");
        const stamp = new Date().toISOString().slice(0, 16).replace("T", " ").replace(":", "-");
        const res = await google.saveRun(u.token, `${samples} ${stamp}`, files,
          (done, total) => (drive.text.textContent = `Saving to Google Drive: ${done} of ${total} files…`));
        drive.saved = res;
        drive.text.replaceChildren(`Saved ${files.length} files to your Google Drive: `, Object.assign(document.createElement("a"),
          { href: res.link, target: "_blank", rel: "noopener", textContent: `MIPPR / ${samples} ${stamp}` }));
      } catch (e) {
        drive.text.textContent = `Not saved: ${e.message}`;
      } finally {
        drive.save.disabled = false;
        drive.show();
      }
    });
    drive.consent.addEventListener("change", () => (drive.shareBtn.disabled = !drive.consent.checked));
    drive.shareBtn.addEventListener("click", async () => {
      const u = google.currentUser();
      if (!u && !(await doSignIn())) return;
      drive.shareBtn.disabled = true;
      try {
        await google.shareWithLab(google.currentUser().token, drive.saved.id,
          "Photos and labels measured with MIPPR, shared under CC BY 4.0.");
        drive.shareText.textContent = `Shared: ${google.labEmail()} can now open this folder.`;
      } catch (e) {
        drive.shareText.textContent = `Not shared: ${e.message}`;
        drive.shareBtn.disabled = false;
      }
    });
  }
  account.show();

  // ── The phone's side of "Use my phone as the camera" (app.html?phone=CODE): no sign-in ──────────────
  const phoneCode = !home && params.get("phone");
  if (phoneCode) {
    document.body.dataset.mode = "phone";
    $("header h1").textContent = "Phone camera";
    $("header h1").nextElementSibling.textContent = "Your photos go straight to your computer; nothing is saved on the way.";
    $("#account").hidden = true;
    const sec = $("#phone"), sent = $("#ph-sent"), dot = $("#ph-dot"), state = $("#ph-state");
    sec.hidden = false;
    if (!validCode(phoneCode)) {
      state.textContent = "This link isn't complete. Scan the QR code on your computer again.";
      dot.className = "dot off";
      return;
    }
    const link = joinRoom(phoneCode, {
      onPeer: (on) => {
        dot.className = `dot ${on ? "on" : "off"}`;
        state.textContent = on ? "Connected to your computer ✓" : "Your computer isn't connected: keep its page open, with the QR code showing.";
      },
      onState: (st) => {
        if (st === "expired") {
          dot.className = "dot off";
          state.textContent = "This code has expired: on the computer, press Use my phone as the camera again and scan the new code.";
        } else if (st === "reconnecting") state.textContent = "Reconnecting…";
        else if (st === "connected" && !dot.classList.contains("on")) state.textContent = "Connected. Waiting for your computer…";
      },
    });
    const send = async (file) => {
      const item = document.createElement("li");
      item.textContent = `${file.name}: sending…`;
      sent.prepend(item);
      try {
        const note = await link.sendPhoto(file);
        item.className = /all four/.test(note) ? "" : "warn";
        item.textContent = `${file.name}: sent ✓${note ? ` (${note})` : ""}`;
      } catch (e) {
        item.className = "warn";
        item.textContent = `${file.name}: not sent (${e.message})`;
      }
    };
    const cam = liveCamera($("#ph-camera"), $("#ph-tip"), $("#ph-shoot"), send);
    $("#ph-cam-open").addEventListener("click", () => cam.open());
    $("#ph-app").addEventListener("change", async (e) => {
      const files = [...e.target.files];
      e.target.value = "";
      for (const f of files) await send(f);
    });
    return;
  }

  if (!home) setUpTour();

  // ── Saving the session in this browser (app page) ─────────────────────────
  // A failure (private window, storage full or blocked) is shown once and saving stops.
  const saved = $("#saved");
  const savedNote = () => {
    if (!state.saving) return;
    saved.textContent = `Saved in this browser at ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}. ` +
      "Refreshing or closing the page keeps your work; download the results to keep them for good.";
    saved.className = "hint";
  };
  const saveFailed = (e) => {
    state.saving = false;
    saved.textContent = `This session can't be saved in this browser (${e?.message || "storage unavailable"}): ` +
      "download your results before closing the page.";
    saved.className = "warn";
  };
  let editsTimer = null;
  const saveEditsSoon = () => {
    if (!state.saving) return;
    clearTimeout(editsTimer);
    editsTimer = setTimeout(() => session.saveEdits(state.photos).then(savedNote, saveFailed), 300);
  };
  const savePhoto = async (photo) => {
    if (!state.saving) return;
    try {
      // The first photo of a new session replaces whatever was saved before (the offer to resume is withdrawn).
      if (!state.sessionOpen) await session.clear();
      state.sessionOpen = true;
      $("#resume").hidden = true;
      await session.savePhoto(photo);
      savedNote();
    } catch (e) {
      saveFailed(e);
    }
  };

  // ── The photo processor: started at once on the app page, on the first click on the main page ──
  let processorReady = null;
  const getProcessor = () => (processorReady ??= params.get("worker") === "off"
    ? Promise.resolve({ onPage: true, process: async (file, options) => processPhoto(await loadOpenCV(), await readImage(file), file, options) })
    : startProcessor());
  const setBusy = (busy) => {
    if (run) run.disabled = busy;
    if (example) example.disabled = busy;
  };

  // After any change: refresh the charts, and save the session (app page).
  const updateCharts = () => {
    const el = $("#charts");
    if (el) el.innerHTML = chartsHtml(state.photos.flatMap((p) => p.rows));
  };
  const changed = () => {
    updateCharts();
    saveEditsSoon();
  };

  // ── Undo: every decision is recorded with the state before it; Ctrl+Z or the Undo button restores it ──
  const undoBtn = $("#undo");
  const showUndo = () => {
    const last = state.history[state.history.length - 1];
    undoBtn.disabled = !last;
    undoBtn.title = last ? `Undo: ${last.label} (Ctrl+Z)` : "Nothing to undo";
  };
  const record = (parts, label) => {
    state.history.push({ parts, label });
    if (state.history.length > 200) state.history.shift();
    showUndo();
  };
  const undo = () => {
    const entry = state.history.pop();
    if (!entry) return;
    for (const p of entry.parts) {
      p.photo.rows = p.rows;
      p.photo.outlines = p.outlines;
      p.photo.decisions.length = p.decisions;
    }
    showUndo();
    const part = entry.parts.find((p) => p.photo === state.photos[state.active]);
    if (state.view === "photo" && state.screen) {
      if (part) state.screen.selected = part.selected;
      state.screen.render();
    } else showBatch();
    changed();
  };
  undoBtn.addEventListener("click", undo);

  const showPhoto = (i, ref = null) => {
    state.active = i;
    $("#photo-tabs").querySelectorAll("button").forEach((b, k) => b.setAttribute("aria-pressed", String(k === i)));
    const photo = state.photos[i];
    return import("./review/screen.js").then(({ ReviewScreen }) => {
      state.screen = new ReviewScreen($("#review-area"), photo, {
        getReviewer: () => ({ reviewer: $("#reviewer").value.trim(), role: $("#role").value }),
        onChange: changed,
        onRecord: (snap, label) => record([snap], label),
      });
      if (ref) state.screen.selectRef(ref);
    });
  };

  // ── Views: one photo at a time, or every particle of every photo as a table or a gallery ──
  const batchArea = $("#batch-area");
  const bulkConfirm = (particles) => {
    const { reviewer, role } = { reviewer: $("#reviewer").value.trim(), role: $("#role").value };
    if (!reviewer) {
      alert("Enter your name above first: it is saved with each decision.");
      $("#reviewer").focus();
      return;
    }
    const at = new Date().toISOString();
    const byPhoto = new Map();
    for (const p of particles) byPhoto.set(p.photo, [...(byPhoto.get(p.photo) ?? []), p]);
    const parts = [];
    for (const [photo, list] of byPhoto) {
      parts.push({ photo, rows: photo.rows.slice(), outlines: photo.outlines.slice(), decisions: (photo.decisions ??= []).length,
        selected: null });
      const rows = photo.rows.slice();
      for (const p of list) {
        const d = { particleRef: p.row.particle_ref, reviewer, role, at, action: "confirm" };
        rows[p.rowIndex] = apply(rows[p.rowIndex], d, photo.context ?? null);
        photo.decisions.push({ particleRef: d.particleRef, reviewer, role, action: "confirm" });
      }
      photo.rows = rows;
    }
    record(parts, `confirm ${particles.length} particles`);
    changed();
    showBatch();
  };
  const showBatch = () => renderBatch(batchArea, state.photos, {
    mode: state.view, filters: state.filters, onBulkConfirm: bulkConfirm,
    onOpen: (photoIndex, ref) => setView("photo", photoIndex, ref),
  });
  const setView = (view, photoIndex = state.active, ref = null) => {
    state.view = view;
    document.querySelectorAll("[data-view]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === view)));
    const photoView = view === "photo";
    $("#photo-tabs").hidden = !photoView;
    $("#review-area").hidden = !photoView;
    batchArea.hidden = photoView;
    if (photoView) showPhoto(photoIndex ?? 0, ref);
    else {
      state.screen = null;
      showBatch();
    }
  };
  document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => setView(b.dataset.view)));

  const showReview = () => {
    if (!state.photos.length) return;
    const tabs = $("#photo-tabs");
    tabs.replaceChildren(...state.photos.map((p, i) => {
      const b = document.createElement("button");
      b.textContent = `${p.run.picture_label} · ${p.name}`;
      b.addEventListener("click", () => showPhoto(i));
      return b;
    }));
    $("#review").hidden = false;
    $("#export").hidden = false;
    setView("photo", state.photos.length - 1);
    updateCharts();
    drive?.show();
  };

  /** Measure `files` with the sample details in `f` (a FormData or a Map), adding them to the session. */
  const measure = async (files, f) => {
    const metadata = Object.fromEntries(METADATA.map((k) => [k, f.get(k) || ""]));
    if (!metadata.sample_amount) metadata.sample_unit = "";
    const lineMm = f.get("lineMm") ? Number(f.get("lineMm")) : null;
    setBusy(true);
    status.replaceChildren();
    let processor;
    try {
      if (!processorReady) status.append(li("Loading the image tools (about 10 MB, once)…"));
      processor = await getProcessor();
      status.replaceChildren();
    } catch (e) {
      status.replaceChildren(li(`The image tools failed to load: ${e.message}`, "refused"));
      setBusy(false);
      return;
    }
    let photo = Number(f.get("photo") || 1);
    for (const file of files) {
      const item = status.appendChild(li(`${file.name}: measuring…`));
      await nextFrame();
      try {
        const res = await processor.process(file, { sampleId: f.get("sampleId"), photo, metadata, lineMm });
        // The outline tools need the photo's measuring context: kept from an on-page run, else built on demand.
        const entry = { key: `${Date.now()}-${state.photos.length}`, name: file.name, file, lineMm, ...res,
          rows: res.rows.slice(), decisions: [], makeContext: () => contextFor(file, lineMm) };
        state.photos.push(entry);
        await savePhoto(entry);
        const warn = res.problems.map((p) => p.message).join(" ");
        item.textContent = `${file.name}: ${res.rows.length} particles, ${res.rows.filter((r) => r.review_reason).length} flagged for checking` +
          ` (${res.run.background_type.replace("_", " ")})${warn ? `. ${warn}` : ""}`;
        if (warn) {
          item.className = "warn";
          item.append(" ", Object.assign(document.createElement("a"), { href: "help.html#photo-tips", target: "_blank", textContent: "Examples of good and bad photos" }));
        }
        photo += 1;
      } catch (err) {
        item.textContent = `${file.name}: not measured. ${err.message.replaceAll("\n", " ")}`;
        item.className = "refused";
      }
    }
    setBusy(false);
    showReview();
  };

  if (home) {
    // The example: two built-in photos, measured when asked, shown in the review screen; nothing saved.
    example.addEventListener("click", async () => {
      state.photos.length = 0;
      state.history.length = 0;
      showUndo();
      const files = [];
      for (const url of EXAMPLES) {
        const res = await fetch(url);
        if (!res.ok) {
          status.replaceChildren(li(`The example photos could not be loaded (${res.status}).`, "refused"));
          return;
        }
        files.push(new File([await res.blob()], url.split("/").pop(), { type: "image/jpeg" }));
      }
      await measure(files, new Map([["sampleId", "EXAMPLE"], ["photo", "1"]]));
    });
  } else {
    try {
      await getProcessor();
      run.disabled = false;
      run.textContent = "Measure";
    } catch (e) {
      run.textContent = "Image tools failed to load";
      status.append(li(e.message, "refused"));
      return;
    }

    // A saved session from an earlier visit: offer to resume it.
    try {
      const info = await session.peek();
      if (info) {
        const when = new Date(info.savedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
        $("#resume-text").textContent = `You have an unfinished session from ${when}: ${info.photos} photo${info.photos === 1 ? "" : "s"}, ` +
          `${info.particles} particles, ${info.reviewed} reviewed.`;
        $("#resume").hidden = false;
      }
    } catch {
      /* storage blocked: nothing to resume */
    }
    $("#resume-yes").addEventListener("click", async () => {
      const b = $("#resume-yes");
      b.disabled = true;
      b.textContent = "Loading…";
      try {
        const photos = await session.load();
        for (const p of photos) state.photos.push({ ...p, makeContext: () => contextFor(p.file, p.lineMm) });
        state.sessionOpen = true;
        $("#resume").hidden = true;
        savedNote();
        showReview();
      } catch (e) {
        b.textContent = "Resume";
        b.disabled = false;
        $("#resume-text").textContent = `The saved session could not be loaded: ${e.message}`;
      }
    });
    $("#resume-no").addEventListener("click", async () => {
      $("#resume").hidden = true;
      await session.clear().catch(() => {});
    });
    $("#start-over").addEventListener("click", async () => {
      if (!confirm("Clear these results from this browser and start again? Download anything you want to keep first.")) return;
      await session.clear().catch(() => {});
      location.reload();
    });
    // ── Pick up where you left off: a session file, or what was saved or sent to Google Drive ──
    const openStatus = $("#open-status"), driveList = $("#drive-list");
    const addSaved = async (photos, from) => {
      for (const p of photos) {
        const entry = { ...p, key: `${Date.now()}-${state.photos.length}`, makeContext: p.file ? () => contextFor(p.file, p.lineMm) : null };
        state.photos.push(entry);
        await savePhoto(entry);
      }
      openStatus.textContent = `Opened ${photos.length} photo${photos.length === 1 ? "" : "s"} from ${from}.`;
      showReview();
      $("#review").scrollIntoView({ behavior: "smooth" });
    };
    $("#open-file").addEventListener("change", async (e) => {
      const f = e.target.files[0];
      e.target.value = "";
      if (!f) return;
      openStatus.textContent = `Opening ${f.name}…`;
      try {
        await addSaved(await session.fromArchive(await f.arrayBuffer()), f.name);
      } catch (err) {
        openStatus.textContent = `Could not open ${f.name}: ${err.message}`;
      }
    });
    const signedIn = async () => google.currentUser() || ((await doSignIn()) && google.currentUser());
    const when = (iso) => new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
    $("#open-drive").addEventListener("click", async () => {
      if (!google.signInAvailable()) {
        openStatus.textContent = "Google sign-in isn't set up on this site yet.";
        return;
      }
      const u = await signedIn();
      if (!u) return;
      openStatus.textContent = "Looking in your Google Drive…";
      try {
        const { inbox, sessions } = await google.listSaved(u.token);
        driveList.replaceChildren();
        const item = (what, sub, label, onClick, extra = null) => {
          const row = document.createElement("div");
          row.className = "saved-item";
          row.innerHTML = `<div><div class="what"></div><div class="when"></div></div><div class="buttons"></div>`;
          row.querySelector(".what").textContent = what;
          row.querySelector(".when").textContent = sub;
          const b = Object.assign(document.createElement("button"), { textContent: label, className: "primary" });
          b.addEventListener("click", () => onClick(b, row));
          row.querySelector(".buttons").append(b, ...(extra ? [extra(row)] : []));
          return row;
        };
        if (inbox.length) driveList.append(Object.assign(document.createElement("h3"), { textContent: "Photos sent to measure" }));
        for (const batch of inbox) {
          const d = batch.details;
          driveList.append(item(`${d.sampleId || "No sample ID"}: ${batch.files.length} photo${batch.files.length === 1 ? "" : "s"}`,
            `Sent ${when(batch.sentAt)}${d.operator ? ` by ${d.operator}` : ""}`, "Measure these", async (b) => {
              b.disabled = true;
              b.textContent = "Downloading…";
              try {
                const files = [];
                for (const f of batch.files) files.push(new File([await google.downloadFile(u.token, f.id)], f.name, { type: "image/jpeg" }));
                for (const k of ["sampleId", ...METADATA, "lineMm"]) {
                  const el = form.elements[k];
                  if (el?.type === "checkbox") el.checked = d[k] === el.value;
                  else if (el && d[k]) el.value = d[k];
                }
                if (d.photo) form.elements.photo.value = d.photo;
                b.textContent = "Measuring…";
                await measure(files, new Map(Object.entries({ ...d })));
                b.textContent = "Measured";
              } catch (err) {
                b.disabled = false;
                b.textContent = "Measure these";
                openStatus.textContent = err.message;
              }
            }, (row) => {
              const del = Object.assign(document.createElement("button"), { textContent: "Remove from Drive" });
              del.addEventListener("click", async () => {
                if (!confirm("Move these photos from your MIPPR inbox to the Drive bin?")) return;
                await google.trash(u.token, batch.files.map((f) => f.id)).then(() => row.remove(), (err) => (openStatus.textContent = err.message));
              });
              return del;
            }));
        }
        if (sessions.length) driveList.append(Object.assign(document.createElement("h3"), { textContent: "Saved sessions" }));
        for (const sv of sessions) {
          driveList.append(item(sv.folder, `Saved ${when(sv.savedAt)}`, "Open", async (b) => {
            b.disabled = true;
            b.textContent = "Opening…";
            try {
              await addSaved(await session.fromArchive(await (await google.downloadFile(u.token, sv.id)).arrayBuffer()), `Google Drive (${sv.folder})`);
              b.textContent = "Opened";
            } catch (err) {
              b.disabled = false;
              b.textContent = "Open";
              openStatus.textContent = err.message;
            }
          }));
        }
        driveList.hidden = !(inbox.length || sessions.length);
        openStatus.textContent = inbox.length || sessions.length ? "" : "Nothing saved or sent to your MIPPR folder in Google Drive yet.";
      } catch (err) {
        openStatus.textContent = err.message;
      }
    });

    // ── Taking photos in the app: a live view that checks the four corner markers ──
    const filesInput = form.elements.files, shots = $("#shots");
    /** Add photos to the form's photo list (with a note on each saying how many corners it shows). */
    const extra = new WeakMap(); // file -> where it came from ("from your phone")
    // One at a time, in order (each corner check takes a moment), so photos added quickly in a row, or while
    // Measure is pressed, are never lost: Measure waits for `adding`.
    let adding = Promise.resolve();
    const addPhotos = (files) => (adding = adding.then(() => addPhotosNow(files), () => addPhotosNow(files)));
    const prints = new WeakMap(); // file -> promise of its SHA-1 (hex): the same photo, whatever its name
    const fingerprint = (file) => {
      if (!prints.has(file)) {
        prints.set(file, file.arrayBuffer().then((b) => crypto.subtle.digest("SHA-1", b))
          .then((d) => Array.from(new Uint8Array(d), (x) => x.toString(16).padStart(2, "0")).join("")));
      }
      return prints.get(file);
    };
    /** The photo already in this session with the same bytes as `hex`, if any. */
    const measuredAs = async (hex) => {
      for (const p of state.photos) if (p.file && (await fingerprint(p.file)) === hex) return p;
      return null;
    };
    const addPhotosNow = async (files) => {
      shots.querySelector(".need-photo")?.remove();
      for (const f of files) {
        const hex = await fingerprint(f);
        let twin = null;
        for (const g of filesInput.files) if ((await fingerprint(g)) === hex) twin = g;
        if (twin) { // the same photo twice in the list would count its particles twice
          const item = Object.assign(document.createElement("li"), { className: "warn",
            textContent: `${f.name}: the same photo as ${twin.name}, already in the list, so it wasn't added again.` });
          shots.append(item);
          setTimeout(() => item.remove(), 8000);
          continue;
        }
        const before = await measuredAs(hex);
        const note = await cornerNote(f);
        const item = document.createElement("li");
        item.className = note.ok && !before ? "" : "warn";
        item.textContent = `${f.name}${extra.get(f) ? ` (${extra.get(f)})` : ""}: ${note.text}` +
          (before ? ` Already measured in this session as ${before.run.picture_label}: remove it unless you mean to measure it again.` : "");
        const remove = Object.assign(document.createElement("button"), { type: "button", textContent: "Remove", title: `Remove ${f.name}` });
        remove.addEventListener("click", () => {
          const keep = new DataTransfer();
          for (const g of filesInput.files) if (g !== f) keep.items.add(g);
          filesInput.files = keep.files;
          item.remove();
        });
        item.append(remove);
        shots.append(item);
        const dt = new DataTransfer(); // from the list as it is now, so a photo removed meanwhile stays removed
        for (const g of filesInput.files) dt.items.add(g);
        dt.items.add(f);
        filesInput.files = dt.files;
      }
    };
    const cam = liveCamera($("#camera"), $("#cam-tip"), $("#cam-shoot"), (file) => addPhotos([file]));
    const closeCamera = () => cam.close();
    $("#cam-open").addEventListener("click", () => cam.open());
    $("#cam-close").addEventListener("click", closeCamera);
    $("#upload-photos").addEventListener("change", async (e) => {
      const files = [...e.target.files];
      e.target.value = "";
      await addPhotos(files);
    });
    filesInput.addEventListener("change", () => shots.replaceChildren());

    // ── Use my phone as the camera: a QR code; the phone's photos come straight here through the site's relay ──
    const pairBox = $("#pair"), pairStatus = $("#pair-status"), pairDot = $("#pair-phone"), pairText = $("#pair-phone-text");
    let room = null, received = 0;
    const stopPairing = () => {
      room?.close();
      room = null;
      pairBox.hidden = true;
    };
    $("#pair-start").addEventListener("click", () => {
      stopPairing();
      cam.close();
      const code = pairingCode();
      const link = new URL("app.html", location.href);
      link.search = `?phone=${code}`;
      $("#pair-qr").innerHTML = qrSvg(link.href, { label: "QR code to open the phone camera page" });
      Object.assign($("#pair-link"), { href: link.href, textContent: link.href });
      received = 0;
      pairStatus.textContent = "";
      pairDot.className = "dot";
      pairText.textContent = "Waiting for your phone to scan the code…";
      room = openRoom(code, {
        onPeer: (on) => {
          pairDot.className = `dot ${on ? "on" : "off"}`;
          pairText.textContent = on ? "Phone connected: take the photos on the phone." : "The phone disconnected. Open the link again on the phone to continue.";
        },
        onState: (st) => {
          if (st === "expired") pairText.textContent = "This code has expired: press Use my phone as the camera again.";
          else if (st === "reconnecting") pairText.textContent = "Reconnecting…";
        },
        onPhoto: async (file) => {
          extra.set(file, "from your phone");
          await addPhotos([file]);
          received += 1;
          pairStatus.textContent = `${received} photo${received === 1 ? "" : "s"} received from your phone. Take more, or press Measure.`;
          return (await cornerNote(file)).text;
        },
      });
      pairBox.hidden = false;
      pairBox.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    $("#pair-stop").addEventListener("click", stopPairing);

    // Send the chosen (or taken) photos and their details to Google Drive, to measure on another device.
    $("#send-drive").addEventListener("click", async () => {
      const files = [...form.elements.files.files];
      if (!files.length) {
        openStatus.textContent = "";
        status.replaceChildren(li("Choose or take the photos first.", "warn"));
        return;
      }
      if (!google.signInAvailable()) {
        status.replaceChildren(li("Google sign-in isn't set up on this site yet.", "warn"));
        return;
      }
      const u = await signedIn();
      if (!u) return;
      const f = new FormData(form);
      const details = Object.fromEntries(["sampleId", "photo", ...METADATA, "lineMm"].map((k) => [k, f.get(k) || ""]));
      const b = $("#send-drive");
      b.disabled = true;
      try {
        await google.sendToInbox(u.token, files, details, (done, total) => status.replaceChildren(li(`Sending to Google Drive: ${done} of ${total}…`)));
        status.replaceChildren(li(`Sent ${files.length} photo${files.length === 1 ? "" : "s"} to your Google Drive. On your computer, sign in ` +
          "with the same Google account, open the app and press Open from Google Drive."));
        form.elements.files.value = "";
      } catch (err) {
        status.replaceChildren(li(`Not sent: ${err.message}`, "refused"));
      } finally {
        b.disabled = false;
      }
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      closeCamera();
      await adding.catch(() => {});
      if (!form.elements.files.files.length) {
        shots.replaceChildren(Object.assign(document.createElement("li"), { className: "need-photo", textContent: "Add at least one photo first: upload them, take them with the camera, or use your phone." }));
        return;
      }
      const files = [...form.elements.files.files];
      await measure(files, new FormData(form));
      // Measured: the list starts empty for the next sample (the results above say what happened to each photo).
      const left = new DataTransfer();
      for (const g of form.elements.files.files) if (!files.includes(g)) left.items.add(g);
      form.elements.files.files = left.files;
      if (!left.files.length) shots.replaceChildren();
    });
  }

  document.addEventListener("keydown", (e) => {
    const typing = e.target.closest?.("input, select, textarea");
    if (!typing && (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z" && !$("#review").hidden) {
      e.preventDefault();
      undo();
      return;
    }
    if (state.view === "photo" && state.screen?.handleKey(e)) e.preventDefault();
  });

  document.querySelectorAll("[data-download]").forEach((b) => b.addEventListener("click", async () => {
    const rows = state.photos.flatMap((p) => p.rows);
    const name = b.dataset.download;
    if (["crops.zip", "overlays.zip", "summary.html", "mippr-session.zip"].includes(name)) {
      const label = b.textContent;
      b.disabled = true;
      b.textContent = "Preparing…";
      try {
        if (name === "crops.zip") {
          const files = [];
          for (const p of state.photos) for (const k of p.crops) files.push({ name: k.file, data: await canvasBytes(rgbaCanvas(k)) });
          download(name, zip(files), "application/zip");
        } else if (name === "overlays.zip") {
          const files = [];
          for (const p of state.photos) files.push({ name: `${p.run.picture_label}_overlay.png`, data: await canvasBytes(overlayCanvas(p)) });
          download(name, zip(files), "application/zip");
        } else if (name === "mippr-session.zip") {
          download(name, await session.toArchive(state.photos), "application/zip");
        } else {
          const photos = [];
          for (const p of state.photos) photos.push({ ...p, overlay: await overlayDataUrl(p) });
          download(name, summaryHtml(photos, { appVersion: APP_VERSION }), "text/html");
        }
      } finally {
        b.disabled = false;
        b.textContent = label;
      }
      return;
    }
    if (name === "particles.csv") download(name, particlesCsv(rows), "text/csv");
    else if (name === "summary.csv") download(name, summaryCsv(rows), "text/csv");
    else if (name === "concentrations.csv") download(name, concentrationsCsv(rows), "text/csv");
    else if (name === "NOTE.txt") download(name, `${NOTE}\n`, "text/plain");
    else download(name, runJson(state.photos), "application/json");
  }));
}

if (typeof document !== "undefined") main();
