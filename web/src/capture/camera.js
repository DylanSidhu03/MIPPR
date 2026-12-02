// Taking the photo in the app, on a phone or a computer with a camera. A live view checks, a few times a second,
// which of the sheet's four corner markers are visible, so the user can frame the whole sheet before shooting.
// The photo itself is taken at the camera's full resolution where the browser allows it (ImageCapture), else
// from the live view at the highest resolution the camera offers. Nothing leaves the device.
import { detectMarkers, layoutFromMarkerIds } from "./sheet.js";

export const CORNERS = ["top left", "top right", "bottom right", "bottom left"]; // the order of Layout.markerIds()

/**
 * Which corner markers are in an image (canvas, bitmap or video frame), checked on a copy at most `maxSide` px:
 * {found: [bool x4], count, background, missing: [corner names]}. count 0 when no MIPPR marker is seen.
 */
export function cornersIn(cv, source, maxSide = 1000) {
  const w = source.videoWidth || source.width, h = source.videoHeight || source.height;
  const s = Math.min(1, maxSide / Math.max(w, h));
  const c = new OffscreenCanvas(Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s)));
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, c.width, c.height);
  const img = cv.matFromImageData(ctx.getImageData(0, 0, c.width, c.height));
  let ids;
  try {
    ids = Object.keys(detectMarkers(cv, img)).map(Number);
  } finally {
    img.delete();
  }
  let layout = null;
  try {
    layout = layoutFromMarkerIds(ids);
  } catch {
    return { found: [false, false, false, false], count: 0, background: null, missing: [...CORNERS] };
  }
  const found = layout.markerIds().map((id) => ids.includes(id));
  return { found, count: found.filter(Boolean).length, background: layout.background.replace("_", " "),
    missing: CORNERS.filter((_, i) => !found[i]) };
}

/** A sentence for the user about what the check found. */
export function framingTip(r) {
  if (!r.count) return "No sheet corners seen yet: point the camera at a printed MIPPR sheet, from above.";
  if (r.count === 4) return `All four corners found (${r.background}). Hold steady and take the photo.`;
  return `${r.count} of 4 corners found. Missing: ${r.missing.join(", ")}. Move back or turn the camera so the whole sheet fits.`;
}

const stamp = () => new Date().toISOString().slice(0, 19).replace("T", "-").replaceAll(":", "");

export class Camera {
  /** video: a <video> element; onCheck(result) is called after every live check. */
  constructor(cv, video, { onCheck = () => {}, every = 600 } = {}) {
    Object.assign(this, { cv, video, onCheck, every, stream: null, timer: null, busy: false });
  }

  static available() {
    return Boolean(globalThis.navigator?.mediaDevices?.getUserMedia);
  }

  async open() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: false,
      video: { facingMode: { ideal: "environment" }, width: { ideal: 4096 }, height: { ideal: 3072 } } });
    this.video.srcObject = this.stream;
    await this.video.play();
    const tick = () => {
      if (!this.stream) return;
      if (!this.busy && this.video.videoWidth) {
        this.busy = true;
        try {
          this.onCheck(cornersIn(this.cv, this.video, 800));
        } catch {
          /* a frame that couldn't be read: try the next one */
        } finally {
          this.busy = false;
        }
      }
      this.timer = setTimeout(tick, this.every);
    };
    tick();
  }

  /** Take a photo: a JPEG File at the best resolution available. */
  async take() {
    const track = this.stream?.getVideoTracks()[0];
    if (!track) throw new Error("The camera is not open.");
    let blob = null;
    if (globalThis.ImageCapture) {
      try {
        blob = await new ImageCapture(track).takePhoto();
      } catch {
        blob = null; // not supported for this camera: use the live view
      }
    }
    if (!blob) {
      const c = new OffscreenCanvas(this.video.videoWidth, this.video.videoHeight);
      c.getContext("2d").drawImage(this.video, 0, 0);
      blob = await c.convertToBlob({ type: "image/jpeg", quality: 0.95 });
    }
    return new File([blob], `photo-${stamp()}.jpg`, { type: blob.type || "image/jpeg" });
  }

  close() {
    clearTimeout(this.timer);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
  }
}
