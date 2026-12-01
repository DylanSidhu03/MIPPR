// Optional Google sign-in and saving results to the user's own Google Drive (decided December 1, 2026;
// docs/STORAGE.md). Everything runs in the browser: Google Identity Services gives a short-lived access token,
// and the Drive REST API is called directly with it. No server and no secrets: the client ID is public.
//
// Scope: drive.file, so the app can only see and change files it created itself, never the rest of the
// user's Drive; plus the basic profile, to fill in the reviewer's name.
//
// A save makes  MIPPR/<sample IDs> <date time>/  in the user's Drive with particles.csv, summary.csv,
// run.json, NOTE.txt, summary.html, overlays/, crops/ and (optionally) the original photos, so the CSV's
// photo_file and crop_file columns name files in the same folder. "Share with the lab" adds the lab's
// account as a reader of that folder.
import { GOOGLE_CLIENT_ID, LAB_SHARE_EMAIL } from "../config.js";

export const SCOPES = "https://www.googleapis.com/auth/drive.file openid email profile";
const GIS_URL = "https://accounts.google.com/gsi/client";
const DRIVE = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const FOLDER = "application/vnd.google-apps.folder";
const KEY = "mippr-google"; // sessionStorage: this tab only, gone when it closes
const SIMPLE_MAX = 4 * 1024 * 1024; // larger files go up in a resumable upload (multipart is limited to 5 MB)

export const signInAvailable = () => Boolean(GOOGLE_CLIENT_ID);
export const labShareAvailable = () => Boolean(LAB_SHARE_EMAIL);
export const labEmail = () => LAB_SHARE_EMAIL;

let gis = null;
/** Load Google Identity Services. Call early (on page load): the sign-in popup must open straight from a click. */
export function loadGoogle() {
  if (!signInAvailable()) return Promise.reject(new Error("Google sign-in is not set up on this site yet."));
  gis ??= new Promise((resolve, reject) => {
    if (globalThis.google?.accounts?.oauth2) return resolve(globalThis.google);
    const s = document.createElement("script");
    s.src = GIS_URL;
    s.async = true;
    s.onload = () => (globalThis.google?.accounts?.oauth2 ? resolve(globalThis.google) : reject(new Error("Google sign-in did not load.")));
    s.onerror = () => {
      gis = null;
      reject(new Error("Google sign-in could not be loaded (blocked, or no internet)."));
    };
    document.head.append(s);
  });
  return gis;
}

/** The signed-in user {token, expiresAt, name, email} kept for this tab, or null when absent or expired. */
export function currentUser() {
  try {
    const u = JSON.parse(sessionStorage.getItem(KEY) || "null");
    return u && u.expiresAt > Date.now() + 60_000 ? u : null;
  } catch {
    return null;
  }
}

function remember(u) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(u));
  } catch {
    /* storage blocked: the sign-in lasts for this page only */
  }
  return u;
}

/**
 * Sign in (opens Google's popup). Must be called from a click, after loadGoogle() has finished.
 * Resolves with {token, expiresAt, name, email}.
 */
export function signIn() {
  const google = globalThis.google;
  if (!google?.accounts?.oauth2) return Promise.reject(new Error("Google sign-in is still loading; try again in a moment."));
  return new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: SCOPES,
      callback: async (r) => {
        if (r.error) return reject(new Error(r.error_description || r.error));
        const user = { token: r.access_token, expiresAt: Date.now() + Number(r.expires_in || 3600) * 1000, name: "", email: "" };
        try {
          const me = await api(user.token, "https://www.googleapis.com/oauth2/v3/userinfo");
          Object.assign(user, { name: me.name || "", email: me.email || "" });
        } catch {
          /* the name only fills in the reviewer field */
        }
        resolve(remember(user));
      },
      error_callback: (e) => reject(new Error(e?.type === "popup_closed" ? "Sign-in was cancelled." : e?.message || "Sign-in failed.")),
    });
    client.requestAccessToken();
  });
}

export function signOut() {
  const u = currentUser();
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* nothing kept */
  }
  if (u) globalThis.google?.accounts?.oauth2?.revoke?.(u.token, () => {});
}

