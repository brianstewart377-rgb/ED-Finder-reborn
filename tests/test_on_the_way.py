"""What is worth a stop on the way (edfinder_api/exobiology/along.py), without
a database.

The trip is made up of real places: from Eta Carinae to a system 46 ly off, and
from there 3,155 ly to the nearest station that buys samples. The planets near
it are the real ones of tests/fixtures/exobiology, read as the import would
store them. What PostgreSQL chooses is checked in
tests/test_exobiology_database.py.
"""
from __future__ import annotations

from dataclasses import replace
import json
import math
import os
from pathlib import Path
from typing import Any

import asyncpg
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://exobiology-test.invalid")

from edfinder_api.exobiology import along, flown_past, my_samples, own_visits, regions, sightings, targets  # noqa: E402
from edfinder_api.routers import exobiology as route  # noqa: E402
from tests import test_flown_past as flown  # noqa: E402
from tests.helpers import exobiology_systems as real  # noqa: E402
from tests.helpers import my_journal as j  # noqa: E402
from tests.test_exobiology import MEMBER, NoDatabase, found, site  # noqa: E402, F401
from tests.test_own_visits import own_rows  # noqa: E402
from v3_spansh.contracts import macro_grid_key  # noqa: E402

FIXTURE = Path(__file__).resolve().parents[1] / "apps/web/cypress/fixtures/journeys/exobiology-on-the-way.json"
ADDRESS = "/api/v1/exobiology/on-the-way"
NOW = flown.NOW
# NGC 3324 Sector WU-F c11-1, and where The Pipework is.
CORNER, SELLING = 371145512098, 2957217181161
TRIP = (real.ETA_CARINAE, CORNER, SELLING)


def place(id64: int) -> along.Place:
    record = {**real.records(), **real.stations()}[id64]
    return tuple(record["coords"][axis] for axis in "xyz")


WAY = [place(id64) for id64 in TRIP]


def read(from_ly: float = 0, lines: list[dict[str, Any]] = flown.STORY, way: list[along.Place] = WAY) -> along.Along:
    """What ``along.read`` reads, for a member with these lines in their
    journals, without a database."""
    asked = along.piece(way, from_ly)
    near, _ = real.found_along(flown_past.SPECIES, asked)
    own = flown_past.passed(flown.life_rows(lines))
    visits = own_visits.own_from(own_rows(lines))
    known, walked = sightings.apply(near.planets, sightings.Sightings(life=flown_past.own_life(own)), visits)
    done = flown.sampled_in(lines)
    taken: dict[tuple[int, int], dict[str, Any]] = {}
    for row in j.rows(lines):
        if row["event_type"] == "ScanOrganic" and (at := (int(row["system_id64"]), int(row["body_id"]))) in done:
            taken.setdefault(at, {})[my_samples.species_code(row["payload"]["Species"])] = row["event_timestamp"]
    others = sightings.left_by_others(near.planets, sightings.Sightings(), visits)
    near = replace(near, planets=known, walked=walked, others=others, sampled={
        one.body_pk: taken[at] for one in known if (at := (one.system_id64, one.frontier_body_id)) in taken})
    return along.Along(near, asked, asked.to_ly, True, along.never_sampled(own, near))


# -- the pieces of a way --------------------------------------------------------------


def test_a_way_is_looked_at_piece_by_piece_and_all_of_it():
    whole = math.dist(WAY[0], WAY[1]) + math.dist(WAY[1], WAY[2])
    pieces = [along.piece(WAY, 0)]
    while pieces[-1].to_ly < pieces[-1].way_ly:
        pieces.append(along.piece(WAY, pieces[-1].to_ly))
    assert [round(one.to_ly) for one in pieces] == [500, 1000, 1500, 2000, 2500, 3000, 3201]
    assert pieces[-1].to_ly == pieces[-1].way_ly == pytest.approx(whole)
    # The first goes round the corner.
    first, second = pieces[0].legs
    assert (first.start, second.start) == (WAY[0], WAY[1])
    assert second.begins_ly == first.ly == pytest.approx(math.dist(WAY[0], WAY[1]))
    assert all(one.legs == [second] for one in pieces[1:])
    # No system is in two of them, or left out between them.
    looked_at = [id64 for one in (along.piece(WAY, 0), along.piece(WAY, 500))
                 for id64 in real.found_along(flown_past.SPECIES, one)[0].systems]
    halves = [real.found_along(flown_past.SPECIES, one)[0].systems for one in (
        replace(pieces[0], to_ly=90), replace(pieces[0], from_ly=90))]
    assert [*halves[0], *halves[1]] == looked_at and all(halves)
    # Past the end there is nothing.
    assert along.piece(WAY, whole + 1).legs == []


