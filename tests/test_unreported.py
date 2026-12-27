"""Systems that nobody has reported (edfinder_api/exobiology/unreported.py) and
their address, without a database.

The names and numbers are real ones from Spansh
(tests/fixtures/exobiology/README.md, spansh-names.json); a connection made up
here holds them as the table of systems does. What PostgreSQL makes of the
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
from edfinder_api.exobiology import people, sightings, targets, unreported  # noqa: E402
from edfinder_api.routers import exobiology_unreported as route  # noqa: E402
from tests.helpers import exobiology_systems as real  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
NAMES = json.loads((ROOT / "tests/fixtures/exobiology/spansh-names.json").read_text(encoding="utf-8"))
FIXTURE = ROOT / "apps/web/cypress/fixtures/journeys/exobiology-unreported.json"
ADDRESS = "/api/v1/exobiology/unreported"
MEMBER = uuid.UUID(int=7)
START = NAMES["near"]["start"]
COLONIA = "3238296097059"
# Two of the numbers missing near it, and one that is there.
MISSING, ANOTHER, KNOWN = "Hypou Aim YF-W c15-0", "Hypou Aim YF-W c15-1", "Hypou Aim YF-W c15-14"


def names(part: str) -> dict[int, str]:
    return dict(map(tuple, NAMES[part]["systems"]))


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

    def __init__(self, systems: dict[int, str], heard=(), been=(), slow: bool = False):
        self.systems, self.heard, self.been, self.slow = systems, set(heard), set(been), slow
        self.asked: dict[str, list] = {}
        self.inhabited = True
        # The members whose own jump into Colonia names it, where the galaxy does not have it.
        self.jumped: tuple = ()
        self.settings: list[tuple] = []

    @asynccontextmanager
    async def acquire(self):
        yield self

    @asynccontextmanager
    async def transaction(self, **how):
        assert how in ({"readonly": True}, {})
        yield

    async def execute(self, _, *values):
        self.settings.append(values)

    async def fetchval(self, statement, *_):
        if statement == people.READY_SQL:
            return self.inhabited
        assert statement == sightings.READY_SQL
        return self.heard is not None

    async def fetchrow(self, _, id64):
        return {"id64": id64, "name": START["name"], **dict(zip(("x_ly", "y_ly", "z_ly"), START["at"], strict=True))} \
            if id64 == START["id64"] else None

    async def fetch(self, statement, *values):
        if statement == unreported.BEEN_SQL:
            account, ids, kinds = values
            assert account == MEMBER and "FSDJump" in kinds
            self.asked["been"] = ids
            return [{"id": one} for one in ids if int(one) in self.been]
        if statement == people.NEAREST_SQL:
            self.asked["people"], *places = values
            return [{"id": one, "ly": from_people(place)}
                    for one, place in zip(values[0], zip(*places, strict=True), strict=True)]
        if statement == targets.STAR_POS_SQL:
            account, (one,) = values
            return [{"system_id64": one, "system_name": "Colonia", "star_pos": [-9530.5, -910.28125, 19808.125]}] \
                if one == COLONIA and account in self.jumped else []
        (ids,) = values
        if statement == unreported.HEARD_SQL:
            self.asked["heard"] = ids
            return [{"system_id64": one} for one in ids if one in self.heard]
        assert statement == unreported.NAMES_SQL.format(schema="v3_gen_test")
        if self.slow:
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
    galaxy = Galaxy(names("near"))
    response = site(galaxy)
    assert response.status_code == 200 and response.headers["cache-control"] == "private, no-store"
    said = response.json()
    assert said == json.loads(FIXTURE.read_text(encoding="utf-8")), "write it again: python -m tests.test_unreported"
    assert said["start"] == {"id64": str(START["id64"]), "name": START["name"]}
    assert (said["radius_ly"], said["give_or_take_ly"]) == (50, 20)
    first = said["boxes"][0]
    assert (first["name"], first["highest"], first["known"], first["missing"]) == ("Hypou Aim YF-W c15", 15, 1, 14)
    assert first["systems"][0]["name"] == MISSING
    # Nine boxes, 64 looks into each; then only those that are named.
    assert len(galaxy.asked["systems"]) == len(set(galaxy.asked["systems"])) == 9 * 64
    named = [int(one["id64"]) for box in said["boxes"] for one in box["systems"]]
    assert galaxy.asked["heard"] == named and galaxy.asked["been"] == list(map(str, named))
    assert len(named) <= unreported.BOXES_NAMED * unreported.NAMED == 360
    assert galaxy.settings == [(str(targets.STATEMENT_TIMEOUT_MS),)]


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
    galaxy = Galaxy(names("near"))
    assert site(galaxy).json()["boxes"] and "heard" not in galaxy.asked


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


def test_nothing_near_is_an_answer(site):
    galaxy = Galaxy({})
    assert site(galaxy).json()["boxes"] == [] and set(galaxy.asked) == {"systems"}


def test_what_cannot_be_answered(site):
    galaxy = Galaxy(names("near"))
    assert site(galaxy, signed_in=False).status_code == 401 and galaxy.asked == {}
    for wrong in ({"radius_ly": 101}, {"radius_ly": 0}, {"system": "Sol"}, {"system": str(1 << 63)}):
        assert site(galaxy, **wrong).status_code == 422, wrong
    assert site(galaxy, system="10477373803").status_code == 404 and galaxy.asked == {}
    slow = site(Galaxy({}, slow=True))
    assert slow.status_code == 503 and slow.headers["retry-after"] == "30"


def test_it_begins_where_they_are_the_first_and_only_for_them(site):
    galaxy = Galaxy({})
    galaxy.jumped = (uuid.uuid4(),)
    assert site(galaxy, system=COLONIA).status_code == 404
    galaxy.jumped = (MEMBER,)
    answer = site(galaxy, system=COLONIA)
    assert answer.status_code == 200 and answer.json()["start"] == {"id64": COLONIA, "name": "Colonia"}


def test_it_is_limited_as_a_search_is(site):
    most = int(settings.rate_limit_search.split("/")[0])
    assert [site(Galaxy({})).status_code for _ in range(most + 1)] == [200] * most + [429]


if __name__ == "__main__":
    systems = names("near")
    boxes = [replace(one, people_ly=from_people(one.box.middle)) for one in unreported.unreported(
        unreported.boxes_near(START["at"], targets.RADIUS_DEFAULT_LY), systems)]
    FIXTURE.write_text(json.dumps(route.answer(
        route.ExobiologyPlace(id64=str(START["id64"]), name=START["name"]), targets.RADIUS_DEFAULT_LY, boxes,
    ).model_dump(mode="json"), indent=2) + "\n", encoding="utf-8")
