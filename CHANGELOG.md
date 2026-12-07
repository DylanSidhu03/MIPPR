# Changelog

Versions follow `pipeline/mippr/__init__.py` and `web/src/version.js`. `main` holds the latest release; the development branch holds *Unreleased*.

## Unreleased (developer version)

### Review
- **Undo** (Ctrl+Z or the Undo button) for every review decision: confirm, reject, relabel, tags, split, merge, redraw and bulk confirm.
- **All particles**: one table across every photo of the batch, filtered by status, flag, colour, shape and photo, with **Confirm the unflagged particles shown** in one step.
- **Gallery**: a thumbnail of every particle, cut along its current outline (also for split, merged and redrawn particles); clicking one opens it on its photo.
- **At a glance** charts (size class, colour, shape; rejected particles left out) on the page and in `summary.html`, each with a table view.

### Photos and devices
- **Take photos in the app** with a live check of the sheet's four corner markers ("3 of 4 corners found. Missing: top right"), at the camera's full resolution where the browser allows it. **Upload photos from computer** adds photos already taken (on a phone it also offers the camera app), and every photo added is checked. The site's Permissions-Policy now allows the camera for the site itself.
- **Session file** (`mippr-session.zip`): everything needed to reopen a review later (rows, outlines, decisions, the photos, the flattened grids and crops). Downloadable, and saved with every Save to Google Drive.
- **Use my phone as the camera**: the computer shows a QR code; the phone opens it, takes the photos with the live corner check, and each one arrives on the computer within seconds. No sign-in on either device. The photos pass through a small relay on the site's own Cloudflare Worker (`worker/index.js`, one Durable Object per pairing code, WebSocket hibernation; free plan) and are not stored. The QR code is drawn by the site's own encoder (`web/src/qr.js`), checked against OpenCV's QR reader. (A first version sent the photos through Google Drive, which needed sign-in on the phone; replaced the same day.)
- **Continue on another device**: *Send to my Google Drive for later* uploads photos and their sample details to `MIPPR/Inbox`; *Open from Google Drive* on another device (same Google account) lists those photos to measure, and saved sessions to reopen.

### Help and first use
- **Quick tour** on the app page the first time it's opened: four steps (print a sheet, enter the sample, add the photos, measure and check), each pointing at its part of the page. Skip or Done remembers it in this browser; **Show the tour** brings it back.
- **Good and bad photos** on the help page: eight example photos (good, blurry, too dark, too bright, glare, uneven light, a covered corner marker, too little detail), each with the app's own warning. Photo warnings in the app link to them.
- **Privacy page** (`privacy.html`, linked from every footer and used on Google's sign-in consent screen): what stays in the browser and every case where data leaves it.
- **Maintainer guide** (`docs/MAINTAINING.md`): the accounts the app depends on, routine jobs, releases and handing the project over.

### Reporting
- **Concentrations**: enter the sample amount and unit (L, mL, m³, g, kg, m²) at upload; `summary.csv` adds `particles_per_unit`, and a new **`concentrations.csv`** gives every class's count per unit of sample. Also in `summary.html`, the Drive save and the Python pipeline (`grid` and `batch`, with `sample_amount` / `sample_unit` in the settings file).
- **Procedural blanks**: tick *This is a procedural blank* for a control run; every other sample in the session gets the blanks' mean count taken off, overall and class by class (`*_blank_corrected` columns). Method provisional until confirmed with the lab.
- **Particle notes**: a free-text note on each particle in the review panel (a new `note` review action and `note` column), shown in the All particles table; undo works as for every decision.
- **Duplicate photos**: adding a photo already in the list isn't added twice; adding one already measured in the session says so. The photo list empties after measuring, so the next sample doesn't measure the last one's photos again.
- Fixed: pressing *Measure* while a just-added photo was still being checked for its corners left that photo out; Measure now waits.

### Tools page (`tools.html`)
- **Combine results**: several `particles.csv` or session files into one table, summary, concentrations and charts; a particle in two files is counted once. Reading `particles.csv` back gives exactly the same file when written again (tested).
- **Compare two reviewers**: agreement on kept/rejected, colour, shape and the tar-like tag, with Cohen's kappa, confusion tables and every disagreement (downloadable).
- **Check against the lab's labels**: the app's results against the box-label sheet (`validation/templates/advisor_labels.csv`), box by box: found, missed and extra particles, shape and colour agreement with kappa and confusion tables, and length against hand measurements. The browser version of `validation/sheet_check.py`; results to be published once the labelled sheet photos are measured.
- **Measuring tool** in the review screen (D): drag between two points for the distance in mm.

### Data
- **Data guide** (`data.html`, linked from every page and the results): what every file, `particles.csv` and `summary.csv` column, flag and photo check means, the size check explained with a figure, the allowed values, and which limits are still provisional. Search box, and a download of the guide as a CSV data dictionary. A test (`web/tests/dataguide.test.mjs`) fails if a column, flag or photo check the app writes is missing from it.
- `training/gather_shared.py`: gathers the folders people shared with the lab into one versioned snapshot (newest save of each photo wins; manifest with a sha256), ready for `training/build_dataset.py`.
- `docs/LATER.md`: features offered and not chosen yet, as questions for the advisor.
- `CONTRIBUTING.md` and this changelog.

## 0.1.0 (December 1, 2026, on `main`)

The first public version of the website (https://mippr.dgsidhu.workers.dev) and the Python pipeline.

- **Printable sheets**: white grid, black grid and checkerboard, Letter and A4, each with white, grey and six colour patches, corner markers and a 100 mm line.
- **Calibration**: marker scale and perspective, lens distortion corrected from the grid's crossings, printer scaling corrected from the paper's edges or the measured 100 mm line, white balance on the paper white, photo-quality checks.
- **Segmentation** box by box against each box's own background; flags for several blobs in a box, touching a line, low contrast, the edge.
- **Measurements** following ImageJ (area, perimeter, Feret, MinFeret, Circ., AR, Round, Solidity, ellipse axes) plus sub-pixel shape values, opacity, fiber length, size uncertainty and colour statistics.
- **Classification**: 13 colour classes and rule-based shape classes (fiber, pellet, film; fragment otherwise), with confidences. Provisional until validated on labelled sheet photos.
- **Review screen**: confirm, reject, relabel, tar-like and bundle tags, split, merge, redraw; originals kept; review order by flags.
- **Outputs**: particles.csv, summary.csv, run.json, NOTE.txt, overlays, particle crops and an HTML summary.
- **Website**: a main page with a built-in example, the app page, a help page, background processing, work saved in the browser and offered for resume, optional Google sign-in with Save to Google Drive and Share with the lab, a feedback box, the Moore Institute's colours.
- **Batch tool** for the lab (`python -m mippr.cli batch`): about 3.7 s per photo.
- Licences: MIT for code, CC BY 4.0 for contributed photos and labels.
