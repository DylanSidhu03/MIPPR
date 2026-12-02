"""Gather the result folders people shared with the lab into one versioned snapshot (part 9).

People save their results to their own Google Drive and press "Share with the lab" (docs/STORAGE.md). The lab
then has many folders under "Shared with me", one per save. Download them (Drive's Download on a selection, or
"Add shortcut" and sync with Google Drive for desktop) and run:

    python training/gather_shared.py SHARED_FOLDER [SHARED_FOLDER ...] --out SNAPSHOT_DIR [--name 2026-12]

Each given folder is searched (at any depth) for saves: a particles.csv written by the app. For each photo
(`image_id`), only its **newest** save is kept, because a reviewer may have saved the same photos again after
more review. Saves are dated by the "<samples> YYYY-MM-DD HH-MM" in their folder name, else by the file's time.

SNAPSHOT_DIR gets:
- saves/<n>-<folder name>/ : each save that still contributes a photo, its particles.csv cut to those photos,
  with the crops (and original photos, when present) those rows name. training/build_dataset.py reads this
  directly: `--runs SNAPSHOT_DIR/saves`.
- all_particles.csv: every kept row, plus `source_save` and `source_saved_at`
- manifest.json: the snapshot's name and time, each save (when, photos, particles, reviewed, reviewers, what
  was kept or replaced by a newer save, missing files), totals, and a sha256 over every file, so a training
  run can record exactly which snapshot it used.

Nothing in the input folders is changed.
"""
import argparse
import csv
import hashlib
import json
import re
import shutil
from datetime import datetime, timezone
from pathlib import Path

STAMP = re.compile(r"(\d{4}-\d{2}-\d{2}) (\d{2})-(\d{2})$")


def save_time(folder: Path, csv_path: Path) -> str:
    """ISO time of a save: from its folder name ('S042 2026-12-01 14-05'), else the CSV's modification time."""
    m = STAMP.search(folder.name)
    if m:
        return f"{m.group(1)}T{m.group(2)}:{m.group(3)}:00+00:00"
    return datetime.fromtimestamp(csv_path.stat().st_mtime, timezone.utc).isoformat(timespec="seconds")


def read_rows(path: Path):
    with open(path, newline="", encoding="utf-8-sig") as f:
        r = csv.DictReader(f)
        return r.fieldnames or [], list(r)


def find_saves(folders):
    """Every app save under these folders: [{folder, csv, saved_at, fields, rows}], oldest first."""
    saves = []
    for top in folders:
        for csv_path in sorted(Path(top).rglob("particles.csv")):
            fields, rows = read_rows(csv_path)
            if "image_id" not in fields or "particle_ref" not in fields:
                continue  # not an app save
            saves.append({"folder": csv_path.parent, "csv": csv_path, "saved_at": save_time(csv_path.parent, csv_path),
                          "fields": fields, "rows": rows})
    return sorted(saves, key=lambda s: (s["saved_at"], str(s["folder"])))


def _safe(name: str) -> str:
    return re.sub(r"[^\w. -]+", "_", name).strip() or "save"


def gather(folders, out, name=None):
    out = Path(out)
    if out.exists() and any(out.iterdir()):
        raise SystemExit(f"{out} is not empty: choose a new folder for each snapshot.")
    saves = find_saves(folders)
    if not saves:
        raise SystemExit("No app saves (particles.csv with image_id) found in the given folders.")
    newest = {}  # image_id -> index of its newest save
    for i, s in enumerate(saves):
        for r in s["rows"]:
            newest[r["image_id"]] = i
    (out / "saves").mkdir(parents=True)
    all_rows, all_fields, report = [], [], []
    for i, s in enumerate(saves):
        images = sorted({r["image_id"] for r in s["rows"]})
        kept = [img for img in images if newest[img] == i]
        rows = [r for r in s["rows"] if newest[r["image_id"]] == i]
        entry = {"folder": str(s["folder"]), "saved_at": s["saved_at"], "photos": len(images), "particles": len(s["rows"]),
                 "reviewed": sum(r.get("review_status") not in ("", "auto", None) for r in s["rows"]),
                 "reviewers": sorted({r.get("reviewed_by") for r in s["rows"] if r.get("reviewed_by")}),
                 "photos_kept": len(kept), "photos_replaced_by_newer_save": len(images) - len(kept), "missing_files": []}
        report.append(entry)
        if not rows:
            continue
        dest = out / "saves" / f"{len(list((out / 'saves').iterdir())) + 1:03d}-{_safe(s['folder'].name)}"
        dest.mkdir()
        entry["copied_to"] = str(dest.relative_to(out))
        for col in ("crop_file", "photo_file"):
            for rel in sorted({r.get(col) for r in rows if r.get(col)}):
                src = s["folder"] / rel
                if src.is_file():
                    (dest / rel).parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(src, dest / rel)
                elif col == "crop_file":  # a photo is optional (the user may have left it out)
                    entry["missing_files"].append(rel)
        for extra in ("run.json", "summary.csv", "NOTE.txt"):
            if (s["folder"] / extra).is_file():
                shutil.copy2(s["folder"] / extra, dest / extra)
        with open(dest / "particles.csv", "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=s["fields"])
            w.writeheader()
            w.writerows(rows)
        for col in s["fields"]:
            if col not in all_fields:
                all_fields.append(col)
        all_rows += [{**r, "source_save": entry["copied_to"], "source_saved_at": s["saved_at"]} for r in rows]
    with open(out / "all_particles.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=all_fields + ["source_save", "source_saved_at"], extrasaction="ignore")
        w.writeheader()
        w.writerows(all_rows)
    digest = hashlib.sha256()
    for p in sorted(out.rglob("*")):
        if p.is_file():
            digest.update(str(p.relative_to(out)).encode() + b"\0" + hashlib.sha256(p.read_bytes()).digest())
    manifest = {
        "name": name or datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        "created": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "inputs": [str(Path(f)) for f in folders],
        "totals": {"saves_found": len(saves), "saves_kept": sum("copied_to" in e for e in report),
                   "photos": len({r["image_id"] for r in all_rows}), "particles": len(all_rows),
                   "reviewed": sum(r.get("review_status") not in ("", "auto", None) for r in all_rows),
                   "samples": len({r.get("sample_id") for r in all_rows}),
                   "missing_files": sum(len(e["missing_files"]) for e in report)},
        "saves": report,
        "sha256": digest.hexdigest(),
    }
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2))
    return manifest


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("folders", nargs="+", help="folders downloaded from the lab's 'Shared with me' (searched at any depth)")
    ap.add_argument("--out", required=True, help="a new, empty folder for the snapshot")
    ap.add_argument("--name", help="the snapshot's name (default: today's date)")
    a = ap.parse_args(argv)
    m = gather(a.folders, a.out, a.name)
    t = m["totals"]
    print(f"snapshot {m['name']}: {t['particles']} particles ({t['reviewed']} reviewed) from {t['photos']} photos, "
          f"{t['samples']} samples, {t['saves_kept']} of {t['saves_found']} saves"
          + (f"; {t['missing_files']} crop files missing" if t["missing_files"] else "") + f" -> {a.out}")
    print(f"next: python training/build_dataset.py --runs {Path(a.out) / 'saves'} --out DATASET_DIR")


if __name__ == "__main__":
    main()
