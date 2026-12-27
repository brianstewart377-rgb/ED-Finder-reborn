"""Where ED-Finder's EDMC plugin sends a member's journal events
("Haul — design", step 2b): routers/plugin_events.py and
edfinder_api/haul/readings.py.

Through the route itself, rate limiter included, against real PostgreSQL 18
with every real migration. The plugin signs in with a key made by the real
code of step 2a. Each account's commander is linked as Frontier's sign-in
links one; the commanders are made up, as in tests/test_journal_upload.py,
because no player's journal belongs in this repo.

The journal lines are real. The two ``ColonisationConstructionDepot`` lists
and the deliveries are the ones EDDI publishes (tests/fixtures/haul). The
site is a real construction site from the twelve real Spansh records, picked
by its system's number: its ``Docked`` line is built from that record, and the
two real lists are put on its market number. The lists did not come from that
site; every fact in them is real.

What must hold: a site's reading is kept only when it differs from the one
less than an hour before it, so the game writing the same list every few seconds keeps one row,
and sending a batch again changes nothing; the site is named from a ``Docked``
line, the plugin's last one or a later one; only a linked commander's journal
is taken, with a live key; kinds the plugin does not send are refused, the
ones later steps take are left for them; nothing is added up from deliveries;
and the address answers 503 until migration 034 has been applied.

Needs RATINGS_V4_VALIDATION_DATABASE_URL. CI sets EDF_DB_TESTS_REQUIRED=1 so
it cannot be skipped there.
"""
from __future__ import annotations

import asyncio
import copy
import json
import os
import uuid
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI

os.environ.setdefault("CORS_ORIGINS", "https://plugin-events-test.invalid")

from edfinder_api.config import limiter  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.haul import keys, readings  # noqa: E402
from edfinder_api.journal.commanders import ISSUER, associate_verified_commander  # noqa: E402
from edfinder_api.routers import plugin_events as events_route  # noqa: E402
from tests.test_journal_upload import the_apis_own_pool  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
SAMPLES = ROOT / "tests" / "fixtures" / "haul" / "eddi-colonisation-samples.jsonl"
LOADOUTS = ROOT / "tests" / "fixtures" / "haul" / "eddi-loadout-samples.jsonl"
SPANSH = ROOT / "tests" / "fixtures" / "ratings_v4_sources" / "spansh-system-dumps.zip"
# A real system with a construction site among the twelve real Spansh records.
SITE_SYSTEM = 7780836610810
ADDRESS = "/api/v1/plugin/events"
MINE, THEIRS = uuid.uuid4(), uuid.uuid4()
# Each account's commander, made up for the test.
MY_FID, THEIR_FID = "F1000011", "F1000012"


def samples() -> list[dict]:
    return [json.loads(line) for line in SAMPLES.read_text(encoding="utf-8").splitlines()]


def depot_lists() -> list[dict]:
    return [event for event in samples() if event["event"] == readings.DEPOT]


def the_site() -> dict:
    """The real construction site's Spansh record, with its system's number and name."""
    with zipfile.ZipFile(SPANSH) as archive:
        for name in archive.namelist():
            if name.endswith(".json"):
                system = json.loads(archive.read(name))["system"]
                if system["id64"] == SITE_SYSTEM:
                    for station in system.get("stations") or []:
                        if "Construction" in (station.get("type") or ""):
                            return {**station, "system_id64": system["id64"], "system_name": system["name"]}
    raise AssertionError("the construction site is missing from the Spansh records")


def docked_at(site: dict, at: str) -> dict:
    """The journal's Docked line for the site, from its Spansh record."""
    return {"timestamp": at, "event": "Docked", "StationName": site["name"],
            "StationType": "".join(site["type"].split()), "StarSystem": site["system_name"],
            "SystemAddress": site["system_id64"], "MarketID": site["id"]}


def on_the_site(depot: dict, site: dict, at: str) -> dict:
    line = copy.deepcopy(depot)
    line["MarketID"], line["timestamp"] = site["id"], at
    return line


@pytest.fixture(scope="module")
def events_database():
    from tests import test_v3_derived_product_publication as publication
    from tests.helpers import finder_seed
    from tests.ratings_v4_pg_fixture import canonical_database

    with canonical_database() as database:
        connection = database[0]
        for name in finder_seed.migration_names():
            connection.execute((publication.MIGRATIONS / name).read_text(encoding="utf-8"))
        for account in (MINE, THEIRS):
            connection.execute("INSERT INTO v3_identity.account (account_id) VALUES (%s)", (account,))
        asyncio.run(link_the_commanders(connection))
        yield connection


