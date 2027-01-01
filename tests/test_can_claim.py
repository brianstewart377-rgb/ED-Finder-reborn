"""Can a system be claimed, and from where (edfinder_api/can_claim.py,
``POST /api/v1/can-claim``).

The systems are real: the twelve of tests/fixtures/ratings_v4_sources and the
four of tests/fixtures/can_claim/README.md, put into the galaxy by the nightly
update's own code. What the site answers must be what the same records give
when they are read here, the slow way.

The web app's own tests read apps/web/src/lib/features/claims/__fixtures__/
can-claim.json, which is what the code answers for the same records.

The last part looks only at how PostgreSQL goes about the statements at the
Pi's sizes. Its rows are made up, and no answer is checked on them.

The database parts run on PostgreSQL 18 with every migration applied; they need
RATINGS_V4_VALIDATION_DATABASE_URL, like the other database tests.
"""
from __future__ import annotations

import asyncio
from dataclasses import replace
from datetime import datetime, timedelta, timezone
import json
import math
import os
from pathlib import Path
import re
import uuid
import zipfile

import psycopg
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict, make_conninfo
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://can-claim-test.invalid")

from edfinder_api import can_claim, claim_rule  # noqa: E402
from edfinder_api.routers import can_claim as route  # noqa: E402
from tests.helpers.finder_seed import _prepared, as_if_it_held, plan_nodes  # noqa: E402
from v3_spansh.adapter import VOCABULARY  # noqa: E402

FIXTURES = Path(__file__).resolve().parent / "fixtures"
WEB = (Path(__file__).resolve().parents[1]
       / "apps/web/src/lib/features/claims/__fixtures__/can-claim.json")
# Real systems. The first four are the ones added for this.
IN_REACH, GUARDIANS, OUTPOST_NEAR_THEM, FAR = 8055714517754, 3515254557027, 13869925672329, 6131166483162
WREGOE, SOL, ACHENAR, HD_38179 = 7780836610810, 10477373803, 164098653, 158872029
ASKED = [IN_REACH, GUARDIANS, FAR, SOL, HD_38179]


def records() -> dict[int, dict]:
    found = {}
    for archive in ("ratings_v4_sources", "can_claim"):
        with zipfile.ZipFile(FIXTURES / archive / "spansh-system-dumps.zip") as held:
            for name in sorted(held.namelist()):
                if name.endswith(".json"):
                    system = json.loads(held.read(name))["system"]
                    found[system["id64"]] = system
    return found


def place(record: dict) -> tuple[float, float, float]:
    return tuple(float(record["coords"][axis]) for axis in "xyz")


def that_sell(record: dict) -> list[dict]:
    """Its stations with the contact, the last seen first, but one far from the
    star after the others."""
    stations = [*(record.get("stations") or []),
                *(one for body in record["bodies"] for one in body.get("stations") or [])]
    selling = [one for one in stations
               if "System Colonisation" in (one.get("services") or []) and one["type"] != "Drake-Class Carrier"]
    return sorted(selling, key=lambda one: (
        one["distanceToArrival"] > 5000, -when(one["updateTime"]).timestamp(), one["id"]))


def nearest_first(record: dict, everything: dict[int, dict]) -> list[tuple[float, dict]]:
    """The inhabited systems round one, with how far each is."""
    return sorted(((math.dist(place(record), place(other)), other) for other in everything.values()
                   if other.get("population") and other["id64"] != record["id64"]), key=lambda pair: pair[0])


def signs(record: dict) -> dict[str, datetime]:
    """Each kind of signal on its bodies, with when it was last seen."""
    found: dict[str, datetime] = {}
    for body in record["bodies"]:
        held = body.get("signals") or {}
        for token in held.get("signals") or {}:
            if token.startswith("$SAA_SignalType_"):
                kind, seen = token[len("$SAA_SignalType_"):-1], when(held.get("updateTime") or body["updateTime"])
                found[kind] = max(found.get(kind, seen), seen)
    return found


# The day players could first claim a system.
BEGAN = datetime(2025, 2, 26, tzinfo=timezone.utc)


def stopping(record: dict) -> set[str]:
    """The signals no colony has been made beside, read the slow way: Guardian
    and Other, and Thargoid seen since claims began. Human never."""
    return {kind for kind, seen in signs(record).items()
            if kind in ("Guardian", "Other") or kind == "Thargoid" and seen >= BEGAN}