def test_a_piece_is_never_made_of_many_lines_and_a_stop_made_twice_is_none():
    steps = [(10.0 * n, 0.0, 0.0) for n in range(31)]
    first = along.piece(steps, 0)
    assert (len(first.legs), first.to_ly, first.way_ly) == (along.LEGS_MAX, 200, 300)
    second = along.piece(steps, first.to_ly)
    assert (len(second.legs), second.from_ly, second.to_ly) == (10, 200, 300)
    twice = along.piece([WAY[0], WAY[0], WAY[1], WAY[1]], 0)
    assert len(twice.legs) == 1 and twice.to_ly == twice.way_ly
    assert along.piece([WAY[0], WAY[0]], 0).legs == []


def test_the_cells_hold_every_system_near_the_way_and_are_few():
    for from_ly in (0, 30):
        asked = along.piece(WAY, from_ly)
        cells = set(along.grid_keys_along(asked))
        near, _ = real.found_along(flown_past.SPECIES, asked)
        assert len(near.systems) > 5
        for system in near.systems.values():
            assert macro_grid_key(*(math.floor(value / 10) for value in system.at)) in cells
    # Slantwise through the cells is the most.
    for ahead in ((1, 0, 0), (1, 1, 0), (1, 1, 1), (3, -1, 2)):
        end = tuple(1_000 * part / math.hypot(*ahead) for part in ahead)
        assert 1_000 < len(along.grid_keys_along(along.piece([(3.0, 4.0, 5.0), end], 0))) < 1_400


def test_the_regions_are_those_the_way_goes_through():
    asked = along.piece(WAY, 0)
    assert {regions.at(place) for place in WAY[:2]} <= along.regions_along(asked)
    # A long way through several of them.
    far = along.piece([(0.0, 0.0, 0.0), (0.0, 0.0, 30_000.0)], 4_000)
    assert along.regions_along(far) >= {regions.at((0, 0, z)) for z in range(4_000, 4_500, 50)}


# -- the list -------------------------------------------------------------------------


def test_the_best_paid_come_first_and_each_is_near_the_line():
    answer = route.on_the_way_answer(read(), NOW)
    assert (answer.from_ly, answer.to_ly, round(answer.way_ly)) == (0, 500, 3201)
    assert answer.complete and answer.systems_looked_at == 14
    assert answer.total_stops == len(answer.stops) == 11
    assert {one.evidence for one in answer.stops} == {"known"}
    assert [one.pay_cr for one in answer.stops] == sorted((one.pay_cr for one in answer.stops), reverse=True)
    assert [one.rank for one in answer.stops] == list(range(1, 12))
    assert all(one.distance_ly <= along.REACH_LY and one.jumps == 0 for one in answer.stops)
    assert set(answer.places) == {one.system.id64 for one in answer.stops}
    # The rest of the way has nothing that anybody has reported.
    rest = route.on_the_way_answer(read(500), NOW)
    assert (rest.from_ly, rest.to_ly, rest.total, rest.stops) == (500, 1000, 0, [])


def test_what_only_can_grow_comes_after_what_is_known():
    """As in the target list: pay that nobody has measured the odds of is no
    pay to go by."""
    file = "spansh-species-sightings"
    # Graea Eork WI-T c6-7 and Stock 14 Sector JX-T c3-8.
    way = [tuple(real.records(file)[id64]["coords"][axis] for axis in "xyz") for id64 in (2018802341178, 2293546095922)]
    near, _ = real.found_along(flown_past.SPECIES, along.piece(way, 0), file)
    # Stock 14 Sector JX-T c3-8, as if its planet were of a kind that nobody has measured.
    last = targets.best_paid(flown_past.SPECIES, near, NOW)[-2].system.id64
    near = replace(near, planets=[real.unmeasured(one, {"Biological": 2}) if one.system_id64 == last else one
                                  for one in near.planets])
    stops = targets.best_paid(flown_past.SPECIES, near, NOW)
    assert [one.evidence for one in stops] == [targets.KNOWN] * (len(stops) - 1) + [targets.POSSIBLE] and len(stops) > 2
    assert stops[-1].system.id64 == last
    assert stops[-1].pay_cr > min(one.pay_cr for one in stops)


def test_a_planet_they_flew_past_is_among_them_and_says_when():
    answer = route.on_the_way_answer(read(), NOW)
    named = {target.body_id: target.body_name for stop in answer.stops for target in stop.targets}
    assert {named[body]: when.date().isoformat() for body, when in answer.passed_at.items()} == {
        "Bleia Eork XR-U c19-6 A 5": "2026-12-19", "Bleia Eork YR-U c19-2 1": "2026-03-02"}
    # Their own journals and nobody else's.
    nobodys = route.on_the_way_answer(read(lines=[]), NOW)
    assert nobodys.passed_at == {} and nobodys.total == answer.total


def test_a_planet_with_nothing_left_to_sample_is_not_listed():
    before = route.on_the_way_answer(read(), NOW)
    system, body = flown.C19_2
    story = [*flown.STORY, j.sampled("Stratum Tectonicas", (str(system), body, "", ""), "2026-12-19T19:30:00Z", "Analyse")]
    after = route.on_the_way_answer(read(lines=story), NOW)
    left_out = {target.body_id for stop in before.stops for target in stop.targets} - {
        target.body_id for stop in after.stops for target in stop.targets if not target.sampled_at}
    assert after.total == before.total - 1 and len(left_out) == 1
    assert set(before.passed_at) - set(after.passed_at) == left_out


