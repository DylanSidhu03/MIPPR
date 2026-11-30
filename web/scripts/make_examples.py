"""Make the demo photos behind the app's "Try an example" button (web/examples/).

Synthetic phone photos of the printed white and black grids (Letter, with the colour patches like every sheet), with a mix of particles: pellets,
irregular fragments, fibers, a translucent film, a tiny particle near the 0.5 mm cutoff, one touching a
line and two in one box, so every part of the review screen has something to show. Made with the same
synthetic camera as the tests (tilt, lens distortion, uneven light, blur, noise). Not real particles.

    python web/scripts/make_examples.py
"""
import sys
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "pipeline"))
from mippr.capture.sheet import Layout  # noqa: E402
from mippr.capture.synthetic import draw_particle, photograph, sheet_bgr  # sheet_bgr draws the colour patches  # noqa: E402

DPI = 300
PPM = DPI / 25.4
OUT = ROOT / "web" / "examples"


def centre(lay, box, off=(0, 0)):
    gx, gy = lay.grid_origin_mm
    row, col = ord(box[0]) - ord("A"), int(box[1:]) - 1
    return ((gx + (col + 0.5) * lay.box_mm + off[0]) * PPM, (gy + (row + 0.5) * lay.box_mm + off[1]) * PPM)


def fragment(img, lay, box, size_mm, color, seed, off=(0, 0), alpha=1.0):
    """An irregular polygon about size_mm across."""
    rng = np.random.default_rng(seed)
    cx, cy = centre(lay, box, off)
    n = rng.integers(6, 10)
    ang = np.sort(rng.uniform(0, 2 * np.pi, n))
    rad = size_mm / 2 * PPM * rng.uniform(0.55, 1.0, n)
    pts = np.stack([cx + rad * np.cos(ang), cy + rad * np.sin(ang) * rng.uniform(0.6, 1.0)], 1)
    layer = img.copy()
    cv2.fillPoly(layer, [np.round(pts).astype(np.int32)], color, cv2.LINE_AA)
    img[:] = cv2.addWeighted(layer, alpha, img, 1 - alpha, 0)


def fiber(img, lay, box, length_mm, width_mm, color, bend=0.0, angle=0.0):
    cx, cy = centre(lay, box)
    t = np.linspace(-0.5, 0.5, 40)
    a = np.deg2rad(angle)
    x = t * length_mm * PPM
    y = bend * PPM * (1 - (2 * t) ** 2)
    pts = np.stack([cx + x * np.cos(a) - y * np.sin(a), cy + x * np.sin(a) + y * np.cos(a)], 1)
    cv2.polylines(img, [np.round(pts).astype(np.int32)], False, color, max(1, int(round(width_mm * PPM))), cv2.LINE_AA)


def white_grid():
    lay = Layout("white_grid", "letter", color_patches=True)
    img = sheet_bgr(lay, DPI)
    draw_particle(img, lay, DPI, "B2", "disc", 3.0, (40, 40, 200))            # red pellet
    draw_particle(img, lay, DPI, "B5", "disc", 2.2, (180, 90, 20))            # blue pellet
    fragment(img, lay, "B8", 4.5, (30, 30, 30), 1)                            # black fragment
    fragment(img, lay, "C3", 3.2, (60, 140, 40), 2)                           # green fragment
    fragment(img, lay, "D6", 5.5, (40, 90, 160), 3)                           # brown fragment
    fiber(img, lay, "D10", 8.0, 0.35, (150, 60, 20), bend=1.2, angle=20)      # blue fiber, curved
    fragment(img, lay, "F4", 2.6, (30, 160, 230), 4)                          # yellow-orange fragment
    draw_particle(img, lay, DPI, "G8", "rect", 4.0, (90, 90, 90), aspect=1.6, angle=30)  # grey fragment
    fragment(img, lay, "H2", 6.0, (200, 120, 60), 5, alpha=0.35)              # translucent blue film
    draw_particle(img, lay, DPI, "I11", "disc", 0.55, (30, 30, 30))           # tiny, near the cutoff
    fragment(img, lay, "K5", 3.5, (140, 40, 160), 6, off=(4.2, 0))            # purple, touching a line
    draw_particle(img, lay, DPI, "L9", "disc", 1.4, (40, 40, 40), offset_mm=(-2.5, 1))   # two in one box
    draw_particle(img, lay, DPI, "L9", "disc", 1.2, (40, 40, 40), offset_mm=(2.5, -1.5))
    fragment(img, lay, "N3", 4.0, (120, 120, 230), 7)                         # pink fragment
    fiber(img, lay, "O7", 6.0, 0.3, (20, 20, 20), angle=-35)                  # black fiber, straight
    fragment(img, lay, "P11", 2.0, (30, 30, 30), 8)                           # small black fragment
    return photograph(img, seed=11, out_width=2600)


def black_grid():
    lay = Layout("black_grid", "letter", color_patches=True)
    img = sheet_bgr(lay, DPI)
    fragment(img, lay, "B3", 4.0, (235, 235, 235), 11)                        # white fragment
    draw_particle(img, lay, DPI, "B7", "disc", 3.5, (230, 230, 230))          # white pellet
    fragment(img, lay, "C10", 5.0, (225, 230, 235), 12)                       # white foam-like piece
    fragment(img, lay, "E2", 3.0, (230, 200, 150), 13)                        # pale blue fragment
    fragment(img, lay, "E6", 4.5, (210, 210, 210), 14, alpha=0.45)            # clear film
    fiber(img, lay, "G9", 7.0, 0.35, (230, 230, 230), bend=1.5, angle=60)     # white fiber
    fragment(img, lay, "H4", 2.5, (60, 200, 240), 15)                         # yellow fragment
    draw_particle(img, lay, DPI, "J11", "disc", 2.0, (170, 170, 170))         # grey pellet
    fragment(img, lay, "L6", 3.8, (90, 200, 120), 16)                         # light green fragment
    draw_particle(img, lay, DPI, "N2", "rect", 5.0, (200, 200, 205), aspect=2.0, angle=-20)
    fragment(img, lay, "O9", 1.6, (240, 240, 240), 17)                        # small white fragment
    return photograph(img, seed=12, out_width=2600)


OUT.mkdir(exist_ok=True)
for name, photo in [("example_white_grid.jpg", white_grid()), ("example_black_grid.jpg", black_grid())]:
    cv2.imwrite(str(OUT / name), photo, [cv2.IMWRITE_JPEG_QUALITY, 90])
    print(OUT / name, (OUT / name).stat().st_size // 1024, "KB")
