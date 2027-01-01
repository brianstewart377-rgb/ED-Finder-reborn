"""What lives in one system (exobiology/in_system.py), on real systems of tests/fixtures/exobiology.

tests/test_exobiology_database.py holds the reading to the same records on PostgreSQL.
"""
from __future__ import annotations

import asyncio
from dataclasses import replace
from datetime import timedelta
import json
import os
from typing import Any
import uuid

import pytest

os.environ.setdefault("CORS_ORIGINS", "https://exobiology-test.invalid")

from edfinder_api.exobiology import all_life, in_system, my_samples, ranking, targets, unsold_now  # noqa: E402
from edfinder_api.routers import exobiology as route  # noqa: E402
from tests.helpers import exobiology_systems as real, my_journal as j  # noqa: E402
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


def before(species: str, body: int, fate: str, day: int = 1) -> my_samples.Before:
    row, = j.rows([j.sampled(species, (str(SEVEN), body, "", ""), f"2026-12-{day:02}T12:00:00Z")])
    return my_samples.Before(my_samples._sample(row, 3, None), fate)


def test_what_became_of_each_sample_is_told_with_its_planet():
    """Sold, on board or lost, from every PC: by the game's number of the planet."""
    whole = real.system_alone(SEVEN, SIGHTINGS)
    third = next(one for one in whole.planets if one.name == f"{MARKS}A 7")
    told = route.system_answer(
        route.ExobiologyPlace(id64=str(SEVEN), name="Stock 14 Sector GW-W d1-14"), whole, None, real.RECORDED,
        before={str(third.frontier_body_id): [before("Bacterium Aurasus", third.frontier_body_id, "sold"),
                                              before("Tussock Ventusa", third.frontier_body_id, "lost", 2)]})
    kinds = {one.body_name.removeprefix(MARKS): [(kind.name, kind.fate) for kind in one.sampled_kinds] for one in told.planets}
    assert kinds == {"A 4": [], "A 7": [("Bacterium Aurasus", "sold"), ("Tussock Ventusa", "lost")], "A 8": []}


def test_of_each_commander_the_surest_word_is_said_of_a_species(monkeypatch):
    first, second = uuid.uuid4(), uuid.uuid4()
    theirs = {first: [before("Bacterium Aurasus", 7, "lost"), before("Tussock Ventusa", 7, "sold", 2)],
              second: [before("Bacterium Aurasus", 7, "sold", 3), before("Tussock Ventusa", 7, "on_board", 4),
                       before("Tussock Ventusa", 9, "gone", 5)]}

    async def of(_, account_id, commander_id):
        # One that could not be worked out says nothing.
        return theirs.get(commander_id) and my_samples.OnBoard(0, 0, None, before={str(SEVEN): tuple(theirs[commander_id])})
    monkeypatch.setattr(unsold_now, "of", of)
    found = asyncio.run(unsold_now.before_in(None, uuid.uuid4(), [first, second, uuid.uuid4()], SEVEN))
    assert {body: [(one.sample.species, one.fate) for one in each] for body, each in found.items()} == {
        "7": [("bacterial_01", "lost"), ("tussocks_02", "sold"), ("bacterial_01", "sold"), ("tussocks_02", "on_board")],
        "9": [("tussocks_02", "gone")]}
    # And whose each is: what one has on board hides nothing of the other's.
    assert [one.commander_id for one in found["7"]] == [first, first, second, second]
    # One that was lost and taken again is one.
    theirs[first] = [before("Bacterium Aurasus", 7, "lost"), before("Bacterium Aurasus", 7, "on_board", 2)]
    again = asyncio.run(unsold_now.before_in(None, uuid.uuid4(), [first], SEVEN))
    assert [(one.sample.species, one.fate) for one in again["7"]] == [("bacterial_01", "on_board")]
    assert asyncio.run(unsold_now.before_in(None, uuid.uuid4(), [first], SEVEN + 1)) == {}


# The first system on the page's list near Eta Carinae: two planets where Stratum Tectonicas is likely by their make.
BY_CHANCE, DUMPS = int(j.YU_P_D4[0]), "spansh-system-dumps"


