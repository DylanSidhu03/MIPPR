"""Make the "good and bad photos" pictures on the help page (web/examples/photo_tips/), and print what the app's
photo check says about each, so the page quotes the app's real messages.

Run from the repo root: .venv/bin/python web/scripts/make_photo_tips.py
The photos are synthetic (pipeline/mippr/capture/synthetic.py), degraded exactly as in the quality tests
(web/tests/dump_python_quality.py), and checked with the same check as the app (mippr.capture.calibration).
"""
import json
import sys
from pathlib import Path

import cv2

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "pipeline"))
sys.path.insert(0, str(ROOT / "web" / "tests"))
from dump_python_quality import apply, cover_rects, good_photo  # noqa: E402
from mippr.capture.calibration import check_quality  # noqa: E402
from mippr.capture.sheet import find_sheet  # noqa: E402

OUT = ROOT / "web" / "examples" / "photo_tips"
CASES = {
    "good": [],
    "blurry": [("gauss", 2.0)],
    "too_dark": [("scale", 0.45)],
    "glare": [("glare", 25)],
    "uneven_light": [("shadow", 0.45)],
    "marker_missing": [("cover", {1})],
    "low_resolution": [("resize", 0.8)],
    "overexposed": [("scale", 1.4)],
}

base = good_photo("white_grid", color_patches=True)
OUT.mkdir(parents=True, exist_ok=True)
report = {}
for name, steps in CASES.items():
    p = base.copy()
    for kind, arg in steps:
        p = apply(p, (kind, cover_rects(p, arg) if kind == "cover" else arg))
    try:
        sheet = find_sheet(p)
    except Exception as e:  # no sheet: the app refuses the photo
        sheet, problems = None, [{"code": "no_markers", "message": str(e)}]
    if sheet is not None:
        problems = [{"code": q.code, "message": q.message} for q in check_quality(p, sheet)]
    report[name] = problems
    # A small picture for the page: what the photo looks like, not its full resolution.
    thumb = cv2.resize(p, (480, round(480 * p.shape[0] / p.shape[1])), interpolation=cv2.INTER_AREA)
    cv2.imwrite(str(OUT / f"{name}.jpg"), thumb, [cv2.IMWRITE_JPEG_QUALITY, 82])
print(json.dumps(report, indent=1))
