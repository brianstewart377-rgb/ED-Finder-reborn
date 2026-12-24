"""What a member's own journals say of a planet, told apart from what others did
there (edfinder_api/exobiology/own_visits.py), without a database.

The lines are real ones of the game's, CHANGED to other real planets and times
(tests/helpers/my_journal.py), and to say what a scan says since the game writes
``WasFootfalled``. ``own_rows`` is the statement's choosing a second time;
tests/test_exobiology_database.py holds the two together on PostgreSQL.
"""
from __future__ import annotations

from dataclasses import replace
from datetime import datetime, timedelta
import os
from typing import Any

import pytest

os.environ.setdefault("CORS_ORIGINS", "https://exobiology-test.invalid")

from edfinder_api.exobiology import own_visits, ranking, rules, sightings, targets  # noqa: E402
from tests.helpers import exobiology_systems as real  # noqa: E402
from tests.helpers import my_journal as j  # noqa: E402

STRATUM = rules.CHOICES[rules.STRATUM].species
NOW = real.RECORDED
# Nothing of it was reported by anybody in two years.
PLACE = j.YR_U_3
CAME, LANDED, LEFT = "2026-12-10T19:00:00Z", "2026-12-10T19:20:00Z", "2026-12-10T19:50:00Z"
A_MAP, A_COUNT = j.real("SAASignalsFound", "2022-07-01"), j.real("FSSBodySignals", "2022-03-17")
FIRST_OF_TWO, OTHER = "Stratum Tectonicas", "Bacterium Aurasus"


def scan(at: str, walked: bool | None = False, mapped: bool | None = False) -> dict[str, Any]:
    return j.changed(j.PLANET, at, SystemAddress=int(PLACE[0]), BodyID=PLACE[1], WasFootfalled=walked, WasMapped=mapped)


def count(at: str) -> dict[str, Any]:
    return j.changed(A_COUNT, at, SystemAddress=int(PLACE[0]), BodyID=PLACE[1])


def surface_map(at: str) -> dict[str, Any]:
    return j.changed(A_MAP, at, SystemAddress=int(PLACE[0]), BodyID=PLACE[1])


