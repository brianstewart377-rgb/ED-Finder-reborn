"""Where players reported a codex entry (edfinder_api/exobiology/codex_places.py),
without a database.

What must hold: the nearest come first, those of the chosen region before all
others; nothing is said of who reported it; and none found is said only where all
of the listener's table has been read. The systems and planets are real, what was
reported there is MADE UP. tests/test_exobiology_database.py reads it from
PostgreSQL.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import uuid

import asyncpg
import pytest

from tests import test_codex as t  # noqa: E402 (sets the API's settings first)
from edfinder_api.exobiology import codex, codex_places, targets  # noqa: E402
from edfinder_api.routers import exobiology_codex as route  # noqa: E402
from tests.helpers import my_codex as c  # noqa: E402

FIXTURE = Path(__file__).resolve().parents[1] / "apps/web/cypress/fixtures/journeys/exobiology-codex-places.json"
ACCOUNT, ETA = uuid.UUID(int=7), 11304103
INNER, OUTER = 18, 35
DAY = datetime(2026, 12, 18, 21, 5, tzinfo=timezone.utc)
# The system, the planet as far as a report named it, and how many days later.
REPORTS = (
    (6131166483162, "LP 634-1 3", INNER, 0), (371011294370, "NGC 3324 Sector UU-F c11-1 2", OUTER, 1),
    (96200463530, None, OUTER, 2), (286915545683, "Bleia Eork XF-L d9-8 B 1", OUTER, 3),
    (1745467937962, "Bleia Eork XR-U c19-6 A 1", OUTER, 4), (389961189971, "NGC 3324 Sector XU-P d5-11 1 a", OUTER, 5),
    (1195645015202, "NGC 3324 Sector UU-F c11-4 4", OUTER, 6))
# Where on the planet, by the reports that had it, as the table keeps them (made up).
SPOTS = {1195645015202: (-12.42, 88.125), 1745467937962: (0.0, -170.5)}


class Site:
    """Stands in for the connection: the galaxy's systems and the listener's rows."""

    def __init__(self, reports=REPORTS, code="Stratum_07_M") -> None:
        self.nameless: set[int] = set()
        self.rows = [{"system_id64": system, "species_code": code, "body_name": body, "region": region,
                      "latitude": SPOTS.get(system, (None, None))[0], "longitude": SPOTS.get(system, (None, None))[1],
                      "seen_at": DAY + timedelta(days=days)} for system, body, region, days in reports]

    def transaction(self, **_):
        return self

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return False

    async def execute(self, *_):
        return None

    async def fetchval(self, statement):
        return True if statement == codex.READY_SQL else 1

    async def fetch(self, statement, *values):
        if statement == codex.PIECE_SQL:
            return [{**one, "seen_at": int(one["seen_at"].timestamp())} for one in self.rows]
        if statement == codex_places.REPORTS_SQL:
            systems, begins = values
            return sorted((one for one in self.rows if one["system_id64"] in systems
                           and one["species_code"].casefold().startswith(begins)),
                          key=lambda one: one["seen_at"], reverse=True)
        return [dict(id64=one, name=c.GALAXY[str(one)].name, **dict(zip(("x_ly", "y_ly", "z_ly"), c.GALAXY[str(one)].at, strict=True)))
                for one in values[0] if one not in self.nameless]


@pytest.fixture
def at_eta(monkeypatch):
    """The member was last seen at Eta Carinae, and nothing is kept from another test."""
    async def last_seen(*_):
        return targets.LastSeen(ETA, "Eta Carinae", DAY, "journal")

    async def places(*_):
        return {ETA: c.GALAXY[str(ETA)].at}
    monkeypatch.setattr(targets, "last_seen", last_seen)
    monkeypatch.setattr(targets, "places", places)
    monkeypatch.setattr(codex, "REPORTED", codex.Reported())
    return monkeypatch


def ask(site: Site, colour: str | None = "m", region: int | None = None) -> codex_places.Places:
    return asyncio.run(codex_places.read(site, "galaxy", ACCOUNT, "stratum_07", colour, region, None))


def recorded() -> dict:
    return route.places_answer(ask(Site())).model_dump(mode="json")


def test_the_browser_journeys_answer_is_this_codes_own(at_eta):
    """To record it again: RECORD=1 with this test, and in apps/web:
    pnpm exec prettier --write cypress/fixtures/journeys/exobiology-codex-places.json"""
    if os.environ.get("RECORD"):
        FIXTURE.write_text(json.dumps(recorded(), indent=2) + "\n", encoding="utf-8")
    assert json.loads(FIXTURE.read_text(encoding="utf-8")) == recorded()


def test_the_nearest_come_first_with_the_planet_where_it_is_known(at_eta):
    found = ask(Site())
    assert found.near == "Eta Carinae" and len(found.places) == codex_places.SHOWN
    away = [one.distance_ly for one in found.places]
    assert away == sorted(away) and away[0] < 40
    assert [one.id64 for one in found.places] == [one[0] for one in sorted(
        REPORTS, key=lambda one: codex_places.math.dist(c.GALAXY[str(one[0])].at, c.GALAXY[str(ETA)].at))][:codex_places.SHOWN]
    told = {one.id64: (one.body_name, one.seen_at) for one in found.places}
    assert told == {system: (body, DAY + timedelta(days=days)) for system, body, _, days in REPORTS if system in told}


def test_the_place_on_the_planet_is_told_where_a_report_had_it(at_eta):
    found = {one.id64: one.spot for one in ask(Site()).places}
    assert found == {system: SPOTS.get(system) for system in found} and set(SPOTS) <= set(found)
    # On the equator is a place too, and both are told or neither.
    told = {one["system_id64"]: (one["latitude"], one["longitude"]) for one in recorded()["places"]}
    assert told["1745467937962"] == (0.0, -170.5) and told["286915545683"] == (None, None)


def test_of_two_reports_from_a_system_the_one_to_fly_there_by_is_told(at_eta):
    """The newest names no planet, and the one before it not where on the planet."""
    system, name = 286915545683, "Bleia Eork XF-L d9-8 B 1"
    site = Site([(system, None, OUTER, 3), (system, name, OUTER, 2), (system, name.replace("B 1", "B 2"), OUTER, 0)])
    site.rows[2].update(latitude=5.5, longitude=6.5)
    place, = ask(site).places
    assert (place.body_name, place.spot, place.seen_at) == ("Bleia Eork XF-L d9-8 B 2", (5.5, 6.5), DAY)
    # A place without a planet is of no use.
    site.rows[2].update(body_name=None)
    place, = ask(site).places
    assert (place.body_name, place.spot) == (name, None)


def test_the_chosen_region_goes_first_and_the_others_only_where_it_has_none(at_eta):
    assert [(one.name, one.region) for one in ask(Site(), region=INNER).places] == [("LP 634-1", INNER)]
    assert {one.region for one in ask(Site(), region=5).places} == {OUTER}


def test_another_colour_is_another_entry(at_eta):
    assert ask(Site(), "k").places == [] and ask(Site(), None).places == []
    # In the same system the colour that was asked for names the planet.
    site = Site([(286915545683, "Bleia Eork XF-L d9-8 B 1", OUTER, 0)])
    site.rows.append({**site.rows[0], "species_code": "Stratum_07_K", "body_name": "Bleia Eork XF-L d9-8 B 2",
                      "seen_at": DAY + timedelta(days=1)})
    at_eta.setattr(codex, "REPORTED", codex.Reported())
    assert [(one.body_name, one.seen_at) for one in ask(site).places] == [("Bleia Eork XF-L d9-8 B 1", DAY)]


def test_a_system_that_the_galaxy_does_not_have_yet_is_left_out(at_eta):
    site = Site()
    site.nameless.add(286915545683)
    found = ask(site)
    assert len(found.places) == codex_places.SHOWN and 286915545683 not in {one.id64 for one in found.places}


def test_where_nobody_knows_where_they_are_the_newest_come_first(at_eta):
    async def nowhere(*_):
        return None
    at_eta.setattr(targets, "last_seen", nowhere)
    found = ask(Site())
    assert found.near is None and {one.distance_ly for one in found.places} == {None}
    assert [one.seen_at for one in found.places] == [DAY + timedelta(days=days) for days in (6, 5, 4, 3, 2)]


def test_none_is_said_of_a_region_only_when_the_whole_table_was_read(at_eta):
    """Read in two looks, as after a start: the first has reports of another region."""
    site = Site()
    every, pieces, look = site.rows, [site.rows[1:], site.rows[:1]], codex.Reported._look

    async def a_piece(self, connection, began):
        site.rows = pieces.pop(0)
        await look(self, connection, began)
        site.rows = every
        return not pieces
    at_eta.setattr(codex.Reported, "_look", a_piece)
    assert ask(site, region=INNER) == codex_places.Places("Eta Carinae", [], still_reading=True)
    # What is there already is shown at once, and the rest once it is read.
    found = ask(site, region=INNER)
    assert [one.name for one in found.places] == ["LP 634-1"] and not found.still_reading


def test_a_table_that_cannot_be_read_says_so_and_one_with_nothing_says_that(at_eta):
    site = Site([])

    async def too_slow(*_):
        raise asyncpg.QueryCanceledError("canceling statement due to statement timeout")
    at_eta.setattr(site, "fetch", too_slow)
    with pytest.raises(codex_places.NotRead):
        ask(site)
    assert ask(Site([])) == codex_places.Places("Eta Carinae", [])


# -- the address --------------------------------------------------------------------------

get = t.get


@pytest.fixture
def address(get, at_eta):
    """Asks it with these values: the fixture ``get`` has the members and the pool."""
    async def galaxy(_):
        return "galaxy"

    async def nobody(*_):
        return None
    at_eta.setattr(route, "current_generation_schema", galaxy)
    at_eta.setattr(route, "_whose", nobody)

    def answers(read, signed_in=True, **query):
        at_eta.setattr(codex_places, "read", read)
        return get(None, signed_in, "/places", query)
    return answers


def test_the_address_is_for_members_and_goes_by_their_own_place(address):
    asked = []

    async def reads(_, *values):
        asked.append(values)
        return codex_places.Places("Eta Carinae", [])
    assert address(reads, signed_in=False, species="stratum_07").status_code == 401 and asked == []
    response = address(reads, species="stratum_07", colour="m", region=35)
    assert response.json() == {"near": "Eta Carinae", "places": [], "still_reading": False}
    assert asked == [("galaxy", ACCOUNT, "stratum_07", "m", 35, None)]
    assert response.headers["cache-control"] == "private, no-store"
    for wrong in ({"species": "Stratum%"}, {"species": "stratum_07", "region": 43}, {}):
        assert address(reads, **wrong).status_code == 422


@pytest.mark.parametrize("trouble", [asyncpg.exceptions.QueryCanceledError("canceled"), codex_places.NotRead()])
def test_reports_that_cannot_be_read_say_so(address, trouble):
    async def reads(*_):
        raise trouble
    response = address(reads, species="stratum_07")
    assert response.status_code == 503 and "could not be read" in response.json()["detail"]
