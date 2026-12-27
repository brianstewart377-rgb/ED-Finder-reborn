"""The stops a member has sent to EDMC, on the site: routers/my_route.py,
edfinder_api/my_route.py, edfinder_api/trip_aside.py and migrations 056, 060 and 066.

What must hold: only the member, on the site's own pages or by their plugin's
key, reads, sends or moves their own; there is one list for each of their
commanders, and new stops take the place of that one's old; what an earlier
build kept for the account stays, and is the first commander's who asks; a
plugin that does not say who is flying gets the list sent last; a move made from
somewhere the list no longer is, or on stops that have been replaced, moves
nothing and is told what is there; it goes with the account; before migration 060
there is one list for a member as there was, and without either table the site
says "not yet". A planned trip that is sent is started in that commander's
flight log when that is asked for, and never while one of theirs is going. A trip
waits while its commander shops and is then back exactly as it was, with a claim that
is on its way above all, and so do the stops to buy at behind a claim or a place to sell; the
last move of the other list can be taken back. A stop at a carrier of the member's own is where
that carrier is now.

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

from edfinder_api import my_route, playing, trip_aside, trips_ahead  # noqa: E402
from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter, settings  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.haul import keys  # noqa: E402
from edfinder_api.journal import commanders, trips  # noqa: E402
from edfinder_api.routers import my_route as route  # noqa: E402
from edfinder_api.routers.plugin_download import given_out  # noqa: E402
from tests.test_journal_upload import the_apis_own_pool  # noqa: E402
from tests.test_plugin_events import SPANSH  # noqa: E402

MIGRATIONS = Path(__file__).resolve().parents[1] / "sql/v3/migrations"
MIGRATION, EACH = MIGRATIONS / "056_v3_route.sql", MIGRATIONS / "060_v3_commander_route.sql"
ASIDE = MIGRATIONS / "066_v3_route_aside.sql"
PAGE, PLUGIN = "/api/v1/route", "/api/v1/plugin/route"
THE_SITE = settings.cors_origins.split(",")[0].strip().rstrip("/")
MINE, THEIRS = uuid.uuid4(), uuid.uuid4()
# The first member has two commanders, the other one.
ONE, TWO, OTHER, STRANGER = "F1000061", "F1000062", "F1000063", "F1000069"


def real_stops(count: int = 3, only=None) -> list[dict]:
    """Stations of a real system, each with some of what it really sells: two or more of these goods, if any are given."""
    with zipfile.ZipFile(SPANSH) as archive:
        system = json.loads(archive.read("10477373803.json"))["system"]
    out = []
    for station in system["stations"]:
        sold = [good for good in (station.get("market") or {}).get("commodities") or [] if good["supply"]
                and (only is None or good["symbol"].lower() in only)]
        if len(sold) > bool(only) and len(out) < count:
            out.append({
                "system_id64": str(system["id64"]), "system": system["name"], "market_id": station["id"],
                "station": station["name"], "arrival_ls": round(station["distanceToArrival"]),
                "goods": [{"symbol": good["symbol"].lower(), "name": good["name"], "tonnes": min(good["supply"], 700)}
                          for good in sold[:4]]})
    return out


STOPS = real_stops()


# What else the plugin is told, where there is nothing else to tell.
NO_MORE = {"commander_name": None, "sold_out": [], "newest_plugin": given_out(), "targets_marked": [],
           "carrier_jumps": [], "unsold": None, "sent_elsewhere": None}


def said(there: dict) -> list[dict]:
    """The stops, without what is empty."""
    return [{name: value for name, value in stop.items() if value not in (None, [], False)} for stop in there["stops"]]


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

    async def there(self, commander=None):
        """The list of a commander, or the one sent last."""
        routes = (await self.ask("GET")).json()["routes"]
        return next((one for one in routes if commander is None or one["commander"] == commander), None)

    async def sent(self, stops=STOPS, **more):
        """Send them, and the list they are now."""
        return (await self.send(stops, **more)).json()["routes"][0]

    async def send(self, stops=STOPS, **more):
        return await self.ask("PUT", body={"stops": stops, **more})

    async def move(self, now, done, **more):
        """What there is of that list then."""
        answer = await self.ask("POST", "/move", {"route_id": now["route_id"], "was": now["done"], "done": done, **more})
        return next((one for one in answer.json()["routes"] if one["route_id"] == now["route_id"]), None)

    async def off(self, now):
        return (await self.ask("DELETE", "/" + now["route_id"])).json()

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
        asks = [("GET", "", None), ("PUT", "", {"stops": STOPS}), ("POST", "/move", MOVE),
                ("DELETE", "/" + MOVE["route_id"], None)]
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
    {"stops": [{**STOPS[0], "words": "Hello"}]}, {"stops": [{**STOPS[0], "put_in": True}]}, {"kind": "trip", "stops": TRIP, "done": 3}, {"done": -1},
    {"commander": "Test Commander One"}, {"commander": ""},
    {"starts": {"planned": str(uuid.UUID(int=1)), "first_day": "2026-12-23"}},
    {"kind": "trip", "stops": TRIP, "starts": {"planned": str(uuid.UUID(int=1))}}], ids=str)
def test_a_stop_is_of_the_kind_that_is_sent(asking, sent):
    assert without_a_database(lambda client: Member(client).send(**{"stops": STOPS, **sent})).status_code == 422


SITE = {**{name: STOPS[0][name] for name in ("system_id64", "system")}, "market_id": 3963439106, "station": "Test Site"}


def test_where_it_is_brought_to_comes_after_what_is_bought_and_never_alone():
    def taken(*stops):
        try:
            return my_route.RouteToSend(stops=list(stops)) is not None
        except ValueError:
            return False

    assert taken(*STOPS, SITE) and taken(STOPS[0], SITE, SITE)
    assert not taken(SITE) and not taken(SITE, STOPS[0]) and not taken(STOPS[0], SITE, STOPS[1])


# -- a trip that waits (trip_aside.py), without a database


STOPS_AS_SYSTEMS = [{"system_id64": "2106354862443", "system": "LP 634-1"}]
ERRAND = [{"system_id64": "3932277478106", "system": "Shinrarta Dezhra",
           "words": "Buy the claim at Jameson Memorial. The 24 hours start then.", "put_in": True},
          {"system_id64": "2793616165211", "system": "HIP 15304", "put_in": True,
           "words": "Place the beacon within 24 hours of buying the claim."}]
# More than the trip has itself.
OTHER_STOPS = [{"system_id64": str(number), "system": "Test System %d" % number} for number in range(201, 212)]
NINE = [{"system_id64": str(number), "system": "Test System %d" % number} for number in range(101, 110)]


def a_trip(stops, number=1):
    return trips_ahead.TripAhead(trip_id=uuid.UUID(int=number), name="Trip %d" % number, version=1, stops=stops,
                                 changed_at=datetime.now(timezone.utc))


def test_which_planned_trip_a_list_is():
    trip, other = a_trip(NINE), a_trip(NINE[:2] + TRIP, 2)

    def which(stops, trips):
        found = trip_aside.planned([my_route.RouteStop(**stop) for stop in stops], trips)
        return found and found.trip_id.int

    # With stops put among them it is the trip still, however many they are, and however short it is.
    for stops in (NINE, [*NINE[:5], TRIP[0], *NINE[5:]], [*NINE[:5], *OTHER_STOPS, *NINE[5:]]):
        assert which(stops, [other, trip]) == 1
    # An errand that touches one of its systems is not it.
    assert which([TRIP[0], NINE[3]], [other, trip]) is None and which([TRIP[0]], [other, trip]) is None
    short, claim = a_trip(TRIP[:1]), a_trip([{name: ERRAND[0][name] for name in ("system_id64", "system")}], 2)
    # The one that ends last is what the others were put into.
    assert which([*ERRAND, *TRIP[:1]], [short, claim]) == which([*ERRAND, *TRIP[:1]], [claim, short]) == 1


@pytest.mark.parametrize("migration, table", [(MIGRATION, "route"), (EACH, "commander_route"),
                                              (ASIDE, "route_aside")], ids=lambda one: str(one)[-12:])
def test_the_migration_makes_one_empty_table_that_goes_with_the_account(migration, table):
    text = migration.read_text(encoding="utf-8")
    code = "\n".join(line.split("--", 1)[0] for line in text.splitlines())
    statements = [" ".join(part.split()) for part in code.split(";\n") if part.strip()]
    allowed = ("BEGIN", "COMMIT", "SET LOCAL lock_timeout", f"CREATE TABLE IF NOT EXISTS v3_private.{table} ",
               f"COMMENT ON TABLE v3_private.{table} ")
    assert all(statement.startswith(allowed) for statement in statements), statements
    assert code.count("CREATE TABLE") == code.count("REFERENCES") == code.count("ON DELETE CASCADE") == 1
    assert f"-- Seen by:\n--   to_regclass('v3_private.{table}') IS NOT NULL\n" in text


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


def linked(connection, account: uuid.UUID, fid: str, name: str) -> None:
    """A commander of a member's, as signing in with Frontier leaves it."""
    commander = uuid.uuid5(uuid.NAMESPACE_OID, fid)
    connection.execute("INSERT INTO v3_identity.commander (commander_id, commander_name) VALUES (%s, %s)", (commander, name))
    connection.execute("INSERT INTO v3_identity.account_commander_access (account_id, commander_id, access_role) "
                       "VALUES (%s, %s, 'OWNER')", (account, commander))
    connection.execute("INSERT INTO v3_identity.commander_external_identity (commander_external_identity_id, commander_id, "
                       "provider, issuer, subject, verified_at) VALUES (%s, %s, %s, %s, %s, now())",
                       (uuid.uuid4(), commander, commanders.PROVIDER, commanders.ISSUER, fid))