async def link_the_commanders(connection):
    pool = await the_apis_own_pool(connection)
    try:
        async with pool.acquire() as conn, conn.transaction():
            for account, fid in ((MINE, MY_FID), (THEIRS, THEIR_FID)):
                await associate_verified_commander(
                    conn, account_id=account, issuer=ISSUER, fid=fid, verified_at=datetime.now(timezone.utc))
    finally:
        await pool.close()


# A second commander on MINE's account, as an account with two commanders has.
SECOND_FID = "F1000013"


async def link_another_commander(connection, fid, name):
    pool = await the_apis_own_pool(connection)
    try:
        async with pool.acquire() as conn, conn.transaction():
            await associate_verified_commander(
                conn, account_id=MINE, issuer=ISSUER, fid=fid, verified_at=datetime.now(timezone.utc),
                commander_name=name)
    finally:
        await pool.close()


@pytest.fixture
def two_commanders(database):
    """The ``database`` fixture, and MINE's account with a second commander linked
    (named "Test Commander Two") until the test is over."""
    asyncio.run(link_another_commander(database, SECOND_FID, "Test Commander Two"))
    try:
        yield database
    finally:
        database.execute(
            "DELETE FROM v3_identity.account_commander_access WHERE account_id = %s AND commander_id IN "
            "(SELECT commander_id FROM v3_identity.commander_external_identity WHERE subject = %s)",
            (MINE, SECOND_FID))
        database.execute("DELETE FROM v3_identity.commander_external_identity WHERE subject = %s", (SECOND_FID,))
        database.execute("DELETE FROM v3_identity.commander WHERE commander_name = 'Test Commander Two'")


@pytest.fixture
def database(events_database):
    events_database.execute("DELETE FROM v3_private.haul_site_reading")
    events_database.execute("DELETE FROM v3_private.haul_ship")
    events_database.execute("DELETE FROM v3_private.haul_commander_ship")
    events_database.execute("DELETE FROM v3_identity.plugin_key")
    limiter.reset()
    return events_database


def through_the_address(connection, scenario):
    """Run ``scenario(client, pool, key)`` with a live key of MINE's."""
    async def run():
        pool = await the_apis_own_pool(connection)
        app = FastAPI()
        app.state.limiter = limiter
        app.include_router(events_route.router)
        app.dependency_overrides[get_pool] = lambda: pool
        try:
            async with pool.acquire() as conn, conn.transaction():
                _, key = await keys.make_key(conn, MINE, "gaming PC")
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                         base_url="http://plugin.test") as client:
                return await scenario(client, pool, key)
        finally:
            await pool.close()
    return asyncio.run(run())


def send(client, key, events, fid=MY_FID, docked=None):
    body = {"fid": fid, "plugin_version": "0.1.0", "events": events}
    if docked is not None:
        body["docked"] = docked
    return client.post(ADDRESS, json=body, headers={"Authorization": "Bearer %s" % key})


def named(rows, site) -> list[bool]:
    """Whether each kept reading carries the site's name. Compared here, not in
    an assert, so that a failing test never prints the name."""
    return [row[4] == site["name"] for row in rows]


def kept(database) -> list[tuple]:
    return database.execute(
        """SELECT owner_account_id, market_id, read_at, system_id64, site_name, site_type,
                  progress, complete, failed, needs
             FROM v3_private.haul_site_reading ORDER BY read_at""").fetchall()