def test_where_they_sampled_before_a_planet_they_left_is_no_target_and_its_life_is_told_as_ever():
    """As on the list of targets (tests/test_plugin_targets.py): they were there, and what was only a chance
    then is not offered now."""
    before = life_of(BY_CHANCE, DUMPS)
    assert sorted(name for name, one in before.items() if one.target is not None) == ["D 4", "D 6"]
    assert not any(targets.after_a_visit(before[name].target) for name in ("D 4", "D 6"))
    taken = before["D 4"].planet
    after = life_of(BY_CHANCE, DUMPS, been=frozenset({BY_CHANCE}), sampled={taken.body_pk: {"stratum_07": real.RECORDED}})
    assert list(after) == list(before)
    # The one they sampled says so; the one they left is no target, and is told as before.
    assert after["D 4"].target.sampled_at == real.RECORDED and after["D 6"].target is None
    assert (after["D 6"].signals, after["D 6"].kinds, after["D 6"].walked) == (before["D 6"].signals, before["D 6"].kinds, before["D 6"].walked)
    # What a map names there stays a target.
    mapped = replace(before["D 6"].planet, signals={"Biological": 2}, signals_at=real.RECORDED, genera=frozenset({"Stratum", "Bacterium"}))
    found_ = real.system_alone(BY_CHANCE, DUMPS)
    named = life_of(BY_CHANCE, DUMPS, been=frozenset({BY_CHANCE}), sampled={taken.body_pk: {"stratum_07": real.RECORDED}},
                    planets=[mapped if one.body_pk == mapped.body_pk else one for one in found_.planets])
    assert named["D 6"].target is not None and named["D 6"].target.sampled_at is None
    # And so does a planet where they died with a sample unsold: it is there to take again.
    lost = life_of(BY_CHANCE, DUMPS, been=frozenset({BY_CHANCE}), sampled={taken.body_pk: {"stratum_07": real.RECORDED}},
                   lost=frozenset({before["D 6"].planet.body_pk}))
    assert lost["D 6"].target == before["D 6"].target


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
    assert all(one["sampled_kinds"] == [] for one in told["planets"])
    # Nobody is told without signing in, and nothing is asked for a number that is none.
    closed = NoDatabase(may_be_used=False)
    assert site(address, signed_in=False, pool=closed).status_code == 401
    assert site("/api/v1/exobiology/system/abc", pool=closed).status_code == 422
    assert site(f"/api/v1/exobiology/system/{'9' * 19}", pool=closed).status_code == 422
    assert site("/api/v1/exobiology/system/1").status_code == 404
    assert len(asked) == 1
    # What became of their samples is asked only where they have one there, of their own commanders.
    whole, mine = real.system_alone(SEVEN, SIGHTINGS), uuid.uuid4()
    third = next(one for one in whole.planets if one.name == f"{MARKS}A 7")

    async def been(_, schema, account_id, start):
        return replace(whole, been=frozenset({SEVEN}), sampled={third.body_pk: {"bacterial_01": real.RECORDED}}), None

    async def commanders(_, account_id):
        return [{"commander_id": mine}] if account_id == asked[0][1] else []

    async def before_in(_, account_id, whose, system):
        assert (account_id, whose, system) == (asked[0][1], [mine], SEVEN)
        return {str(third.frontier_body_id): [before("Bacterium Aurasus", third.frontier_body_id, "sold")]}
    monkeypatch.setattr(in_system, "read", been)
    monkeypatch.setattr(route, "verified_commanders", commanders)
    monkeypatch.setattr(unsold_now, "before_in", before_in)
    assert [one["sampled_kinds"] for one in site(address).json()["planets"]] == [
        [], [{"name": "Bacterium Aurasus", "fate": "sold", "commander": None, "journal_fid": None}], []]


def test_with_two_commanders_it_is_said_whose_sample_it_is():
    whole, first, second = real.system_alone(SEVEN, SIGHTINGS), uuid.uuid4(), uuid.uuid4()
    third = next(one for one in whole.planets if one.name == f"{MARKS}A 7")
    both = [{"commander_id": first, "commander_name": "Test Commander One", "journal_fid": "F1000001"},
            {"commander_id": second, "commander_name": "Test Commander Two", "journal_fid": "F1000003"}]
    theirs = {str(third.frontier_body_id): [replace(before("Bacterium Aurasus", third.frontier_body_id, "on_board"), commander_id=second)]}

    def whose(commanders: list[dict]) -> list[tuple]:
        told = route.system_answer(route.ExobiologyPlace(id64=str(SEVEN), name="Stock 14 Sector GW-W d1-14"), whole, None, real.RECORDED,
                                   before=theirs, commanders=commanders)
        return [(kind.commander, kind.journal_fid) for one in told.planets for kind in one.sampled_kinds]
    assert whose(both) == [("Test Commander Two", "F1000003")]
    # With one commander nobody has to be told apart.
    assert whose(both[1:]) == [(None, None)]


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
