# Output CSV: data dictionary

This document defines what the app exports. For each column it gives what the column holds, how it is produced, who creates or changes it, and which release first fills it. Code builds toward this file, and readers of exported files can use it as a reference. The website's plain-language version is the **data guide** (`web/data.html`); a test keeps it listing every column, flag and photo check.

It merges the team's *Output CSV: data dictionary and rationale* (Draft 1, October 28, 2026) with the classification spec decisions ([CLASSIFICATION_SPEC.md](CLASSIFICATION_SPEC.md)). The two were reconciled on November 2, 2026, and updated for the Drive spec v0.6 grid backgrounds on November 4, 2026. The Drive doc holds the conceptual definitions; this file holds the technical details. The prototype in [pipeline/](../pipeline/README.md) writes exactly these columns.

The app describes particles that have already been hand-picked. It does not decide whether a particle is plastic or identify its polymer, which would need FTIR or Raman. Every export includes `NOTE.txt` saying so.

## 1. What is measured and what is classified

| Variable | Measured or classified | Confidence score? |
|---|---|---|
| Size | Measured: geometry from the outline, converted to mm with the scale | No. It is exact for a given outline. |
| Shape | Measured: ratios from the same outline | No |
| Color values | Measured: average color inside the outline, after white balance | No |
| Opacity | Measured: how much of the known background shows through the particle | No |
| Color label | Classified by fixed rules (v2) | Yes |
| Morphology label | Classified by rules for fiber, pellet and film (v2), and by a model for the rest (v3) | Yes |

## 2. Files in an export