def test_a_sites_list_is_kept_once_named_and_never_added_up(database):
    site = the_site()
    first, second = depot_lists()
    batch = [
        docked_at(site, "2026-11-28T10:00:00Z"),
        on_the_site(first, site, "2026-11-28T10:00:02Z"),
        # The game writes the same list again while the player stays docked.
        on_the_site(first, site, "2026-11-28T10:00:17Z"),
        on_the_site(first, site, "2026-11-28T10:00:32Z"),
        # Deliveries are history only: they never change the list.
        *[event for event in samples() if event["event"] == "ColonisationContribution"],
        on_the_site(second, site, "2026-11-28T10:05:00Z"),
    ]

    async def scenario(client, pool, key):
        return await send(client, key, batch), await send(client, key, batch)

    answer, again = through_the_address(database, scenario)
    assert answer.status_code == 200, answer.text
    assert answer.json() == {"received": len(batch), "kept": 2, "repeated": 2, "left_for_later": 3,
                             "refused": 0, "reasons": []}
    # Sending the same batch again changes nothing.
    assert again.json()["kept"] == 0 and again.json()["repeated"] == 4
    rows = kept(database)
    both = named(rows, site)
    assert len(rows) == 2 and both == [True, True]
    for row, real in zip(rows, (first, second), strict=True):
        assert row[0] == MINE and row[1] == site["id"]
        assert (row[3], row[5]) == (site["system_id64"], "SpaceConstructionDepot")
        assert row[6] == pytest.approx(real["ConstructionProgress"], rel=1e-6)
        assert (row[7], row[8]) == (real["ConstructionComplete"], real["ConstructionFailed"])
        assert row[9] == sorted(
            ({"symbol": good["Name"][1:-len("_name;")].lower(), "required": good["RequiredAmount"],
              "provided": good["ProvidedAmount"], "payment": good["Payment"]}
             for good in real["ResourcesRequired"]), key=lambda need: need["symbol"])


def test_the_same_list_is_kept_again_once_an_hour_so_that_a_later_visit_counts(database):
    """A member back at a site where nothing was delivered has read it that day: it is not old, and not finished."""
    site = the_site()
    first, _ = depot_lists()
    batch = [on_the_site(first, site, at) for at in (
        "2026-11-20T10:00:00Z", "2026-11-20T10:59:00Z", "2026-11-20T11:01:00Z", "2026-11-28T10:00:00Z")]

    async def scenario(client, pool, key):
        return (await send(client, key, batch)).json(), (await send(client, key, batch)).json()

    answer, again = through_the_address(database, scenario)
    assert (answer["kept"], answer["repeated"], again["kept"], again["repeated"]) == (3, 1, 0, 4)
    assert [row[2].strftime("%d %H:%M") for row in kept(database)] == ["20 10:00", "20 11:01", "28 10:00"]


def test_a_site_is_named_from_the_plugins_last_docked_line_or_a_later_one(database):
    site = the_site()
    first, second = depot_lists()

    async def scenario(client, pool, key):
        # The plugin's last Docked line, sent with the batch.
        await send(client, key, [on_the_site(first, site, "2026-11-28T11:00:05Z")],
                   docked=docked_at(site, "2026-11-28T11:00:00Z"))
        # A reading with no Docked line before it is kept unnamed...
        await send(client, key, [on_the_site(second, site, "2026-11-28T12:00:05Z")])
        return await send(client, key, [docked_at(site, "2026-11-28T12:10:00Z")])

    through_the_address(database, scenario)
    rows = kept(database)
    both = named(rows, site)
    assert both == [True, True]
    # ...and is named by the latest reading that knew the site.
    assert all(row[3] == site["system_id64"] for row in rows)


def test_an_unnamed_reading_is_named_by_a_later_docked_line(database):
    site = the_site()
    first, _ = depot_lists()

    async def scenario(client, pool, key):
        await send(client, key, [on_the_site(first, site, "2026-11-28T13:00:05Z")])
        before = kept(database)
        await send(client, key, [docked_at(site, "2026-11-28T13:20:00Z")])
        return before

    before = through_the_address(database, scenario)
    assert [row[4] is None for row in before] == [True]
    one = named(kept(database), site)
    assert one == [True]


def test_the_sites_name_is_read_from_the_record_and_never_written_here():
    # The site is picked by its system's number; this file holds neither its
    # name nor its system's.
    site = the_site()
    text = Path(__file__).read_text(encoding="utf-8")
    present = site["name"] in text or site["system_name"] in text
    assert not present


