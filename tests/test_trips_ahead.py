"""The trips a member is planning: routers/trips_ahead.py,
edfinder_api/trips_ahead.py and migration 059; and what the Exobiology page's
addresses say for them (where the member is, and where to sell from the end).

What must hold: only the signed-in member, on the site's own pages, reads or
changes their own; a list keeps its order and each system once; one that was
changed somewhere else is not written over; there is a most of both; it says
where its systems are, and whether it has been flown; it goes with the account; and without the table the site
says "not yet".

The database tests need RATINGS_V4_VALIDATION_DATABASE_URL; CI sets
EDF_DB_TESTS_REQUIRED=1 so they cannot be skipped there. The systems are of the
twelve real Spansh records; the member and the trips are made up.
"""
from __future__ import annotations

import asyncio
from datetime import date, datetime, timezone
import json
import os
from pathlib import Path
import uuid

from fastapi import FastAPI
import httpx
import psycopg
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://trips-ahead-test.invalid")

from edfinder_api import trips_ahead  # noqa: E402
from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter, settings  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.haul.colonies import Place  # noqa: E402
from edfinder_api.journal import trips  # noqa: E402
from edfinder_api.routers import trips_ahead as route  # noqa: E402
from tests.test_journal_upload import the_apis_own_pool  # noqa: E402
from tests.test_my_route import linked  # noqa: E402

MIGRATION = Path(__file__).resolve().parents[1] / "sql/v3/migrations/059_v3_trip_ahead.sql"
ADDRESS = "/api/v1/trips-ahead"
THE_SITE = settings.cors_origins.split(",")[0].strip().rstrip("/")
MINE, THEIRS = uuid.uuid4(), uuid.uuid4()
SOL, ACHENAR, NOWHERE = 10477373803, 164098653, 42
STOPS = [{"system_id64": str(ACHENAR), "system": "Achenar", "words": "Planet 3 and 4"},
         {"system_id64": str(SOL), "system": "Sol"}, {"system_id64": str(NOWHERE), "system": "Far Off"}]
PLAN = {"name": "Out and back", "stops": STOPS, "ends_there": True}


class Member:
    def __init__(self, client, who="mine", origin=THE_SITE):
        self.client = client
        self.headers = {"X-Test-Account": who, **({"Origin": origin} if origin else {})}

    async def ask(self, method, path="", body=None):
        return await self.client.request(method, ADDRESS + path, json=body, headers=self.headers)

    async def all(self):
        return (await self.ask("GET")).json()

    async def add(self, **changes):
        return await self.ask("POST", body={**PLAN, **changes})

    async def change(self, trip, **changes):
        body = {name: trip[name] for name in ("name", "stops", "ends_there")}
        return await self.ask("PUT", "/" + trip["trip_id"], {**body, "was": trip["version"], **changes})


@pytest.fixture
def asking(monkeypatch):
    limiter.reset()

    async def who(request):
        account = {"mine": MINE, "theirs": THEIRS}.get(request.headers.get("X-Test-Account", ""))
        return account and AuthenticatedUser(
            account_id=account, commander_name=None, is_owner=False,
            recent_auth_at=datetime.now(timezone.utc), session_id=uuid.uuid4())
    monkeypatch.setattr(route, "get_request_user", who)


def run(pool, scenario):
    app = FastAPI()
    app.state.limiter = limiter
    app.include_router(route.router)
    app.dependency_overrides[get_pool] = lambda: pool

    async def going():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://trips.test") as client:
            return await scenario(client)
    return going()


class NoDatabase:
    def acquire(self):
        raise AssertionError("the database was asked")


def without_a_database(scenario):
    return asyncio.run(run(NoDatabase(), scenario))


# -- without a database -----------------------------------------------------------------


