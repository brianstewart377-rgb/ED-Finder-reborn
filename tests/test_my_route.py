"""The stops a member has sent to EDMC, on the site: routers/my_route.py,
edfinder_api/my_route.py and migration 056.

What must hold: only the member, on the site's own pages or by their plugin's
key, reads, sends or moves their own; there is one list a member, and new stops
take the place of the old; a move made from somewhere the list no longer is, or
on stops that have been replaced, moves nothing and is told what is there; it
goes with the account; and without the table the site says "not yet".

The database tests go through the addresses themselves against real PostgreSQL 18
with every migration applied, and need RATINGS_V4_VALIDATION_DATABASE_URL. CI sets
EDF_DB_TESTS_REQUIRED=1 so they cannot be skipped there. The stations and what
they sell are of a real Spansh record; the member is made up.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import uuid
import zipfile

from fastapi import FastAPI
import httpx
import psycopg
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://my-route-test.invalid")

from edfinder_api import my_route  # noqa: E402
from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter, settings  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.haul import keys  # noqa: E402
from edfinder_api.routers import my_route as route  # noqa: E402
from tests.test_journal_upload import the_apis_own_pool  # noqa: E402
from tests.test_plugin_events import SPANSH  # noqa: E402

MIGRATION = Path(__file__).resolve().parents[1] / "sql/v3/migrations/056_v3_route.sql"
PAGE, PLUGIN = "/api/v1/route", "/api/v1/plugin/route"
THE_SITE = settings.cors_origins.split(",")[0].strip().rstrip("/")
MINE, THEIRS = uuid.uuid4(), uuid.uuid4()


def real_stops(count: int = 3) -> list[dict]:
    """Stations of a real system, each with some of what it really sells."""
    with zipfile.ZipFile(SPANSH) as archive:
        system = json.loads(archive.read("10477373803.json"))["system"]
    out = []
    for station in system["stations"]:
        sold = [good for good in (station.get("market") or {}).get("commodities") or [] if good["supply"]]
        if sold and len(out) < count:
            out.append({
                "system_id64": str(system["id64"]), "system": system["name"], "market_id": station["id"],
                "station": station["name"], "arrival_ls": round(station["distanceToArrival"]),
                "goods": [{"symbol": good["symbol"].lower(), "name": good["name"], "tonnes": min(good["supply"], 700)}
                          for good in sold[:4]]})
    return out


STOPS = real_stops()


def said(there: dict) -> list[dict]:
    """The stops, without what is empty."""
    return [{name: value for name, value in stop.items() if value not in (None, [])} for stop in there["stops"]]


def an_app(pool) -> FastAPI:
    app = FastAPI()
    app.state.limiter = limiter
    app.include_router(route.router)
    app.dependency_overrides[get_pool] = lambda: pool
    return app


class Member:
    """One of the two members, at a page of the site, or by their plugin."""

    def __init__(self, client, who="mine", origin=THE_SITE, key=None):
        self.client, self.key = client, key
        self.headers = {"X-Test-Account": who, **({"Origin": origin} if origin else {})}

    async def ask(self, method, path="", body=None):
        return await self.client.request(method, PAGE + path, json=body, headers=self.headers)

    async def there(self):
        return (await self.ask("GET")).json()["route"]

    async def send(self, stops=STOPS, **more):
        return await self.ask("PUT", body={"stops": stops, **more})

    async def move(self, now, done, **more):
        return (await self.ask("POST", "/move", {
            "route_id": now["route_id"], "was": now["done"], "done": done, **more})).json()

    async def plugin(self, body=None, key=None):
        return await self.client.post(PLUGIN, json=body or {}, headers={"Authorization": "Bearer %s" % (key or self.key)})


@pytest.fixture
def asking(monkeypatch):
    limiter.reset()

    async def who(request):
        account = {"mine": MINE, "theirs": THEIRS}.get(request.headers.get("X-Test-Account", ""))
        return account and AuthenticatedUser(
            account_id=account, commander_name=None, is_owner=False,
            recent_auth_at=datetime.now(timezone.utc), session_id=uuid.uuid4())
    monkeypatch.setattr(route, "get_request_user", who)


# -- without a database -----------------------------------------------------------------


class NoDatabase:
    def acquire(self):
        raise AssertionError("the database was asked")


def without_a_database(scenario):
    async def run():
        transport = httpx.ASGITransport(app=an_app(NoDatabase()))
        async with httpx.AsyncClient(transport=transport, base_url="http://route.test") as client:
            return await scenario(client)
    return asyncio.run(run())


MOVE = {"route_id": str(uuid.UUID(int=1)), "was": 0, "done": 1}


def test_signed_out_or_from_another_site_nothing_is_read_or_changed(asking):
    async def scenario(client):
        nobody, elsewhere = Member(client, "nobody"), Member(client, origin="https://somewhere-else.example")
        asks = [("GET", "", None), ("PUT", "", {"stops": STOPS}), ("POST", "/move", MOVE), ("DELETE", "", None)]
        out = [(await nobody.ask(*ask)).status_code for ask in asks]
        out += [(await elsewhere.ask(*ask)).status_code for ask in asks[1:]]
        return out, (await client.post(PLUGIN, json={})).status_code

    assert without_a_database(scenario) == ([401] * 4 + [403] * 3, 401)


GOOD = STOPS[0]["goods"][0]


@pytest.mark.parametrize("stops", [
    [], [STOPS[0]] * (my_route.STOPS_MAX + 1), [{**STOPS[0], "goods": []}], [{**STOPS[0], "system_id64": "0"}],
    [{**STOPS[0], "system": "Sol\nAchenar"}], [{**STOPS[0], "station": ""}], [{**STOPS[0], "market_id": 0}],
    [{**STOPS[0], "arrival_ls": -1}], [{**STOPS[0], "note": "hello"}], [{**STOPS[0], "goods": [{**GOOD, "tonnes": 0}]}],
    [{**STOPS[0], "goods": [{**GOOD, "symbol": "$steel_name;"}]}]], ids=lambda one: str(len(str(one))))
def test_only_stops_of_the_right_shape_are_taken(asking, stops):
    assert without_a_database(lambda client: Member(client).send(stops)).status_code == 422


TRIP = [{"system_id64": "164098653", "system": "Achenar", "words": "Planet 3, worth about 19 M"},
        {"system_id64": "10477373803", "system": "Sol"}]


@pytest.mark.parametrize("sent", [
    {"kind": "exobiology"}, {"kind": "trip"}, {"stops": TRIP}, {"kind": "trip", "stops": [{**TRIP[0], "market_id": 5}]},
    {"stops": [{**STOPS[0], "words": "Hello"}]}, {"kind": "trip", "stops": TRIP, "done": 3}, {"done": -1}], ids=str)
def test_a_stop_is_of_the_kind_that_is_sent(asking, sent):
    assert without_a_database(lambda client: Member(client).send(**{"stops": STOPS, **sent})).status_code == 422


def test_the_migration_makes_one_empty_table_that_goes_with_the_account():
    text = MIGRATION.read_text(encoding="utf-8")
    code = "\n".join(line.split("--", 1)[0] for line in text.splitlines())
    statements = [" ".join(part.split()) for part in code.split(";\n") if part.strip()]
    allowed = ("BEGIN", "COMMIT", "SET LOCAL lock_timeout", "CREATE TABLE IF NOT EXISTS v3_private.route ",
               "COMMENT ON TABLE v3_private.route ")
    assert all(statement.startswith(allowed) for statement in statements), statements
    assert code.count("CREATE TABLE") == code.count("REFERENCES") == code.count("ON DELETE CASCADE") == 1
    assert "-- Seen by:\n--   to_regclass('v3_private.route') IS NOT NULL\n" in text


# -- with the database ----------------------------------------------------------------------


@pytest.fixture(scope="module")
def route_database():
    from tests import test_v3_derived_product_publication as publication
    from tests.helpers import finder_seed
    from tests.ratings_v4_pg_fixture import canonical_database

    with canonical_database() as opened:
        connection = opened[0]
        for name in finder_seed.migration_names():
            connection.execute((publication.MIGRATIONS / name).read_text(encoding="utf-8"))
        yield connection


@pytest.fixture
def database(route_database, asking):
    route_database.execute(MIGRATION.read_text(encoding="utf-8"))
    route_database.execute("DELETE FROM v3_private.route")
    # A key does not go with its account by itself.
    route_database.execute("DELETE FROM v3_identity.plugin_key")
    route_database.execute("DELETE FROM v3_identity.account WHERE account_id = ANY(%s)", ([MINE, THEIRS],))
    for account in (MINE, THEIRS):
        route_database.execute("INSERT INTO v3_identity.account (account_id) VALUES (%s)", (account,))
    return route_database


def through(connection, scenario):
    """``scenario(me, them)``: the two members, each with a page and a plugin."""
    async def run():
        pool = await the_apis_own_pool(connection)
        try:
            async with pool.acquire() as conn, conn.transaction():
                made = [(await keys.make_key(conn, account, "gaming PC"))[1] for account in (MINE, THEIRS)]
            transport = httpx.ASGITransport(app=an_app(pool))
            async with httpx.AsyncClient(transport=transport, base_url="http://route.test") as client:
                return await scenario(Member(client, key=made[0]), Member(client, "theirs", key=made[1]))
        finally:
            await pool.close()
    return asyncio.run(run())


def test_the_page_sends_them_and_the_page_and_the_plugin_see_the_same(database):
    async def scenario(me, them):
        before = (await me.ask("GET")).json()
        sent = (await me.send()).json()
        return before, sent, await me.there(), (await me.plugin()).json(), await them.there(), (await them.plugin()).json()

    before, sent, page, plugin, theirs, their_plugin = through(database, scenario)
    assert before == {"ready": True, "route": None}
    assert sent == {"ready": True, "route": page} and page["done"] == 0 and page["kind"] == "buying"
    assert said(page) == STOPS and plugin == {"moved": False, "route": page}
    assert theirs is None and their_plugin == {"moved": False, "route": None}


def test_either_moves_it_on_and_one_that_was_behind_moves_nothing(database):
    async def scenario(me, _):
        now = (await me.send()).json()["route"]
        on = (await me.plugin({"move": {"route_id": now["route_id"], "was": 0, "done": 1}})).json()
        # The page still shows the first stop.
        behind = await me.move(now, 1)
        end = await me.move({**now, "done": 1}, 3)
        too_far = await me.move({**now, "done": 3}, 4)
        back = await me.move({**now, "done": 3}, 2)
        return on, behind, end, too_far, back, await me.there()

    on, behind, end, too_far, back, there = through(database, scenario)
    assert [(one["moved"], one["route"]["done"]) for one in (on, behind, end, too_far, back)] == [
        (True, 1), (False, 1), (True, 3), (False, 3), (True, 2)]
    assert there == back["route"]


def test_new_stops_take_the_place_of_the_old_and_the_old_cannot_move_them(database):
    async def scenario(me, them):
        await them.send()
        old = (await me.send()).json()["route"]
        await me.move(old, 2)
        new = (await me.send(STOPS[:2])).json()["route"]
        late = (await me.plugin({"move": {"route_id": old["route_id"], "was": 2, "done": 3}})).json()
        off = (await me.ask("DELETE")).json()
        gone = (await me.plugin({"move": {"route_id": new["route_id"], "was": 0, "done": 1}})).json()
        return old, new, late, off, gone, await them.there()

    old, new, late, off, gone, theirs = through(database, scenario)
    assert new["route_id"] != old["route_id"] and (new["done"], len(new["stops"])) == (0, 2)
    assert late == {"moved": False, "route": new}
    assert off == {"ready": True, "route": None} and gone == {"moved": False, "route": None}
    assert said(theirs) == STOPS


def test_a_trip_takes_the_place_of_the_stops_to_buy_at_and_can_be_sent_part_way(database):
    async def scenario(me, _):
        await me.send()
        await me.send(TRIP, kind="trip", done=1)
        return await me.there(), (await me.plugin()).json()["route"]

    page, plugin = through(database, scenario)
    assert (page["kind"], page["done"], said(page)) == ("trip", 1, TRIP) and plugin == page


def test_only_with_a_live_key(database):
    async def scenario(me, _):
        await me.send()
        return (await me.plugin(key="edfp_other")).status_code

    assert through(database, scenario) == 401


def test_it_goes_with_the_account(database):
    through(database, lambda me, them: asyncio.gather(me.send(), them.send()))
    database.execute("DELETE FROM v3_identity.plugin_key")
    database.execute("DELETE FROM v3_identity.account WHERE account_id = %s", (MINE,))
    assert database.execute("SELECT owner_account_id FROM v3_private.route").fetchall() == [(THEIRS,)]


def test_the_table_holds_only_a_place_that_is_in_the_list(database):
    insert = ("INSERT INTO v3_private.route (owner_account_id, route_id, kind, stops, stops_done) "
              "VALUES (%s, %s, %s, %s::jsonb, %s)")
    for kind, stops, done in (("buying", "[1, 2]", 3), ("buying", "[1, 2]", -1), ("buying", "[]", 0),
                              ("buying", '{"a": 1}', 0), ("Buying!", "[1]", 0), ("buying", json.dumps(["x" * 70000]), 0)):
        with pytest.raises(psycopg.errors.CheckViolation), database.transaction():
            database.execute(insert, (MINE, uuid.uuid4(), kind, stops, done))


def test_a_kind_that_a_later_site_made_is_nothing_to_this_one(database):
    database.execute("INSERT INTO v3_private.route (owner_account_id, route_id, kind, stops) VALUES (%s, %s, 'scouting', '[1]')",
                     (MINE, uuid.uuid4()))
    assert through(database, lambda me, _: me.there()) is None


def test_without_the_table_the_site_says_not_yet_and_takes_it_up_without_a_restart(database):
    database.execute("DROP TABLE v3_private.route")

    async def scenario(me, _):
        before = (await me.ask("GET")).json()
        plugin = await me.plugin()
        refused = [(await me.send()).status_code, (await me.ask("DELETE")).status_code,
                   (await me.ask("POST", "/move", MOVE)).status_code, plugin.status_code]
        database.execute(MIGRATION.read_text(encoding="utf-8"))
        return before, refused, plugin.headers["Retry-After"], (await me.send()).status_code

    assert through(database, scenario) == ({"ready": False, "route": None}, [503] * 4, "3600", 200)