def test_only_a_linked_commanders_journal_is_taken_with_a_live_key(database):
    site = the_site()
    first, _ = depot_lists()
    batch = [docked_at(site, "2026-11-28T14:00:00Z"), on_the_site(first, site, "2026-11-28T14:00:02Z")]

    async def scenario(client, pool, key):
        theirs = await send(client, key, batch, fid=THEIR_FID)
        nobody = await send(client, key, batch, fid="F9999999")
        nonsense = await send(client, key, batch, fid="not-a-fid")
        no_key = await client.post(ADDRESS, json={"fid": MY_FID, "plugin_version": "0.1.0", "events": batch})
        wrong_key = await send(client, keys.PREFIX + "x" * 43, batch)
        async with pool.acquire() as conn:
            (key_id,) = [row["plugin_key_id"] for row in await keys.list_keys(conn, MINE)]
            await keys.revoke_key(conn, MINE, key_id)
        cancelled = await send(client, key, batch)
        return theirs, nobody, nonsense, no_key, wrong_key, cancelled

    theirs, nobody, nonsense, no_key, wrong_key, cancelled = through_the_address(database, scenario)
    assert [answer.status_code for answer in (theirs, nobody, nonsense)] == [403, 403, 403]
    assert theirs.json()["detail"] == events_route.NOT_LINKED
    assert [answer.status_code for answer in (no_key, wrong_key, cancelled)] == [401, 401, 401]
    assert kept(database) == []


def test_kinds_the_plugin_does_not_send_are_refused_and_bad_lists_with_them(database):
    site = the_site()
    first, _ = depot_lists()
    broken = on_the_site(first, site, "2026-11-28T15:00:10Z")
    broken["ConstructionProgress"] = 1.5
    twice = on_the_site(first, site, "2026-11-28T15:00:20Z")
    twice["ResourcesRequired"].append(dict(twice["ResourcesRequired"][0]))
    batch = [
        {"timestamp": "2026-11-28T15:00:00Z", "event": "FSDJump", "StarSystem": "Sol"},
        {"event": readings.DEPOT, "MarketID": site["id"]},
        broken, twice,
        on_the_site(first, site, "2026-11-28T15:00:30Z"),
    ]

    async def scenario(client, pool, key):
        return await send(client, key, batch)

    answer = through_the_address(database, scenario)
    assert answer.status_code == 200
    receipt = answer.json()
    assert (receipt["kept"], receipt["refused"]) == (1, 4)
    assert any("between 0 and 1" in reason for reason in receipt["reasons"])
    assert any("listed twice" in reason for reason in receipt["reasons"])
    assert len(kept(database)) == 1


def test_a_batch_is_at_most_500_events(database):
    site = the_site()
    first, _ = depot_lists()
    start = datetime(2026, 11, 28, 16, tzinfo=timezone.utc)
    batch = [on_the_site(first, site, (start + timedelta(seconds=15 * n)).strftime("%Y-%m-%dT%H:%M:%SZ"))
             for n in range(events_route.MAX_EVENTS + 1)]

    async def scenario(client, pool, key):
        return await send(client, key, batch)

    assert through_the_address(database, scenario).status_code == 422
    assert kept(database) == []


def test_good_names_are_the_games_symbols_in_lower_case():
    assert readings.symbol_of("$aluminium_name;") == "aluminium"
    assert readings.symbol_of("$CMMComposite_name;") == "cmmcomposite"
    assert readings.symbol_of("Aluminium") == "aluminium"
    for bad in (None, 7, "", "$_name;", "Liquid oxygen", "x" * 81):
        with pytest.raises(readings.Refused):
            readings.symbol_of(bad)


def loadouts() -> list[dict]:
    """Two real Loadout lines: a Viper with 6 t of hold (August 2024) and a
    Lakon miner with 257 t (June 2026)."""
    return [json.loads(line) for line in LOADOUTS.read_text(encoding="utf-8").splitlines()]


def ship(database) -> list[tuple]:
    return database.execute(
        "SELECT owner_account_id, hold_size_t, hold_size_at, hold FROM v3_private.haul_ship").fetchall()


def test_the_hold_size_is_the_newest_loadouts_and_an_older_one_never_replaces_it(database):
    old, new = loadouts()

    async def scenario(client, pool, key):
        answers = [(await send(client, key, [new, old])).json()]
        # "Send past journals" sends the old one again, alone: it changes nothing.
        answers.append((await send(client, key, [old])).json())
        return answers

    both, again = through_the_address(database, scenario)
    assert (both["kept"], both["repeated"], both["refused"]) == (1, 1, 0)
    assert (again["kept"], again["repeated"]) == (0, 1)
    ((owner, size, at, hold),) = ship(database)
    assert (owner, size, at, hold) == (MINE, 257, datetime(2026, 6, 4, 18, 54, 51, tzinfo=timezone.utc), None)


def test_a_newer_loadout_replaces_the_hold_size(database):
    old, new = loadouts()

    async def scenario(client, pool, key):
        await send(client, key, [old])
        return (await send(client, key, [new])).json()

    answer = through_the_address(database, scenario)
    assert answer["kept"] == 1
    assert [row[1] for row in ship(database)] == [257]