def test_signed_out_or_from_another_site_nothing_is_read_or_changed(asking):
    one = "/" + str(uuid.UUID(int=1))

    async def scenario(client):
        nobody, elsewhere = Member(client, "nobody"), Member(client, origin="https://somewhere-else.example")
        asks = [("GET", "", None), ("POST", "", PLAN), ("PUT", one, {**PLAN, "was": 1}), ("DELETE", one, None)]
        return ([(await nobody.ask(*ask)).status_code for ask in asks]
                + [(await elsewhere.ask(*ask)).status_code for ask in asks[1:]])

    assert without_a_database(scenario) == [401] * 4 + [403] * 3


@pytest.mark.parametrize("changes", [
    {"name": "  "}, {"name": "a" * 81}, {"name": "a\nb"}, {"stops": [STOPS[0], STOPS[0]]},
    {"stops": [{"system_id64": str(one), "system": "Test"} for one in range(1, 102)]}, {"stops": [{**STOPS[0], "words": ""}]},
    {"stops": [{**STOPS[0], "system_id64": "x"}]}, {"stops": [{**STOPS[0], "x": 1}]}, {"when": "today"}],
    ids=lambda one: str(one)[:40])
def test_only_a_list_of_the_right_shape_is_taken(asking, changes):
    assert without_a_database(lambda client: Member(client).add(**changes)).status_code == 422


def test_the_migration_makes_one_empty_table_and_its_index():
    text = MIGRATION.read_text(encoding="utf-8")
    code = "\n".join(line.split("--", 1)[0] for line in text.splitlines())
    statements = [" ".join(part.split()) for part in code.split(";\n") if part.strip()]
    allowed = ("BEGIN", "COMMIT", "SET LOCAL lock_timeout", "CREATE TABLE IF NOT EXISTS v3_private.trip_ahead ",
               "CREATE INDEX IF NOT EXISTS trip_ahead_owner_idx ", "COMMENT ON ")
    assert all(statement.startswith(allowed) for statement in statements), statements
    assert code.count("CREATE TABLE") == code.count("REFERENCES") == code.count("ON DELETE CASCADE") == 1
    assert "-- Seen by:\n--   to_regclass('v3_private.trip_ahead') IS NOT NULL\n" in text
    assert f"jsonb_array_length(stops) <= {trips_ahead.STOPS_MAX}" in code


# -- with the database ----------------------------------------------------------------------


@pytest.fixture(scope="module")
def trips_database():
    from tests import test_v3_derived_product_publication as publication
    from tests.helpers import finder_seed
    from tests.ratings_v4_pg_fixture import canonical_database

    with canonical_database() as opened:
        connection = opened[0]
        for name in finder_seed.migration_names():
            connection.execute((publication.MIGRATIONS / name).read_text(encoding="utf-8"))
        yield connection


@pytest.fixture
def database(trips_database, asking, monkeypatch):
    trips_database.execute(MIGRATION.read_text(encoding="utf-8"))
    trips_database.execute("DELETE FROM v3_private.trip_ahead")
    trips_database.execute("DELETE FROM v3_identity.account WHERE account_id = ANY(%s)", ([MINE, THEIRS],))
    for account in (MINE, THEIRS):
        trips_database.execute("INSERT INTO v3_identity.account (account_id) VALUES (%s)", (account,))

    async def places(_, galaxy, systems):
        # A system whose place is not known is kept as Sol's.
        known = {SOL: Place(SOL, "Sol", 0.0, 0.0, 0.0), ACHENAR: Place(ACHENAR, "Achenar", 67.5, -119.46875, 24.84375),
                 NOWHERE: Place(NOWHERE, "Far Off", 0.0, 0.0, 0.0)}
        return {one: known[one] for one in systems if one in known}
    monkeypatch.setattr(route, "places", places)
    return trips_database


def through(connection, scenario):
    async def going():
        pool = await the_apis_own_pool(connection)
        try:
            return await run(pool, lambda client: scenario(Member(client), Member(client, "theirs")))
        finally:
            await pool.close()
    return asyncio.run(going())