@pytest.fixture
def database(route_database, asking, monkeypatch):
    # Who plays is held in memory, and the plugin asks in most of these.
    monkeypatch.setattr(playing, "_seats", {})
    monkeypatch.setattr(playing, "_flying", {})
    for migration in (MIGRATION, EACH, ASIDE):
        route_database.execute(migration.read_text(encoding="utf-8"))
    route_database.execute("DELETE FROM v3_private.haul_commander_ship")
    # A key and a commander do not go with their account by themselves.
    for table in ("plugin_key", "account_commander_access", "commander_external_identity", "commander"):
        route_database.execute(f"DELETE FROM v3_identity.{table}")
    route_database.execute("DELETE FROM v3_identity.account WHERE account_id = ANY(%s)", ([MINE, THEIRS],))
    for account in (MINE, THEIRS):
        route_database.execute("INSERT INTO v3_identity.account (account_id) VALUES (%s)", (account,))
    linked(route_database, MINE, ONE, "Test Commander One")
    linked(route_database, MINE, TWO, "Test Commander Two")
    linked(route_database, THEIRS, OTHER, "Test Commander Three")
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
        sent = (await me.send(commander=ONE)).json()
        return (before, sent, (await me.ask("GET")).json(), (await me.plugin({"fid": ONE})).json(),
                await them.there(), (await them.plugin({"fid": ONE})).json())

    before, sent, page, plugin, theirs, their_plugin = through(database, scenario)
    assert before == {"ready": True, "routes": [], "sold_out": [], "waiting": [], "can_wait": [], "commanders": [
        {"journal_fid": ONE, "commander_name": "Test Commander One"}, {"journal_fid": TWO, "commander_name": "Test Commander Two"}]}
    assert sent == page and page["commanders"] == before["commanders"]
    route, = page["routes"]
    assert (route["done"], route["kind"], route["commander"], said(route)) == (0, "buying", ONE, STOPS)
    assert plugin == {"moved": False, "route": route, **NO_MORE}
    # Nobody else's, whoever they say they are.
    assert theirs is None and their_plugin == {"moved": False, "route": None, **NO_MORE}


def test_each_commander_has_a_list_of_their_own(database):
    async def scenario(me, _):
        first = await me.sent(commander=ONE)
        second = await me.sent(TRIP, kind="trip", commander=TWO)
        await me.plugin({"fid": ONE, "move": {"route_id": first["route_id"], "was": 0, "done": 1}})
        asked = [(await me.plugin({"fid": fid})).json()["route"] for fid in (ONE, TWO)]
        # New ones for the first leave the second's as they are, and so does taking them off.
        again = await me.sent(STOPS[:1], commander=ONE)
        both = (await me.ask("GET")).json()["routes"]
        left = (await me.off(again))["routes"]
        return first, second, asked, again, both, left

    first, second, asked, again, both, left = through(database, scenario)
    assert [(one["commander"], one["kind"], one["done"]) for one in asked] == [(ONE, "buying", 1), (TWO, "trip", 0)]
    assert again["route_id"] != first["route_id"]
    # The one sent last first.
    assert [one["route_id"] for one in both] == [again["route_id"], second["route_id"]] and left == [second]


