"""Concentration (per unit of sample) and procedural-blank correction in summary.csv and concentrations.csv."""
import pytest

from mippr.export import (CONCENTRATION_COLUMNS, COLUMNS, METADATA, SUMMARY_COLUMNS, build_concentrations,
                          build_summary)


def row(sample, size="1-2", status="auto", morph="fragment", color="blue", **meta):
    r = {c: "" for c in COLUMNS}
    r.update({"sample_id": sample, "image_id": f"{sample}-img", "review_status": status, "size_class": size,
              "size_length_source": "max_feret", "length_mm": 1.5, "fiber_length_mm": "",
              "morphology_label": morph, "color_label": color})
    r.update(meta)
    return r


def by_sample(summary):
    return {s["sample_id"]: s for s in summary}


def test_new_columns():
    assert {"sample_type", "sample_amount", "sample_unit"} <= set(METADATA)
    assert COLUMNS.index("note") == COLUMNS.index("tar_like") + 1
    assert SUMMARY_COLUMNS[3:10] == ["sample_type", "sample_amount", "sample_unit", "particles_per_unit",
                                     "blank_mean_particles", "n_particles_blank_corrected",
                                     "particles_per_unit_blank_corrected"]


def test_concentration_and_blank_correction():
    rows = ([row("S1", sample_amount="20", sample_unit="L") for _ in range(10)]
            + [row("S1", status="rejected", sample_amount="20", sample_unit="L")]
            + [row("B1", sample_type="Blank ")] * 2 + [row("B2", sample_type="blank")] * 4
            + [row("S2")] * 1)
    s = by_sample(build_summary(rows))
    assert s["S1"]["n_particles"] == 10
    assert (s["S1"]["sample_type"], s["S1"]["sample_amount"], s["S1"]["sample_unit"]) == ("sample", "20", "L")
    assert s["S1"]["particles_per_unit"] == 0.5
    assert s["S1"]["blank_mean_particles"] == 3.0  # (2 + 4) / 2
    assert s["S1"]["n_particles_blank_corrected"] == 7.0
    assert s["S1"]["particles_per_unit_blank_corrected"] == 0.35
    # No amount: no concentration, but still blank-corrected; never below zero.
    assert s["S2"]["particles_per_unit"] == "" and s["S2"]["n_particles_blank_corrected"] == 0.0
    assert s["S2"]["particles_per_unit_blank_corrected"] == ""
    # The blanks themselves aren't corrected.
    assert s["B1"]["sample_type"] == "blank" and s["B1"]["n_particles_blank_corrected"] == ""


def test_without_blanks_or_amounts_columns_stay_empty():
    s = build_summary([row("S1"), row("S1", sample_amount="0", sample_unit="L"), row("S1", sample_amount="1,5")])[0]
    assert s["sample_type"] == "sample"
    assert all(s[c] == "" for c in ("sample_amount", "sample_unit", "particles_per_unit", "blank_mean_particles",
                                    "n_particles_blank_corrected", "particles_per_unit_blank_corrected"))


def test_concentrations_per_class():
    rows = ([row("S1", sample_amount="2", sample_unit="kg", color="blue")] * 3
            + [row("S1", sample_amount="2", sample_unit="kg", color="red", size="2-5")]
            + [row("B1", sample_type="blank", color="blue")])
    out = build_concentrations(rows)
    assert all(list(r) == CONCENTRATION_COLUMNS for r in out)
    get = {(r["sample_id"], r["category"], r["class"]): r for r in out}
    all_s1 = get[("S1", "all", "all")]
    assert (all_s1["count"], all_s1["per_unit"], all_s1["blank_mean"], all_s1["count_blank_corrected"],
            all_s1["per_unit_blank_corrected"]) == (4, 2.0, 1.0, 3.0, 1.5)
    blue = get[("S1", "color", "blue")]
    assert (blue["count"], blue["blank_mean"], blue["count_blank_corrected"]) == (3, 1.0, 2.0)
    red = get[("S1", "color", "red")]
    assert (red["count"], red["blank_mean"], red["count_blank_corrected"], red["per_unit"]) == (1, 0.0, 1.0, 0.5)
    assert get[("S1", "size", "2-5")]["count"] == 1
    assert get[("B1", "all", "all")]["blank_mean"] == ""
    # 1 all + 7 shapes + 13 colours + 5 sizes per sample
    assert len([r for r in out if r["sample_id"] == "S1"]) == 26


def test_shape_and_colour_rows_wait_for_labels():
    out = build_concentrations([row("S1", morph="", color="")])
    assert {r["category"] for r in out} == {"all", "size"}


@pytest.mark.parametrize("typed,ok", [("20", True), (" 0.5 ", True), ("1e3", False), ("-2", False), ("nan", False)])
def test_amount_must_be_a_plain_positive_number(typed, ok):
    s = build_summary([row("S1", sample_amount=typed, sample_unit="L")])[0]
    assert (s["particles_per_unit"] != "") is ok