def own_rows(lines: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The lines as ``OWN_SQL`` gives them."""
    planets: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for row in j.rows(lines):
        if row["event_type"] in own_visits._EVENTS and row["body_id"] is not None:
            planets.setdefault((row["system_id64"], row["body_id"]), []).append(row)

    def first(rows, *kinds):
        return min((row["event_timestamp"] for row in rows if row["event_type"] in kinds), default=None)

    def said(rows, field):
        return next(((row["payload"][field], row["event_timestamp"]) for row in rows if row["event_type"] == "Scan"
                     and isinstance(row["payload"].get(field), bool)), (None, None))

    found = []
    for (system, body), rows in planets.items():
        walked, mapped = said(rows, "WasFootfalled"), said(rows, "WasMapped")
        down = [row for row in rows if row["event_type"] != "Disembark" or row["payload"].get("OnPlanet") is True]
        found.append({
            "first_at": min(row["event_timestamp"] for row in rows),
            "system_id64": system, "body_id": body, "was_walked": walked[0], "was_walked_at": walked[1],
            "was_mapped": mapped[0], "was_mapped_at": mapped[1],
            "been_down_at": first(down, "ScanOrganic", "Touchdown", "Disembark"),
            "mapped_at": first(rows, "SAAScanComplete", "SAASignalsFound"),
            "counted_at": first(rows, "FSSBodySignals", "SAASignalsFound"),
            "species": sorted({row["payload"]["Species"] for row in rows if row["event_type"] == "ScanOrganic"}) or None,
            "landable": any(row["event_type"] == "Scan" and row["payload"].get("Landable") is True for row in rows)})
    return found


def when(at: str) -> datetime:
    return j.written_at({"timestamp": at})


def target(lines: list[dict[str, Any]], **feed: Any) -> targets.Target:
    """The planet on the list of a member with these lines, once the feed has
    said this of it."""
    found = real.found_near(STRATUM)
    where = {"system_id64": int(PLACE[0]), "body_id": PLACE[1], "body_name": None}
    said = sightings.Sightings(**{table: [{**where, **row} for row in rows] for table, rows in feed.items()})
    own = own_visits.own_from(own_rows(lines))
    known, walked = sightings.apply(found.planets, said, own)
    found = replace(found, planets=known, walked=walked, others=sightings.left_by_others(found.planets, said, own))
    return next(one for stop in targets.ranked(STRATUM, found, 30, NOW) for one in stop.targets
                if one.planet.system_id64 == int(PLACE[0]) and one.planet.frontier_body_id == PLACE[1])


def flags(walked: bool | None, first: str | None = None, free: str | None = None, mapped: bool | None = None) -> dict:
    return {"walked": walked, "first_seen_walked_at": first and when(first), "last_seen_free_at": free and when(free),
            "mapped": mapped}


def sampled(species: str, at: str) -> dict[str, Any]:
    return {"species_code": species, "origin": "sampled", "source_record_ts": when(at)}


def life(at: str, origin: str = "system_scan", genera: list[str] | None = None) -> dict[str, Any]:
    return {"biological_count": 2, "origin": origin, "genera": genera, "source_record_ts": when(at)}


def test_their_own_sample_does_not_make_it_walked_on_for_the_species_they_left():
    """The view says walked on from the first sample that anybody sends, theirs too."""
    lines = [scan(CAME), j.sampled(OTHER, PLACE, LANDED, "Log"), j.sampled(OTHER, PLACE, LEFT)]
    feed = {"flags": [flags(True, first=LANDED, free=CAME)], "seen": [sampled("Bacterial_01_A", LANDED)]}
    assert target([], **feed).walked == ranking.Walked("yes", when(LANDED))
    mine = target(lines, **feed)
    assert mine.walked == ranking.Walked("no", when(CAME), visited_since=False) and mine.bonus.chance > 0.99
    # The feed has only the walk, or the scan did not say yet: not known is not "yes".
    untold = target([scan(CAME, walked=None), *lines[1:]], flags=[flags(True, first=LANDED)])
    assert untold.walked == ranking.Walked()


def test_somebody_else_who_walked_there_is_told_apart_from_them():
    lines = [scan(CAME), j.sampled(OTHER, PLACE, LANDED)]
    before = "2026-12-01T19:00:00Z"
    assert target(lines, flags=[flags(True, first=before)]).walked == ranking.Walked("yes", when(before))
    # A species they never touched, by whom else?
    feed = {"flags": [flags(True, first=LANDED)],
            "seen": [sampled("Bacterial_01_A", LANDED), sampled("Stratum_07_K", LEFT)]}
    assert target(lines, **feed).walked.state == "yes"
    # They only flew by.
    assert target(lines[:1], flags=[flags(True, first=LANDED)]).walked.state == "yes"


@pytest.mark.parametrize("lines, state", [
    ([scan(CAME)], "no"),
    ([scan(CAME, walked=True)], "yes"),
    ([scan(CAME, walked=None)], "unknown"),
    # Said only after they had been down: that was them, perhaps.
    ([j.sampled(OTHER, PLACE, CAME), scan(LEFT, walked=True)], "unknown"),
    # The first word counts.
    ([scan(CAME), j.sampled(OTHER, PLACE, LANDED), scan(LEFT, walked=True)], "no"),
    ([scan(CAME, walked=None), scan(LEFT)], "no"),
])
def test_their_own_first_scan_says_how_it_stood(lines, state):
    """With nothing from the feed: a journal from before the site listened."""
    walked = target(lines).walked
    assert walked.state == state
    assert walked.seen_at == {"no": when(LEFT) if len(lines) == 2 and lines[0].get("WasFootfalled") is None
                              and lines[0]["event"] == "Scan" else when(CAME),
                              "yes": when(CAME), "unknown": None}[state]


def test_what_only_they_counted_or_mapped_is_no_sign_of_somebody_else():
    untouched = target([])
    assert untouched.bonus.basis == "nothing_recent"
    heard = {"life": [life(LANDED)]}
    assert target([], **heard).bonus.basis == "signals"
    assert target([count(CAME)], **heard).bonus == untouched.bonus
    # What was counted before they came was counted by somebody.
    assert target([count(LEFT)], **heard).bonus.basis == "signals"
    # The map: theirs, where the first scan said that there was none.
    heard = {"life": [life(LANDED, "surface_map", ["Stratum"])], "flags": [flags(None, mapped=True)]}
    unsaid = scan(CAME, walked=None)
    assert target([], **heard).bonus.basis == "mapped"
    assert target([unsaid, count(CAME), surface_map(LANDED)], **heard).bonus == untouched.bonus
    assert target([{**unsaid, "WasMapped": True}, count(CAME), surface_map(LANDED)], **heard).bonus.basis == "mapped"
    # It is there all the same, and known to them.
    assert target([unsaid, surface_map(LANDED)], **heard).finds[0].likely.basis == "genus_list"


def test_their_own_scan_next_door_is_not_somebody_lately():
    """Their scans reach the galaxy's record as anybody's do, and the record says only when."""
    system = int(PLACE[0])
    found = real.found_near(STRATUM)
    around = found.neighbours[system]
    next_door = next(one for one in around.values() if one.kind == "planet" and one.frontier_body_id != PLACE[1])
    reported = replace(next_door, updated_at=when(LANDED))
    found = replace(found, neighbours={**found.neighbours, system: {**around, next_door.body_pk: reported}})

    def basis(line: dict[str, Any]) -> str:
        own = own_visits.own_from(own_rows([j.changed(line, line["timestamp"], BodyID=next_door.frontier_body_id)]))
        theirs = own_visits.reported_by_them(system, found.neighbours[system], own)
        return next(one.bonus.basis for stop in targets.ranked(STRATUM, replace(found, own_reports=theirs), 30, NOW)
                    for one in stop.targets if one.planet.system_id64 == system)

    assert basis(scan(CAME)) == "nothing_recent"
    # Reported before they came: by somebody.
    assert basis(scan(LEFT)) == "recent_upload"


def test_what_they_logged_themself_does_not_end_the_certainty():
    lines = [scan(CAME), j.sampled(FIRST_OF_TWO, PLACE, LANDED, "Log"), surface_map(LANDED)]
    feed = {"flags": [flags(False, free=CAME)], "life": [life(LANDED, "surface_map", ["Stratum"])]}
    theirs = {**sampled("Stratum_07_K", LANDED), "origin": "codex"}
    assert target([], **feed, seen=[theirs]).walked.visited_since
    assert not target(lines, **feed, seen=[theirs]).walked.visited_since
    assert target(lines, **feed, seen=[{**theirs, "species_code": "Tussocks_03_K"}]).walked.visited_since


def test_a_line_with_no_number_is_passed_over():
    (row,) = own_rows([scan(CAME)])
    assert own_visits.own_from([{**row, "system_id64": "x"}, {**row, "body_id": "-1"}]) == {}
    assert own_visits.own_from([row])[int(PLACE[0]), PLACE[1]] == own_visits.Own(
        was_walked=False, was_walked_at=when(CAME), was_mapped=False, first_at=when(CAME))


def test_a_fresh_word_of_their_own_fades_as_any_other():
    old = target([scan("2025-12-22T02:00:00Z")]).bonus
    assert old.basis == "not_walked_on"
    half = ranking.bonus(ranking.Walked("no", NOW - timedelta(days=365)), "recent_upload", NOW,
                         target([]).planet)
    assert old.chance == pytest.approx(half.chance)


def test_their_own_scan_or_being_down_there_says_that_it_can_be_landed_on():
    """Whatever the galaxy's record says, and however new it is."""
    found = real.found_near(STRATUM)
    planet = next(one for one in found.planets if (one.system_id64, one.frontier_body_id) == (int(PLACE[0]), PLACE[1]))
    refused = replace(planet, is_landable=False, updated_at=NOW)

    def known(*lines):
        return sightings.apply([refused], sightings.Sightings(), own_visits.own_from(own_rows(list(lines))))[0][0]

    assert known().is_landable is False and known(count(CAME)).is_landable is False
    assert known({**scan(CAME), "Landable": False}).is_landable is False
    assert known({**scan(CAME), "Landable": True}).is_landable is True
    assert known(j.sampled(OTHER, PLACE, LANDED, "Log")).is_landable is True
