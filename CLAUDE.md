# Microplastics Auto Imaging: project context

Moore Institute for Plastic Pollution Research (MIPPR) and USF practicum project.
Living spec (planning page, kept up to date in chat): https://claude.ai/artifact/21V9QiiwUaRm454CdPMypP
Spec version at time of writing: 0.7 (December 2, 2026). Changes since 0.6: storage is Google Drive instead of Supabase; decisions made November 11 to December 2 added to the log; stages marked as built; answered open questions marked.
Live website: https://mippr.dgsidhu.workers.dev (code: https://github.com/DylanSidhu03/MIPPR)
CSV data dictionary: Google Doc "Output CSV: data dictionary and rationale" in the MIPPR Drive folder (defines every output column).

## The problem

Microplastics larger than 500 µm are currently classified by hand: a person looks at each particle and decides its color, morphology, and size, then measures it in ImageJ. This is slow, labor-intensive, and hard to standardize, because results depend on who is doing the picking and how they judge color and shape.

## The goal

Build a free, open-source web app that takes photos of hand-picked particles and returns standardized measurements and classifications (color, morphology), with batch processing. Users are lab researchers and community scientists.

Scope boundary: the app automates measurement and visual classification of particles that have already been hand-picked. It does not decide whether something is plastic. Polymer identification would require spectroscopy (FTIR or Raman) and is out of scope.

## How the images are produced (existing lab workflow)

1. Samples arrive.
2. Sieved and prepped.
3. Density or chemical separation.
4. Size fractionation (>500 µm, and down to ~20 µm; only the >500 µm fraction is in scope).
5. Particles are hand-picked and photographed on a checkerboard / grid background.
6. Measured manually in ImageJ.

## Existing material

- GitHub repo: https://github.com/Moore-Institute-4-Plastic-Pollution-Res/fragment_area
  Early prototype, no README. Files include `template.jpg` (empty checkerboard), `particle.jpg` (checkerboard with particles), `difference.py` producing `diff.jpg`, `checkboard.py`, `checkerboard_particles.ijm`, `image_crop.py`, `image.py`. The approach appears to be background subtraction: photograph the empty template, photograph it with particles, align/crop both, and subtract to isolate particles from the grid.
- ImageJ macro (current semi-automated measurement), from https://forum.image.sc/t/removing-gridlines/114824 :

