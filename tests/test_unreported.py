"""Systems that nobody has reported (edfinder_api/exobiology/unreported.py and
known_by_name.py) and their address, without a database.

The names, numbers and places are real ones from Spansh
(tests/fixtures/exobiology/README.md, spansh-names.json and
spansh-known-by-name.json); a connection made up here holds them as the table of
systems does. What PostgreSQL makes of the
statements is checked in tests/test_exobiology_database.py.
"""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from dataclasses import replace
from datetime import datetime, timezone
import json
import math
import os
from pathlib import Path
import random
import uuid

import asyncpg
from fastapi import FastAPI
import httpx
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://exobiology-test.invalid")

from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter, settings  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.exobiology import known_by_name, people, sightings, targets, unreported  # noqa: E402
from edfinder_api.routers import exobiology_unreported as route  # noqa: E402
from tests.helpers import exobiology_systems as real  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
NAMES = json.loads((ROOT / "tests/fixtures/exobiology/spansh-names.json").read_text(encoding="utf-8"))
FIXTURE = ROOT / "apps/web/cypress/fixtures/journeys/exobiology-unreported.json"
# Every system within 50 ly of the same place, with how many stars and planets it has on record.
AROUND = json.loads((ROOT / "tests/fixtures/exobiology/spansh-known-by-name.json").read_text(encoding="utf-8"))
ADDRESS = "/api/v1/exobiology/unreported"
MEMBER = uuid.UUID(int=7)
START = NAMES["near"]["start"]
COLONIA = "3238296097059"
# Two of the numbers missing near it, and one that is there.
MISSING, ANOTHER, KNOWN = "Hypou Aim YF-W c15-0", "Hypou Aim YF-W c15-1", "Hypou Aim YF-W c15-14"


def names(part: str) -> dict[int, str]:
    return dict(map(tuple, NAMES[part]["systems"]))


def around(*more) -> list[targets.System]:
    """The systems of ``AROUND`` with nothing on record, the nearest first, and ``more`` as if they were too."""
    return [targets.System(id64, name, math.dist(at, START["at"]), tuple(at))
            for id64, name, *at, bodies in (*AROUND["systems"], *more) if not bodies]


def box_of(id64: int, distance_ly: float = 0) -> tuple[unreported.Box, int]:
    """The box and the number that an id64 says: the sums the other way round."""
    assert id64 & 7 == unreported.SIZE
    at, rest = [], id64 >> 3
    for bits in (7, 6, 7):
        box, sector, rest = rest & 31, rest >> 5 & (1 << bits) - 1, rest >> 5 + bits
        at.append(sector * 32 + box)
    return unreported.Box((at[2], at[1], at[0]), distance_ly), rest


def found_in(systems: dict[int, str]) -> list[unreported.Unreported]:
    return unreported.unreported(sorted({box_of(id64)[0] for id64 in systems}, key=lambda one: one.at), systems)


# -- the sums ---------------------------------------------------------------------------


def test_the_id64_and_the_name_of_every_real_system_come_out_right():
    """All 170 near Hypou Aim LX-L d7-104 and all 264 of one box near Colonia,
    in several sectors, with and without a second number."""
    for part, sectors in (("near", {"Hypou Aim", "Qieduia"}), ("near-colonia", {"Eol Prou"})):
        seen = set()
        for id64, name in names(part).items():
            box, number = box_of(id64)
            assert box.id64(number) == id64
            assert name.endswith(f" {box.suffix(number)}"), name
            seen.add(name.removesuffix(f" {box.suffix(number)}"))
        assert sectors <= seen
    assert box_of(67812729410)[0].suffix(131) == "IL-N c7-131"
    # No second number: "c11", as in a real name (Plio Aip IF-A c23).
    assert box_of(6413090855426)[0].suffix(11) == "IF-A c11"


def test_a_system_is_in_the_box_its_number_says():
    """Every c system near Eta Carinae, where Spansh has it."""
    checked = 0
    for id64, record in real.records().items():
        if id64 & 7 != unreported.SIZE:
            continue
        place = [record["coords"][axis] for axis in "xyz"]
        box, _ = box_of(id64)
        assert [math.floor((value - corner) / 40) for value, corner in zip(place, unreported.CORNER, strict=True)] == list(box.at)
        checked += 1
    assert checked > 10


