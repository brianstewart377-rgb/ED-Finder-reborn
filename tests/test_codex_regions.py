"""Where anybody has reported each entry of the codex (exobiology/codex_regions.json),
and the script that makes it from Canonn's files (scripts/dev/codex_regions.py).

What must hold: each entry in it is one of codex_species.json; only regions are
in it; it says from whom it is; a region counts by the place or by the box of a
system; and a file that is not what it was stops the script instead of being
misread. Nothing is fetched here: the lines are made up in the form of theirs.
"""
from __future__ import annotations

import importlib.util
import io
import json
import os
from pathlib import Path
import re

import pytest

os.environ.setdefault("CORS_ORIGINS", "https://codex-regions-test.invalid")

from edfinder_api.exobiology import codex  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
FOLDER = ROOT / "apps/api/src/edfinder_api/exobiology"
REGIONS = json.loads((FOLDER / "codex_regions.json").read_text(encoding="utf-8"))
_spec = importlib.util.spec_from_file_location("codex_regions", ROOT / "scripts/dev/codex_regions.py")
script = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(script)


def test_each_is_an_entry_of_the_catalogue_with_at_least_one_region():
    listed = set(script.entries().values())
    said = {(species, colour): number for species, colours in REGIONS["species"].items() for colour, number in colours.items()}
    assert set(said) <= listed and len(said) > 0.95 * len(listed)
    assert all(re.fullmatch("[0-9a-f]{1,11}", number) and 0 < int(number, 16) < 1 << 42 for number in said.values())
    assert {codex.SPECIES[species]["kind"] for species, _ in said} == set(REGIONS["kinds"]) == set(codex.REPORTED_KINDS)
    assert REGIONS["kinds"] == [*script.KINDS] and set(REGIONS) == {"about", "source", "made_on", "kinds", "species"}


def test_it_is_read_as_it_was_written():
    assert script.as_number({1, 5, 42}) == f"{1 | 1 << 4 | 1 << 41:x}"
    assert codex._from_canonn({"species": {"stratum_07": {"k": script.as_number({1, 5, 42})}, "cone": {"": "2"}}}) == {
        ("stratum_07", "k", 1), ("stratum_07", "k", 5), ("stratum_07", "k", 42), ("cone", None, 2)}
    # The commonest of the valuable ones is everywhere, and the sentinels are near Sol.
    assert {region for species, colour, region in codex.FROM_CANONN if (species, colour) == ("stratum_07", "k")} == set(range(1, 43))
    assert {region for species, _, region in codex.FROM_CANONN if species == "guardian_sentinel"} == {18}


LINE = "Made Up AA-A a0,1.0,2.0,3.0,{},77,{},{}\n"


def test_a_region_counts_by_place_and_by_box():
    text = LINE.format(9, 18, 18) + LINE.format(9, 5, 18) + LINE.format(9, 0, 7) + LINE.format(9, "", 7)
    assert script.regions_of(text, 9) == ({18, 5}, {18, 7})
    assert script.regions_of("", 9) == (set(), set())


@pytest.mark.parametrize("line", [LINE.format(8, 18, 18), LINE.format(9, 43, 18), "Made Up,1,2,3,9,18,18\n"])
def test_a_file_that_is_not_what_it_was_stops_the_script(line):
    with pytest.raises(SystemExit, match="The file of 9"):
        script.regions_of(line, 9)


def test_the_script_keeps_what_it_fetched_and_leaves_out_what_is_refused(tmp_path, monkeypatch):
    asked = []

    def answer(request, timeout):
        asked.append(request.full_url)
        if request.full_url.endswith("no.csv"):
            raise script.urllib.error.HTTPError(request.full_url, 403, "Forbidden", {}, io.BytesIO())
        return (tmp_path / "theirs").open("rb")
    (tmp_path / "theirs").write_bytes(b"lines")
    monkeypatch.setattr(script.urllib.request, "urlopen", answer)
    monkeypatch.setattr(script.time, "sleep", lambda seconds: asked.append(seconds))
    for _ in range(2):
        assert script.fetched("https://canonn.test/1.csv", tmp_path / "1.csv") == b"lines"
    assert asked == [script.PAUSE_SECONDS, "https://canonn.test/1.csv"]
    assert script.fetched("https://canonn.test/no.csv", tmp_path / "2.csv") is None and not (tmp_path / "2.csv").exists()
    # What is fetched stays outside the repository.
    with pytest.raises(SystemExit, match="outside"):
        script.main(ROOT / "dumps")


def test_it_says_where_it_is_from():
    notices = " ".join((ROOT / "THIRD_PARTY_NOTICES.md").read_text(encoding="utf-8").split())
    assert "canonn.science" in REGIONS["source"] and "with thanks" in REGIONS["source"].casefold()
    assert "codex_regions.json" in notices and re.fullmatch(r"\d{4}-\d\d-\d\d", REGIONS["made_on"])
