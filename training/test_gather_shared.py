import csv
import json

import pytest

from gather_shared import gather

FIELDS = ["sample_id", "picture_label", "image_id", "photo_file", "particle_id", "particle_ref", "crop_file",
          "review_status", "reviewed_by", "morphology_label"]


def save(folder, rows, crops=True, photo=True):
    folder.mkdir(parents=True)
    with open(folder / "particles.csv", "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS)
        w.writeheader()
        w.writerows(rows)
    for r in rows:
        if crops:
            (folder / r["crop_file"]).parent.mkdir(parents=True, exist_ok=True)
            (folder / r["crop_file"]).write_bytes(b"png" + r["particle_ref"].encode())
        if photo:
            (folder / r["photo_file"]).write_bytes(b"jpg")
    (folder / "run.json").write_text("[]")


def row(sample, img, box, status="auto", who=""):
    ref = f"{sample}-P01-{box}"
    return {"sample_id": sample, "picture_label": f"{sample}-P01", "image_id": img, "photo_file": f"{img}.jpg",
            "particle_id": box, "particle_ref": ref, "crop_file": f"crops/{ref}.png", "review_status": status,
            "reviewed_by": who, "morphology_label": "fragment"}


def test_newest_save_of_a_photo_wins_and_everything_is_recorded(tmp_path):
    shared = tmp_path / "shared"
    save(shared / "alice" / "S1 2026-12-01 10-00", [row("S1", "img-a", "B2"), row("S1", "img-a", "C3")])
    save(shared / "alice" / "S1 2026-12-02 09-30", [row("S1", "img-a", "B2", "confirmed", "Alice"), row("S1", "img-a", "C3", "rejected", "Alice")])
    save(shared / "bob" / "S2 2026-12-01 12-00", [row("S2", "img-b", "A1", "corrected", "Bob")], photo=False)
    m = gather([shared], tmp_path / "snap", name="test")
    t = m["totals"]
    assert (t["saves_found"], t["saves_kept"], t["photos"], t["particles"], t["reviewed"], t["samples"]) == (3, 2, 2, 3, 3, 2)
    first = next(s for s in m["saves"] if s["saved_at"].startswith("2026-12-01T10"))
    assert first["photos_replaced_by_newer_save"] == 1 and "copied_to" not in first
    with open(tmp_path / "snap" / "all_particles.csv") as f:
        rows = list(csv.DictReader(f))
    assert {r["particle_ref"]: r["review_status"] for r in rows} == {"S1-P01-B2": "confirmed", "S1-P01-C3": "rejected", "S2-P01-A1": "corrected"}
    for r in rows:  # every crop named is in the snapshot, next to its save's particles.csv
        assert (tmp_path / "snap" / r["source_save"] / r["crop_file"]).is_file()
    assert t["missing_files"] == 0  # bob left out his photo: that's allowed
    assert len(m["sha256"]) == 64
    assert json.loads((tmp_path / "snap" / "manifest.json").read_text())["name"] == "test"


def test_missing_crops_are_reported_and_the_output_must_be_new(tmp_path):
    save(tmp_path / "in" / "S3 2026-12-03 08-00", [row("S3", "img-c", "D4")], crops=False)
    m = gather([tmp_path / "in"], tmp_path / "snap")
    assert m["totals"]["missing_files"] == 1
    with pytest.raises(SystemExit, match="not empty"):
        gather([tmp_path / "in"], tmp_path / "snap")
    with pytest.raises(SystemExit, match="No app saves"):
        gather([tmp_path / "nothing"], tmp_path / "snap2")