| File | Contents |
|---|---|
| `particles.csv` | One row per detected particle. This is the main output and the source of everything else. |
| `summary.csv` | One row per sample, calculated only from `particles.csv`. This is what researchers usually report. |
| `overlay.png` | The corrected photo with each particle outlined and labelled with its `particle_id` (the browser app: `overlays.zip`, one per photo, outlines coloured by review status) |
| `crops/` | One PNG per particle, `<particle_ref>.png`: a square cut from the white-balanced grid at full resolution, padded 15%, background transparent (alpha 0 outside the outline). The browser app downloads them as `crops.zip`. |
| `summary.html` | Browser app: a one-file report per run (counts by shape, colour and size, flags, review progress, each photo's overlay) |
| `run.json` | Settings, scale and versions for the run; `printer_scale` (the paper's edges, the paper they fit and the printer's scale, when all four edges are in the photo); `color_patches` and, on those sheets, `white_balance.color_patches_after_bgr`; and `quality`: the photo check's problems (code, message, value, limit) and the values it measured (edge width, white level, clipped share, glare, light ratio, grey spread) |
| `NOTE.txt` | "Visual classification only. Whether a particle is plastic, and its polymer type, were not tested." |

## 3. Column types and who may change them

| Type | Meaning | Can a user edit it? |
|---|---|---|
| Recorded | Entered by the user, or assigned by the app as bookkeeping | Only the sample details |
| Measured | Calculated from the outline and scale | No. Fix the outline instead, and the app re-measures. |
| Derived | Calculated from other columns | No |
| Classified | A category chosen by rules or a model, with a confidence | Yes, through review. The original prediction is kept in `*_original`. |
| Review | Records what a person did | Set automatically when someone reviews |

Reviewers correct labels and outlines. They never type size or shape numbers, so every measurement stays traceable to an outline.

## 4. Per-particle columns (`particles.csv`)

Columns appear in this order. Empty means "not available in this release" or "not set". True/false columns are written as `True` / `False`.

### 4.1 Identifiers and sample details

| Column | Type | How it is produced | From |
|---|---|---|---|
| `sample_id` | Recorded | Typed at upload | v1 |
| `picture_label` | Recorded | Readable label for the photo: sample ID plus photo number, e.g. `S042-P01`, `S042-P02`. Shown on the overlay. | v1 |
| `image_id` | Recorded | File name plus a short hash of the file, e.g. `particle-3f9c21ab`. This is the unique technical key; image-level settings (scale, background) apply to all its particles. | v1 |
| `photo_file` | Recorded | The photo's file name, so each row points to its full photo | v1 |
| `particle_id` | Recorded | The printed box label, e.g. `B4` (row letter + column number), unique within the photo. If a box holds more than one blob, they become `B4-1`, `B4-2`, ... (top to bottom, then left to right), and each gets `flag_multi_blob`. | v1 |
| `particle_ref` | Recorded | `picture_label` + `particle_id`, e.g. `S042-P01-B4`: unique across the whole sample | v1 |
| `crop_file` | Recorded | The particle's crop, relative to the output folder: `crops/S042-P01-B4.png` (batch runs: `photos/<photo>/crops/...`). Not changed when an outline is redrawn. | v1 |
| `date`, `operator`, `lab`, `setup`, `site` | Recorded | Entered by the user once per upload and repeated on every row, so files from different labs and setups can be combined | v1 |
| `sample_type` | Recorded | `blank` for a procedural blank (ticked at upload, or `sample_type` in the batch settings file); empty otherwise. Blanks are subtracted in the summary (section 5b). | v1 (Dec 7, 2026) |
| `sample_amount`, `sample_unit` | Recorded | How much sample the particles came from, e.g. `20` and `L` (the app offers L, mL, m³, g, kg, m²). Only a plain positive number counts as an amount. | v1 (Dec 7, 2026) |

### 4.2 Location

| Column | Type | How it is produced | From |
|---|---|---|---|
| `centroid_x_px`, `centroid_y_px` | Measured | Center of the outline, in pixels of the corrected image. Places the number on the overlay. | v1 |
| `bbox_x_px`, `bbox_y_px`, `bbox_w_px`, `bbox_h_px` | Measured | Smallest upright box around the outline, in pixels. Used to cut the crop the morphology model sees. | v1 |
| `centroid_x_mm`, `centroid_y_mm` | Measured | The center in mm from the top-left of the board | v1 |

### 4.3 Size (mm)

| Column | Type | How it is produced | From |
|---|---|---|---|
| `length_mm` | Measured | Longest distance across the outline (max Feret) × scale. **The main size.** | v1 |
| `width_mm` | Measured | Narrowest distance across the outline (min Feret) × scale. Key for fibers and for the sieve check. Empty, with `flag_width_unresolved`, when the width is under about 2 pixels (most fibers are ~24 µm wide). | v1 |
| `area_mm2` | Measured | Pixels inside the outline × scale² | v1 |
| `perimeter_mm` | Measured | Perimeter as ImageJ computes it for traced particles × scale (ImageJ's `Perim.`) | v1 |
| `ced_mm` | Derived | Diameter of a circle with the same area | v1 |
| `fiber_length_mm` | Measured | Length along the fiber's centre line (skeleton) × scale, so curved fibers are not under-measured. Filled for particles classed as fiber; empty otherwise. | v2 |
| `size_length_source` | Derived | Which length `size_class` and summaries use: `fiber_length` for fibers, `max_feret` for everything else | v2 |
| `size_class` | Derived | `length_mm` (`fiber_length_mm` for fibers) sorted into bins: `<0.5`, `0.5-1`, `1-2`, `2-5`, `>5`. Each bin includes its lower bound. `>5` marks particles above the usual 5 mm microplastic limit. | v1 |
| `length_mm_outer`, `length_mm_inner`, `width_mm_outer`, `width_mm_inner` | Measured | Length and width (max and min Feret) with the particle's edge drawn at 40% (outer) and 60% (inner) of its contrast, instead of 50%. Always outer ≥ `length_mm` ≥ inner. Widths are empty with `flag_width_unresolved`. | v1 |
| `size_uncertainty` | Derived | (`length_mm_outer` − `length_mm_inner`) ÷ `length_mm`: how much the size depends on where the edge is drawn. Near 0 for a sharp particle; large for a faint, clear, blurred or very small one. It is a warning sign, not an error bar: the testing phase measures how often particles above a given value are really wrong (section 9). | v1 |
| `convex_area_mm2`, `convex_perimeter_mm` | Measured | Area and perimeter of the convex outline. Saturna reports both; solidity uses the convex area. | v1 |

**ImageJ is the main guideline for every measurement** (decided November 18, 2026): the main columns are computed as ImageJ's Analyze Particles computes them, so results compare with the lab's workflow, and other useful methods are kept alongside (4.5). Length and width are ImageJ's Feret and MinFeret, measured over the outer edges of the boundary pixels. Every size column depends on `mm_per_px`. If the scale is wrong, all of them are wrong by the same factor, which is why the printed 100 mm check line exists.

### 4.4 Shape (no units)

| Column | Type | How it is produced | From |
|---|---|---|---|
| `aspect_ratio` | Derived | ImageJ's `AR`: major ÷ minor axis of the fitted ellipse | v1 |
| `circularity` | Derived | ImageJ's `Circ.`: 4π × area ÷ `perimeter_mm`² (1.0 = circle) | v1 |
| `solidity` | Derived | ImageJ's `Solidity`: area ÷ convex area. Low values suggest irregular fragments or two merged particles. | v1 |
| `roundness` | Derived | ImageJ's `Round`: 4 × area ÷ (π × major axis²) | v1 |
| `major_mm`, `minor_mm` | Measured | ImageJ's `Major` and `Minor`: axes of the ellipse with the particle's area and second moments | v1 |

On the lab's fragment_area sample (24 particles) these match ImageJ's own results: median AR −0.1%, Round +0.2%, Circ. +3.0%, Solidity +1.0% (`validation/results/fragment_area_sample/compare_imagej.txt`).

### 4.5 Other methods, kept alongside ImageJ's

| Column | Type | How it is produced | From |
|---|---|---|---|
| `feret_ratio` | Derived | `length_mm` ÷ `width_mm` (Feret length:width). The rules use it: 3 or more counts as a fiber in the spec. | v1 |
| `perimeter_subpixel_mm` | Measured | Length of the sub-pixel outline × scale: the most accurate and least rotation-dependent method in `validation/perimeter_study.py` | v1 |
| `circularity_subpixel` | Derived | Circularity from that perimeter; on real particles about 0.08–0.10 higher than ImageJ's | v1 |
| `solidity_subpixel` | Derived | Area ÷ convex area of the sub-pixel outline. About 1.0 for a round particle at any size, where ImageJ's solidity is 0.87–0.94 for round particles under about 2 mm at 10 px/mm (pixel corners pad its hull). The pellet rule uses it. | v1 |

### 4.6 Color

| Column | Type | How it is produced | From |
|---|---|---|---|
| `color_L`, `color_a`, `color_b` | Measured | Mean CIE Lab inside the outline, with one edge pixel removed, after white balance | v1 |
| `color_L_sd`, `color_a_sd`, `color_b_sd` | Measured | Spread of the same values; high spread suggests a multicolor particle | v1 |
| `color_hex` | Derived | Mean color as a hex code, for a quick look in a spreadsheet | v1 |
| `color_R`, `color_G`, `color_B` | Measured | Mean red, green and blue (0–255) inside the outline, after white balance | v1 |
| `color_H`, `color_S`, `color_V` | Measured | Mean hue (0–360°, averaged on the circle), saturation and value (0–255) | v1 |
| `opacity` | Measured | 0 (fully see-through) to 1 (opaque): how much of the box's known background contrast is blocked inside the outline. Separates clear from white and helps find films. | v1 |
| `color_secondary` | Measured | The second most common colour class inside the outline, if any, so multicolour detail is kept even when the main label is a single colour | v2 |
| `color_secondary_fraction` | Measured | Share of the particle's area in `color_secondary` (0–1). At 0.20 or more the label is `multicolor`. | v2 |
| `color_label` | Classified | One of the 13 spec classes (clear, white, black, grey, blue, green, red, yellow, orange, brown, pink, purple, multicolor), assigned by rules; correctable | v2 |
| `color_confidence` | Classified | How clearly the color falls inside one class rather than near a boundary (0–1). Rules always pick the nearest class; borderline particles get a low value and go to review. A reviewer may set `unknown`. | v2 |

### 4.7 Morphology

| Column | Type | How it is produced | From |
|---|---|---|---|
| `morphology_label` | Classified | fragment, rubbery_fragment, fiber, film, foam, pellet or other; correctable. Fiber, pellet and film by rules from v2; the rest by the image model from v3 (on the crop plus the shape columns). | v2 / v3 |
| `morphology_source` | Classified | `rule` or `model`: what produced the label | v2 |
| `morphology_confidence` | Classified | Model probability for its top choice, or how clearly a rule's thresholds are passed (0–1) | v2 / v3 |
| `morphology_runner_up` | Classified | Second choice; helps on borderline cases such as film vs. fragment | v3 |
| `morphology_runner_up_confidence` | Classified | Probability of the second choice. A small gap to the top choice means a genuinely uncertain particle. | v3 |

### 4.8 Quality flags (True / False)

| Column | Rule | From |
|---|---|---|
| `contrast` (value) | The particle's contrast against its own box (0–255; the median difference inside it), behind `flag_low_contrast`. Empty without a difference map. | v1 |
| `flag_edge` | The outline is within 3 px of the grid's outer edge or the photo's. The particle may be cut off. It is kept, not dropped, so the reviewer decides. | v1 |
| `flag_merged` | Solidity < 0.75 (provisional). Particles sit one per box, so touching particles are rare; `flag_multi_blob` covers two blobs in a box. | v1 |
| `flag_low_confidence` | Color or morphology confidence below the threshold. The **threshold is still to be decided** from v2/v3 data; empty until then. | v2 / v3 |
| `flag_scale` | Markers not all found, or the scale was corrected (from the paper's edges or the 100 mm line) | v1 |
| `flag_near_cutoff` | `length_mm` between 0.45 and 0.55 (±10% of the sieve size) | v1 |
| `flag_min_width` | `width_mm` < 0.5, so the particle may have passed the 500 µm sieve | v1 |
| `flag_low_contrast` | The particle barely differs from the background (contrast < 100 on a 0–255 scale, provisional), so the outline may be incomplete | v1 |
| `flag_line` | The outline reaches a printed line (the line plus a 0.25 mm margin), a box edge on the checkerboard, or the printed label in a box's corner. Common for long fibers that cross into a neighbouring box; they are kept in one piece. | v1 |
| `flag_multi_blob` | More than one blob in the same box (Drive v0.6: one particle per box). Each blob gets its own row. | v1 |
| `flag_width_unresolved` | Width under about 2 pixels, too thin to measure from the photo; `width_mm` is empty | v1 |
| `flag_size_uncertain` | `size_uncertainty` > 0.10 (provisional). The threshold is set in testing: the labelled particles show above which value sizes turn out wrong. In use, flagged particles go first in the review list. Empty when the check couldn't run. | v1 |
| `flag_bundle` | A fiber bundle (the lab's "Line Bundle" / "fiber bundle"), labelled fiber; set by a reviewer, later by the model | v2 / v3 |
| `review_reason` | Every flag that is True, without the `flag_` prefix, separated by semicolons, e.g. `edge;min_width` | v1 |

### 4.9 Review

| Column | Type | How it is produced | From |
|---|---|---|---|
| `review_status` | Review | `auto` (not reviewed), `confirmed`, `corrected` or `rejected`. Rejected rows stay in `particles.csv`, where they serve as negative examples for training, but are left out of `summary.csv`. | v1 |
| `color_label_original`, `morphology_label_original` | Review | The prediction before a correction; empty if unchanged. The label columns hold the corrected value. | v2 / v3 |
| `outline_edited` | Review | True if the reviewer redrew, split or merged the outline. Measurements then come from the edited outline. | v1 |
| `derived_from` | Review | On a row made by a split or merge, the `particle_ref`(s) it replaces, separated by semicolons. Split pieces of B4 are numbered B4-1, B4-2 (the next free numbers in the box); a merge takes the box label (B4) if free, else the next free number. The rows replaced stay in the file, marked rejected. | v1 |
| `tar_like` | Review | Optional tag a reviewer ticks for tar-like particles (the lab notes ~900). The app does not detect tar. | v1 |
| `note` | Review | A reviewer's free-text note on the particle (review action `note`, up to 500 characters), kept on one line: runs of spaces, tabs and line breaks become one space. Split and merged pieces keep the note of the particle they came from. | v1 (Dec 7, 2026) |
| `reviewed_by`, `reviewer_role`, `reviewed_at` | Review | Who reviewed, `expert` or `community`, and when. Expert-confirmed rows can be weighted more in training and used for the gold test set. | v1 |

### 4.10 Lab results

| Column | Type | How it is produced | From |
|---|---|---|---|
| `polymer_confirmed`, `polymer_method` | Recorded | Left empty by the app. The lab fills them in from FTIR/Raman. | v1 |

### 4.11 Provenance

| Column | Type | How it is produced | From |
|---|---|---|---|
| `background_type` | Recorded | `white_grid`, `black_grid` or `checkerboard`, read from the corner marker IDs. Every photo is on one of these three sheets; a photo without the markers is refused. | v1 |
| `mm_per_px` | Recorded | Scale of the corrected image | v1 |
| `scale_source` | Recorded | `markers`; `paper_edges` when the printer scaled the sheet by more than 1% and the scale was corrected from the paper's four edges (Letter and A4 are standard sizes whatever the printer); or `user_corrected` when the printed 100 mm line measured differently and its true length was entered (this wins over the paper edges) | v1 |
| `app_version`, `color_rules_version`, `model_version` | Recorded | Versions of the code, color rules and model used. The last two are empty until v2/v3. | v1 |
| `processed_at` | Recorded | Date and time of processing (UTC, ISO 8601) | v1 |

## 5. Per-sample summary (`summary.csv`)

All counts leave out rejected particles.

| Column | How it is calculated |
|---|---|
| `sample_id` | From the particle rows |
| `n_images`, `n_particles` | Number of photos, and particles not rejected |
| `sample_type`, `sample_amount`, `sample_unit` | `sample` or `blank`, and the amount and unit: the first set on the sample's rows (the unit only with a valid amount) |
| `particles_per_unit` | `n_particles` ÷ `sample_amount` |
| `blank_mean_particles`, `n_particles_blank_corrected`, `particles_per_unit_blank_corrected` | When the rows include procedural blanks: the mean `n_particles` of the blanks, this sample's `n_particles` minus that mean (never below 0), and that ÷ `sample_amount`. Empty on blanks and when there are no blanks. |
| `count_fragment`, `count_rubbery_fragment`, `count_fiber`, `count_film`, `count_foam`, `count_pellet`, `count_other` | Counts by `morphology_label` (corrected labels where they exist); empty until labels exist |
| `count_color_<class>` (13 columns) | Counts by `color_label`; empty until labels exist |
| `count_size_<bin>` (5 columns) | Counts by `size_class` |
| `length_mm_median`, `length_mm_min`, `length_mm_max` | Size distribution |
| `n_reviewed`, `n_corrected`, `pct_human_confirmed` | Rows not `auto`, rows `corrected`, and the percentage of kept rows that are `confirmed` or `corrected` |
| `n_flag_<flag>` (one per flag) | Number of kept particles with each flag. `n_flag_low_confidence` is empty until it exists. |
| `app_version`, `color_rules_version`, `model_version` | Versions used for the sample (several are separated by semicolons) |

## 5b. Concentrations and blanks (`concentrations.csv`)

One row per sample and class: `all`/`all` (every kept particle), then `morphology`, `color` (only once those labels exist) and `size` with each class. Columns: `sample_id`, `sample_type`, `category`, `class`, `count` (rejected left out), `sample_amount`, `sample_unit`, `per_unit` (count ÷ amount), `blank_mean` (the blanks' mean count of that class), `count_blank_corrected` (count − blank mean, never below 0) and `per_unit_blank_corrected`. The blank columns are empty on the blanks themselves and when the rows hold no blank.

Method (provisional, December 7, 2026): subtract the mean blank count, class by class. Other labs use a limit of detection (e.g. blank mean + 3 SD); the lab's method is still to be confirmed with the advisor, and should be reported with the numbers. Python `build_concentrations` and the browser's `buildConcentrations` give identical files (web/tests/export.test.mjs).

## 6. How the columns depend on one another

- **Scale** (`mm_per_px`) → every size column → `aspect_ratio`, `circularity`, `ced_mm`, `size_class`.
- **Outline** → location, size, shape and color values. Editing an outline triggers re-measurement.
- **Shape columns** → inputs to the morphology model. **Color values** → color label. If the models are chained, color label probabilities also feed morphology.
- **Confidences** → `flag_low_confidence` → which rows get reviewed.
- **Review** → corrected and original labels → training data and accuracy tracking for the next model version.
- **Versions** → every label can be traced to the exact rules and model that produced it.

## 7. What each release fills in

| Release | Columns available |
|---|---|
| v1 | Identifiers, sample details, location, size, shape (ImageJ's), the other methods, color values, quality flags (except low confidence), outline review, provenance |
| v2 | Adds `color_label`, `color_confidence`, `color_label_original`, `color_rules_version`, and the rule-based morphology (`morphology_label` for fiber, pellet and film, `morphology_source = rule`, `morphology_confidence`) |
| v3 | Adds the model's morphology (the remaining classes, `morphology_runner_up` and its confidence), `morphology_label_original`, `model_version`, and `flag_low_confidence` |
| v4 | Review columns feed the shared dataset for retraining |

Column names stay the same across releases. Columns not yet available are left empty, so files from different versions can be combined.

## 8. Decisions made when merging (November 2, 2026)

- **Units:** mm and mm², replacing the earlier µm. Flags still use the 500 µm sieve size (0.5 mm).
- **Names:** the draft's plain names (`length_mm`, `width_mm`, ...). This file defines each one.
- **Kept from the spec:**
  - wells
  - sample details on every row
  - convex area and perimeter
  - ImageJ-compatible columns
  - Lab spread
  - flags for near-cutoff, min width and low contrast
  - `polymer_*` columns and `NOTE.txt`
- **Dropped from the spec:**
  - Feret angle, minimum-area rectangle and bounding box in mm
  - RGB/HSV means and SDs
  - `area_px`
  - `touches_gridline`
- **Adopted from the draft:**
  - `image_id`
  - pixel location columns
  - True/False flags, including `flag_scale`
  - runner-up morphology
  - the review columns
  - provenance columns
  - size classes
  - the per-sample summary
  - keeping edge particles (flagged instead of dropped)
- **Rejected particles** stay in `particles.csv` with status `rejected`.
- **November 4, 2026 (Drive v0.6 grids):**
  - `particle_id` is the box label
  - `picture_label` and `particle_ref` added
  - `well` removed, since the box label replaces it
  - `flag_line` and `flag_multi_blob` added, with one row per blob
  - `background_type` values are `white_grid`, `black_grid` and `checkerboard`
  - on grids, the merged flag uses solidity only
- **November 12, 2026:** photos are always on one of the three printed sheets. The lab's old checkerboard is no longer an app input (it is kept in `validation/legacy/` to compare with the lab's ImageJ results), so `scale_source = checkerboard` and the area rule for `flag_merged` are gone.
- **November 18, 2026:** ImageJ is the main guideline for every measurement. `perimeter_mm`, `circularity` and `aspect_ratio` are now ImageJ's (Perim., Circ., AR from the fitted ellipse); `roundness`, `major_mm`, `minor_mm` were added. The other methods are kept as `feret_ratio` (used by the rules), `perimeter_subpixel_mm` and `circularity_subpixel`, replacing `perimeter_imagej_mm` and `circularity_imagej`. Mean RGB and HSV were added back as `color_R` … `color_V`.
- **November 18, 2026:** `scale_source = paper_edges`: when all four paper edges are in the photo, the app measures how the printer scaled the sheet and corrects the scale if it is off by more than 1% (a `printer_scaled` photo problem says so).
- **November 18, 2026:** `photo_file` and `crop_file` (the full photo and each particle's crop, as the user asked), `solidity_subpixel` (used by the pellet rule), and the crops, overlay and HTML summary downloads.
- **November 18, 2026:** `derived_from`, for split and merge.
- **November 18, 2026:** `contrast`, so every tunable flag can be recomputed from the CSV (validation/flag_thresholds.py).
- **November 12, 2026 (size check):** `length_mm_outer`, `length_mm_inner`, `width_mm_outer`, `width_mm_inner`, `size_uncertainty` and `flag_size_uncertain` added, so a size that depends strongly on where the edge is drawn is flagged for review.
- **No "likely plastic" column:** it stays out of scope, unless the lab asks for it.

## 8b. Decisions on November 11, 2026 (standard backgrounds and the lab's records)

- **Morphology:** rules from v2 for fiber (Feret length:width, `feret_ratio`, ≥ 3), pellet (round and solid) and film (low opacity); the v3 model for the rest, allowed to overrule a rule when confident. `morphology_source` records which.
- **Classes:** fragment, rubbery_fragment, fiber, film, foam, pellet, other. The lab's labels map onto them ([LAB_DATA.md](LAB_DATA.md)).
- **New columns:**
  - `opacity`, measured against the known background
  - `fiber_length_mm` (along the fiber) and `size_length_source`; size classes use the fiber length for fibers
  - `color_secondary` and `color_secondary_fraction`, so multicolour detail is kept
  - `flag_width_unresolved` for fibers too thin to measure, and `flag_bundle` for fiber bundles
  - the reviewer tag `tar_like`
- **Colour:** always the nearest class with a confidence; no automatic "unknown".
- **Validation:** compare with the lab's hand measurements by matching their plate photos to spreadsheet rows. (Superseded November 12: validation uses the lab's labelled particles photographed on the sheets, compared box by box; see PIPELINE.md part 7.)

## 9. Still to be decided

- The confidence threshold for `flag_low_confidence` (from v2/v3 validation data).
- The provisional thresholds: merged solidity 0.75, low contrast 100, size uncertainty 0.10. Each is set the same way: run the app on labelled particles photographed on the sheets, see which values go with wrong sizes or labels, and pick the threshold from that (docs/PIPELINE.md, part 7). Fibers may need their own size-uncertainty threshold, since their thin ends fade.
- The rule thresholds for fiber, pellet and film, and how `opacity` is computed on each background, tuned on labelled particles.
