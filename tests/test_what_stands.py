"""What stands in a member's colony, for Plan's "Start from what stands here"
(``GET /api/v1/haul/systems/{id}/standing``, routers/haul_standing.py and
edfinder_api/haul/what_stands.py).

What must hold: each build comes once, whether the member read its site, the
galaxy file or the live feed has its port, or both; the site and the port are
one build by the number the port kept or by a name only they have, and never by
a name two have; a body, a type or a day nobody gave stays empty; the finished
ones come in the order they were built, as far as that is known, after the
system's first port; a failed site, a megaship, a carrier and the colonisation
ship are no builds; and only the member's own system is answered.

The colony is real: Spansh's record of one of the twelve systems, with its
Coriolis, its Dodecahedron and the four places on the ground, beside builds of
the real plan of that system (the web's plan-propose-real.json), whose lists of
goods are the ones Plan has for each facility. Names are replaced.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
from uuid import UUID

from fastapi import FastAPI
import httpx
import pytest

from tests.helpers.system_bodies import rows_of
from tests.test_haul_page import database, the_apis_own_pool  # noqa: F401
from tests.test_haul_sellers import record_of
from tests.test_plugin_events import MINE, SITE_SYSTEM, THEIRS, events_database  # noqa: F401
from tests.test_ports_seen import code, galaxy_schema, put_the_stations_in, stations as colony_stations

from edfinder_api import ports_seen  # noqa: E402
from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.haul import what_stands, which_body  # noqa: E402
from edfinder_api.haul.what_stands import together  # noqa: E402
from edfinder_api.routers import haul_standing as route  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
STORY = ROOT / "apps/web/cypress/fixtures/journeys/haul/standing.json"
PLAN = json.loads((ROOT / "apps/web/src/lib/features/plan/__fixtures__/plan-propose-real.json").read_text("utf-8"))
CARGO = json.loads((ROOT / "apps/api/src/edfinder_api/cpe/data/cargo.json").read_text("utf-8"))["facilities"]
COLONY = int(PLAN["bodies"]["system_id64"])
BEGAN = datetime(2026, 3, 1, 12, 0, tzinfo=timezone.utc)
SPACE, PLANET, SHIP = "SpaceConstructionDepot", "PlanetaryConstructionDepot", "ColonisationShip"
WORD = {SPACE: "Orbital", PLANET: "Planetary"}


def reading(number: int, name: str, kind: str, needs: dict[str, int], day: int, *, finished=True, **more) -> dict:
    """A newest reading of a site, as haul/builds.py gives it."""
    raw = f"$EXT_PANEL_ColonisationShip; {name}" if kind == SHIP else f"{WORD[kind]} Construction Site: {name}"
    return {"market_id": number, "system_id64": COLONY, "site_name": raw,
            "site_type": "SurfaceStation" if kind == SHIP else kind, "read_at": BEGAN + timedelta(days=day),
            "complete": finished, "failed": False, "standing_at": None,
            "needs": [{"symbol": good, "required": tonnes, "provided": tonnes if finished else tonnes // 2}
                      for good, tonnes in needs.items()], **more}


def a_port(number: int, name: str, kind: str | None, *, day: int | None = None, building=False, planet=None,
           economies=()) -> ports_seen.Port:
    return ports_seen.Port(number, name, kind, building, planet=planet, economies=tuple(
        ports_seen.Economy(what, None, rank) for rank, what in enumerate(economies, 1)),
        finished_at=None if day is None else BEGAN + timedelta(days=day))


def the_story() -> dict:
    """What the site answers for the colony."""
    steps = {number: PLAN["sites"][number - 1] for number in (1, 6, 9, 10, 13, 15, 18, 21)}
    bodies = {body["body_id"]: body for body in PLAN["bodies"]["bodies"]}
    sites, distances = [], {}
    for place, (number, step) in enumerate(steps.items()):
        figures = CARGO[step["facility_id"]]
        kind = SHIP if number == 1 else SPACE if step["slot_kind"] == "orbital" else PLANET
        needs = (figures.get("first_port") or figures)["goods"] if kind == SHIP else figures["goods"]
        market = 3_960_000_000 + number if kind != PLANET else 4_344_000_000 + number
        sites.append(reading(market, f"Test Site {number}", kind, needs, 20 + place * 3,
                             finished=step["status"] == "complete"))
        if kind == SPACE:
            distances[market] = bodies[step["body_ref"]]["distance_from_arrival_ls"] + 0.4
    ports, at = [], {}
    record = record_of(COLONY)
    whole = [(None, one) for one in record["stations"]] + [
        (body["name"], one) for body in record["bodies"] for one in body.get("stations") or []]
    for number, (body, one) in enumerate(sorted(whole, key=lambda pair: pair[1]["id"]), 1):
        kind = code("station_type", one.get("type"))
        economies = sorted(one["economies"], key=lambda name: -one["economies"][name])
        ports.append(a_port(one["id"], f"Test Port {number}", kind, building="Construction Site" in one["name"],
                            economies=[{"High Tech": "HighTech"}.get(name, name) for name in economies]))
        at[one["id"]] = body
        if one.get("distanceToArrival") is not None:
            distances[one["id"]] = one["distanceToArrival"]
    found = together(sites, ports, at, distances)
    # One evening's journal goes to the planet of the research hub and to no other.
    hub, evening = next(one["market_id"] for one in sites if one["site_name"].endswith("Site 10")), MINE
    journeys = which_body.Journeys({hub: [which_body.Session(evening, "Journal.2026-04-01T190000.01.log", BEGAN)]},
                                   planets={evening: frozenset({bodies[steps[10]["body_ref"]]["name"]})})
    what_stands.find_each(found, {number: [(far, far)] for number, far in distances.items()}, journeys,
                          which_body.places(rows_of(record)))
    return route.standing_said(COLONY, found).model_dump(mode="json")


def test_the_webs_story_is_what_the_site_answers():
    """After a change to the answer, write it again:
    python3 -c "from tests.test_what_stands import *; STORY.write_text(json.dumps(the_story(), indent=2) + chr(10))"
    """
    assert json.loads(STORY.read_text(encoding="utf-8")) == the_story()


def test_the_colony_in_the_order_it_was_built():
    found = the_story()["builds"]
    names = [one["name"] for one in found]
    assert len(names) == len(set(names)) == 14
    assert names[0] == "Test Site 1" and found[0]["first"] and not any(one["first"] for one in found[1:])
    assert [one["finished"] for one in found] == sorted((one["finished"] for one in found), reverse=True)
    coriolis = next(one for one in found if one["kind"] == "coriolis_starport")
    # The file says how far from the star it is, and not which body it circles.
    assert coriolis["body"] is None and coriolis["distance_ls"] == pytest.approx(110.745537)
    assert coriolis["place"] == "orbital" and coriolis["economies"][:2] == ["Agriculture", "Tourism"]
    assert coriolis["site_id"] is None and coriolis["asked"] == {}
    settlement = next(one for one in found if one["kind"] == "settlement")
    assert settlement["place"] == "surface" and settlement["body"].endswith(" 3")
    installation = next(one for one in found if one["name"] == "Test Site 9")
    assert installation["kind"] is None and installation["port_id"] is None and installation["asked"]


# -- one build, once ---------------------------------------------------------------------


def one(found: list) -> what_stands.Build:
    assert len(found) == 1
    return found[0]


def test_a_port_on_the_ground_is_its_site_by_the_number_it_kept_whatever_it_is_called_now():
    site = reading(4344000001, "Test Site", PLANET, {"steel": 9}, 3, finished=False)
    build = one(together([site], [a_port(4344000001, "Renamed", "planetary_outpost", day=5, planet="Test 2")], {}, {}))
    assert (build.site_id, build.port_id, build.name) == (4344000001, 4344000001, "Test Site")
    assert build.finished and build.body == "Test 2" and build.finished_at == BEGAN + timedelta(days=5)
    assert build.asked == {"steel": 9} and build.place == "surface"


@pytest.mark.parametrize("kind", [SPACE, SHIP])
def test_a_port_in_orbit_is_its_site_by_their_name(kind):
    site = reading(3960000001, "Test Site", kind, {"steel": 9}, 8)
    # The live feed knew the port before the member came back: the earlier day is the day.
    ports = [a_port(4344000009, "test  SITE", "Coriolis", day=6),
             a_port(3960000001, "System Colonisation Ship", "SurfaceStation", building=True)]
    build = one(together([site], ports, {}, {4344000009: 12.5}))
    assert (build.site_id, build.port_id, build.kind) == (3960000001, 4344000009, "Coriolis")
    assert build.finished_at == BEGAN + timedelta(days=6) and build.distance_ls == 12.5
    assert build.first == (kind == SHIP)


@pytest.mark.parametrize("raw", ["$EXT_PANEL_ColonisationShip:#index=1;", "System Colonisation Ship"])
def test_a_colonisation_ship_with_no_name_of_its_own_is_the_first_port_and_which_one_is_asked(raw):
    """Under the key alone, or the one name all of them had: nobody can say which port it became, so the page asks."""
    ship = {**reading(3960000001, "", SHIP, {"steel": 9}, 8), "site_name": raw}
    port = a_port(4344000009, "Test Port", "Coriolis", day=6)
    found = together([ship], [port], {}, {})
    assert [(one.site_id, one.port_id, one.name, one.first, one.finished, one.place) for one in found] == [
        (3960000001, None, None, True, True, "orbital"), (None, 4344000009, "Test Port", False, True, "orbital")]
    building = together([{**ship, "complete": False}], [], {}, {})
    assert [(one.name, one.first, one.finished) for one in building] == [(None, True, False)]


def test_a_name_two_have_joins_nothing():
    site = reading(3960000001, "Test Site", SPACE, {}, 1)
    twins = [a_port(4344000001, "Test Site", "Outpost"), a_port(4344000002, "Test Site", "Coriolis")]
    assert len(together([site], twins, {}, {})) == 3
    again = reading(3960000002, "Test Site", SPACE, {}, 2)
    assert len(together([site, again], twins[:1], {}, {})) == 3


def test_a_site_only_others_docked_at_is_being_built_and_can_be_linked():
    build = one(together([], [a_port(3960000001, "Orbital Construction Site: Test Site", SPACE, building=True)], {}, {}))
    assert (build.site_id, build.port_id, build.name, build.finished) == (3960000001, None, "Test Site", False)
    assert build.place == "orbital" and build.kind is None and build.finished_at is None


def test_what_nobody_built_here_is_not_listed():
    assert together([], [a_port(1, "Test Ship", "megaship"), a_port(2, "Test Ship", "MegaShip"),
                         a_port(3, "System Colonisation Ship", None)], {}, {}) == []


def test_a_port_with_no_day_stands_where_its_number_puts_it():
    """The game's numbers count up. Checked on the ports first docked at on 21 December 2026 in EDDN's archive."""
    ports = [a_port(4400000003, "C", "Outpost", day=30), a_port(4400000001, "A", "Outpost", day=10),
             a_port(4400000002, "B", "Outpost"), a_port(4400000009, "I", "Outpost"),
             a_port(4300000000, "Before", "Outpost")]
    sites = [reading(3960000001, "Still going", SPACE, {}, 40, finished=False),
             reading(3960000002, "First", SHIP, {}, 35), reading(3960000003, "Installation", SPACE, {}, 20)]
    assert [build.name for build in together(sites, ports, {}, {})] == [
        "First", "Before", "A", "Installation", "B", "C", "I", "Still going"]


def test_the_types_say_where_only_when_they_do():
    assert {kind: what_stands.place_of(kind) for kind in (
        "coriolis_starport", "CraterOutpost", "OnFootSettlement", "planetary_outpost", "Outpost", "AsteroidBase",
        SHIP, None, "dockable_planet_station")} == {
        "coriolis_starport": "orbital", "CraterOutpost": "surface", "OnFootSettlement": "surface",
        "planetary_outpost": "surface", "Outpost": "orbital", "AsteroidBase": "orbital", SHIP: "orbital", None: None,
        "dockable_planet_station": None}


def on_the_ground(number: int, **more) -> what_stands.Build:
    return what_stands.Build(number, None, "Test Site", False, "surface", **more)


def test_a_build_in_orbit_is_likely_where_the_orbits_say_it_was_each_time_it_was_seen():
    """Sol on 8 September 2026: Titan and Saturn were both as far out as Titan
    City was. Five days later only one of them is."""
    from edfinder_api.orbits import Orbits
    from tests.test_galaxy_update import SOL

    rows = rows_of(record_of(SOL))
    everywhere, orbits = which_body.places(rows), Orbits(rows)
    keys = {row["name"]: row["body_pk"] for row in rows}
    at = datetime(2026, 9, 8, 19, 40, 15, tzinfo=timezone.utc)
    later = at + timedelta(days=5)

    def likely(moments, **more):
        one = what_stands.Build(None, 7, "Test Port", True, more.pop("place", which_body.ORBIT), **more)
        what_stands.find_each([one], {7: [(far, far) for far, _ in moments]}, which_body.Journeys(), everywhere)
        by_the_reach = list(one.likely)
        what_stands.by_the_orbits([one], {7: moments}, everywhere, orbits)
        return by_the_reach, one.likely, one.body

    reach, left, body = likely([(4724.136961, at)])
    # By how far each can ever be: Saturn and six of its moons. By where they were: two.
    assert len(reach) == 7 and left == ["Titan", "Saturn"] and body is None
    for name in ("Titan", "Saturn"):
        assert likely([(4724.136961, at), (orbits.away(keys[name], later), later)])[1] == [name]
    # An asteroid base is in a ring, and Titan has none.
    assert likely([(4724.136961, at)], kind="Asteroid base")[1] == ["Saturn"]
    # Seen where no body was: as it was. And nothing of it for a build on the ground, or one whose place nobody says.
    reach, left, _ = likely([(4724.136961, at), (4724.136961, later)])
    assert left == reach
    for place in (which_body.GROUND, None):
        reach, left, _ = likely([(4724.136961, at)], place=place)
        assert left == reach
    # A body the record names stays.
    known = what_stands.Build(None, 7, "Test Port", True, which_body.ORBIT, body="Earth")
    what_stands.by_the_orbits([known], {7: [(4724.136961, at)]}, everywhere, orbits)
    assert (known.body, known.likely) == ("Earth", [])


def test_the_planet_the_feed_heard_is_known_unless_the_members_journals_say_another():
    site, port = on_the_ground(7), on_the_ground(8, body="X 1")
    port.port_id = 9
    orbit = what_stands.Build(10, None, "Test Port", False, "orbital")
    what_stands.by_the_feed([site, port, orbit], {7: "X 1", 9: "X 1"}, {9: "X 1"})
    # The nightly file says the second one's too: that is settled.
    assert [(one.body, one.only_heard) for one in (site, port, orbit)] == [("X 1", True), ("X 1", False), (None, False)]

    def journals(planet: str) -> which_body.Journeys:
        file = UUID(int=1)
        session = which_body.Session(file, "Journal.2026-11-03T190000.01.log", BEGAN)
        return which_body.Journeys({7: [session], 8: [session]}, {}, {file: frozenset({planet})}, {})
    for flown, after in ((None, ("X 1", [])), ("X 1", ("X 1", [])), ("X 2", (None, ["X 1", "X 2"]))):
        one, settled = on_the_ground(7, body="X 1", only_heard=True), on_the_ground(8, body="X 1")
        what_stands.find_each([one, settled], {}, journals(flown) if flown else which_body.Journeys(), [])
        assert (one.body, one.likely) == after and settled.body == "X 1"


# -- the address, on the test database ------------------------------------------------------


@pytest.fixture
def colony(database, monkeypatch):
    """The real system with four building sites and five finished places; one of the sites is the member's."""
    async def who_is_asking(request):
        account = {"mine": MINE, "theirs": THEIRS}.get(request.headers.get("X-Test-Account", ""))
        return account and AuthenticatedUser(account_id=account, commander_name=None, is_owner=False,
                                             recent_auth_at=datetime.now(timezone.utc), session_id=MINE)
    monkeypatch.setattr(route, "get_request_user", who_is_asking)
    put_the_stations_in(database, record_of(SITE_SYSTEM))
    claims = "DELETE FROM v3_private.haul_system_claim"
    database.execute(claims)
    database.execute("DELETE FROM v3_private.haul_build_removed")
    yield database
    database.execute(claims)
    database.execute("DELETE FROM v3_private.haul_build_removed")