def row_of(record: dict, everything: dict[int, dict], neighbours: int = can_claim.NEIGHBOURS) -> dict:
    """What the database gives for a system, from the records alone."""
    around = nearest_first(record, everything)[:neighbours]
    row = dict.fromkeys(("system_id64", "system_name", "ly", "station_name", "station_type",
                         "distance_from_arrival_ls", "seen_at", "seller_x", "seller_y", "seller_z"))
    row["inhabited_ly"] = around[0][0] if around else None
    for ly, other in around:
        if that_sell(other):
            station = that_sell(other)[0]
            row.update(system_id64=other["id64"], system_name=other["name"], ly=ly, station_name=station["name"],
                       station_type=VOCABULARY["station_type"][station["type"].casefold()][1], distance_from_arrival_ls=station["distanceToArrival"],
                       seen_at=when(station["updateTime"]))
            row.update(zip(("seller_x", "seller_y", "seller_z"), place(other), strict=True))
            break
    return row


def when(stamp: str) -> datetime:
    """Spansh writes its times in two ways."""
    stamp = stamp.replace("Z", "+00:00")
    return datetime.fromisoformat(stamp + ":00" if stamp.endswith("+00") else stamp)


def from_the_records(asked: list[int], neighbours: int = can_claim.NEIGHBOURS) -> dict:
    """The site's answer for systems that nobody but Sol's people has taken."""
    everything = records()
    states = []
    for one in asked:
        record = everything[one]
        if record.get("population"):
            states.append(can_claim.ClaimState(one, "inhabited", False, None))
            continue
        state = can_claim.with_seller(can_claim.ClaimState(one, "free", False, None),
                                      row_of(record, everything, neighbours))
        states.append(replace(can_claim.with_signals(state, signs(record)),
                              placed_site=can_claim.PLACED_SITES.get(one)) if state.claims == 1 else state)
    return json.loads(route.answer_of(states).model_dump_json())


# -- the rule, with no database -----------------------------------------------------------------


@pytest.mark.parametrize("ly, claims", [(0.4, 1), (14.99, 1), (15.0, 1), (15.01, 2), (30.0, 2), (64.0, 5)])
def test_a_claim_reaches_fifteen_light_years_and_the_next_one_fifteen_more(ly, claims):
    assert claim_rule.claims_at_least(ly) == claims


def seller_row(**changes) -> dict:
    return {**row_of(records()[IN_REACH], records()), **changes}


def with_row(**changes) -> can_claim.ClaimState:
    return can_claim.with_seller(can_claim.ClaimState(1, "free", False, None), seller_row(**changes))


def test_beyond_reach_it_is_the_nearest_place_that_sells_that_counts():
    state = with_row(ly=64.0, inhabited_ly=4.0)
    assert (state.claims, state.inhabited_ly, state.seller.distance_ly) == (5, 4.0, 64.0)


def test_with_somebody_in_reach_and_nobody_known_to_sell_it_is_not_known():
    nobody = with_row(system_id64=None, inhabited_ly=4.0)
    assert (nobody.claims, nobody.seller, nobody.inhabited_ly) == (None, None, 4.0)


def test_with_nobody_known_to_sell_the_nearest_people_still_say_the_least_it_takes():
    assert with_row(system_id64=None, inhabited_ly=64.0).claims == 5
    assert with_row(system_id64=None, inhabited_ly=None).claims is None


OLD, NEW = datetime(2023, 10, 21, 3, 45, 53, tzinfo=timezone.utc), datetime(2026, 12, 22, 22, 1, 5, tzinfo=timezone.utc)


def test_a_human_signal_does_not_stop_a_claim_and_is_passed_on_with_when_it_was_seen():
    """Wregoe DB-W b57-2 has one Human signal, of October 2023, and nothing else."""
    state = can_claim.with_signals(with_row(), {"Human": OLD})
    assert (state.claims, state.special_signals, state.seen_signals) == (1, (), (("Human", OLD),))
    # Seen last week, it is the same: a carrier that is parked there today.
    assert can_claim.with_signals(with_row(), {"Human": NEW}).special_signals == ()


