"""The outlines of the galaxy's regions that My codex draws
(apps/web/src/lib/features/codex/galaxy-regions.json) are those of the table the
API goes by, made by apps/web/scripts/galaxy_regions.py.
"""
from __future__ import annotations

import importlib.util
import json
from pathlib import Path
import re

import pytest

from edfinder_api.exobiology import regions

ROOT = Path(__file__).resolve().parents[1]
DRAWN = json.loads((ROOT / "apps/web/src/lib/features/codex/galaxy-regions.json").read_text(encoding="utf-8"))
Ring = list[tuple[float, float]]


def rings(path: str) -> list[Ring]:
    return [[(float(x), float(y)) for x, y in re.findall(r"(\d+) (\d+)", one)] for one in path.split("Z") if one]


def is_in(place: tuple[float, float], outline: list[Ring]) -> bool:
    """Whether a line from the place to the east meets the outline an odd number
    of times."""
    x, y = place
    met = 0
    for ring in outline:
        for (ax, ay), (bx, by) in zip(ring, [*ring[1:], ring[0]], strict=True):
            if (ay > y) != (by > y) and x < ax + (y - ay) * (bx - ax) / (by - ay):
                met += 1
    return met % 2 == 1


def there(place: tuple[float, float]) -> tuple[float, float, float]:
    """Where in the galaxy a place of the picture is, in light years."""
    return (place[0] - DRAWN["sol"][0]) * 100, 0, (DRAWN["sol"][1] - place[1]) * 100


@pytest.fixture(scope="module")
def outlines() -> dict[str, list[Ring]]:
    return {one["name"]: rings(one["path"]) for one in DRAWN["regions"]}


def test_the_file_is_what_the_script_makes_of_the_table():
    said = importlib.util.spec_from_file_location("galaxy_regions", ROOT / "apps/web/scripts/galaxy_regions.py")
    assert said and said.loader
    script = importlib.util.module_from_spec(said)
    said.loader.exec_module(script)
    made = script.drawn(json.loads(script.TABLE.read_text(encoding="utf-8")))
    assert json.loads(json.dumps(made)) == DRAWN, "run python3 apps/web/scripts/galaxy_regions.py, then prettier"


def test_all_forty_two_are_there_by_the_games_own_numbers():
    assert [(one["id"], one["name"]) for one in DRAWN["regions"]] == list(enumerate(regions.NAMES))[1:]
    assert len(DRAWN["regions"]) == 42


def test_a_place_is_in_the_outline_of_its_region_and_in_no_other(outlines):
    """Every 2,500 ly over the whole picture. Close to a border the outline, which
    has fewer points, may say the neighbour."""
    looked = wrong = 0
    for x in range(12, DRAWN["size"][0], 25):
        for y in range(12, DRAWN["size"][1], 25):
            place = (x + 0.3, y + 0.3)
            found = [name for name, outline in outlines.items() if is_in(place, outline)]
            assert len(found) <= 1, (place, found)
            looked += 1
            wrong += found != [name for name in [regions.at(there(place))] if name]
    assert looked > 1_500 and wrong / looked < 0.01, wrong


def test_sol_is_in_the_inner_orion_spur_and_each_figure_in_its_region(outlines):
    assert is_in(tuple(DRAWN["sol"]), outlines["Inner Orion Spur"])
    for one in DRAWN["regions"]:
        assert one["spots"] and all(is_in(tuple(spot), outlines[one["name"]]) for spot in one["spots"]), one["name"]