SITES = [one for one in colony_stations().values() if "Construction Site: " in one["name"]]


def keeps(database, account, site: dict, *, complete=False, failed=False) -> None:
    database.execute(
        "INSERT INTO v3_private.haul_site_reading (owner_account_id, market_id, read_at, system_id64, site_name, "
        "site_type, progress, complete, failed, needs) VALUES (%s, %s, %s, %s, %s, %s, 0.5, %s, %s, %s::jsonb)",
        (account, site["id"], BEGAN, SITE_SYSTEM, site["name"], SPACE, complete, failed,
         json.dumps([{"symbol": "steel", "required": 10, "provided": 4, "payment": 1}])))


def ask(connection, *who: str) -> list[httpx.Response]:
    async def run():
        pool = await the_apis_own_pool(connection)
        app = FastAPI()
        app.state.limiter = limiter
        app.include_router(route.router)
        app.dependency_overrides[get_pool] = lambda: pool
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                return [await client.get(f"/api/v1/haul/systems/{SITE_SYSTEM}/standing",
                                         headers={"X-Test-Account": one}) for one in who]
        finally:
            await pool.close()
    limiter.reset()
    return asyncio.run(run())


@pytest.mark.db
def test_only_the_member_whose_colony_it_is_is_answered(colony):
    keeps(colony, MINE, SITES[0])
    mine, theirs, nobody = ask(colony, "mine", "theirs", "")
    assert (mine.status_code, theirs.status_code, nobody.status_code) == (200, 200, 401)
    assert mine.json()["mine"] and len(mine.json()["builds"]) == len(colony_stations())
    assert theirs.json() == {"system_id64": str(SITE_SYSTEM), "mine": False, "builds": []}
    assert "no-store" in mine.headers["cache-control"]
    own = [one for one in mine.json()["builds"] if one["asked"]]
    assert [(one["site_id"], one["asked"], one["finished"]) for one in own] == [
        (SITES[0]["id"], {"steel": 10}, False)]