def test_what_is_missing_is_below_a_number_that_is_known():
    systems = names("near")
    found = found_in(systems)
    assert len(found) == unreported.BOXES_NAMED
    for one in found:
        numbers = {box_of(id64)[1]: name for id64, name in one.systems.items()}
        assert not one.systems.keys() & systems.keys() and max(numbers) < one.highest
        assert one.box.id64(one.highest) in systems
        assert one.missing + one.known == one.highest
        assert all(name.startswith(one.name) and name.endswith(str(number)) for number, name in numbers.items())
        assert not set(one.systems.values()) & set(systems.values())


def test_near_colonia_a_box_holds_more_than_are_looked_at():
    systems = names("near-colonia")
    # Of its first 64 numbers nearly all are known: too full to say anything.
    assert found_in(systems) == []
    # With only every fifth one known, as elsewhere.
    few = {id64: name for id64, name in systems.items() if box_of(id64)[1] % 5 == 0}
    (one,) = found_in(few)
    assert (one.name, one.highest) == ("Eol Prou IL-N c7", 60)
    assert len(one.systems) == unreported.NAMED < one.missing


def test_beside_sol_and_in_sectors_named_by_hand_nothing_is_said():
    """In a nebula two ways of naming meet, so a name cannot be worked out. In
    the boxes beside Sol nearly everything is known, and 10 of the box with
    Lave in it is missing all the same: it is not used."""
    beside = names("beside-sol")
    assert found_in(beside) == []
    lave = box_of(next(id64 for id64, name in beside.items() if name == "Lave"))[0]
    known = {number for box, number in map(box_of, beside) if box == lave}
    assert set(range(max(known))) - known == {10}
    by_hand = names("hand-named")
    mixed = {box_of(id64)[0] for id64, name in by_hand.items() if " Sector " in name}
    assert len(mixed) > 5
    found = found_in(by_hand)
    assert found and not {one.box for one in found} & mixed
    assert not any(" Sector" in one.name for one in found)


def test_a_box_that_is_known_by_a_star_in_a_catalogue_takes_its_sectors_name_from_the_next():
    systems = names("near")
    box, other = (box_of(next(id64 for id64, name in systems.items() if name == one))[0]
                  for one in (KNOWN, "Hypou Aim XF-W c15-4"))
    # CHANGED: the two that are known there have names from a catalogue.
    systems.update({id64: f"HIP {id64}" for id64 in systems if box_of(id64)[0] == box})
    (one,) = [one for one in unreported.unreported([box, other], systems) if one.box == box]
    assert one.systems[box.id64(0)] == MISSING
    # Where nothing says what the sector is called, nothing is said.
    assert unreported.unreported([box], systems) == []