```
original=getTitle();
run("Duplicate...", "title=dark");
run("8-bit");
run("Duplicate...", "title=light");
setAutoThreshold("Default");
run("Convert to Mask");
run("Analyze Particles...", "size=2-200 add clear");
selectImage("dark");
setAutoThreshold("Default dark");
run("Convert to Mask");
run("Analyze Particles...", "size=2-200 add");
close("dark");
close("light");
selectWindow(original);
roiManager("Show All without labels");
```

  It converts to 8-bit and thresholds twice: once for dark particles on light squares, once ("Default dark") for light particles on dark squares, adding detected particles (size filter 2–200 in the image's units) to the ROI Manager. The gridlines interfering with thresholding are a known pain point.
- Commercial benchmark: Saturna by Ocean Diagnostics (https://oceandiagnostics.com/microplastics-imaging-technology). Closed source, paid, hardware-locked, for particles >400 µm. Uses controlled LED lighting and a QR-code background as the scale reference. Its output metrics are a good target spec: max width, 2D area, convex area, perimeter, convex perimeter, circular equivalent diameter, bounding box width/height, aspect ratio, circularity, solidity, mean HSV and BGR color. This project is meant to be a free alternative that works with ordinary cameras.

## Pipeline (stages and status)

1. **Sample prep**: existing lab process (above).
2. **Imaging protocol**: DECIDED and built; still to be tested on real phone photos. The website generates printable backgrounds (PDF, Letter and A4, print at actual size on matte paper) so everyone photographs on the same surface:
   - Three grid backgrounds with identical square boxes: white boxes with black lines, black boxes with white lines, and a checkerboard. The user picks the one that contrasts best with their particles.
   - One particle per box. Particles never touch each other and shouldn't touch a line. Each box has a printed label (row letter + column number, e.g., B4) that becomes the particle's ID. Box size set from the largest particles (around 10 mm or more; microplastics in scope are 0.5–5 mm), thin lines.
   - Corner fiducial markers (e.g., ArUco) at a known printed size. Used for: pixel-to-mm scale, perspective correction via homography (tilted camera), and encoding which background type was used so the app picks segmentation settings (dark-on-light vs light-on-dark) automatically. Verify the OpenCV.js build includes the ArUco module, or use a custom build / JS marker library.
   - A printed 100 mm line to check printer scaling; if it measures differently, the user enters the true length and the app corrects the scale.
   - The grid sits in the center, clear of the markers, with row/column labels and white and gray patches for white balance in the margin. Every sheet also carries six coloured patches (Nov 30, 2026); they are recorded with each photo as a stamp of that printout under that light, never used to correct colour, because printers print colours differently.
   - The printer should not matter (Nov 18, 2026): printer scaling is also corrected from the paper's four edges when they show in the photo; printer black, grey and colours change no result.
   - Every photo is taken on one of the printed backgrounds (Nov 12, 2026); there is no ruler fallback or other input. The lab's older photos are only used to check the measurement code.
   - Lighting/camera: diffuse even light, no flash, roughly overhead; phone-friendly.
   Output: raw photo + metadata (lab, camera, background, date).
3. **Segmentation**: BUILT (Python and browser); still to be tested on real photos of the printed sheets. Find every particle, produce one mask per particle, and a crop of each particle with background blanked out. Errors here propagate everywhere.
   - Per-cell approach: after perspective correction from the markers, the app knows the exact grid geometry from the printed design, so it masks the lines (with a small margin) and processes each box independently. No watershed / touching-particle splitting needed.
   - Empty boxes are skipped. Flags: more than one blob in a box, particle touching or crossing a line (common for long fibers).
   - particle_id = box label (e.g., B4).
   - Still hard: translucent films (low contrast), particles across a black/white edge on the checkerboard (may need the two-pass threshold approach from the ImageJ macro).
4. **Measurement**: DECIDED and built. Deterministic geometry from masks, not a learned model, for exact reproducibility. ImageJ's Analyze Particles definitions are the main guideline for every size and shape value, with other useful values kept as extra columns (Nov 18, 2026). Size/shape: area, perimeter, max length (Feret), min width, circular equivalent diameter, bounding box, aspect ratio, circularity, solidity, convex area/perimeter. Color values: mean and spread of RGB, HSV, Lab within the mask. Convert pixels to real units using the scale reference. Output: one row per particle.
5. **Classification**: colour and shape rules BUILT (provisional until fitted to labelled sheet photos); image model PLANNED (v3).
   - Color: rule-based binning of Lab values into 13 classes (clear, white, black, grey, blue, green, red, yellow, orange, brown, pink, purple, multicolor), with a second colour and a confidence.
   - Morphology classes (Nov 11, 2026): fragment, rubbery fragment, fiber, film, foam, pellet, other. Fiber, pellet and film by rules from the measurements; fragment, rubbery fragment and foam by an image model (CNN) on per-particle crops, optionally also fed the measurement row. Rubbery fragment is its own class if the model can tell it apart, otherwise fragment with the reviewer marking it (Nov 18). Fibers are on hold until the advisor's fiber photos (Nov 18).
   - Tar-like particles: a reviewer tag, not a class; the app never decides it (Nov 24, 2026).
   - Augmentation: rotations, flips, small shear/perspective warps, mild brightness/white-balance jitter. No hue shifts (color is a label); limit scaling if size affects class.
   - Multiple models with correlations between characteristics (e.g., white foams, clear films). Two designs to compare: (a) a classifier chain where color output, as probabilities, feeds the morphology model, trained on out-of-fold predictions to avoid leakage; (b) one multi-task network with a shared backbone and a separate head per characteristic.
   - Every prediction includes a confidence score and the model version.
6. **Storage**: DECIDED (Dec 1, 2026): **Google Drive instead of Supabase**. Sign-in with Google is optional: anyone can measure and download without an account. Signed in, a user saves results to a MIPPR folder in their own Google Drive (full photos, every particle's crop, overlays, the CSVs, and a session file to reopen the review), and can press "Share with the lab" to give the lab's account read access to that folder, under CC BY 4.0. The lab gathers the shared folders into versioned snapshots for training and for publishing (e.g., Zenodo with a DOI). Trade-off: free and nothing to run, and data stays with the people who made it, but the lab has to gather shared folders itself and cannot query across everyone's data (pros and cons in the repo, docs/STORAGE.md).
7. **Review and retraining**: PROPOSED. Not continuous online learning (risks drift, catastrophic forgetting, and training on unchecked predictions). Instead:
   - Active learning: low-confidence predictions are routed to a human first.
   - Periodic retraining on the full dataset, run manually.
   - A fixed expert-labeled gold test set, never used for training, gates whether a new model replaces the current one.
   - Every model is versioned so past results stay reproducible.
8. **Outputs and web app**: BUILT and live. Annotated images with each particle outlined and numbered; CSV with one row per particle (measurements, color, morphology, confidence, model version); a review screen to confirm, reject, relabel, split, merge or redraw particles before export. The site has a main page explaining what it's for, with a built-in example; an app page; a help page; a feedback box (sent to a Google Form); and the Moore Institute's colours. A phone can be used as the camera for a computer (QR code; photos pass through the user's own Google Drive).

## Decisions log

- Measurements are deterministic geometry; ML only where judgment is needed.
- Periodic, gated retraining instead of continuous online updates.
- Separate predictions per characteristic, using correlations between them.
- The deliverable is a usable web app, released in stages: measurement first, ML later.
- The website generates printable backgrounds with corner markers and a 100 mm scale check.
- Three grid backgrounds (white boxes/black lines, black boxes/white lines, checkerboard) with one particle per box; box labels are particle IDs (Nov 4, 2026). Background type changes segmentation settings only; one shared morphology model with background type as an input, not one model per background.
- Host the website on Cloudflare (Pages) and store data in Supabase, agreed with advisor (Nov 4, 2026). Storage changed to Google Drive on Dec 1, 2026 (below).
- Everything is free to use and free to run (no paid servers or services). Ease of building/maintaining is secondary to zero cost.
- Morphology classes: fragment, rubbery fragment, fiber, film, foam, pellet, other (Nov 11, 2026).
- Every photo is taken on one of the three printed backgrounds; no ruler fallback or manual scale entry beyond the 100 mm line (Nov 12, 2026).
- Answers from the user and advisor (Nov 18, 2026): ImageJ is the main guideline for size, shape, colour and morphology; matte paper; the printer should not matter; MIT licence for code and CC BY 4.0 for contributed photos and labels; the lab's existing spreadsheets and photos may be used and published; split particles become B4-1, B4-2 and the original row stays, marked rejected; OpenCV.js is served with the site; the site stays on the project owner's GitHub and Cloudflare accounts; the deliverable is the full web app in about six months, with the batch tool and documentation also mattering for papers. Validation direction: the lab sets the standard, and applying the rules consistently matters more than always matching the hand measurement.
- Tar-like stays a reviewer tag (Nov 24, 2026).
- One version of each printable sheet, with the colour patches (Nov 30, 2026).
- Storage is Google Drive instead of Supabase, with optional Google sign-in, saving to the user's own Drive and sharing with the lab (project owner, Dec 1, 2026). Feedback from the website goes to a Google Form. The site uses the Moore Institute's logo colours.
- The GitHub `main` branch holds the stable version; new work happens on a development branch (Dec 2, 2026).

## Free technical stack (decided)

| Piece | Choice |
|---|---|
| Hosting | Cloudflare (static site), deployed from the public GitHub repo; live at https://mippr.dgsidhu.workers.dev |
| Data storage | Google Drive: each user's own Drive (photos, crops, CSVs, session files), shared with the lab's account by choice (Dec 1, 2026; replaces Supabase) |
| Reviewer sign-in | Optional Google sign-in in the browser (the app only sees files it created in the user's Drive); the reviewer's name and role (expert or community) are recorded with each decision |
| Image processing | OpenCV.js in the browser |
| Model inference | Model exported to ONNX, run with ONNX Runtime Web in the browser |
| Model training | Python + PyTorch on a lab computer, or free notebooks (Google Colab, Kaggle) |
| Publishing models/data | GitHub releases, Hugging Face Hub, or Zenodo (citable DOI per dataset version) |
| Collecting labels | Users share their saved Drive folders with the lab; the lab gathers them into a versioned snapshot for each retraining |
| Feedback | A Google Form owned by the project, filled in from the website without an account |

Implications: image processing stays client-side in the browser (no processing server). Cloudflare serves the static site; there is no backend of our own. Google sign-in and Google Drive are called directly from the browser; the only setup is a Google Cloud project with a public OAuth client ID, owned by a project or lab account rather than a student's. No server-side scheduled jobs; retraining is manual. Large batches are limited by the user's machine. Contributed data is spread over users' Drives, so the lab must gather what is shared before each retraining and keep the snapshots as backups. Prototyping segmentation and measurement in Python (OpenCV / scikit-image) is fine, but the shipped app must run in the browser, so prefer algorithms that port cleanly to OpenCV.js.

## Release plan

- **v1**: printable backgrounds, upload, segmentation, measurement, outline review/correction, CSV export. Replaces manual ImageJ measuring.
- **v2**: rule-based color categories.
- **v3**: morphology model with confidence scores, trained on labels collected in v1 and v2.
- **v4**: label contributions and gated retraining workflow.

Each release should be usable on its own. Corrections users make in v1/v2 become training data for v3.

## Users

- Lab researchers: batch upload, accurate measurements, CSV export compatible with existing workflows, fast correction.
- Community scientists: clear photo instructions, phone camera support, in-app warnings when a photo is blurry, too dark, or missing the scale reference.

## Open questions

1. How well does the checkerboard work vs the two lined grids, especially for particles across a black/white edge? To be tested.
1a. Best box size and line thickness, tested with the largest particles and long fibers.
1b. ~~Which paper to recommend, and does printer black matter?~~ Answered Nov 18: matte paper; the printer should not matter (to be confirmed with a multi-printer test).
2. Exact list of characteristics to classify. Is "texture" (e.g., smooth vs weathered surface) separate from morphology in the lab's protocol?
3. ~~Defined color categories and morphology classes.~~ Answered Nov 11 (see Classification); the colour thresholds and multicolour rules are set from labelled photos later.
4. ~~Does a labeled set already exist?~~ Partly: the lab's spreadsheets and older photos exist and may be used; the advisor is re-photographing labelled particles on the printed sheets, with a per-box label sheet.
5. Chained models or one multi-task model?
6. How close to hand measurements must results be to count as validated? Direction given Nov 18 (the lab sets the standard; consistent rules matter more than matching hand measurements); the pass mark is set after the first labelled sheet photos.
7. Who maintains the app, reviews contributed labels, and runs retraining after the practicum?
8. Where is training run: a lab GPU machine or free notebooks?
9. Data license and consent terms for contributed photos and labels. Licence decided (CC BY 4.0); consent terms still open.
9b. ~~What is stored?~~ Answered Dec 1: Google Drive, full photos and crops, in each user's own Drive.
9c. ~~Supabase free-tier limits~~ No longer applies (Supabase dropped Dec 1).
10. Should the stack align with the Moore Institute's other open-source tools (e.g., Open Specy) so the lab can maintain it?

## Next steps (as of December 2, 2026)

The first steps (prototype, measurement, browser port, v1 website) are done. Next:

1. When the advisor's labelled photos of the printed sheets arrive: run the box-by-box comparison (validation/sheet_check.py), set the flag thresholds, fit the colour rules and tune the shape rules.
2. Create the project's Google account, Google Cloud project (sign-in) and feedback Google Form, so saving to Drive, sharing, the phone camera and feedback work for real.
3. Collect labels and train the v3 morphology model; build the gold test set.
4. Run a multi-printer test and a pilot with outside users.

## Working in this repository (repo-only section, not in Drive)

Everything above this section is an exact copy of `CLAUDE.md` in the team's Google Drive MIPPR folder (spec v0.7, December 2, 2026; written here and uploaded to Drive at the owner's request).

**Read Drive first.** Drive is always the most up to date source for **conceptual** decisions. If Drive's `CLAUDE.md` has changed, copy it over everything above this section before starting work.

**Technical decisions are made here, after Drive:**
- [docs/TECHNICAL_DECISIONS.md](docs/TECHNICAL_DECISIONS.md) is the log of technical decisions and prototype findings.
- [docs/CLASSIFICATION_SPEC.md](docs/CLASSIFICATION_SPEC.md) and [docs/OUTPUT_CSV.md](docs/OUTPUT_CSV.md) hold the details.
- [docs/PIPELINE.md](docs/PIPELINE.md) is the task plan, kept in sync with GitHub issues #1–#11 and the tracker via `scripts/sync_plan.py`.
- [pipeline/](pipeline/README.md) is the Python reference pipeline. The repo is organized by the 10 project parts; see the table in [README.md](README.md).
- **Working assumption (user, November 12, 2026):** every photo is taken on one of the three printed backgrounds. There is no ruler fallback, manual scale entry or legacy-checkerboard mode in the app; the lab's older photos are used only in `validation/` to check the measurement code.

If Drive conflicts with a technical decision, Drive wins and the technical decision is revisited.
