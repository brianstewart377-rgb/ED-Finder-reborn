"""Who runs each station a claim can be bought at (edfinder_api/whose_colony.py,
``GET /api/v1/can-claim/{system_id64}/sellers``).

What must hold: the faction that runs a station and the one that runs its
system are two facts and never stand in for each other; the first is only what
somebody docking there saw, with its day; every faction in reach is named once,
by its nearest station; and the first place is the one the line on the page names.

The systems are the real ones of test_can_claim.py, and so are the factions, as
Spansh's records of the same stations have them. Near one of them the station
the site names is run by another faction than the system it is in.

The web app's own tests read apps/web/src/lib/features/claims/__fixtures__/
claim-places.json, which is what the code answers for the same records.
"""
from __future__ import annotations

import asyncio
from dataclasses import replace
import json
from pathlib import Path

from psycopg.conninfo import conninfo_to_dict
import pytest

from tests.test_can_claim import (  # noqa: F401
    BIG,
    GUARDIANS,
    HD_38179,
    IN_REACH,
    MODES,
    SOL,
    WREGOE,
    asked_for,
    nearest_first,
    nodes,
    real_database,
    records,
    row_of,
    rows_read,
    sized_database,
    that_sell,
    when,
)
from edfinder_api import can_claim, whose_colony
from edfinder_api.claim_rule import CLAIM_REACH_LY
from edfinder_api.routers import can_claim as route

WEB = (Path(__file__).resolve().parents[1]
       / "apps/web/src/lib/features/claims/__fixtures__/claim-places.json")
FRIENDS, CORPS, ANGELS = "Interspecies Friendship Society", "Alliance Rapid-reaction Corps", "Aisling's Angels"


def from_the_records(system: int, docked: bool = True) -> list[whose_colony.Place]:
    """Every station in reach that sells, read the slow way."""
    everything = records()
    found = []
    for ly, other in nearest_first(everything[system], everything):
        if ly > CLAIM_REACH_LY:
            break
        for station in that_sell(other):
            # What the line on a page has of the same station.
            row = {**row_of(everything[system], {system: everything[system], other["id64"]: {
                **other, "bodies": [], "stations": [station]}}), "ly": ly,
                "market_id": station["id"], "system_run_by": other["controllingFaction"]["name"]}
            found.append(whose_colony.place_of(row))
    return whose_colony.with_who_runs_it(found, seen_rows()) if docked else found


def seen_rows() -> list[dict]:
    """As the listener writes them: each station of the records, docked at
    when Spansh last heard of it."""
    return [{"market_id": station["id"], "system_id64": record["id64"],
             "faction": station["controllingFaction"], "last_seen_at": when(station["updateTime"])}
            for record in records().values() for station in that_sell(record)]


def said(places: whose_colony.Places) -> list[tuple]:
    return [(one.seller.station_name, one.run_by, one.system_run_by) for one in places.listed]


# -- the rule, with no database -----------------------------------------------------------------


def test_the_real_stations_read_by_eye():
    """Wregoe ZN-X c28-28 has four that sell and three factions that run them.
    The first is not run by the faction that runs the system, and the third
    has the same people as the first, so it is not listed."""
    assert said(whose_colony.one_of_each(from_the_records(IN_REACH))) == [
        ("Soundproof Hidden Basement Dungeon", FRIENDS, CORPS),
        ("Mackenzie Shirilla Driving School", CORPS, CORPS), ("Matsubayashi Town", ANGELS, CORPS)]


def test_who_runs_the_system_is_never_said_of_a_station_nobody_docked_at():
    places = whose_colony.one_of_each(from_the_records(IN_REACH, docked=False))
    assert said(places) == [("Soundproof Hidden Basement Dungeon", None, CORPS)] and places.more == 0


def test_a_station_last_seen_in_another_system_says_nothing_here():
    elsewhere = [{**row, "system_id64": SOL} for row in seen_rows()]
    told = whose_colony.with_who_runs_it(from_the_records(IN_REACH, docked=False), elsewhere)
    assert {one.run_by for one in told} == {None}


def test_one_factions_stations_in_two_systems_are_one_choice_and_unknown_ones_are_one_for_each_system():
    known, *_ = from_the_records(IN_REACH)
    further = replace(known, seller=replace(known.seller, system_id64=SOL))
    unknown, away = (replace(one, run_by=None) for one in (known, further))
    assert whose_colony.one_of_each([known, further, unknown, away, unknown]).listed == [known, unknown, away]


def test_who_runs_the_system_is_as_of_the_last_player_there_where_the_member_has_it():
    from edfinder_api.factions import Picture

    places = whose_colony.one_of_each(from_the_records(IN_REACH))
    system = places.listed[0].seller.system_id64

    def runs(controlling) -> list:
        seen = {system: Picture(system, "", 5, None, [], controlling), SOL: Picture(SOL, "", 5, None, [], "Mother Gaia")}
        told = whose_colony.with_who_runs_the_system(places, seen)
        assert told.more == places.more and [one.run_by for one in told.listed] == [one.run_by for one in places.listed]
        return [one.system_run_by for one in told.listed]
    assert runs(ANGELS) == [ANGELS if one.seller.system_id64 == system else one.system_run_by for one in places.listed]
    # Where the game named nobody, the night's file stands.
    assert runs(None) == [one.system_run_by for one in places.listed]


def test_beyond_the_most_that_are_listed_it_says_how_many_more():
    places = whose_colony.one_of_each(from_the_records(IN_REACH), most=1)
    assert (len(places.listed), places.more) == (1, 2)


