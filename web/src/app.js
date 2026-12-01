// Part 8: the app. Print a background -> measure photos (in the browser) -> check the results -> download.
// Processing runs on the user's machine; Cloudflare Pages only serves these files.
import { OPENCV_LOCAL_URL, loadOpenCV } from "./opencv.js";
import { photoContext } from "./review/context.js";
import { fileProblem, pixelProblem } from "./limits.js";
import { APP_VERSION, imageIdFor, runGrid } from "./pipeline.js";
import { NOTE, particlesCsv, summaryCsv } from "./export/csv.js";
import { summaryHtml } from "./export/report.js";
import { zip } from "./export/zip.js";
import { drawOverlay } from "./review/screen.js";
import * as session from "./storage/session.js";
import * as google from "./storage/google.js";
import { setUpFeedback } from "./feedback.js";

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

/** Every output file of these photos as [{path, blob}]: what the download buttons give, in one folder. */
async function outputFiles(photos, { includePhotos = false } = {}) {
  const rows = photos.flatMap((p) => p.rows);
  const text = (t, type) => new Blob([t], { type });
  const files = [
    { path: "particles.csv", blob: text(particlesCsv(rows), "text/csv") },
    { path: "summary.csv", blob: text(summaryCsv(rows), "text/csv") },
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
  const state = { photos: [], active: null, screen: null, saving: !home, sessionOpen: false };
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

  const showPhoto = (i) => {
    state.active = i;
    $("#photo-tabs").querySelectorAll("button").forEach((b, k) => b.setAttribute("aria-pressed", String(k === i)));
    const photo = state.photos[i];
    import("./review/screen.js").then(({ ReviewScreen }) => {
      state.screen = new ReviewScreen($("#review-area"), photo, {
        getReviewer: () => ({ reviewer: $("#reviewer").value.trim(), role: $("#role").value }),
        onChange: saveEditsSoon,
      });
    });
  };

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
    showPhoto(state.photos.length - 1);
    drive?.show();
  };

  /** Measure `files` with the sample details in `f` (a FormData or a Map), adding them to the session. */
  const measure = async (files, f) => {
    const metadata = Object.fromEntries(["date", "operator", "lab", "setup", "site"].map((k) => [k, f.get(k) || ""]));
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
        if (warn) item.className = "warn";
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
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      await measure([...form.elements.files.files], new FormData(form));
    });
  }

  document.addEventListener("keydown", (e) => {
    if (state.screen?.handleKey(e)) e.preventDefault();
  });

  document.querySelectorAll("[data-download]").forEach((b) => b.addEventListener("click", async () => {
    const rows = state.photos.flatMap((p) => p.rows);
    const name = b.dataset.download;
    if (name === "crops.zip" || name === "overlays.zip" || name === "summary.html") {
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
    else if (name === "NOTE.txt") download(name, `${NOTE}\n`, "text/plain");
    else download(name, runJson(state.photos), "application/json");
  }));
}

if (typeof document !== "undefined") main();