def test_guardian_and_other_signals_stop_it_whenever_they_were_seen():
    state = can_claim.with_signals(with_row(), {
        "Biological": NEW, "Human": OLD, "Guardian": OLD, "Other": NEW, "Planetary Mining Location": NEW})
    assert (state.special_signals, state.seen_signals) == (("Guardian", "Other"), (("Human", OLD),))
    assert stopping(records()[GUARDIANS]) == {"Guardian"} == set(
        can_claim.with_signals(with_row(), signs(records()[GUARDIANS])).special_signals)


def test_a_thargoid_signal_stops_it_only_if_seen_since_players_could_claim():
    """Col 285 Sector ZT-F b12-2 had them in the war, last in November 2024, and
    is a colony. ZT-F b12-3 beside it had them in November 2026, and is empty."""
    began = can_claim.CLAIMS_BEGAN
    assert began == BEGAN
    war = can_claim.with_signals(with_row(), {"Thargoid": datetime(2024, 11, 30, tzinfo=timezone.utc)})
    assert (war.special_signals, [kind for kind, _ in war.seen_signals]) == ((), ["Thargoid"])
    since = can_claim.with_signals(with_row(), {"Thargoid": datetime(2026, 11, 1, tzinfo=timezone.utc)})
    assert (since.special_signals, since.seen_signals) == (("Thargoid",), ())
    # To the second, and with no time on record it counts as new.
    for seen, stops in ((began - timedelta(seconds=1), False), (began, True), (None, True)):
        assert bool(can_claim.with_signals(with_row(), {"Thargoid": seen}).special_signals) is stops


def test_the_systems_where_the_game_put_a_site_are_named_with_their_sources():
    listed = json.loads((Path(can_claim.__file__).with_name("placed_sites.json")).read_text(encoding="utf-8"))
    assert len(listed["systems"]) == len(can_claim.PLACED_SITES) == 36
    assert set(can_claim.PLACED_SITES.values()) == {"inra_base", "abandoned_settlement", "generation_ship"} == set(
        route.SystemClaimState.model_fields["placed_site"].annotation.__args__[0].__args__)
    assert all(source.startswith("https://") for source in listed["sources"]) and len(listed["sources"]) >= 4
    # DG Canum Venaticorum, an INRA base, and Charick Drift, a generation ship
    # that has no signal on record at all.
    assert (can_claim.PLACED_SITES[9467047585193], can_claim.PLACED_SITES[2999774611819]) == (
        "inra_base", "generation_ship")
    # None is among the test's own systems, so what those say is by their signals.
    assert not set(can_claim.PLACED_SITES) & set(records())


def test_the_search_leaves_out_what_the_line_warns_of_and_nothing_else():
    rule = can_claim.no_special_signals_sql("v3_gen_x", "s.system_id64")
    assert "'Guardian', 'Other'" in rule and "'Human'" not in rule
    assert "IN ('Thargoid'))) AND found.observed_at >= TIMESTAMPTZ '2025-02-26T00:00:00+00:00'" in rule
    for one in can_claim.PLACED_SITES:
        assert re.search(rf"\b{one}\b", rule)
    assert rule.count("(") == rule.count(")")


def test_the_real_systems_give_what_a_person_would_read_in_their_records():
    """The records read by eye, once: where each is, and who sells there."""
    now, ruins, far, home, _ = from_the_records(ASKED)["systems"]
    assert (now["claims"], round(now["seller"]["distance_ly"], 2), now["seller"]["system_name"]) == (
        1, 4.79, "Wregoe ZN-X c28-28")
    # Where it is, for the line on the map.
    assert list(now["seller"]["place"].values()) == list(place(records()[WREGOE]))
    assert now["special_signals"] == []
    assert (ruins["claims"], round(ruins["seller"]["distance_ly"], 2), ruins["special_signals"]) == (
        1, 1.69, ["Guardian"])
    # Its Human signals are said too, with the day the last of them was seen.
    assert ruins["seen_signals"] == [{"signal": "Human", "seen_at": "2026-12-22T22:01:05Z"}]
    assert (now["seen_signals"], now["placed_site"], ruins["placed_site"]) == ([], None, None)
    # Sol is nearer, and has no station that sells.
    assert (round(far["inhabited_ly"], 1), far["seller"]["system_name"], far["claims"]) == (37.9, "Deriv-Dar", 8)
    assert (home["status"], home["seller"], home["claims"]) == ("inhabited", None, None)