@pytest.mark.db
def test_a_claim_somewhere_else_makes_this_a_friends_system(colony):
    keeps(colony, MINE, SITES[0])
    insert = ("INSERT INTO v3_private.haul_system_claim (owner_account_id, system_id64, system_name, claimed_at) "
              "VALUES (%s, %s, 'x', now())")
    colony.execute(insert, (MINE, 10477373803))
    assert ask(colony, "mine")[0].json()["mine"] is False
    colony.execute(insert, (MINE, SITE_SYSTEM))
    colony.execute(insert, (THEIRS, SITE_SYSTEM))
    # With no site read, everybody's ports are still what stands there.
    mine, theirs = (one.json() for one in ask(colony, "mine", "theirs"))
    assert mine["mine"] and theirs["mine"] and len(theirs["builds"]) == len(colony_stations())
    assert not any(one["asked"] for one in theirs["builds"])


@pytest.mark.db
def test_a_failed_or_demolished_site_is_not_there(colony):
    keeps(colony, MINE, SITES[0], failed=True)
    keeps(colony, MINE, SITES[1])
    colony.execute("INSERT INTO v3_private.haul_build_removed (owner_account_id, market_id, removed_at) "
                   "VALUES (%s, %s, now())", (MINE, SITES[1]["id"]))
    colony.execute("INSERT INTO v3_private.haul_system_claim (owner_account_id, system_id64, system_name, claimed_at) "
                   "VALUES (%s, %s, 'x', now())", (MINE, SITE_SYSTEM))
    listed = {one["site_id"] for one in ask(colony, "mine")[0].json()["builds"]}
    assert SITES[1]["id"] not in listed and {SITES[2]["id"], SITES[3]["id"]} <= listed


@pytest.mark.db
def test_the_look_ups_are_for_one_system_by_its_index(colony):
    from tests.helpers.finder_seed import _prepared, plan_nodes
    schema = galaxy_schema(colony)
    for query, index in ((what_stands.PLACES_SQL.format(schema=schema, limit=300), "stations_system"),
                         (what_stands.DISTANCES_SQL, "station_sighting_system_idx"),
                         (what_stands.PLANETS_SQL, "station_seen_system_idx")):
        with colony.transaction(force_rollback=True):
            colony.execute("SET LOCAL enable_seqscan = off")
            text = _prepared(colony, query, [SITE_SYSTEM], "EXPLAIN (FORMAT JSON) ")[0][0]
        plan = json.loads(text) if isinstance(text, str) else text
        used = {node.get("Index Name") or "" for node in plan_nodes(plan[0]["Plan"])}
        assert any(name.startswith(index) for name in used), used