def test_the_plugin_moves_the_list_of_another_commander_and_is_told_its_own(database):
    async def scenario(me, _):
        first, second = await me.sent(commander=ONE), await me.sent(TRIP, kind="trip", commander=TWO)
        # Left at the last moment before the other commander entered the game.
        late = (await me.plugin({"fid": TWO, "move": {"route_id": first["route_id"], "was": 0, "done": 2}})).json()
        return second, late, await me.there(ONE)

    second, late, first = through(database, scenario)
    assert late == {"moved": True, "route": second, **NO_MORE} and first["done"] == 2


def test_a_plugin_that_does_not_say_who_is_flying_has_the_list_sent_last(database):
    async def scenario(me, _):
        await me.sent(commander=TWO)
        last = await me.sent(TRIP, kind="trip", commander=ONE)
        shown = (await me.plugin()).json()["route"]
        moved = (await me.plugin({"move": {"route_id": last["route_id"], "was": 0, "done": 1}})).json()
        return last, shown, moved

    last, shown, moved = through(database, scenario)
    assert shown == last and moved == {
        **NO_MORE, "moved": True, "route": {**last, "done": 1}, "commander_name": "Test Commander One"}


def test_whose_list_it_is_is_said_only_when_it_was_not_said_who_is_flying(database):
    async def scenario(me, them):
        nothing = (await me.plugin()).json()
        await me.sent(commander=ONE)
        await me.sent(commander=TWO)
        # The other member has one commander: there is nothing to tell apart.
        await them.sent(commander=OTHER)
        return nothing, [(await one.plugin(body)).json() for one, body in (
            (me, {}), (me, {"fid": ONE}), (me, {"fid": TWO}), (me, {"fid": STRANGER}), (them, {}))]

    nothing, answers = through(database, scenario)
    assert nothing == {"moved": False, "route": None, **NO_MORE}
    assert [((one["route"] or {}).get("commander"), one["commander_name"]) for one in answers] == [
        (TWO, "Test Commander Two"), (ONE, None), (TWO, None), (None, None), (OTHER, None)]


def test_only_a_commander_of_their_own_can_be_sent_to(database):
    async def scenario(me, them):
        refused = [(await me.send(commander=fid)).status_code for fid in (OTHER, STRANGER)]
        # With one commander it need not be said.
        theirs = await them.sent()
        unsaid = await me.sent()
        return refused, theirs["commander"], unsaid["commander"]

    assert through(database, scenario) == ([422, 422], OTHER, None)


def test_the_commander_who_flew_last_is_offered_first(database):
    for fid, day in ((ONE, 21), (TWO, 22)):
        database.execute("INSERT INTO v3_private.haul_commander_ship (owner_account_id, journal_fid, hold_size_t, hold_size_at) "
                         "VALUES (%s, %s, 700, %s)", (MINE, fid, datetime(2026, 12, day, tzinfo=timezone.utc)))
    order = lambda: [one["journal_fid"] for one in through(  # noqa: E731
        database, lambda me, _: me.ask("GET")).json()["commanders"]]
    assert order() == [TWO, ONE]
    database.execute("INSERT INTO v3_private.commander_position (owner_account_id, journal_fid, system_id64, seen_at) "
                     "VALUES (%s, %s, 10477373803, %s)", (MINE, ONE, datetime(2026, 12, 23, tzinfo=timezone.utc)))
    assert order() == [ONE, TWO]
    # Whoever is playing now comes before that.
    async def plays_and_stops(me, _):
        found = []
        for runs in (True, False):
            await me.plugin({"fid": TWO, "playing": runs})
            found.append([one["journal_fid"] for one in (await me.ask("GET")).json()["commanders"]])
        return found

    assert through(database, plays_and_stops) == [[TWO, ONE], [ONE, TWO]]


# -- the flight log --------------------------------------------------------------------------


def planned(database, owner=MINE, name="Out and back") -> str:
    plan = str(uuid.uuid4())
    database.execute("INSERT INTO v3_private.trip_ahead (trip_id, owner_account_id, name) VALUES (%s, %s, %s)",
                     (plan, owner, name))
    return plan


def flown(database) -> list[tuple]:
    """The trips in every flight log: whose, the name and the days."""
    fids = {uuid.uuid5(uuid.NAMESPACE_OID, fid): fid for fid in (ONE, TWO, OTHER)}
    return [(fids[who], name, str(first), last and str(last)) for who, name, first, last in database.execute(
        "SELECT commander_id, name, first_day, last_day FROM v3_private.trip ORDER BY first_day, name").fetchall()]


def test_a_planned_trip_that_is_sent_is_started_once_in_that_commanders_flight_log(database):
    plan, other = planned(database), planned(database, name="Another")

    async def scenario(me, _):
        async def send(commander, day, which=plan):
            answer = await me.send(TRIP, kind="trip", commander=commander, starts={"planned": which, "first_day": day})
            assert answer.status_code == 200
            return flown(database)
        first = await send(ONE, "2026-12-20")
        # Sent again after a change, and another one on the way: that is all one trip.
        still = await send(ONE, "2026-12-21"), await send(ONE, "2026-12-21", other)
        two = await send(TWO, "2026-12-21")
        database.execute("UPDATE v3_private.trip SET last_day = '2026-12-22' WHERE first_day = '2026-12-20'")
        return first, still, two, await send(ONE, "2026-12-22")

    first, still, two, again = through(database, scenario)
    assert first == [(ONE, "Out and back", "2026-12-20", None)] and still == (first, first)
    assert two == [*first, (TWO, "Out and back", "2026-12-21", None)]
    assert again == [(ONE, "Out and back", "2026-12-20", "2026-12-22"), two[1], (ONE, "Out and back", "2026-12-22", None)]
    numbers = {row[0] for row in database.execute("SELECT trip_id FROM v3_private.trip").fetchall()}
    assert numbers == {trips.flown_number(uuid.UUID(plan), uuid.uuid5(uuid.NAMESPACE_OID, fid), time)
                       for fid, time in ((ONE, 1), (ONE, 2), (TWO, 1))}