def test_the_web_apps_fixture_is_what_the_site_answers():
    """After a change to the answer, write it again:
    python3 -c "import tests.conftest; from tests.test_can_claim import *; WEB.write_text(json.dumps(from_the_records(ASKED), indent=2) + chr(10))"
    """
    assert json.loads(WEB.read_text(encoding="utf-8")) == from_the_records(ASKED)


# -- through the address ------------------------------------------------------------------------


@pytest.fixture(scope="module")
def real_database(tmp_path_factory):
    from tests.test_galaxy_update import Galaxy, migrated_galaxy, run

    directory = tmp_path_factory.mktemp("can-claim")
    with migrated_galaxy(directory) as (database, schema, held):
        conninfo = make_conninfo(os.environ["RATINGS_V4_VALIDATION_DATABASE_URL"], dbname=database)
        with psycopg.connect(conninfo, autocommit=True) as connection:
            galaxy = Galaxy(connection, schema, held, conninfo)
            run(galaxy, directory, list(records().values()), made_at=datetime(2026, 12, 22, 23, 45, tzinfo=timezone.utc))
            for record in records().values():
                if record.get("population"):
                    inhabit(connection, record)
            yield galaxy


def inhabit(connection, record: dict) -> None:
    """As the nightly state refresh and the weekly reach leave it."""
    connection.execute(
        "INSERT INTO v3_state.system_state (system_id64, name, x_ly, y_ly, z_ly, population, "
        "system_updated_at, content_hash, source) VALUES (%s, %s, %s, %s, %s, %s, now(), 'test', 'test')",
        (record["id64"], record["name"], *place(record), record["population"]))
    connection.execute("INSERT INTO v3_state.reach_anchor (system_id64, position) VALUES (%s, cube(array[%s, %s, %s]::float8[]))",
                       (record["id64"], *place(record)))


def ask(database, *bodies):
    """The address's own answers, on a pool like the API's."""
    import asyncpg
    from fastapi import FastAPI
    import httpx

    from edfinder_api.config import limiter
    from edfinder_api.deps import get_readonly_pool

    settings = conninfo_to_dict(database.conninfo)
    limiter.reset()

    async def scenario():
        pool = await asyncpg.create_pool(
            host=settings.get("host"), port=int(settings.get("port", 5432)), user=settings.get("user"),
            password=settings.get("password"), database=settings.get("dbname"), min_size=1, max_size=2)
        app = FastAPI()
        app.state.limiter = limiter
        app.include_router(route.router)
        app.dependency_overrides[get_readonly_pool] = lambda: pool
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://claim.test") as client:
                return [await client.post("/api/v1/can-claim", json=body) for body in bodies]
        finally:
            await pool.close()

    return asyncio.run(scenario())


def asked_for(*systems: int) -> dict:
    return {"systems": [str(one) for one in systems]}


def stripped(answer: dict) -> dict:
    """The answer with its distances rounded: the galaxy keeps places as they
    are, and works a distance out in its own order."""
    for one in answer["systems"]:
        for held, key in ((one, "inhabited_ly"), (one["seller"] or {}, "distance_ly")):
            if held.get(key) is not None:
                held[key] = round(held[key], 6)
    return answer


@pytest.mark.db
def test_the_site_answers_what_the_records_hold(real_database):
    (answer,) = ask(real_database, asked_for(*ASKED))
    assert answer.status_code == 200
    assert stripped(answer.json()) == stripped(from_the_records(ASKED))


@pytest.mark.db
def test_a_system_the_galaxy_does_not_have_is_left_out_and_the_order_asked_is_kept(real_database):
    (answer,) = ask(real_database, asked_for(FAR, 42, IN_REACH, FAR))
    assert [one["system_id64"] for one in answer.json()["systems"]] == [str(FAR), str(IN_REACH)]


@pytest.mark.db
def test_no_more_neighbours_are_looked_into_than_there_may_be(real_database, monkeypatch):
    """Sol is the nearest to LP 634-1 and sells nothing. With one neighbour
    allowed, no seller is known, and Sol's distance still says the least."""
    monkeypatch.setattr(can_claim, "NEIGHBOURS", 1)
    (answer,) = ask(real_database, asked_for(FAR))
    assert stripped(answer.json()) == stripped(from_the_records([FAR], 1))
    (one,) = answer.json()["systems"]
    assert (one["seller"], one["claims"]) == (None, 3)