def said(trip):
    return [{name: value for name, value in stop.items() if value is not None} for stop in trip["stops"]]


def test_a_member_keeps_their_own_and_nobody_elses(database):
    async def scenario(me, them):
        empty = await me.all()
        made = (await me.add()).json()
        await me.add(name=" Second ", stops=[], ends_there=False)
        await them.add(name="Theirs")
        return empty, made, await me.all(), await them.all()

    empty, made, mine, theirs = through(database, scenario)
    assert empty == {"ready": True, "trips": [], "places": {}}
    first = made["now"]
    assert made["saved"] and said(first) == STOPS and (first["name"], first["ends_there"], first["version"]) == (
        "Out and back", True, 1)
    assert [one["name"] for one in mine["trips"]] == ["Second", "Out and back"] and mine["trips"][1] == first
    # Where they are, for those that are known.
    assert mine["places"] == made["places"] == {str(SOL): {"x": 0.0, "y": 0.0, "z": 0.0},
                                                str(ACHENAR): {"x": 67.5, "y": -119.46875, "z": 24.84375}}
    assert [one["name"] for one in theirs["trips"]] == ["Theirs"]


def test_a_list_changed_somewhere_else_is_not_written_over(database):
    async def scenario(me, them):
        old = (await me.add()).json()["now"]
        new = (await me.change(old, stops=STOPS[::-1], name="Back and out")).json()
        late = (await me.change(old, stops=[])).json()
        other = (await them.change(old, name="Taken")).json()
        await them.ask("DELETE", "/" + old["trip_id"])
        still = await me.all()
        gone = (await me.ask("DELETE", "/" + old["trip_id"])).status_code
        return new, late, other, still, gone, (await me.change(new["now"], name="Again")).json(), await me.all()

    new, late, other, still, gone, after, nothing = through(database, scenario)
    assert new["saved"] and said(new["now"]) == STOPS[::-1] and new["now"]["version"] == 2
    assert late["saved"] is False and late["now"] == new["now"]
    assert other == {"saved": False, "now": None, "places": {}} and still["trips"] == [new["now"]]
    assert gone == 204 and after["saved"] is False and after["now"] is None and nothing["trips"] == []


def test_which_of_them_are_flown():
    day = date(2026, 12, 26)

    def flown(ended=None, in_edmc=(), changed="2026-12-25T20:00:00+00:00", stops=STOPS):
        trip = trips_ahead.TripAhead(trip_id=uuid.UUID(int=7), name="Out and back", version=1, stops=stops,
                                     changed_at=datetime.fromisoformat(changed))
        now, = trips_ahead.with_flown([trip], ended or {}, in_edmc)
        assert now.model_copy(update={"flown": False}) == trip
        return now.flown
    one = uuid.UUID(int=7)
    assert not flown() and flown({one: day}) and flown(in_edmc={one}) and not flown({uuid.UUID(int=8): day})
    # On its way once more, whatever EDMC has behind it.
    assert not flown({one: None}, {one})
    # Systems were put in it the day after: it is planned again. On the day itself is not after it.
    assert not flown({one: day}, changed="2026-12-27T00:10:00+00:00") and flown({one: day}, changed="2026-12-26T23:50:00+00:00")
    assert not flown({one: day}, {one}, stops=[])