def test_nothing_is_started_unless_it_is_asked_for_and_is_the_members_own(database, monkeypatch):
    mine, theirs = planned(database), planned(database, THEIRS)

    async def scenario(me, them):
        async def sent(who=me, **more):
            answer = await who.send(TRIP, kind="trip", **more)
            # Whatever comes of that, the stops are in EDMC.
            return answer.status_code, len(answer.json()["routes"]) > 0, flown(database)
        starts = {"planned": mine, "first_day": "2026-12-20"}
        out = [await sent(commander=ONE), await sent(commander=ONE, starts={**starts, "planned": theirs}),
               # Of two commanders it is not said which.
               await sent(starts=starts), await sent(them, starts=starts)]
        monkeypatch.setattr(trips, "MAX_TRIPS", 0)
        out.append(await sent(commander=ONE, starts=starts))
        database.execute("ALTER TABLE v3_private.trip RENAME TO trip_away")
        try:
            out.append((await sent_only(me, starts), True, []))
        finally:
            database.execute("ALTER TABLE v3_private.trip_away RENAME TO trip")
        return out

    async def sent_only(who, starts):
        return (await who.send(TRIP, kind="trip", commander=ONE, starts=starts)).status_code
    assert through(database, scenario) == [(200, True, [])] * 6


# -- what an earlier build has kept, one list for the account --------------------------------


BEFORE = uuid.UUID(int=0x56)


def kept_before(database, done=1, days_ago=0) -> None:
    database.execute("INSERT INTO v3_private.route (owner_account_id, route_id, kind, stops, stops_done, sent_at) "
                     "VALUES (%s, %s, 'buying', %s::jsonb, %s, now() - make_interval(days => %s))",
                     (MINE, BEFORE, json.dumps(STOPS), done, days_ago))


def rows(database, table) -> int:
    return database.execute(f"SELECT count(*) FROM v3_private.{table}").fetchone()[0]


def test_a_list_from_before_stays_and_is_the_first_commanders_who_asks(database):
    kept_before(database)

    async def scenario(me, _):
        page = await me.there()
        # Not one that ED-Finder does not know as theirs, nor one who does not say it.
        stranger = (await me.plugin({"fid": STRANGER})).json()["route"]
        old = (await me.plugin()).json()["route"]
        two, one = [(await me.plugin({"fid": fid})).json()["route"] for fid in (TWO, ONE)]
        return page, stranger, old, two, one, await me.there()

    page, stranger, old, two, one, after = through(database, scenario)
    assert (page["route_id"], page["commander"], page["done"], said(page)) == (str(BEFORE), None, 1, STOPS)
    assert stranger is None and old == page and one is None
    assert two == after == {**page, "commander": TWO}
    assert (rows(database, "route"), rows(database, "commander_route")) == (0, 1)


def test_it_goes_when_new_stops_are_sent_and_not_when_a_commander_with_newer_ones_asks(database):
    async def scenario(me, _):
        own = await me.sent(TRIP, kind="trip", commander=ONE)
        kept_before(database, days_ago=1)
        mine = (await me.plugin({"fid": ONE})).json()["route"]
        both = (await me.ask("GET")).json()["routes"]
        # An open page, or the plugin, moves it as before.
        moved = await me.move({"route_id": str(BEFORE), "done": 1}, 2)
        return own, mine, both, moved, (await me.send(STOPS[:1], commander=TWO)).json()["routes"]

    own, mine, both, moved, after = through(database, scenario)
    assert mine == own and [one["commander"] for one in both] == [ONE, None] and moved["done"] == 2
    assert [one["commander"] for one in after] == [TWO, ONE]
    assert (rows(database, "route"), rows(database, "commander_route")) == (0, 2)


def test_stops_sent_under_an_earlier_build_take_the_place_of_older_ones(database):
    """The site went back to a build from before 060 for a day, and forward again: EDMC
    must not go on with the stops from before that day."""
    async def scenario(me, _):
        await me.sent(TRIP, kind="trip", commander=ONE)
        other = await me.sent(STOPS[:1], commander=TWO)
        kept_before(database)
        # Whoever asks first has them; one of an account that is not theirs never.
        stranger = (await me.plugin({"fid": STRANGER})).json()["route"]
        one, two = [(await me.plugin({"fid": fid})).json()["route"] for fid in (ONE, TWO)]
        return other, stranger, one, two, (await me.ask("GET")).json()["routes"]

    other, stranger, one, two, both = through(database, scenario)
    assert stranger is None and two == other
    assert (one["route_id"], one["commander"], one["done"]) == (str(BEFORE), ONE, 1)
    assert both == [one, two]
    assert (rows(database, "route"), rows(database, "commander_route")) == (0, 2)


def test_two_lists_sent_to_one_commander_at_once_leave_the_later_one(database):
    async def scenario():
        pool = await the_apis_own_pool(database)
        try:
            async with pool.acquire() as first, pool.acquire() as second:
                where = await my_route.kept(first)

                async def send(conn, stops):
                    async with conn.transaction():
                        await my_route.send(conn, where, MINE, my_route.RouteToSend(stops=stops), ONE)
                async with first.transaction():
                    await my_route.send(first, where, MINE, my_route.RouteToSend(stops=STOPS), ONE)
                    later = asyncio.create_task(send(second, STOPS[:1]))
                    # It waits for the first.
                    assert await asyncio.wait({later}, timeout=0.5) == (set(), {later})
                await later
                return await my_route.load(first, where, MINE)
        finally:
            await pool.close()

    kept, = asyncio.run(scenario())
    assert len(kept.stops) == 1 and kept.commander == ONE


def test_before_migration_060_there_is_one_list_for_the_member(database):
    database.execute("DROP TABLE v3_private.commander_route")
    kept_before(database)

    async def scenario(me, _):
        page = (await me.ask("GET")).json()
        sent = await me.sent(TRIP, kind="trip", commander=ONE)
        plugin = [(await me.plugin(body)).json()["route"] for body in ({"fid": TWO}, {"fid": ONE}, {})]
        moved = await me.move(sent, 1)
        database.execute(EACH.read_text(encoding="utf-8"))
        # Taken up without a restart, with what was there.
        later = (await me.plugin({"fid": TWO})).json()["route"]
        return page, sent, plugin, moved, later, await me.off(later)

    page, sent, plugin, moved, later, off = through(database, scenario)
    assert page["commanders"] == [] and [one["route_id"] for one in page["routes"]] == [str(BEFORE)]
    assert sent["commander"] is None and plugin == [sent] * 3 and moved == {**sent, "done": 1}
    assert later == {**moved, "commander": TWO} and off["routes"] == []


# -- one list --------------------------------------------------------------------------------