@pytest.mark.db
def test_a_station_that_has_gone_or_is_a_carrier_sells_nothing(real_database):
    """Wregoe ZN-X c28-28 has four that sell. With the one seen last gone the
    next one is named; with all of them away, another system is."""
    connection, stations = real_database.connection, f"{real_database.schema}.stations"
    order = [one["name"] for one in that_sell(records()[WREGOE])]
    named = []
    try:
        for change in ("lifecycle_state = 'RETIRED', retired_at = now()", "is_fleet_carrier = true"):
            connection.execute(f"UPDATE {stations} SET {change} WHERE system_id64 = %s AND name = %s",  # noqa: S608
                               (WREGOE, order[len(named)]))
            (answer,) = ask(real_database, asked_for(IN_REACH))
            named.append(answer.json()["systems"][0]["seller"]["station_name"])
        connection.execute(f"UPDATE {stations} SET is_fleet_carrier = true WHERE system_id64 = %s", (WREGOE,))
        (answer,) = ask(real_database, asked_for(IN_REACH))
        elsewhere = answer.json()["systems"][0]
    finally:
        connection.execute(f"UPDATE {stations} SET lifecycle_state = 'ACTIVE', retired_at = NULL, "
                           "is_fleet_carrier = false WHERE system_id64 = %s", (WREGOE,))
    assert named == order[1:3]
    assert elsewhere["seller"]["system_id64"] != str(WREGOE) and elsewhere["claims"] > 1
    # The people of Wregoe are still 4.79 ly away.
    assert round(elsewhere["inhabited_ly"], 2) == 4.79


@pytest.mark.db
@pytest.mark.parametrize("days, ship, sites, status, building", [
    (3, True, 0, "being_claimed", True), (3, False, 2, "being_claimed", True),
    (3, False, 0, "being_claimed", False), (45, True, 1, "claim_ended_unknown", True)])
def test_a_system_with_a_station_says_how_it_stands(real_database, days, ship, sites, status, building):
    connection, record = real_database.connection, records()[IN_REACH]
    connection.execute(
        "INSERT INTO v3_state.system_state (system_id64, name, x_ly, y_ly, z_ly, station_count, construction_site_count, "
        "colonisation_ship_present, system_updated_at, stations_updated_at, content_hash, source) "
        "VALUES (%s, %s, %s, %s, %s, 1, %s, %s, now(), now() - make_interval(days => %s), 'test', 'test')",
        (IN_REACH, record["name"], *place(record), sites, ship, days))
    try:
        (answer,) = ask(real_database, asked_for(IN_REACH))
    finally:
        connection.execute("DELETE FROM v3_state.system_state WHERE system_id64 = %s", (IN_REACH,))
    (one,) = answer.json()["systems"]
    assert (one["status"], one["building"]) == (status, building)
    seen = datetime.fromisoformat(one["station_seen_at"])
    assert (datetime.now(timezone.utc) - seen).days == days
    # Where to buy a claim is only for one that may be free.
    assert (one["seller"] is not None) == (status == "claim_ended_unknown")


@pytest.mark.db
@pytest.mark.parametrize("body", [
    {"systems": []}, {"systems": ["0"]}, {"systems": ["Sol"]}, {"systems": ["9999999999999999999"]},
    {"systems": [str(number) for number in range(1, can_claim.MAX_SYSTEMS + 2)]}, {}])
def test_a_question_that_cannot_be_asked_is_refused(real_database, body):
    (answer,) = ask(real_database, body)
    assert answer.status_code == 422


# -- how PostgreSQL goes about it at the Pi's sizes ---------------------------------------------

# Rows on the Pi (docs/pi-move.md, "The tables"), or about as many.
PRODUCTION_ROWS = {"systems": 198_500_000, "stations": 1_000_000, "station_service_current": 12_600_000,
                   "bodies": 599_000_000, "body_signal_current": 100_000_000}
STATE_ROWS = {"reach_anchor": 160_000, "system_state": 160_498, "claim_seller": 150_000}
PI_PLANNER_SETTINGS = {"effective_cache_size": "10GB", "work_mem": "32MB", "random_page_cost": "1.1"}
SIZED = "v3_gen_sized"
MADE_UP_SYSTEMS, PORTS = 20_000, 3


