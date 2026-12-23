"""The orbital-slot range on Find's card (apps/api/src/edfinder_api/find_room.py).

Checked against the owner's sheet of counts read in the game's System
Architect view, with ED-Finder's own body count for each system beside the
sheet's (tests/fixtures/slot_counts/orbital_totals.csv; no system is named).
"Ratings rebuild — design", decision 10, asked for this before Find's page
was built: the range had been read off the sheet's own body counts, and Find
shows it for ED-Finder's.
"""
from __future__ import annotations

import csv
from pathlib import Path

import pytest

from edfinder_api.find_room import MIN_BODIES, orbital_range

SHEET = Path(__file__).resolve().parents[1] / "tests" / "fixtures" / "slot_counts" / "orbital_totals.csv"
# Sizes of system, in known bodies, with enough systems in each to judge by.
SIZES = ((7, 9), (10, 12), (13, 16), (17, 21), (22, 27), (28, 35), (36, 49), (50, 1000))


def sheet() -> list[tuple[int, int, int]]:
    """(bodies ED-Finder holds, bodies the sheet lists, orbital slots in all)."""
    with SHEET.open(newline="", encoding="utf-8") as handle:
        return [(int(row["bodies_known"]), int(row["sheet_bodies"]), int(row["orbital_slots"]))
                for row in csv.DictReader(handle)]


def whole_systems() -> list[tuple[int, int]]:
    """(bodies, orbital slots) where the sheet lists every body ED-Finder holds."""
    return [(ours, slots) for ours, theirs, slots in sheet() if ours == theirs]


def test_ed_finders_body_count_is_the_sheets_or_more():
    rows = sheet()
    assert len(rows) == 370
    same = sum(1 for ours, theirs, _ in rows if ours == theirs)
    more = sum(1 for ours, theirs, _ in rows if ours > theirs)
    # Never fewer: the range is not too low for want of bodies. Where
    # ED-Finder holds more, the sheet lists only part of the system.
    assert (same, more) == (341, 29)
    partly = [(ours, theirs) for ours, theirs, _ in rows if ours > theirs]
    assert sum(1 for ours, theirs in partly if 2 * theirs < ours) == 23


def test_about_eight_systems_in_ten_fall_inside_the_range():
    systems = [(bodies, slots) for bodies, slots in whole_systems() if bodies >= MIN_BODIES]
    inside = [low <= slots <= high for bodies, slots in systems
              for low, high in [orbital_range(bodies)]]
    assert (sum(inside), len(inside)) == (282, 332)
    below = sum(1 for bodies, slots in systems if slots < orbital_range(bodies)[0])
    above = sum(1 for bodies, slots in systems if slots > orbital_range(bodies)[1])
    # About as many below as above: the range is not leaning one way.
    assert (below, above) == (28, 22)


@pytest.mark.parametrize(("smallest", "largest"), SIZES)
def test_at_least_eight_in_ten_at_every_size(smallest: int, largest: int):
    systems = [(bodies, slots) for bodies, slots in whole_systems() if smallest <= bodies <= largest]
    assert len(systems) >= 13
    inside = sum(1 for bodies, slots in systems
                 if orbital_range(bodies)[0] <= slots <= orbital_range(bodies)[1])
    assert inside / len(systems) >= 0.8


def test_most_of_the_rest_are_a_few_slots_out():
    systems = [(bodies, slots) for bodies, slots in whole_systems() if bodies >= MIN_BODIES]
    out = [max(orbital_range(bodies)[0] - slots, slots - orbital_range(bodies)[1])
           for bodies, slots in systems]
    assert sum(1 for miss in out if 1 <= miss <= 3) == 36
    assert sum(1 for miss in out if miss > 3) == 14


def test_the_ranges_the_documents_quote():
    assert orbital_range(7) == (10, 15)
    assert orbital_range(10) == (13, 20)
    assert orbital_range(20) == (24, 34)
    assert orbital_range(30) == (35, 48)
    assert orbital_range(60) == (68, 90)


def test_no_range_under_seven_bodies():
    # Nine such systems could be checked: from 1.5 to 3 slots a body.
    few = [(bodies, slots) for bodies, slots in whole_systems() if bodies < MIN_BODIES]
    assert len(few) == 9
    assert min(slots / bodies for bodies, slots in few) == 1.5
    assert max(slots / bodies for bodies, slots in few) == 3.0
    for bodies in range(0, MIN_BODIES):
        assert orbital_range(bodies) is None


def test_more_bodies_never_means_a_lower_range():
    before = orbital_range(MIN_BODIES)
    for bodies in range(MIN_BODIES + 1, 400):
        low, high = orbital_range(bodies)
        assert low < high
        assert low >= before[0] and high >= before[1]
        before = (low, high)


@pytest.mark.parametrize("not_a_count", [7.0, "7", None, True])
def test_only_a_whole_number_of_bodies(not_a_count):
    with pytest.raises(TypeError):
        orbital_range(not_a_count)