def test_the_nearest_come_first_and_of_those_about_as_near_the_emptiest():
    systems = names("near")
    boxes = unreported.boxes_near(START["at"], 100)
    found = unreported.unreported(boxes, systems)
    assert len(found) == unreported.BOXES_NAMED
    steps = [one.box.distance_ly // 20 for one in found]
    assert steps == sorted(steps) and len(set(steps)) > 1
    for step in set(steps):
        shares = [one.missing / (one.highest + 1) for one in found if one.box.distance_ly // 20 == step]
        assert shares == sorted(shares, reverse=True)


# -- how much is asked ------------------------------------------------------------------


def test_a_search_never_looks_for_more_than_this():
    """At any place, and at the very edge of the numbers. 64 for each box."""
    dice = random.Random(24)
    most = {radius: 0 for radius in (25, 50, 100)}
    for _ in range(4_000):
        place = [dice.uniform(-20_000, 20_000), dice.uniform(-1_000, 1_000), dice.uniform(-15_000, 60_000)]
        for radius in most:
            wanted = len(unreported.boxes_near(place, radius)) * unreported.NUMBERS
            most[radius] = max(most[radius], wanted)
    assert most[25] <= 4 * 64 and most[50] <= 14 * 64 and most[100] <= unreported.LOOKS_MAX == 5_184
    # Never more boxes than there can be: the middles are 40 ly apart, so what matters is where in a box one is.
    steps = [one * 2.5 for one in range(17)]
    assert max(len(unreported.boxes_near([x + unreported.CORNER[0] + 40_000, y + unreported.CORNER[1] + 40_000,
                                         z + unreported.CORNER[2] + 40_000], targets.RADIUS_MAX_LY))
               for x in steps for y in steps for z in steps) <= unreported.BOXES_MAX
    boxes = unreported.boxes_near(unreported.CORNER, 100)
    assert boxes and all(min(one.at) >= 0 for one in boxes)
    assert all(0 < one < 1 << 63 for one in unreported.looks(boxes))


# -- the address ------------------------------------------------------------------------


def from_people(place) -> float:
    """Where people live in the two systems with stations."""
    return min(math.dist(place, [record["coords"][axis] for axis in "xyz"]) for record in real.stations().values())


class Galaxy:
    """The table of systems, what the listener saw and what the member's
    journals name; and what was asked of them."""

    def __init__(self, systems: dict[int, str], heard=(), been=(), slow: str | None = None, bare=()):
        self.systems, self.heard, self.been, self.slow = systems, set(heard), set(been), slow
        # Those with no star and no planet.
        self.bare = list(bare)
        self.asked: dict[str, list] = {}
        self.inhabited = True
        # The members whose own jump into Colonia, or the start, names it, where the galaxy does not have it.
        self.jumped: tuple = ()
        self.has_start = True
        self.settings: list[tuple] = []

    @asynccontextmanager
    async def acquire(self):
        yield self

    @asynccontextmanager
    async def transaction(self, **how):
        assert how in ({"readonly": True}, {})
        yield

    def named(self, what: str, ids: list) -> None:
        """What is asked twice, of the one list and of the other."""
        self.asked.setdefault(what, []).append(ids)

    async def execute(self, _, *values):
        self.settings.append(values)

    async def fetchval(self, statement, *_):
        if statement == people.READY_SQL:
            return self.inhabited
        assert statement == sightings.READY_SQL
        return self.heard is not None

    async def fetchrow(self, _, id64):
        return {"id64": id64, "name": START["name"], **dict(zip(("x_ly", "y_ly", "z_ly"), START["at"], strict=True))} \
            if id64 == START["id64"] and self.has_start else None

    async def fetch(self, statement, *values):
        if statement == unreported.BEEN_SQL:
            account, ids, kinds = values
            assert account == MEMBER and "FSDJump" in kinds
            self.named("been", ids)
            return [{"id": one} for one in ids if int(one) in self.been]
        if statement == people.NEAREST_SQL:
            self.asked["people"], *places = values
            return [{"id": one, "ly": from_people(place)}
                    for one, place in zip(values[0], zip(*places, strict=True), strict=True)]
        if statement == known_by_name.SYSTEMS_SQL.format(schema="v3_gen_test"):
            if self.slow == "by name":
                raise asyncpg.exceptions.QueryCanceledError("canceling statement due to statement timeout")
            cells, *place, reach, account, most = values
            assert account == MEMBER
            self.asked["cells"] = cells
            near = sorted(((ly, one) for one in self.bare if (ly := math.dist(one.at, place)) ** 2 <= reach),
                          key=lambda pair: pair[0])
            assert all(targets.grid_key(*(math.floor(value / 10) for value in one.at)) in cells for _, one in near)
            return [{"id64": one.id64, "name": one.name, "distance": ly,
                     **dict(zip(("x_ly", "y_ly", "z_ly"), one.at, strict=True))} for ly, one in near[:most]]
        if statement == targets.STAR_POS_SQL:
            account, (one,) = values
            theirs = {COLONIA: ("Colonia", [-9530.5, -910.28125, 19808.125]), str(START["id64"]): (START["name"], START["at"])}
            return [{"system_id64": one, "system_name": theirs[one][0], "star_pos": theirs[one][1]}] \
                if one in theirs and account in self.jumped else []
        (ids,) = values
        if statement == unreported.HEARD_SQL:
            self.named("heard", ids)
            return [{"system_id64": one} for one in ids if one in self.heard]
        assert statement == unreported.NAMES_SQL.format(schema="v3_gen_test")
        if self.slow == "all":
            raise asyncpg.exceptions.QueryCanceledError("canceling statement due to statement timeout")
        self.asked["systems"] = ids
        return [{"id64": one, "name": self.systems[one]} for one in ids if one in self.systems]


@pytest.fixture
def site(monkeypatch):
    limiter.reset()

    async def who_is_asking(request):
        if request.headers.get("X-Test-Member") is None:
            return None
        return AuthenticatedUser(account_id=MEMBER, commander_name=None, is_owner=False,
                                 recent_auth_at=datetime(2026, 12, 24, tzinfo=timezone.utc), session_id=uuid.uuid4())

    async def the_galaxy(_):
        return "v3_gen_test"

    monkeypatch.setattr(route, "get_request_user", who_is_asking)
    monkeypatch.setattr(route, "current_generation_schema", the_galaxy)

    def ask(galaxy: Galaxy, signed_in: bool = True, **params) -> httpx.Response:
        app = FastAPI()
        app.state.limiter = limiter
        app.include_router(route.router)
        app.dependency_overrides[get_pool] = lambda: galaxy

        async def run():
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://exo.test") as client:
                return await client.get(ADDRESS, params={"system": str(START["id64"]), **params},
                                        headers={"X-Test-Member": "1"} if signed_in else {})
        return asyncio.run(run())
    yield ask
    limiter.reset()


def test_the_answer_and_what_it_takes(site):
    galaxy = Galaxy(names("near"), bare=around())
    response = site(galaxy)
    assert response.status_code == 200 and response.headers["cache-control"] == "private, no-store"
    said = response.json()
    assert said == json.loads(FIXTURE.read_text(encoding="utf-8")), "write it again: python -m tests.test_unreported"
    assert said["start"] == {"id64": str(START["id64"]), "name": START["name"]}
    assert (said["radius_ly"], said["give_or_take_ly"]) == (50, 25)
    first = said["boxes"][0]
    assert (first["name"], first["highest"], first["known"], first["missing"]) == ("Hypou Aim YF-W c15", 15, 1, 14)
    assert first["systems"][0]["name"] == MISSING
    # Nine boxes, 64 looks into each; then only those that are named.
    assert len(galaxy.asked["systems"]) == len(set(galaxy.asked["systems"])) == 9 * 64
    named = [int(one["id64"]) for box in said["boxes"] for one in box["systems"]]
    known = [one.id64 for one in known_by_name.best_first(around())]
    assert galaxy.asked["heard"] == [named, known] and galaxy.asked["been"] == [list(map(str, one)) for one in (named, known)]
    assert len(named) <= unreported.BOXES_NAMED * unreported.NAMED == 360 and len(known) <= known_by_name.LOOKED_AT
    assert galaxy.settings == [(str(targets.STATEMENT_TIMEOUT_MS),)] * 2


def test_one_that_they_have_been_to_or_that_the_listener_saw_is_gone(site):
    def told(galaxy: Galaxy) -> dict:
        return site(galaxy).json()["boxes"][0]

    systems = names("near")
    ids = {one["name"]: int(one["id64"]) for one in told(Galaxy(systems))["systems"]}
    for where in ({"been": [ids[MISSING]]}, {"heard": [ids[MISSING]]}):
        first = told(Galaxy(systems, **where))
        assert ANOTHER in {one["name"] for one in first["systems"]} and MISSING not in {
            one["name"] for one in first["systems"]}
        assert (first["known"], first["missing"]) == (2, 13)
    # The galaxy has it: the same.
    first = told(Galaxy({**systems, ids[MISSING]: MISSING}))
    assert MISSING not in {one["name"] for one in first["systems"]} and first["missing"] == 13
    # Every one of the box has been found.
    assert "Hypou Aim YF-W c15" not in {one["name"] for one in site(
        Galaxy(systems, been=ids.values())).json()["boxes"]}


def test_without_the_listeners_tables_the_rest_is_there(site, monkeypatch):
    async def not_yet(_):
        return False
    monkeypatch.setattr(sightings, "ready", not_yet)
    galaxy = Galaxy(names("near"), bare=around())
    said = site(galaxy).json()
    assert said["boxes"] and said["by_name"]["total"] == 63 and "heard" not in galaxy.asked


def test_how_near_people_live_is_said_of_each_box_where_it_is_known(site):
    galaxy = Galaxy(names("near"))
    boxes = site(galaxy).json()["boxes"]
    assert galaxy.asked["people"] == list(range(len(boxes)))
    at = {one.box.suffix(0): one.box.middle for one in unreported.unreported(
        unreported.boxes_near(START["at"], targets.RADIUS_DEFAULT_LY), names("near"))}
    for box in boxes:
        (middle,) = [place for suffix, place in at.items() if f"{box['name']}-0".endswith(suffix) or
                     f"{box['name']}0".endswith(suffix)]
        assert box["people_ly"] == round(from_people(middle))
    galaxy.inhabited = False
    assert [one["people_ly"] for one in site(galaxy).json()["boxes"]] == [None] * len(boxes)


# -- known by name only ------------------------------------------------------------------


def by_name(site, **galaxy) -> dict:
    return site(Galaxy(names("near"), **{"bare": around(), **galaxy})).json()["by_name"]


def test_those_known_by_name_only_have_a_distance_and_a_place(site):
    said = site(Galaxy(names("near"), bare=around())).json()
    known = said["by_name"]
    listed = known["systems"]
    assert (known["total"], len(listed), known["more"], known["locked"], known["radius_ly"]) == (63, 50, False, 0, 50)
    # Those with a c first, then d, then b, and each the nearest first.
    letters = [one["letter"] for one in listed]
    assert letters == ["c"] * 14 + ["d"] * 12 + ["b"] * 24
    for one in "cdb":
        away = [system["distance_ly"] for system in listed if system["letter"] == one]
        assert away == sorted(away)
    recorded = {str(id64): (name, at, bodies) for id64, name, *at, bodies in AROUND["systems"]}
    for one in listed:
        name, at, bodies = recorded[one["id64"]]
        assert one["name"] == name and not bodies and one["distance_ly"] <= 50
        assert list(said["places"][one["id64"]].values()) == at
    assert set(said["places"]) == {said["start"]["id64"], *(one["id64"] for one in listed)}
    assert list(said["places"][said["start"]["id64"]].values()) == START["at"]
    # One is known, or its number is missing: never both.
    assert not {one["id64"] for box in said["boxes"] for one in box["systems"]} & {one["id64"] for one in listed}


def test_the_system_they_are_in_is_not_offered(site):
    """As if the place that is looked from had nothing on record itself: they are the first there."""
    known = by_name(site, bare=around((START["id64"], START["name"], *START["at"], 0)))
    assert known["total"] == 63 and str(START["id64"]) not in {one["id64"] for one in known["systems"]}


def test_the_letter_is_the_one_the_game_gave():
    for name, letter in (("Hypou Aim YF-W c15-15", "c"), ("Eol Prou IL-N c7-131", "c"), ("Plio Aip IF-A c23", "c"), ("Col 285 Sector ZZ-Y d3", "d"),
                         ("HIP 22182", None), ("Sol", None), ("Bleia2 AA-A h55", "h")):
        assert known_by_name.letter(name) == letter


def test_one_that_somebody_has_come_across_since_is_not_counted_either(site):
    first, second, third = (int(one["id64"]) for one in by_name(site)["systems"][:3])
    for where in ({"been": [first]}, {"heard": [first]}):
        known = by_name(site, **where)
        assert known["systems"][0]["id64"] == str(second) and known["total"] == 62 and len(known["systems"]) == 50
    known = by_name(site, been=[first, second], heard=[second, third])
    assert known["total"] == 60 and not {str(first), str(second), str(third)} & {one["id64"] for one in known["systems"]}


def test_what_needs_a_permit_is_left_out_and_counted(site):
    """As if two real ones lay here: one in a part of space that is closed, by its name, and one by its number."""
    at = [value + 1 for value in START["at"]]
    closed = [(1, "Col 70 Sector AA-A c1-1", *at, 0), (670149191025, "HIP 22182", *at, 0)]
    # Not every sector that sounds like it.
    open_too = [(2, "Bleia Flyuae DH-U c3-26", *at, 0)]
    known = by_name(site, bare=around(*closed, *open_too))
    assert (known["locked"], known["total"]) == (2, 64)
    said = {one["name"] for one in known["systems"]}
    assert "Bleia Flyuae DH-U c3-26" in said and not said & {name for _, name, *_ in closed}


def test_it_looks_no_farther_and_at_no_more_than_this(site, monkeypatch):
    galaxy = Galaxy({}, bare=around())
    assert site(galaxy, radius_ly=100).json()["by_name"]["radius_ly"] == 50
    assert len(galaxy.asked["cells"]) == len(targets.grid_keys_within(START["at"], 50)) < 1_000
    assert site(Galaxy({}, bare=around()), radius_ly=25).json()["by_name"]["total"] == sum(one.distance_ly <= 25 for one in around())
    monkeypatch.setattr(known_by_name, "COUNTED_MAX", 20)
    monkeypatch.setattr(known_by_name, "LOOKED_AT", 10)
    galaxy = Galaxy({}, bare=around())
    known = site(galaxy).json()["by_name"]
    assert (known["total"], known["more"], len(known["systems"])) == (20, True, 10)
    assert [len(one) for one in galaxy.asked["heard"]] == [10]


def test_without_an_answer_in_time_the_rest_of_the_page_is_there(site):
    said = site(Galaxy(names("near"), slow="by name", bare=around())).json()
    assert said["by_name"] is None and said["boxes"] and list(said["places"]) == [said["start"]["id64"]]


def test_nothing_near_is_an_answer(site):
    galaxy = Galaxy({})
    said = site(galaxy).json()
    assert said["boxes"] == [] and set(galaxy.asked) == {"systems", "cells"}
    assert said["by_name"] == {"radius_ly": 50, "total": 0, "more": False, "locked": 0, "systems": []}


def test_what_cannot_be_answered(site):
    galaxy = Galaxy(names("near"))
    assert site(galaxy, signed_in=False).status_code == 401 and galaxy.asked == {}
    for wrong in ({"radius_ly": 101}, {"radius_ly": 0}, {"system": "Sol"}, {"system": str(1 << 63)}):
        assert site(galaxy, **wrong).status_code == 422, wrong
    assert site(galaxy, system="10477373803").status_code == 404 and galaxy.asked == {}
    slow = site(Galaxy({}, slow="all"))
    assert slow.status_code == 503 and slow.headers["retry-after"] == "30"


def test_it_begins_where_they_are_the_first_and_only_for_them(site):
    galaxy = Galaxy({})
    galaxy.jumped = (uuid.uuid4(),)
    assert site(galaxy, system=COLONIA).status_code == 404
    galaxy.jumped = (MEMBER,)
    answer = site(galaxy, system=COLONIA)
    assert answer.status_code == 200 and answer.json()["start"] == {"id64": COLONIA, "name": "Colonia"}
    # There it is of most use: the same answer as if the galaxy had the system.
    galaxy = Galaxy(names("near"), bare=around())
    galaxy.has_start, galaxy.jumped = False, (MEMBER,)
    assert site(galaxy).json() == json.loads(FIXTURE.read_text(encoding="utf-8"))


def test_it_is_limited_as_a_search_is(site):
    most = int(settings.rate_limit_search.split("/")[0])
    assert [site(Galaxy({})).status_code for _ in range(most + 1)] == [200] * most + [429]


if __name__ == "__main__":
    systems = names("near")
    boxes = [replace(one, people_ly=from_people(one.box.middle)) for one in unreported.unreported(
        unreported.boxes_near(START["at"], targets.RADIUS_DEFAULT_LY), systems)]
    FIXTURE.write_text(json.dumps(route.answer(
        route.ExobiologyPlace(id64=str(START["id64"]), name=START["name"]), START["at"], targets.RADIUS_DEFAULT_LY, boxes,
        known_by_name.KnownByName(targets.RADIUS_DEFAULT_LY, len(around()), False, 0,
                                  known_by_name.best_first(around())[:known_by_name.LISTED]),
    ).model_dump(mode="json"), indent=2) + "\n", encoding="utf-8")