@pytest.fixture(scope="module")
def sized_database(real_database):
    """Made-up rows in tables with the galaxy tables' own columns and indexes,
    and in the real three of v3_state, with the statistics PostgreSQL would have
    at the Pi's sizes. One system in four is empty; the others have three ports
    each, and one in five of them sells claims."""
    connection = real_database.connection
    connection.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(SIZED)))
    for table in PRODUCTION_ROWS:
        connection.execute(sql.SQL("CREATE TABLE {0}.{1} (LIKE {2}.{1} INCLUDING ALL)").format(
            sql.Identifier(SIZED), sql.Identifier(table), sql.Identifier(real_database.schema)))
    someone, now = uuid.UUID(int=1), datetime.now(timezone.utc)
    ours = "source_id, source_run_id, freshness_checked_at"
    # The three sizes share no factor, so no two systems stand in one place.
    x, y, z = ("(mod(n * %d, %d) - 2000)::float8 / 10" % one for one in ((7919, 4001), (104729, 4003), (1299709, 3989)))
    connection.execute(
        f"""INSERT INTO {SIZED}.systems (id64, name, x_ly, y_ly, z_ly, loaded_body_count, grid_x, grid_y, grid_z,
                                         macro_grid_key, {ours})
            SELECT n, 'Plan Probe ' || n, {x}, {y}, {z}, 5, 0, 0, 0, 0, 40, %s, %s
              FROM generate_series(1::bigint, %s) n""", (someone, now, MADE_UP_SYSTEMS))
    connection.execute(
        f"""INSERT INTO {SIZED}.stations (station_pk, market_id, system_id64, name, station_type_id, {ours}, source_updated_at)
            SELECT n * 10 + port, n * 10 + port, n, 'Plan Probe', 1, 40, %s, %s, %s
              FROM generate_series(1::bigint, %s) n CROSS JOIN generate_series(1, %s) port WHERE mod(n, 4) <> 0""",
        (someone, now, now, MADE_UP_SYSTEMS, PORTS))
    selling = connection.execute("SELECT station_service_id FROM v3_vocab.station_service WHERE display_name = %s",
                                 (can_claim.SERVICE,)).fetchone()[0]
    connection.execute(
        f"""INSERT INTO {SIZED}.station_service_current (station_pk, station_service_id, source_run_id, observed_at)
            SELECT station_pk, service, %s, %s FROM {SIZED}.stations CROSS JOIN generate_series(1, 25) service
             WHERE service <> %s OR mod(system_id64, 5) = 0""", (someone, now, selling))
    connection.execute(
        f"""INSERT INTO {SIZED}.bodies (body_pk, system_id64, name, {ours})
            SELECT n * 10 + b, n, 'Plan Probe', 40, %s, %s
              FROM generate_series(1::bigint, %s) n CROSS JOIN generate_series(1, 5) b""", (someone, now, MADE_UP_SYSTEMS))
    connection.execute(
        f"""INSERT INTO {SIZED}.body_signal_current (body_pk, signal_type_id, signal_count, source_run_id, observed_at)
            SELECT body_pk, 1 + mod(body_pk, 6), 2, %s, %s FROM {SIZED}.bodies""", (someone, now))
    for table in STATE_ROWS:
        connection.execute(f"DELETE FROM v3_state.{table}")
    connection.execute(
        f"""INSERT INTO v3_state.reach_anchor (system_id64, position)
            SELECT id64, cube(array[x_ly, y_ly, z_ly]) FROM {SIZED}.systems WHERE mod(id64, 4) <> 0""")
    connection.execute(
        f"""INSERT INTO v3_state.claim_seller (system_id64, position)
            SELECT id64, cube(array[x_ly, y_ly, z_ly]) FROM {SIZED}.systems WHERE mod(id64, 4) <> 0 AND mod(id64, 5) = 0""")
    connection.execute(
        f"""INSERT INTO v3_state.system_state (system_id64, name, x_ly, y_ly, z_ly, population, system_updated_at,
                                               content_hash, source)
            SELECT id64, name, x_ly, y_ly, z_ly, 1000, now(), 'test', 'test' FROM {SIZED}.systems WHERE mod(id64, 4) <> 0""")
    for table, rows in PRODUCTION_ROWS.items():
        as_if_it_held(connection, SIZED, table, rows)
    for table, rows in STATE_ROWS.items():
        as_if_it_held(connection, "v3_state", table, rows)
    return connection


# The most one question may ask about: empty systems all.
EMPTY = [number * 4 for number in range(1, can_claim.MAX_SYSTEMS + 1)]
SELLERS_ASKED = [EMPTY, can_claim.NEIGHBOURS, can_claim.SERVICE, can_claim.FAR_FROM_STAR_LS]