def test_the_list_is_cut_and_says_how_many_there_are(monkeypatch):
    monkeypatch.setattr(targets, "TARGETS_MAX", 5)
    answer = route.on_the_way_answer(read(), NOW)
    assert answer.total_stops == 11 > len(answer.stops) == len(answer.places)
    assert sum(len(one.targets) for one in answer.stops) <= 5 < answer.total


# -- the address ----------------------------------------------------------------------


@pytest.fixture
def way(site, monkeypatch):  # noqa: F811
    """The address with the real places behind it. ``way.asked`` is what the
    reading was asked for."""
    asked = []

    async def places(_, schema, systems):
        assert schema == "v3_gen_test"
        everything = {**real.records(), **real.stations()}
        # Kept as at nought: a place nobody knows.
        return {id64: place(id64) if id64 != 5 else (0.0, 0.0, 0.0) for id64 in systems if id64 in everything or id64 == 5}

    async def reading(_, schema, species, piece, account_id):
        asked.append((schema, species, piece, account_id))
        return read(piece.from_ly)

    monkeypatch.setattr(targets, "places", places)
    monkeypatch.setattr(along, "read", reading)

    def ask(*systems, **params):
        return site(ADDRESS, way=[str(one) for one in systems], **params)
    ask.asked = asked
    return ask


def test_the_answer_is_for_the_member_and_one_piece(way):
    response = way(*TRIP, from_ly=500)
    assert response.status_code == 200 and response.headers["Cache-Control"] == "private, no-store"
    assert response.json()["from_ly"] == 500
    (schema, species, piece, account), = way.asked
    assert (schema, species, account) == ("v3_gen_test", flown_past.SPECIES, MEMBER)
    assert piece == along.piece(WAY, 500)


def test_a_system_whose_place_nobody_knows_is_passed_over(way):
    assert way(real.ETA_CARINAE, 5, 6, CORNER, "9" * 19, SELLING).status_code == 200
    assert way.asked[0][2] == along.piece(WAY, 0)
    for nowhere in ((real.ETA_CARINAE, 5), (real.ETA_CARINAE, real.ETA_CARINAE)):
        assert way(*nowhere).status_code == 422
    assert way(*TRIP, from_ly=4_000).json()["detail"] == route.PAST_THE_END
    assert len(way.asked) == 1


def test_a_way_from_a_system_that_only_their_own_jump_names(way, monkeypatch):
    async def start_system(_, schema, id64, account_id):
        assert (schema, id64, account_id) == ("v3_gen_test", 7, MEMBER)
        x, y, z = place(real.ETA_CARINAE)
        return {"id64": 7, "name": "Colonia", "x_ly": x, "y_ly": y, "z_ly": z}
    monkeypatch.setattr(targets, "start_system", start_system)
    assert way(7, CORNER, SELLING).status_code == 200 and way.asked[0][2] == along.piece(WAY, 0)
    # One stop left is a way too.
    assert way(7, CORNER).status_code == 200


@pytest.mark.parametrize("systems, params", [
    ((), {}), ((real.ETA_CARINAE,), {}), ((real.ETA_CARINAE, "Sol"), {}), ((1,) * 102, {}),
    (TRIP, {"from_ly": -1}), (TRIP, {"from_ly": "nan"}), (TRIP, {"from_ly": "inf"})])
def test_a_request_past_the_limits_is_refused_before_the_database(way, systems, params):
    assert way(*systems, pool=NoDatabase(may_be_used=False), **params).status_code == 422
    assert way.asked == []


def test_only_members_and_nothing_is_read_for_anyone_else(way):
    assert way(*TRIP, signed_in=False, pool=NoDatabase(may_be_used=False)).status_code == 401
    assert way.asked == []


def test_a_piece_that_takes_too_long_says_what_to_do(way, monkeypatch):
    async def slow(*_):
        raise asyncpg.exceptions.QueryCanceledError("canceling statement due to statement timeout")
    monkeypatch.setattr(along, "read", slow)
    response = way(*TRIP)
    assert response.status_code == 503 and response.headers["Retry-After"] == "30"
    assert response.json()["detail"] == route.WAY_TOO_SLOW


def recorded() -> list[dict[str, Any]]:
    """The first two pieces of the trip."""
    pieces = [read(from_ly) for from_ly in (0, 500)]
    return [route.on_the_way_answer(replace(one, found=real.with_people(one.found)), NOW).model_dump(mode="json")
            for one in pieces]


def test_the_browser_journeys_answers_are_this_codes_own():
    """To record them again:
    PYTHONPATH=apps/api/src:apps/importer/src python -m tests.test_on_the_way"""
    assert json.loads(FIXTURE.read_text(encoding="utf-8")) == recorded()


if __name__ == "__main__":
    FIXTURE.write_text(json.dumps(recorded(), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