def test_a_small_ships_loadout_never_replaces_a_haulers_hold_size(database):
    """Trips are counted at the member's hauler: the Viper's Loadout written after the
    Lakon's (a real one, with a later time) leaves the 257 t as it is."""
    old, new = loadouts()
    viper_again = {**old, "timestamp": "2026-06-05T10:00:00Z"}

    async def scenario(client, pool, key):
        await send(client, key, [new])
        return (await send(client, key, [viper_again])).json()

    answer = through_the_address(database, scenario)
    assert (answer["kept"], answer["repeated"], answer["refused"]) == (0, 1, 0)
    assert [(row[1], row[2]) for row in ship(database)] == [
        (257, datetime(2026, 6, 4, 18, 54, 51, tzinfo=timezone.utc))]


def test_the_newest_haulers_loadout_in_a_batch_is_kept_when_a_small_ships_comes_after_it(database):
    old, new = loadouts()
    viper_again = {**old, "timestamp": "2026-06-05T10:00:00Z"}

    async def scenario(client, pool, key):
        return (await send(client, key, [new, viper_again])).json()

    answer = through_the_address(database, scenario)
    assert (answer["kept"], answer["repeated"], answer["refused"]) == (1, 1, 0)
    assert [row[1] for row in ship(database)] == [257]


def test_a_small_ships_hold_size_is_kept_until_a_hauler_is_seen_and_a_bigger_one_replaces_it(database):
    old, new = loadouts()
    smaller_hauler = {**new, "timestamp": "2026-06-06T10:00:00Z", "CargoCapacity": 140}

    async def scenario(client, pool, key):
        await send(client, key, [old])
        seen = [[row[1] for row in ship(database)]]
        await send(client, key, [new])
        seen.append([row[1] for row in ship(database)])
        # A hauler with somewhat less hold than another is still a hauler: the newer one is kept.
        await send(client, key, [smaller_hauler])
        return seen

    seen = through_the_address(database, scenario)
    assert seen == [[6], [257]]
    assert [row[1] for row in ship(database)] == [140]


# A big freighter, the same after a refit, and a combat ship with a little cargo.
FREIGHTER, REFITTED, COMBAT = 1_000, 900, 128
BEGAN = datetime(2026, 6, 1, 10, tzinfo=timezone.utc)


def on_day(day: float) -> datetime:
    return BEGAN + timedelta(days=day)


def test_a_flight_in_a_ship_with_little_cargo_does_not_take_the_freighters_place():
    takes = readings.takes_its_place
    # The combat ship the day after, and a fortnight after to the second; and then it does.
    assert not takes(COMBAT, on_day(1), FREIGHTER, on_day(0))
    assert not takes(COMBAT, on_day(14), FREIGHTER, on_day(0))
    assert takes(COMBAT, on_day(14) + timedelta(seconds=1), FREIGHTER, on_day(0))
    # A refit counts at once, both ways, and so does another freighter with half as much.
    assert takes(REFITTED, on_day(1), FREIGHTER, on_day(0)) and takes(FREIGHTER, on_day(1), REFITTED, on_day(0))
    assert takes(500, on_day(1), FREIGHTER, on_day(0)) and not takes(499, on_day(1), FREIGHTER, on_day(0))
    # Past journals: the freighter's older line takes the combat ship's place, as it would have kept its own.
    assert takes(FREIGHTER, on_day(0), COMBAT, on_day(14))
    assert not takes(FREIGHTER, on_day(0), COMBAT, on_day(15))
    assert not takes(FREIGHTER, on_day(0), REFITTED, on_day(1))
    # The same line again changes nothing, and a ship with no cargo worth the name never does.
    assert not takes(FREIGHTER, on_day(0), FREIGHTER, on_day(0))
    assert not takes(99, on_day(300), COMBAT, on_day(0)) and takes(COMBAT, on_day(0), 99, on_day(300))