def test_either_moves_it_on_and_one_that_was_behind_moves_nothing(database):
    async def scenario(me, _):
        now = await me.sent(commander=ONE)
        on = (await me.plugin({"fid": ONE, "move": {"route_id": now["route_id"], "was": 0, "done": 1}})).json()
        # The page still shows the first stop.
        behind = await me.move(now, 1)
        end = await me.move({**now, "done": 1}, 3)
        too_far = await me.move({**now, "done": 3}, 4)
        back = await me.move({**now, "done": 3}, 2)
        late = (await me.plugin({"fid": ONE, "move": {"route_id": now["route_id"], "was": 1, "done": 2}})).json()
        return on, [one["done"] for one in (behind, end, too_far, back)], late, back, await me.there()

    on, places, late, back, there = through(database, scenario)
    assert (on["moved"], on["route"]["done"]) == (True, 1) and places == [1, 3, 3, 2]
    assert late == {"moved": False, "route": back, **NO_MORE} and there == back


def test_new_stops_take_the_place_of_the_old_and_the_old_cannot_move_them(database):
    async def scenario(me, them):
        await them.send()
        old = await me.sent(commander=ONE)
        await me.move(old, 2)
        new = await me.sent(STOPS[:2], commander=ONE)
        late = (await me.plugin({"fid": ONE, "move": {"route_id": old["route_id"], "was": 2, "done": 3}})).json()
        # Taking the old one off is nothing to the new.
        still = (await me.off(old))["routes"]
        off = (await me.off(new))["routes"]
        gone = (await me.plugin({"fid": ONE, "move": {"route_id": new["route_id"], "was": 0, "done": 1}})).json()
        return old, new, late, still, off, gone, await them.there()

    old, new, late, still, off, gone, theirs = through(database, scenario)
    assert new["route_id"] != old["route_id"] and (new["done"], len(new["stops"])) == (0, 2)
    assert late == {"moved": False, "route": new, **NO_MORE} and still == [new]
    assert off == [] and gone == {"moved": False, "route": None, **NO_MORE}
    assert said(theirs) == STOPS


def test_a_trip_takes_the_place_of_the_stops_to_buy_at_and_can_be_sent_part_way(database):
    async def scenario(me, _):
        await me.send(commander=ONE)
        await me.send(TRIP, kind="trip", done=1, commander=ONE)
        return (await me.ask("GET")).json()["routes"], (await me.plugin({"fid": ONE})).json()["route"]

    (page,), plugin = through(database, scenario)
    assert (page["kind"], page["done"], said(page)) == ("trip", 1, TRIP) and plugin == page


def a_plan(database, stops=NINE, account=MINE, name="A week out") -> str:
    number = uuid.uuid4()
    database.execute("INSERT INTO v3_private.trip_ahead (trip_id, owner_account_id, name, stops) VALUES (%s, %s, %s, %s)",
                     (number, account, name, json.dumps(stops)))
    return str(number)


def asides(database, why="waits") -> list[tuple]:
    """Whose, how many are behind, and of how many."""
    return database.execute("SELECT journal_fid, stops_done, jsonb_array_length(stops) FROM v3_private.route_aside "
                            "WHERE why = %s ORDER BY journal_fid", (why,)).fetchall()


def as_sent(route) -> dict:
    return {**route, "sent_at": None}


@pytest.mark.parametrize("stops, done, in_plans", [
    (NINE, 5, True), ([*NINE[:5], *ERRAND, *NINE[5:]], 5, True), ([*NINE[:5], *ERRAND, *NINE[5:]], 6, True),
    ([*NINE[:5], *ERRAND, *NINE[5:]], 7, True), ([*NINE, *ERRAND], 10, True), (ERRAND, 0, False), (ERRAND, 1, False)],
    ids=["a trip", "a claim in it", "the claim bought", "the beacon placed", "only the claim left", "a claim alone", "alone, and bought"])
def test_a_trip_waits_while_its_commander_shops_and_is_back_just_as_it_was(database, stops, done, in_plans):
    trip = a_plan(database)
    a_plan(database, NINE, THEIRS)

    async def scenario(me, them):
        first = (await me.send(stops, kind="trip", commander=ONE, done=done)).json()
        await me.send([*STOPS, SITE], commander=ONE)
        # Other stops to buy at take the place of these, and not that of the trip.
        shopping = (await me.send([STOPS[0], SITE], commander=ONE)).json()
        kept = asides(database)
        now, body = shopping["routes"][0], {"fid": ONE}
        await me.plugin({**body, "move": {"route_id": now["route_id"], "was": 0, "done": 1}})
        still = await me.there(ONE)
        back = (await me.plugin({**body, "move": {"route_id": now["route_id"], "was": 1, "done": 2}})).json()
        # The answer was lost: told again, it is the same.
        again = (await me.plugin({**body, "move": {"route_id": now["route_id"], "was": 1, "done": 2}})).json()
        return first, shopping, kept, still, back, again, (await me.ask("GET")).json(), (await them.ask("GET")).json()

    first, shopping, kept, still, back, again, after, theirs = through(database, scenario)
    before, = first["routes"]
    assert first["can_wait"] == [before["route_id"]] and shopping["can_wait"] == []
    assert shopping["waiting"] == [{"commander": ONE, "kind": "trip", "trip_id": trip if in_plans else None, "name": "A week out" if in_plans else None,
                                    "done": done, "stops": len(stops),
                                    "behind": [one["system_id64"] for one in stops[:done]]}]
    assert kept == [(ONE, done, len(stops))] and still["kind"] == "buying"
    assert back["moved"] is True and again["moved"] is False and back["route"] == again["route"]
    assert as_sent(back["route"]) == as_sent(before) and said(back["route"]) == stops
    # What is put in is said with the stop, and kept only where it is.
    assert [one["put_in"] for one in before["stops"]] == [one in ERRAND for one in stops]
    kept_stops, = database.execute("SELECT stops FROM v3_private.commander_route WHERE journal_fid = %s", (ONE,)).fetchone()
    assert kept_stops == stops
    assert after["waiting"] == [] == asides(database) and theirs["routes"] == [] == theirs["waiting"]


@pytest.mark.parametrize("change", [
    "DELETE FROM v3_private.trip_ahead", "UPDATE v3_private.trip_ahead SET stops = '[]', changed_at = now()",
    "UPDATE v3_private.trip_ahead SET changed_at = now(), "
    "stops = (SELECT jsonb_agg(one ORDER BY place DESC) FROM jsonb_array_elements(stops) WITH ORDINALITY AS stop(one, place))"],
    ids=["deleted", "emptied", "in another order"])