async function api(token, url, { method = "GET", body, headers = {} } = {}) {
  const r = await fetch(url, { method, body, headers: { Authorization: `Bearer ${token}`, ...headers } });
  if (!r.ok) {
    const text = await r.text().catch(() => "");
    const why = r.status === 401 ? "your Google sign-in has expired; sign in again" : `${r.status} ${text.slice(0, 160)}`;
    throw new Error(`Google Drive: ${why}`);
  }
  return r.status === 204 ? {} : r.json();
}

const json = (o) => ({ body: JSON.stringify(o), headers: { "Content-Type": "application/json; charset=UTF-8" } });

/** A folder named `name` inside `parent` (or My Drive), made by this app; the existing one when `reuse`. */
export async function folder(token, name, parent = null, { reuse = false } = {}) {
  if (reuse) {
    const q = [`name = '${name.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`, `mimeType = '${FOLDER}'`, "trashed = false",
      ...(parent ? [`'${parent}' in parents`] : [])].join(" and ");
    const found = await api(token, `${DRIVE}/files?q=${encodeURIComponent(q)}&fields=files(id,webViewLink)&spaces=drive`);
    if (found.files?.length) return found.files[0];
  }
  return api(token, `${DRIVE}/files?fields=id,webViewLink`, { method: "POST", ...json({ name, mimeType: FOLDER, ...(parent ? { parents: [parent] } : {}) }) });
}

/** Upload one file (a Blob) into `parent`. */
export async function upload(token, name, blob, parent) {
  const meta = { name, parents: [parent] };
  const type = blob.type || "application/octet-stream";
  if (blob.size <= SIMPLE_MAX) {
    const b = `mippr${Math.random().toString(36).slice(2)}`;
    const body = new Blob([`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`,
      `--${b}\r\nContent-Type: ${type}\r\n\r\n`, blob, `\r\n--${b}--`]);
    return api(token, `${UPLOAD}/files?uploadType=multipart&fields=id`, { method: "POST", body,
      headers: { "Content-Type": `multipart/related; boundary=${b}` } });
  }
  const start = await fetch(`${UPLOAD}/files?uploadType=resumable&fields=id`, { method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": type },
    body: JSON.stringify(meta) });
  const where = start.ok && start.headers.get("Location");
  if (!where) throw new Error(`Google Drive: the upload of ${name} could not start (${start.status}).`);
  return api(token, where, { method: "PUT", body: blob, headers: { "Content-Type": type } });
}

/**
 * Save a run: `files` is [{path: "crops/X.png" | "particles.csv", blob}]. Makes MIPPR/<title>/ (and its
 * subfolders) and uploads every file, a few at a time. onProgress(done, total). Returns {id, link}.
 */
export async function saveRun(token, title, files, onProgress = () => {}) {
  const root = await folder(token, "MIPPR", null, { reuse: true });
  const run = await folder(token, title, root.id);
  const subs = new Map();
  const parentOf = async (path) => {
    const i = path.lastIndexOf("/");
    if (i < 0) return run.id;
    const dir = path.slice(0, i);
    if (!subs.has(dir)) subs.set(dir, folder(token, dir, run.id).then((f) => f.id));
    return subs.get(dir);
  };
  let done = 0;
  const queue = [...files];
  const worker = async () => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      await upload(token, f.path.split("/").pop(), f.blob, await parentOf(f.path));
      onProgress(++done, files.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, files.length) }, worker));
  return { id: run.id, link: run.webViewLink || `https://drive.google.com/drive/folders/${run.id}` };
}

/** Give the lab's Google account read access to a saved run's folder (Google emails them a link). */
export function shareWithLab(token, folderId, message = "") {
  if (!labShareAvailable()) return Promise.reject(new Error("No lab account is set up for sharing."));
  const q = `sendNotificationEmail=true&emailMessage=${encodeURIComponent(message)}&fields=id`;
  return api(token, `${DRIVE}/files/${folderId}/permissions?${q}`, { method: "POST",
    ...json({ type: "user", role: "reader", emailAddress: LAB_SHARE_EMAIL }) });
}