def test_the_web_apps_fixture_is_what_the_site_answers():
    """After a change to the answer, write it again:
    python3 -c "import tests.conftest; from tests.test_whose_colony import *; WEB.write_text(json.dumps(web_answer(), indent=2) + chr(10))"
    """
    assert json.loads(WEB.read_text(encoding="utf-8")) == web_answer()


def web_answer() -> dict:
    return answered(whose_colony.one_of_each(from_the_records(IN_REACH)))


def answered(places: whose_colony.Places) -> dict:
    return json.loads(route.places_of(places).model_dump_json())


# -- through the address ------------------------------------------------------------------------


def ask(database, *systems) -> list:
    import asyncpg
    from fastapi import FastAPI
    import httpx

    from edfinder_api.config import limiter
    from edfinder_api.deps import get_pool, get_readonly_pool

    settings = conninfo_to_dict(database.conninfo)
    limiter.reset()

    async def scenario():
        pool = await asyncpg.create_pool(
            host=settings.get("host"), port=int(settings.get("port", 5432)), user=settings.get("user"),
            password=settings.get("password"), database=settings.get("dbname"), min_size=1, max_size=2)
        app = FastAPI()
        app.state.limiter = limiter
        app.include_router(route.router)
        app.dependency_overrides[get_pool] = app.dependency_overrides[get_readonly_pool] = lambda: pool
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://claim.test") as client:
                return [await client.get(f"/api/v1/can-claim/{one}/sellers") for one in systems] + [
                    await client.post("/api/v1/can-claim", json=asked_for(*(
                        one for one in systems if isinstance(one, int) and one > 100)))]
        finally:
            await pool.close()

    return asyncio.run(scenario())


def rounded(answer: dict) -> dict:
    """The galaxy works a distance out in its own order."""
    for one in answer["places"]:
        one["seller"]["distance_ly"] = round(one["seller"]["distance_ly"], 6)
    return answer


@pytest.fixture(scope="module")
def docked(real_database):  # noqa: F811
    """The galaxy with who runs each system, and each station as docked at."""
    connection = real_database.connection
    for record in records().values():
        if record.get("population"):
            connection.execute("UPDATE v3_state.system_state SET controlling_faction = %s WHERE system_id64 = %s",
                               ((record.get("controllingFaction") or {}).get("name"), record["id64"]))
    for row in seen_rows():
        connection.execute(
            "INSERT INTO v3_observe.station_seen (market_id, system_id64, last_seen_at, faction) "
            "VALUES (%(market_id)s, %(system_id64)s, %(last_seen_at)s, %(faction)s)", row)
    return real_database


@pytest.mark.db
def test_the_site_answers_what_the_records_hold_and_the_first_is_the_one_on_the_line(docked):
    *answers, line = ask(docked, IN_REACH, GUARDIANS)
    for system, answer, state in zip((IN_REACH, GUARDIANS), answers, line.json()["systems"], strict=True):
        assert answer.status_code == 200
        assert rounded(answer.json()) == rounded(answered(whose_colony.one_of_each(from_the_records(system))))
        assert answer.json()["places"][0]["seller"] == state["seller"]


@pytest.mark.db
def test_with_the_sellers_written_down_it_is_the_same(docked):
    connection = docked.connection
    (before, _) = ask(docked, IN_REACH)
    connection.execute("INSERT INTO v3_state.claim_seller (system_id64, position) SELECT system_id64, position "
                       "FROM v3_state.reach_anchor WHERE system_id64 = %s", (WREGOE,))
    try:
        (answer, _) = ask(docked, IN_REACH)
    finally:
        connection.execute("DELETE FROM v3_state.claim_seller")
    assert answer.json() == before.json() and len(answer.json()["places"]) == 3


@pytest.mark.db
def test_before_anybody_docked_there_it_is_only_who_runs_the_system(docked, monkeypatch):
    monkeypatch.setattr(whose_colony, "SEEN_READY_SQL", "SELECT false")
    (answer, _) = ask(docked, IN_REACH)
    (one,) = answer.json()["places"]
    assert (one["run_by"], one["run_by_seen_at"], one["system_run_by"]) == (None, None, CORPS)


@pytest.mark.db
def test_a_system_far_from_everybody_has_none_and_a_number_that_is_none_is_refused(docked):
    far, unknown, nonsense, _ = ask(docked, HD_38179, 42, "Sol")
    assert far.json() == {"places": [], "more": 0}
    assert (unknown.status_code, nonsense.status_code) == (404, 422)


# -- how PostgreSQL goes about it at the Pi's sizes ---------------------------------------------


@pytest.mark.db
@pytest.mark.parametrize("mode", MODES)
@pytest.mark.parametrize("sellers", [can_claim.ANCHORS, can_claim.SELLERS])
def test_at_the_pis_sizes_it_reads_the_places_in_reach_and_no_table_whole(sized_database, sellers, mode):  # noqa: F811
    """In the middle of the made-up systems, which stand 200 ly each way."""
    asked = [4, 0.0, 0.0, 0.0, can_claim.SERVICE, can_claim.FAR_FROM_STAR_LS]
    found = nodes(sized_database, whose_colony.IN_REACH_SQL, asked, mode, sellers)
    whole = [one["Relation Name"] for one in found if one["Node Type"] in ("Seq Scan", "Sample Scan")]
    assert not set(whole) & BIG, whole
    table = sellers.partition(".")[2]
    assert {one["Index Name"] for one in found if one.get("Relation Name") == table} == {f"{table}_position"}
    assert rows_read(found, "stations") <= can_claim.NEIGHBOURS * 3