def test_what_is_changed_on_its_page_meanwhile_alters_nothing_in_a_trip_that_waits(database, change):
    a_plan(database)

    async def scenario(me, _):
        trip = await me.sent([*NINE[:5], *ERRAND, *NINE[5:]], kind="trip", commander=ONE, done=6)
        shopping = await me.sent(STOPS[:1], commander=ONE)
        database.execute(change)
        waits = (await me.ask("GET")).json()["waiting"]
        await me.move(shopping, 1)
        return trip, waits, await me.there(ONE)

    trip, waits, back = through(database, scenario)
    assert [(one["done"], one["stops"]) for one in waits] == [(6, 11)] and as_sent(back) == as_sent(trip)


def test_taken_off_by_hand_the_trip_is_back_once_and_then_nothing(database):
    async def scenario(me, _):
        trip = await me.sent(NINE, kind="trip", commander=ONE, done=2)
        back = await me.off(await me.sent(commander=ONE))
        return trip, back, await me.off(back["routes"][0])

    trip, back, gone = through(database, scenario)
    assert [as_sent(one) for one in back["routes"]] == [as_sent(trip)] and back["waiting"] == []
    assert gone["routes"] == [] == gone["waiting"] == asides(database)


def test_systems_set_nothing_aside_and_a_planned_trip_takes_the_place_of_one_that_waits(database):
    a_plan(database)
    a_plan(database, TRIP + STOPS_AS_SYSTEMS, name="Another")

    async def scenario(me, _):
        trip = await me.sent(NINE, kind="trip", commander=ONE, done=2)
        await me.send(commander=ONE)
        # In the place of the shopping: the trip waits for the end of these instead.
        errand = (await me.send(ERRAND, kind="trip", commander=ONE)).json()
        # The other commander's stops have nothing to do with it.
        await me.off(await me.sent(commander=TWO))
        await me.move(errand["routes"][0], 2)
        back = await me.there(ONE)
        await me.send(commander=ONE)
        other = (await me.send(TRIP + STOPS_AS_SYSTEMS, kind="trip", commander=ONE)).json()
        # In the place of a trip that is next, not of a list to buy from.
        over = (await me.send(ERRAND, kind="trip", commander=ONE)).json()
        return trip, errand, back, other, over

    trip, errand, back, other, over = through(database, scenario)
    assert [(one["name"], one["done"]) for one in errand["waiting"]] == [("A week out", 2)]
    assert as_sent(back) == as_sent(trip) and other["waiting"] == [] == over["waiting"]


@pytest.mark.parametrize("stops", [ERRAND, ERRAND[:1]], ids=["a claim", "a place to sell"])
def test_shopping_waits_for_a_claim_or_a_place_to_sell_and_is_back_just_as_it_was(database, stops):
    async def scenario(me, them):
        await them.send()
        shopping = await me.move(await me.sent([*STOPS, SITE], commander=ONE), 1)
        could = (await me.ask("GET")).json()["can_wait"]
        errand = (await me.send(stops, kind="trip", commander=ONE)).json()
        # A second one goes into the first, as the page sends it: the shopping waits for both.
        now = (await me.send([*stops, ERRAND[1]], kind="trip", commander=ONE)).json()["routes"][0]
        kept, last = asides(database), len(now["stops"])
        for done in range(1, last + 1):
            back = (await me.plugin({"fid": ONE, "move": {"route_id": now["route_id"], "was": done - 1, "done": done}})).json()
        after = (await me.ask("GET")).json()
        # Next by mistake at the last of them.
        undone = await me.ask("POST", "/move", {"route_id": back["route"]["route_id"], "was": 1, "done": 0})
        return shopping, could, errand, kept, now, back, after, undone.json(), await them.there()

    shopping, could, errand, kept, now, back, after, undone, theirs = through(database, scenario)
    assert could == [shopping["route_id"]] and errand["can_wait"] == [errand["routes"][0]["route_id"]]
    assert errand["waiting"] == [{"commander": ONE, "kind": "buying", "trip_id": None, "name": None, "done": 1, "stops": 4,
                                  "behind": [STOPS[0]["system_id64"]]}]
    assert kept == [(ONE, 1, 4)]
    # Under its own number: by that the plugin knows what was bought already.
    assert as_sent(back["route"]) == as_sent(shopping) and said(back["route"]) == [*STOPS, SITE]
    assert after["waiting"] == [] and after["can_wait"] == [shopping["route_id"]]
    assert [as_sent(one) for one in undone["routes"]] == [as_sent({**now, "done": len(now["stops"]) - 1})]
    assert [(one["kind"], one["done"]) for one in undone["waiting"]] == [("buying", 1)] and said(theirs) == STOPS


def test_shopping_goes_for_good_where_a_trip_waits_already_and_for_a_trip_of_the_members_own(database):
    trip = a_plan(database)
    # By itself a planned trip of the one system that the claim is for: it is an errand all the same.
    a_plan(database, [{name: ERRAND[1][name] for name in ("system_id64", "system")}], name="One system")

    async def scenario(me, _):
        await me.sent(NINE, kind="trip", commander=ONE, done=2)
        shopping = (await me.send(commander=ONE)).json()
        errand = (await me.send(ERRAND[1:], kind="trip", commander=ONE)).json()
        await me.move(errand["routes"][0], 1)
        back = await me.there(ONE)
        await me.off(back)
        await me.send(commander=ONE)
        await me.send(ERRAND, kind="trip", commander=ONE)
        # The shopping waits, and is no part of a trip that is sent.
        return shopping, errand, back, (await me.send(NINE, kind="trip", commander=ONE)).json()

    shopping, errand, back, own = through(database, scenario)
    assert shopping["can_wait"] == [] and [one["trip_id"] for one in errand["waiting"]] == [trip]
    assert (back["kind"], back["done"]) == ("trip", 2) and own["waiting"] == [] == asides(database)


@pytest.mark.parametrize("what", ["too long ago", "before migration 066", "flown to its end", "sent again"])
def test_nothing_waits_that_should_not(database, what):
    a_plan(database)
    if what == "before migration 066":
        database.execute("DROP TABLE v3_private.route_aside")

    async def scenario(me, _):
        trip = (await me.send(NINE, kind="trip", commander=ONE, done=9 if what == "flown to its end" else 2)).json()
        shopping = await me.sent(STOPS[:1], commander=ONE)
        if what == "too long ago":
            database.execute("UPDATE v3_private.route_aside SET aside_at = now() - interval '14 days 1 minute'")
        elif what == "sent again":
            await me.send(NINE, kind="trip", commander=ONE, done=7)
            shopping = await me.sent(STOPS[:1], commander=TWO)
        said_waiting = (await me.ask("GET")).json()["waiting"]
        await me.move(shopping, 1)
        return trip["can_wait"], said_waiting, (await me.ask("GET")).json()

    could, waiting, after = through(database, scenario)
    assert bool(could) == (what in ("too long ago", "sent again")) and waiting == [] == after["waiting"]
    kinds = {one["commander"]: (one["kind"], one["done"]) for one in after["routes"]}
    assert kinds == ({ONE: ("buying", 1)} if what != "sent again" else {ONE: ("trip", 7), TWO: ("buying", 1)})


