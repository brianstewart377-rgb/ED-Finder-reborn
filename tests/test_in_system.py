"""What lives in one system (exobiology/in_system.py), on real systems of tests/fixtures/exobiology.

tests/test_exobiology_database.py holds the reading to the same records on PostgreSQL.
"""
from __future__ import annotations

from dataclasses import replace
from datetime import timedelta
import json
import os
from typing import Any

import pytest

os.environ.setdefault("CORS_ORIGINS", "https://exobiology-test.invalid")

from edfinder_api.exobiology import all_life, in_system, ranking, targets  # noqa: E402
from edfinder_api.routers import exobiology as route  # noqa: E402
from tests.helpers import exobiology_systems as real  # noqa: E402
from tests.test_exobiology import JOURNEYS, NoDatabase, found, site  # noqa: E402,F401 - the address and who asks

SIGHTINGS = "spansh-species-sightings"
# Seven kinds of life on one planet, all on its map; two more planets with life that is counted.
SEVEN, MARKS = 492855872155, "Stock 14 Sector GW-W d1-14 "
# One planet whose life was counted, and four where nobody has.
UNCOUNTED = 2568424002874
# What the page's own tests have: the first, and one with life on one planet and two not counted.
FIXTURES = {"exobiology-system.json": SEVEN, "exobiology-system-not-counted.json": 2293546095922}


def life_of(id64: int, name: str = SIGHTINGS, **change) -> dict[str, in_system.Planet]:
    found_ = replace(real.system_alone(id64, name), **change)
    system = found_.systems[id64].name
    return {one.planet.name.removeprefix(f"{system} "): one for one in in_system.planets(found_, real.RECORDED)}


def test_every_planet_is_told_with_what_is_known_of_it():
    planets = life_of(SEVEN)
    assert [(name, one.signals) for name, one in planets.items()] == [("A 4", 7), ("A 7", 3), ("A 8", 4)]
    # By its map and by what was logged; the best paid first.
    first = planets["A 4"]
    assert [kind.name for kind in first.kinds][:3] == ["Stratum Tectonicas", "Cactoida Vermis", "Tussock Virgam"]
    assert len(first.kinds) == 7 and all(kind.known for kind in first.kinds)
    # The very planet the target list has, with the same figures.
    near, = [one for one in targets.judged(in_system.SPECIES, real.found_near(
        in_system.SPECIES, start=SEVEN, radius_ly=1, name=SIGHTINGS), real.RECORDED)]
    assert first.target == near and first.all_life == near.all_life
    # Nothing well paid is likely on the others, and what they pay is said all the same.
    for name in ("A 7", "A 8"):
        one = planets[name]
        assert one.target is None and one.all_life.most_cr > one.all_life.least_cr > 1_000_000
        assert [(kind.name, kind.known) for kind in one.kinds] == [("Bacterium Aurasus", False)]


def test_a_planet_whose_life_nobody_counted_is_told_as_that():
    planets = life_of(UNCOUNTED)
    assert [name for name, one in planets.items() if one.signals is None] == ["A 5", "A 11", "B 4"]
    assert all(one.kinds == [] and one.all_life is None for one in planets.values() if one.signals is None)


def test_one_that_cannot_be_landed_on_or_was_found_empty_is_not_told():
    whole = real.system_alone(SEVEN, SIGHTINGS)
    first, second, third = whole.planets
    told = life_of(SEVEN, planets=[
        first, replace(second, is_landable=False, updated_at=real.RECORDED),
        replace(third, signals={"Geological": 2}, genera=frozenset())])
    assert list(told) == ["A 4"]
    # Before 29 November 2022 the old game said so of every planet with air.
    old = replace(second, is_landable=False, updated_at=real.RECORDED - timedelta(days=2000))
    assert list(life_of(SEVEN, planets=[first, old])) == ["A 4", "A 7"]