def test_a_trip_is_flown_once_its_flying_has_ended_or_all_of_it_is_behind_them_in_edmc(database):
    fid = "F1000071"
    commander = uuid.uuid5(uuid.NAMESPACE_OID, fid)
    linked(database, MINE, fid, "Test Commander One")

    async def scenario(me, them):
        async def flown():
            return {one["name"] for one in (await me.all())["trips"] if one["flown"]}
        logged, sent = [(await me.add(name=name)).json()["now"] for name in ("In the log", "In EDMC")]
        steps = [await flown()]
        number = trips.flown_number(uuid.UUID(logged["trip_id"]), commander, 1)
        database.execute("INSERT INTO v3_private.trip (trip_id, owner_account_id, commander_id, name, first_day, last_day) "
                         "VALUES (%s, %s, %s, 'In the log', current_date - 1, NULL)", (number, MINE, commander))
        steps.append(await flown())
        # It is to end tomorrow, and then it has.
        for last in ("current_date + 1", "current_date"):
            database.execute(f"UPDATE v3_private.trip SET last_day = {last}")
            steps.append(await flown())
        stops = [{**stop, "words": "As it was sent"} for stop in STOPS]
        database.execute("INSERT INTO v3_private.commander_route (owner_account_id, journal_fid, route_id, kind, stops, stops_done) "
                         "VALUES (%s, %s, %s, 'trip', %s::jsonb, %s)", (MINE, fid, uuid.uuid4(), json.dumps(stops), len(stops) - 1))
        await me.ask("DELETE", "/" + logged["trip_id"])
        steps.append(await flown())
        database.execute("UPDATE v3_private.commander_route SET stops_done = %s", (len(stops),))
        steps.append(await flown())
        # A system more: that one is not behind them.
        more = (await me.change(sent, stops=[*STOPS, {"system_id64": "2106438158699", "system": "LHS 1047"}])).json()["now"]
        return steps, more["flown"], await flown(), (await them.all())["trips"]

    try:
        steps, more, last, theirs = through(database, scenario)
    finally:
        for table in ("v3_private.trip", "v3_private.commander_route", "v3_identity.account_commander_access",
                      "v3_identity.commander_external_identity"):
            database.execute(f"DELETE FROM {table}")
        database.execute("DELETE FROM v3_identity.commander WHERE commander_id = %s", (commander,))
    assert steps == [set(), set(), set(), {"In the log"}, set(), {"In EDMC"}]
    assert more is False and last == set() and theirs == []


def test_there_is_a_most_and_it_says_so(database, monkeypatch):
    monkeypatch.setattr(trips_ahead, "TRIPS_MAX", 2)

    async def scenario(me, _):
        return [await me.add() for _ in range(3)]

    answers = through(database, scenario)
    assert [one.status_code for one in answers] == [200, 200, 409] and "Delete one first" in answers[2].json()["detail"]


def test_they_go_with_the_account(database):
    through(database, lambda me, them: asyncio.gather(me.add(), them.add()))
    database.execute("DELETE FROM v3_identity.account WHERE account_id = %s", (MINE,))
    assert database.execute("SELECT owner_account_id FROM v3_private.trip_ahead").fetchall() == [(THEIRS,)]


def test_the_table_holds_no_more_than_a_list_can_be(database):
    for stops in ('{"a": 1}', "[" + ",".join(["1"] * 101) + "]", '["%s"]' % ("x" * 70000)):
        with pytest.raises(psycopg.errors.CheckViolation), database.transaction():
            database.execute("INSERT INTO v3_private.trip_ahead (trip_id, owner_account_id, name, stops) "
                             "VALUES (%s, %s, 'Test', %s::jsonb)", (uuid.uuid4(), MINE, stops))


def test_without_the_table_the_site_says_not_yet_and_takes_it_up_without_a_restart(database):
    database.execute("DROP TABLE v3_private.trip_ahead")

    async def scenario(me, _):
        before = await me.all()
        one = {"trip_id": str(uuid.UUID(int=1)), "version": 1, **PLAN}
        refused = [(await me.add()).status_code, (await me.change(one)).status_code,
                   (await me.ask("DELETE", "/" + one["trip_id"])).status_code]
        database.execute(MIGRATION.read_text(encoding="utf-8"))
        return before, refused, (await me.add()).status_code

    assert through(database, scenario) == ({"ready": False, "trips": [], "places": {}}, [503] * 3, 200)