def test_next_by_mistake_at_the_last_shop_is_taken_back_with_back(database):
    async def scenario(me, _):
        trip = await me.sent([*NINE[:5], *ERRAND, *NINE[5:]], kind="trip", commander=ONE, done=6)
        at_the_last = await me.move(await me.sent([*STOPS, SITE], commander=ONE), 3)
        steps = []
        # In EDMC, and then once more on the page.
        for ask in (lambda body: me.plugin({"fid": ONE, "move": body}), lambda body: me.ask("POST", "/move", body)):
            await me.move(at_the_last, 4)
            there = await me.there(ONE)
            one_back = {"route_id": there["route_id"], "was": 6, "done": 5}
            status = (await ask(one_back)).status_code
            # The answer was lost, or the other one pressed it too.
            again = (await me.plugin({"fid": ONE, "move": one_back})).json()["moved"]
            steps.append((as_sent(there) == as_sent(trip), status, again, (await me.ask("GET")).json()))
        await me.move(at_the_last, 4)
        return trip, at_the_last, steps, await me.there(ONE)

    trip, at_the_last, steps, back = through(database, scenario)
    for came_back, status, again, after in steps:
        assert (came_back, status, again) == (True, 200, False)
        assert [as_sent(one) for one in after["routes"]] == [as_sent(at_the_last)]
        assert [(one["done"], one["stops"]) for one in after["waiting"]] == [(6, 11)]
    assert as_sent(back) == as_sent(trip)


@pytest.mark.parametrize("what", ["on and back", "half an hour", "new stops"])
def test_later_back_is_one_stop_back_in_the_trip(database, what):
    async def scenario(me, _):
        await me.sent(NINE, kind="trip", commander=ONE, done=5)
        await me.move(await me.sent(STOPS[:1], commander=ONE), 1)
        trip = await me.there(ONE)
        if what == "on and back":
            trip = await me.move(await me.move(trip, 6), 5)
        elif what == "half an hour":
            database.execute("UPDATE v3_private.route_aside SET aside_at = now() - interval '31 minutes'")
        else:
            trip = await me.sent(NINE, kind="trip", commander=ONE, done=5)
        return trip, await me.move(trip, 4)

    trip, back = through(database, scenario)
    assert (trip["kind"], trip["done"]) == ("trip", 5) and back == {**trip, "done": 4}
    assert asides(database, "ended") == [] == asides(database)


def test_the_plugin_is_told_of_the_jumps_of_the_members_own_carriers(database):
    def carrier(account, number, fid, leaves, told="1 minute"):
        database.execute(
            """INSERT INTO v3_private.haul_carrier (owner_account_id, carrier_id, callsign, journal_fid, total_cargo_t, total_seen_at,
                                                    jump_system_id64, jump_system_name, jump_leaves_at, jump_told_at)
               VALUES (%s, %s, %s, %s, 0, now(), 164098653, 'Achenar', now() + %s::interval, now() - %s::interval)""",
            (account, number, "AA%d-000" % (number % 10), fid, leaves, told))
    database.execute("DELETE FROM v3_private.haul_carrier")
    carrier(MINE, 3700000001, ONE, "12 minutes")
    carrier(MINE, 3700000002, TWO, "-2 hours", "3 hours")
    carrier(THEIRS, 3700000003, OTHER, "5 minutes")

    async def scenario(me, them):
        return [(await one.plugin({"fid": fid})).json()["carrier_jumps"] for one, fid in ((me, TWO), (them, OTHER))]

    try:
        mine, theirs = through(database, scenario)
    finally:
        database.execute("DELETE FROM v3_private.haul_carrier")
    # Whoever of the two is flying; one that was to leave long ago is no news.
    assert [(one["carrier_id"], one["callsign"], one["system_name"]) for one in mine] == [("3700000001", "AA1-000", "Achenar")]
    assert [one["carrier_id"] for one in theirs] == ["3700000003"]


def test_what_was_bought_is_brought_to_where_the_carrier_is_now(database):
    def carrier(account, number, fid, system, name):
        database.execute(
            """INSERT INTO v3_private.haul_carrier (owner_account_id, carrier_id, callsign, journal_fid, total_cargo_t, total_seen_at,
                                                    system_id64, system_name, system_seen_at)
               VALUES (%s, %s, %s, %s, 0, now(), %s, %s, now())""",
            (account, number, "AA%d-000" % (number % 10), fid, system, name))
    database.execute("DELETE FROM v3_private.haul_carrier")
    mine, theirs = 3700000001, 3700000003
    carrier(MINE, mine, TWO, 10477373803, "Sol")
    carrier(THEIRS, theirs, OTHER, 10477373803, "Sol")
    to = {"system_id64": "10477373803", "system": "Sol", "station": "AA1-000", "market_id": mine}
    another = {**to, "station": "AA3-000", "market_id": theirs}

    async def scenario(me, _):
        sent = await me.sent([*STOPS[:1], to, another, SITE], commander=ONE)
        database.execute("UPDATE v3_private.haul_carrier SET system_id64 = 164098653, system_name = 'Achenar'")
        page, plugin = await me.there(ONE), (await me.plugin({"fid": ONE})).json()["route"]
        database.execute("UPDATE v3_private.haul_carrier SET system_id64 = 2106438158699, system_name = NULL")
        return sent, page, plugin, await me.there(ONE)

    try:
        sent, page, plugin, unnamed = through(database, scenario)
    finally:
        database.execute("DELETE FROM v3_private.haul_carrier")
    assert said(sent) == [STOPS[0], to, another, SITE]
    # Not another member's carrier, nor a building site, nor a shop.
    assert said(page) == [STOPS[0], {**to, "system_id64": "164098653", "system": "Achenar"}, another, SITE]
    # One whose system has no name could not be copied: it stays where it was.
    assert plugin == page and unnamed == sent


def test_only_with_a_live_key(database):
    async def scenario(me, _):
        await me.send(commander=ONE)
        return (await me.plugin({"fid": ONE}, key="edfp_other")).status_code

    assert through(database, scenario) == 401