def test_whatever_order_a_members_journals_come_in_the_ship_counted_is_the_same(two_commanders):
    """The freighter, the combat ship twice, a refit, the combat ship again: line by line, in one batch, and
    the later half before the earlier."""
    database = two_commanders
    _, line = loadouts()
    flown = [{**line, "timestamp": on_day(day).strftime("%Y-%m-%dT%H:%M:%SZ"), "CargoCapacity": size}
             for day, size in ((0, FREIGHTER), (1, COMBAT), (3, COMBAT), (5, REFITTED), (12, COMBAT), (19, COMBAT))]
    ways = [[[one] for one in flown], [flown], [flown[3:], flown[:3]], [[one] for one in reversed(flown)]]

    async def scenario(client, pool, key):
        ends = []
        for way in ways:
            for table in ("haul_ship", "haul_commander_ship"):
                database.execute("DELETE FROM v3_private.%s" % table)
            for batch in way:
                assert (await send(client, key, batch)).status_code == 200
            ends.append((commander_holds(database)[MY_FID], [(row[1], row[2]) for row in ship(database)]))
        return ends

    assert through_the_address(database, scenario) == [((REFITTED, on_day(5)), [(REFITTED, on_day(5))])] * len(ways)


def test_the_database_keeps_the_ship_that_the_rule_says(two_commanders):
    database = two_commanders
    ships = [(size, on_day(day)) for size in (6, 99, 100, 128, 499, 500, 1_000) for day in (0, 1, 14, 14.5)]

    async def scenario(client, pool, key):
        wrong = []
        async with pool.acquire() as conn:
            for kept, kept_at in ships:
                for size, at in ships:
                    database.execute("DELETE FROM v3_private.haul_ship")
                    database.execute("DELETE FROM v3_private.haul_commander_ship")
                    await readings._keep_hold_size(conn, MINE, kept, kept_at)
                    await readings._keep_commander_hold_size(conn, MINE, MY_FID, kept, kept_at)
                    said = {await readings._keep_hold_size(conn, MINE, size, at),
                            await readings._keep_commander_hold_size(conn, MINE, MY_FID, size, at)}
                    if said != {readings.takes_its_place(size, at, kept, kept_at)}:
                        wrong.append((kept, kept_at, size, at))
        return wrong

    assert through_the_address(database, scenario) == []


MIGRATION_040 = Path(__file__).resolve().parents[1] / "sql" / "v3" / "migrations" / "040_v3_haul_commander_ship.sql"


def commander_holds(database) -> dict:
    """Each commander's own hold size and its time, by FID, for MINE."""
    return {fid: (size, at) for fid, size, at in database.execute(
        "SELECT journal_fid, hold_size_t, hold_size_at FROM v3_private.haul_commander_ship "
        "WHERE owner_account_id = %s", (MINE,)).fetchall()}


def test_each_commander_keeps_a_hold_size_of_their_own_and_the_accounts_is_still_the_newest(two_commanders):
    database = two_commanders
    old, new = loadouts()
    big = {**new, "timestamp": "2026-06-06T10:00:00Z", "CargoCapacity": 784}

    async def scenario(client, pool, key):
        first = (await send(client, key, [new])).json()
        second = (await send(client, key, [big], fid=SECOND_FID)).json()
        return first, second

    first, second = through_the_address(database, scenario)
    assert (first["kept"], first["refused"], second["kept"], second["refused"]) == (1, 0, 1, 0)
    assert commander_holds(database) == {
        MY_FID: (257, datetime(2026, 6, 4, 18, 54, 51, tzinfo=timezone.utc)),
        SECOND_FID: (784, datetime(2026, 6, 6, 10, 0, tzinfo=timezone.utc))}
    # The account's one row is what it was before: the newest hauler's, whoever flew it.
    assert [(row[0], row[1]) for row in ship(database)] == [(MINE, 784)]


def test_a_commanders_own_hold_size_follows_the_accounts_rules_and_never_touches_the_other_commanders(two_commanders):
    database = two_commanders
    old, new = loadouts()
    viper_again = {**old, "timestamp": "2026-06-05T10:00:00Z"}
    bigger = {**new, "timestamp": "2026-06-07T10:00:00Z", "CargoCapacity": 400}

    async def scenario(client, pool, key):
        seen = []
        await send(client, key, [new])
        seen.append(commander_holds(database)[MY_FID][0])
        # An older Loadout, sent again by "send past journals", replaces nothing.
        await send(client, key, [old])
        seen.append(commander_holds(database)[MY_FID][0])
        # A small ship's Loadout, written later, does not replace a hauler's size.
        await send(client, key, [viper_again])
        seen.append(commander_holds(database)[MY_FID][0])
        # The other commander flying a Viper leaves the first commander's size alone.
        await send(client, key, [viper_again], fid=SECOND_FID)
        seen.append((commander_holds(database)[MY_FID][0], commander_holds(database)[SECOND_FID][0]))
        # A newer hauler's Loadout replaces it, and only for the commander it is from.
        await send(client, key, [bigger])
        seen.append((commander_holds(database)[MY_FID][0], commander_holds(database)[SECOND_FID][0]))
        return seen

    assert through_the_address(database, scenario) == [257, 257, 257, (257, 6), (400, 6)]


