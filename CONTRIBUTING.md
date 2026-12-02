# Contributing to MIPPR

Thanks for helping. MIPPR measures and classifies hand-picked microplastics from photos taken on printed grid sheets. It is free and open source: the code is MIT-licensed ([LICENSE](LICENSE)); photos and labels contributed to the project are shared under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

## Ways to help

- **Use it and tell us what happened.** The feedback box on the website (main page, and after your results) goes straight to the team. Wrong results are especially useful: say which photo and box.
- **Report a problem or suggest a feature** as a [GitHub issue](https://github.com/DylanSidhu03/MIPPR/issues/new). Say what you did, what you expected, what happened, and attach the photo if you can share it.
- **Contribute labelled photos.** Measure your photos in the app, check the results, then **Save to Google Drive** and **Share with the lab**. Only share photos you took or may share.
- **Improve the code or docs** with a pull request (below).

## How the project is organised

- `docs/PIPELINE.md` is the plan, in 10 parts, kept in sync with GitHub issues #1–#11 (`python scripts/sync_plan.py`).
- Conceptual decisions are made in the team's Google Drive (`CLAUDE.md` is a copy); technical decisions are logged in `docs/TECHNICAL_DECISIONS.md`.
- `pipeline/` is the Python reference pipeline; `web/` is the browser app, whose modules mirror it and are checked against it by parity tests. A change to a measurement or rule goes in both, with the parity fixtures regenerated (`web/tests/dump_python_*.py`).
- **Branches:** `main` is the released, stable version. Development happens on a separate branch and reaches `main` by a reviewed pull request.

## Before you open a pull request

Run the checks CI runs (`.github/workflows/tests.yml`):

```bash
python -m venv .venv && .venv/bin/pip install -r pipeline/requirements.txt openpyxl pytest
(cd pipeline && ../.venv/bin/python -m pytest -q tests)
(cd validation && ../.venv/bin/python -m pytest -q)
(cd training && ../.venv/bin/python -m pytest -q)        # torch is optional; those tests skip without it
node web/scripts/fetch_opencv.mjs                         # once: the pinned OpenCV.js
node --test "web/tests/*.test.mjs"
node web/scripts/smoke_ui.mjs                             # needs Playwright with Chromium
node web/scripts/smoke_camera.mjs
python scripts/sync_plan.py --check                       # if you changed docs/PIPELINE.md
```

Guidelines:
- **Measurements stay deterministic.** Same outline, same numbers. Follow ImageJ's definitions for the main columns (docs/METHODS.md).
- **Thresholds change only by a new, versioned release**, with the validation that justifies them (docs/PIPELINE.md, parts 7 and 10).
- **Every output column** is defined in `docs/OUTPUT_CSV.md`; add new ones there.
- **No servers, no paid services.** The site is static; processing runs in the browser. Anything stored goes to the user's own Google Drive (docs/STORAGE.md).
- **Privacy:** never send photos anywhere the user didn't choose. Keep the site's security headers (`scripts/build_site.mjs`) as tight as the feature allows.
- Add an entry to `CHANGELOG.md` under *Unreleased*.

## Releases

A release bumps `__version__` in `pipeline/mippr/__init__.py` and `APP_VERSION` in `web/src/version.js` (the tests check they match), moves the *Unreleased* changelog entries under the new version, merges into `main`, and tags the merge commit `vX.Y.Z`, so papers can cite an exact version.