def test_what_the_member_has_sampled_is_counted_and_a_planet_is_done_with_the_last_of_it():
    third = next(one for one in real.system_alone(SEVEN, SIGHTINGS).planets if one.name == f"{MARKS}A 7")
    kinds = {"bacterial_01": real.RECORDED, "fungoids_03": real.RECORDED, "tussocks_01": real.RECORDED}
    two = dict(list(kinds.items())[:2])
    for mine, done in ((two, False), (kinds, True)):
        one = life_of(SEVEN, sampled={third.body_pk: mine})["A 7"]
        assert (len(one.sampled), one.done) == (len(mine), done)
        assert {all_life._SPECIES[code]["name"] for code in mine} == {kind.name for kind in one.kinds if kind.known}


def test_the_address(site, monkeypatch):  # noqa: F811
    async def start_system(_, _schema, id64):
        return {"id64": id64, "name": "Stock 14 Sector GW-W d1-14", "x_ly": 1.0, "y_ly": 2.0, "z_ly": 3.0} if id64 == SEVEN else None

    async def read(_, schema, account_id, start):
        asked.append((schema, account_id, start["id64"]))
        return real.system_alone(SEVEN, SIGHTINGS), population[0]

    asked: list = []
    population: list = [1_000]
    monkeypatch.setattr(targets, "start_system", start_system)
    monkeypatch.setattr(in_system, "read", read)
    address = f"/api/v1/exobiology/system/{SEVEN}"
    answer = site(address)
    assert answer.status_code == 200 and answer.headers["cache-control"] == "private, no-store"
    told = answer.json()
    assert told["system"] == {"id64": str(SEVEN), "name": "Stock 14 Sector GW-W d1-14"}
    # People live there; a station or a building site and nobody yet; nothing of either.
    for population[0], said in ((1_000, (True, False)), (0, (True, True)), (None, (False, False))):
        here = site(address).json()
        assert (here["lived_in"], here["nobody_lives_yet"]) == said
    asked[1:] = []
    first, second, _ = told["planets"]
    assert (first["body_name"], first["biological_signals"], first["done"], first["sampled"]) == (f"{MARKS}A 4", 7, False, 0)
    assert first["target"]["all_life"] == first["all_life"] and first["target"]["body_id"] == first["body_id"]
    assert first["all_life"]["least_with_bonus_cr"] == 5 * first["all_life"]["least_cr"]
    assert second["kinds"] == [{"name": "Bacterium Aurasus", "known": False}] and second["target"] is None
    assert asked == [("v3_gen_test", asked[0][1], SEVEN)]
    # Nobody is told without signing in, and nothing is asked for a number that is none.
    closed = NoDatabase(may_be_used=False)
    assert site(address, signed_in=False, pool=closed).status_code == 401
    assert site("/api/v1/exobiology/system/abc", pool=closed).status_code == 422
    assert site(f"/api/v1/exobiology/system/{'9' * 19}", pool=closed).status_code == 422
    assert site("/api/v1/exobiology/system/1").status_code == 404
    assert len(asked) == 1


def test_the_bonus_is_judged_as_for_a_target():
    first = life_of(SEVEN)["A 4"]
    assert (first.walked, first.bonus) == (first.target.walked, first.target.bonus)
    walked = life_of(SEVEN, walked={first.planet.body_pk: ranking.Walked("yes", real.RECORDED)})["A 4"]
    assert walked.walked.state == "yes" and walked.bonus.chance < first.bonus.chance


@pytest.mark.parametrize("name, words", [("PLANETS_SQL", "LIMIT $4"), ("PEOPLE_SQL", "$1")])
def test_only_one_system_is_read(name, words):
    statement = getattr(in_system, name)
    assert "system_id64 = $1" in statement and words in statement


def recorded(id64: int) -> dict[str, Any]:
    whole = real.system_alone(id64, SIGHTINGS)
    return route.system_answer(route.ExobiologyPlace(id64=str(id64), name=whole.systems[id64].name), real.with_people(whole),
                               None, real.RECORDED).model_dump(mode="json")


@pytest.mark.parametrize("name", FIXTURES)
def test_the_pages_answers_are_this_codes_own(name):
    """To record them again:
    PYTHONPATH=apps/api/src:apps/importer/src python -m tests.test_in_system"""
    assert json.loads((JOURNEYS / name).read_text(encoding="utf-8")) == recorded(FIXTURES[name])


if __name__ == "__main__":
    for name_, id64_ in FIXTURES.items():
        (JOURNEYS / name_).write_text(json.dumps(recorded(id64_), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