def test_a_batch_from_a_commander_that_is_not_linked_keeps_no_hold_size_for_it(two_commanders):
    database = two_commanders
    old, new = loadouts()

    async def scenario(client, pool, key):
        return await send(client, key, [new], fid="F1000099")

    answer = through_the_address(database, scenario)
    assert answer.status_code == 403
    assert commander_holds(database) == {} and ship(database) == []


def test_a_haulers_loadout_replaces_a_smaller_ships_size_whatever_its_age(two_commanders):
    """A commander's own row starts empty, so the first Loadout it sees after migration 040
    can be a small ship's. The hauler's Loadout from the older journals, which "send past
    journals" sends afterwards, still replaces it, in the commander's row and the account's."""
    database = two_commanders
    old, new = loadouts()
    small_now = {**old, "timestamp": "2026-06-05T10:00:00Z"}
    hauler_before = {**new, "timestamp": "2026-06-01T10:00:00Z", "CargoCapacity": 784}

    async def scenario(client, pool, key):
        live = (await send(client, key, [small_now], fid=SECOND_FID)).json()
        seen = (commander_holds(database)[SECOND_FID][0], [row[1] for row in ship(database)])
        past = (await send(client, key, [hauler_before], fid=SECOND_FID)).json()
        return live, seen, past

    live, seen, past = through_the_address(database, scenario)
    assert seen == (6, [6])
    assert (live["kept"], past["kept"], past["repeated"]) == (1, 1, 0)
    assert commander_holds(database)[SECOND_FID] == (784, datetime(2026, 6, 1, 10, 0, tzinfo=timezone.utc))
    assert [(row[1], row[2]) for row in ship(database)] == [
        (784, datetime(2026, 6, 1, 10, 0, tzinfo=timezone.utc))]


def test_an_older_haulers_loadout_never_replaces_a_newer_haulers_size(two_commanders):
    database = two_commanders
    old, new = loadouts()
    older_big = {**new, "timestamp": "2026-05-01T10:00:00Z", "CargoCapacity": 784}

    async def scenario(client, pool, key):
        await send(client, key, [new], fid=SECOND_FID)
        return (await send(client, key, [older_big], fid=SECOND_FID)).json()

    answer = through_the_address(database, scenario)
    assert (answer["kept"], answer["repeated"]) == (0, 1)
    assert commander_holds(database)[SECOND_FID][0] == 257
    assert [row[1] for row in ship(database)] == [257]


def test_a_batch_that_changes_only_the_commanders_row_still_counts_as_kept(two_commanders):
    """The second commander's hauler is older than the account's newest one, so the account's
    row is left as it is; the second commander's own row is new, and that is something kept."""
    database = two_commanders
    old, new = loadouts()
    bigger_later = {**new, "timestamp": "2026-06-06T10:00:00Z", "CargoCapacity": 784}

    async def scenario(client, pool, key):
        await send(client, key, [bigger_later])
        return (await send(client, key, [new], fid=SECOND_FID)).json()

    answer = through_the_address(database, scenario)
    assert (answer["kept"], answer["repeated"]) == (1, 0)
    assert [row[1] for row in ship(database)] == [784]
    assert commander_holds(database)[SECOND_FID][0] == 257


def test_a_build_from_before_migration_040_keeps_working_and_uses_the_table_once_it_is_made(
        database, monkeypatch):
    database.execute("DROP TABLE v3_private.haul_commander_ship")
    monkeypatch.setattr(readings, "_COMMANDER_SHIP", False)
    old, new = loadouts()
    later = {**new, "timestamp": "2026-06-07T10:00:00Z"}
    try:
        async def scenario(client, pool, key):
            return (await send(client, key, [new])).json()

        answer = through_the_address(database, scenario)
        assert (answer["kept"], answer["refused"]) == (1, 0)
        assert [row[1] for row in ship(database)] == [257]
    finally:
        database.execute(MIGRATION_040.read_text(encoding="utf-8"))
    assert commander_holds(database) == {}

    # The same build, with no restart, writes the commander's row once the table is there.
    async def after(client, pool, key):
        return (await send(client, key, [later])).json()

    assert through_the_address(database, after)["kept"] == 1
    assert commander_holds(database)[MY_FID] == (257, datetime(2026, 6, 7, 10, 0, tzinfo=timezone.utc))