def nodes(connection, statement: str, values: list, mode: str, sellers: str = can_claim.ANCHORS) -> list[dict]:
    """How the statement was run, with the rows each step gave. `sellers` is
    what stands in for the places that sell claims: every inhabited system
    until the nightly work has written down which of them do."""
    with connection.transaction(force_rollback=True):
        for name, value in PI_PLANNER_SETTINGS.items():
            connection.execute("SELECT set_config(%s, %s, true)", (name, value))
        connection.execute("SET LOCAL jit = off")
        connection.execute("SELECT set_config('plan_cache_mode', %s, true)", (mode,))
        rows = _prepared(connection, statement.format(schema=SIZED, sellers=sellers), values, "EXPLAIN (ANALYZE, TIMING OFF, FORMAT JSON) ")
    found = rows[0][0]
    return list(plan_nodes((json.loads(found) if isinstance(found, str) else found)[0]["Plan"]))


def rows_read(found: list[dict], table: str) -> float:
    """Every row the steps on a table looked at, kept or not."""
    return sum((one["Actual Rows"] + one.get("Rows Removed by Filter", 0)) * one["Actual Loops"]
               for one in found if one.get("Relation Name") == table)


BIG = {*PRODUCTION_ROWS, *STATE_ROWS}
MODES = ["force_generic_plan", "force_custom_plan"]


@pytest.mark.db
@pytest.mark.parametrize("mode", MODES)
@pytest.mark.parametrize("sellers", [can_claim.ANCHORS, can_claim.SELLERS])
def test_at_the_pis_sizes_no_big_table_is_read_whole(sized_database, sellers, mode):
    for statement, values in (
            (can_claim.STATES_SQL, [EMPTY]), (can_claim.SELLERS_SQL, SELLERS_ASKED),
            (can_claim.SIGNALS_SQL, [EMPTY, list(can_claim.ASKED_SIGNALS)])):
        found = nodes(sized_database, statement, values, mode, sellers)
        whole = [one["Relation Name"] for one in found if one["Node Type"] in ("Seq Scan", "Sample Scan")]
        assert not set(whole) & BIG, whole


@pytest.mark.db
@pytest.mark.parametrize("mode", MODES)
def test_the_nearest_are_read_from_the_index_one_at_a_time_until_one_sells(sized_database, mode):
    found = nodes(sized_database, can_claim.SELLERS_SQL, SELLERS_ASKED, mode)
    places = [one for one in found if one.get("Relation Name") == "reach_anchor"]
    assert len(places) == 2 and {one["Index Name"] for one in places} == {"reach_anchor_position"}
    # In the index's own order, nearest first: nothing is fetched to be sorted.
    assert all("Order By" in one for one in places)
    neighbours = rows_read(found, "reach_anchor")
    assert neighbours <= len(EMPTY) * (can_claim.NEIGHBOURS + 1)
    # One system in five sells, so about five are looked into, not forty.
    assert len(EMPTY) * 2 < neighbours < len(EMPTY) * 10
    assert rows_read(found, "stations") <= neighbours * PORTS


@pytest.mark.db
@pytest.mark.parametrize("mode", MODES)
def test_with_the_sellers_written_down_the_first_one_looked_into_sells(sized_database, mode):
    found = nodes(sized_database, can_claim.SELLERS_SQL, SELLERS_ASKED, mode, can_claim.SELLERS)
    places = [one for one in found if one.get("Relation Name") == "claim_seller"]
    assert [one["Index Name"] for one in places] == ["claim_seller_position"] and "Order By" in places[0]
    # One each, and at most one more read ahead: never forty.
    assert rows_read(found, "claim_seller") <= len(EMPTY) * 2


@pytest.mark.db
def test_where_nobody_sells_it_stops_at_forty(sized_database):
    """The most the statement can read: a service no station offers."""
    found = nodes(sized_database, can_claim.SELLERS_SQL, [EMPTY, can_claim.NEIGHBOURS, "Nobody Sells This", 1.0],
                  "force_generic_plan")
    neighbours = rows_read(found, "reach_anchor")
    assert neighbours == len(EMPTY) * (can_claim.NEIGHBOURS + 1)
    assert rows_read(found, "stations") <= neighbours * PORTS