def test_it_goes_with_the_account(database):
    through(database, lambda me, them: asyncio.gather(me.send(commander=ONE), them.send()))
    kept_before(database)
    for table in ("plugin_key", "account_commander_access"):
        database.execute(f"DELETE FROM v3_identity.{table}")
    database.execute("DELETE FROM v3_identity.account WHERE account_id = %s", (MINE,))
    assert database.execute("SELECT owner_account_id FROM v3_private.commander_route").fetchall() == [(THEIRS,)]
    assert rows(database, "route") == 0


def test_the_table_holds_only_a_place_that_is_in_the_list(database):
    insert = ("INSERT INTO v3_private.commander_route (owner_account_id, journal_fid, route_id, kind, stops, stops_done) "
              "VALUES (%s, %s, %s, %s, %s::jsonb, %s)")
    for fid, kind, stops, done in (
            (ONE, "buying", "[1, 2]", 3), (ONE, "buying", "[1, 2]", -1), (ONE, "buying", "[]", 0),
            (ONE, "buying", '{"a": 1}', 0), (ONE, "Buying!", "[1]", 0), (ONE, "buying", json.dumps(["x" * 70000]), 0),
            ("Test Commander One", "buying", "[1]", 0)):
        with pytest.raises(psycopg.errors.CheckViolation), database.transaction():
            database.execute(insert, (MINE, fid, uuid.uuid4(), kind, stops, done))


def test_a_kind_that_a_later_site_made_is_nothing_to_this_one(database):
    database.execute("INSERT INTO v3_private.commander_route (owner_account_id, journal_fid, route_id, kind, stops) "
                     "VALUES (%s, %s, %s, 'scouting', '[1]')", (MINE, ONE, uuid.uuid4()))
    # Nor does a list that is nobody's take its place.
    kept_before(database)
    page, plugin = through(database, lambda me, _: asyncio.gather(me.there(ONE), me.plugin({"fid": ONE})))
    assert page is None and plugin.json()["route"] is None


def test_without_a_table_the_site_says_not_yet_and_takes_it_up_without_a_restart(database):
    database.execute("DROP TABLE v3_private.route, v3_private.commander_route")

    async def scenario(me, _):
        before = (await me.ask("GET")).json()
        plugin = await me.plugin({"fid": ONE})
        refused = [(await me.send()).status_code, (await me.ask("DELETE", "/" + MOVE["route_id"])).status_code,
                   (await me.ask("POST", "/move", MOVE)).status_code, plugin.status_code]
        database.execute(MIGRATION.read_text(encoding="utf-8"))
        return before, refused, plugin.headers["Retry-After"], (await me.send()).status_code

    assert through(database, scenario) == ({"ready": False, "routes": [], "commanders": [], "sold_out": [], "waiting": [], "can_wait": []}, [503] * 4, "3600", 200)


# -- what has sold out since (migration 061) -----------------------------------------------------


def test_a_good_that_sold_out_is_said_of_the_stops_still_ahead_and_only_to_their_owner(database):
    from datetime import timedelta

    from spansh_delta import commodities

    commodities.keep(database)
    stops = real_stops(3, commodities.construction_goods())
    assert len(stops) == 3 and all(len(stop["goods"]) >= 2 for stop in stops)
    # A good the listener does not read is never said to be sold out.
    stops[1]["goods"].append({"symbol": "gold", "name": "Gold", "tonnes": 5})
    numbers = dict(database.execute("SELECT symbol, commodity_id FROM v3_vocab.commodity").fetchall())
    seen = datetime(2026, 12, 23, 20, 40, tzinfo=timezone.utc)

    def looked(stop, goods):
        on_the_shelf = [numbers[good["symbol"]] for good in goods if good["symbol"] != "gold"]
        database.execute(
            "INSERT INTO v3_observe.market_seen (market_id, system_id64, market_at, station_name, goods, buy_prices, stock) "
            "VALUES (%s, %s, %s, 'Test Port 1', %s, %s, %s)",
            (stop["market_id"], stop["system_id64"], seen, on_the_shelf, [100] * len(on_the_shelf), [9] * len(on_the_shelf)))

    def the_file_has(stop, at):
        database.execute("INSERT INTO v3_state.haul_market_fill (file_modified_at) VALUES (%s)", (seen - timedelta(days=1),))
        database.execute(
            "INSERT INTO v3_state.haul_market_station (market_id, system_id64, station_name, market_updated_at, seen_fill_id) "
            "VALUES (%s, %s, 'Test Port 1', %s, (SELECT max(fill_id) FROM v3_state.haul_market_fill)) "
            "ON CONFLICT (market_id) DO UPDATE SET market_updated_at = excluded.market_updated_at",
            (stop["market_id"], stop["system_id64"], at))
    looked(stops[0], stops[0]["goods"][1:])
    looked(stops[1], stops[1]["goods"])
    looked(stops[2], [])
    the_file_has(stops[0], seen - timedelta(hours=5))

    async def scenario(me, them):
        told = (await me.send(stops, commander=ONE)).json()
        others = (await them.ask("GET")).json()["sold_out"]
        # The plugin is told of the stop that is next and no other; the other member's, nothing.
        now = {"route_id": told["routes"][0]["route_id"], "was": 0, "done": 1}
        in_edmc = [(await me.plugin({"fid": ONE})).json()["sold_out"], (await me.plugin({"fid": TWO})).json()["sold_out"],
                   (await them.plugin({"fid": OTHER})).json()["sold_out"], (await them.plugin({"move": now})).json()["sold_out"]]
        moved = (await me.ask("POST", "/move", now)).json()
        in_edmc.append((await me.plugin({"fid": ONE, "move": {**now, "was": 1, "done": 2}})).json()["sold_out"])
        # The file knows of a delivery since: the newer reading counts here too.
        the_file_has(stops[2], seen + timedelta(minutes=5))
        return told["sold_out"], others, moved["sold_out"], (await me.ask("GET")).json()["sold_out"], in_edmc

    def gone(stop, goods):
        return [{"market_id": stop["market_id"], "symbol": good["symbol"], "seen_at": "2026-12-23T20:40:00Z"} for good in goods]
    first, last = gone(stops[0], stops[0]["goods"][:1]), gone(stops[2], stops[2]["goods"])
    in_order = sorted(first + last, key=lambda one: (one["market_id"], one["symbol"]))
    last.sort(key=lambda one: one["symbol"])
    assert through(database, scenario) == (in_order, [], last, [], [first, [], [], [], last])