def test_an_event_dated_more_than_a_day_ahead_of_the_sites_clock_is_refused_and_holds_nothing_still(database):
    """A PC with a wrong clock writes times far ahead; kept, such a line would hold a figure
    still until then, because only newer lines move it."""
    _, new = loadouts()
    now = datetime.now(timezone.utc)
    stamp = "%Y-%m-%dT%H:%M:%SZ"
    far = {**new, "timestamp": (now + timedelta(days=30)).strftime(stamp), "CargoCapacity": 999}
    soon = {**new, "timestamp": (now + timedelta(hours=2)).strftime(stamp), "CargoCapacity": 300}

    async def scenario(client, pool, key):
        refused = (await send(client, key, [far])).json()
        kept = (await send(client, key, [soon])).json()
        return refused, kept

    refused, kept = through_the_address(database, scenario)
    assert (refused["kept"], refused["refused"]) == (0, 1)
    assert refused["reasons"] == ["event 0: the event's time is more than a day ahead of the site's clock"]
    # A time a couple of hours ahead (a PC whose clock runs fast) is still taken.
    assert (kept["kept"], kept["refused"]) == (1, 0)
    assert [row[1] for row in ship(database)] == [300]


def test_a_loadout_with_a_hold_size_that_is_not_one_is_refused(database):
    _, new = loadouts()
    broken = {**new, "CargoCapacity": -257}

    async def scenario(client, pool, key):
        return (await send(client, key, [broken])).json()

    answer = through_the_address(database, scenario)
    assert (answer["kept"], answer["refused"]) == (0, 1)
    assert answer["reasons"] == ["event 0: CargoCapacity is not a whole number in range"]
    assert ship(database) == []


def test_a_ship_with_no_hold_leaves_the_hold_size_as_it_is(database):
    """A fighter's Loadout has no CargoCapacity (a real one, from EDDI's
    tests); a ship with its hold taken out has 0 (the real Lakon line, an
    hour later, with its hold emptied of racks). Neither changes the hold size
    trips are counted at."""
    _, new = loadouts()
    fighter = json.loads((LOADOUTS.parent / "eddi-fighter-loadout.jsonl").read_text(encoding="utf-8"))
    fighter["timestamp"] = "2026-06-04T19:10:00Z"
    no_racks = {**new, "timestamp": "2026-06-04T19:54:51Z", "CargoCapacity": 0}

    async def scenario(client, pool, key):
        await send(client, key, [new])
        return (await send(client, key, [fighter, no_racks])).json()

    answer = through_the_address(database, scenario)
    assert (answer["kept"], answer["repeated"], answer["refused"]) == (0, 2, 0)
    assert [(row[1], row[2]) for row in ship(database)] == [
        (257, datetime(2026, 6, 4, 18, 54, 51, tzinfo=timezone.utc))]


def test_the_address_answers_503_until_migration_034_is_applied(database):
    site = the_site()
    first, _ = depot_lists()

    async def make_key():
        pool = await the_apis_own_pool(database)
        try:
            async with pool.acquire() as conn, conn.transaction():
                return (await keys.make_key(conn, MINE, "PC"))[1]
        finally:
            await pool.close()

    key = asyncio.run(make_key())
    database.execute("ALTER TABLE v3_private.haul_site_reading RENAME TO haul_site_reading_hidden")
    try:
        async def run():
            pool = await the_apis_own_pool(database)
            app = FastAPI()
            app.state.limiter = limiter
            app.include_router(events_route.router)
            app.dependency_overrides[get_pool] = lambda: pool
            try:
                async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                             base_url="http://plugin.test") as client:
                    return await send(client, key, [on_the_site(first, site, "2026-11-28T17:00:00Z")])
            finally:
                await pool.close()

        answer = asyncio.run(run())
        assert answer.status_code == 503 and answer.json()["detail"] == events_route.NOT_READY
    finally:
        database.execute("ALTER TABLE v3_private.haul_site_reading_hidden RENAME TO haul_site_reading")
