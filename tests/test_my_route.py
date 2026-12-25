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
flight log when that is asked for, and never while one of theirs is going. One that
waits while its commander shops comes back with whatever was put into it and is still
ahead, a claim above all, and the last move of the shopping can be taken back.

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
           "carrier_jumps": []}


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
    {"stops": [{**STOPS[0], "words": "Hello"}]}, {"kind": "trip", "stops": TRIP, "done": 3}, {"done": -1},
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


# -- a planned trip that waits (trip_aside.py), without a database


STOPS_AS_SYSTEMS = [{"system_id64": "2106354862443", "system": "LP 634-1"}]
ERRAND = [{"system_id64": "3932277478106", "system": "Shinrarta Dezhra", "words": "Buy the claim here"},
          {"system_id64": "2793616165211", "system": "HIP 15304"}]
# More than the trip has itself.
OTHER_STOPS = [{"system_id64": str(number), "system": "Test System %d" % number} for number in range(201, 212)]
NINE = [{"system_id64": str(number), "system": "Test System %d" % number} for number in range(101, 110)]


def a_trip(stops, number=1):
    return trips_ahead.TripAhead(trip_id=uuid.UUID(int=number), name="Trip %d" % number, version=1, stops=stops,
                                 changed_at=datetime.now(timezone.utc))


def in_edmc(stops, done=0, kind="trip"):
    return my_route.MyRoute(route_id=uuid.UUID(int=99), kind=kind, stops=stops, done=done, sent_at=datetime.now(timezone.utc))


def test_which_planned_trip_a_list_is_and_how_far():
    trip, other = a_trip(NINE), a_trip(NINE[:2] + TRIP, 2)

    def kept(stops, done=0, kind="trip"):
        found = trip_aside.to_keep(in_edmc(stops, done, kind), [other, trip], ONE)
        return found and (found.trip_id.int, found.next_system, found.done)

    assert kept(NINE, 5) == (1, "106", 5)
    # With a place to sell put among them it is the trip still, and the next of its own.
    assert kept([*NINE[:5], TRIP[0], *NINE[5:]], 5) == (1, "106", 5) == kept([*NINE[:5], TRIP[0], *NINE[5:]], 6)
    # However many are put among them, and however short it is.
    assert kept([*NINE[:5], *OTHER_STOPS, *NINE[5:]], 7) == (1, "106", 5)
    # An errand that touches one of its systems is not it, nor are stops to buy at, nor one with nothing left.
    assert kept([TRIP[0], NINE[3]]) is None and kept([TRIP[0]]) is None
    assert kept(STOPS, kind="buying") is None and kept(NINE, 9) is None
    # What was put in after its last stop is something left.
    assert kept([*NINE, TRIP[0]], 9) == (1, None, 9) and kept([*NINE, TRIP[0]], 10) is None


def test_a_short_trip_with_stops_put_in_is_that_trip_still():
    short, claim = a_trip(TRIP[:1]), a_trip(ERRAND[:1], 2)
    for plans in ([short, claim], [claim, short]):
        # The one that ends last is what the others were put into.
        found = trip_aside.to_keep(in_edmc([*ERRAND, *TRIP[:1]], 1), plans, ONE)
        assert (found.trip_id.int, found.next_system, found.done) == (1, "164098653", 0)
    two = trip_aside.to_keep(in_edmc([TRIP[0], *ERRAND, TRIP[1]], 1), [a_trip(TRIP)], ONE)
    assert (two.next_system, two.done) == ("10477373803", 1)


def test_it_comes_back_at_the_system_that_was_next_and_never_past_the_end():
    aside = trip_aside.Aside(ONE, uuid.UUID(int=1), "106", 5)
    assert aside.place_in(a_trip(NINE)) == 5
    # Two were taken off before it, or it was: then the count, and at most the last.
    assert aside.place_in(a_trip(NINE[2:])) == 3
    assert aside.place_in(a_trip([one for one in NINE if one["system_id64"] != "106"])) == 5
    assert aside.place_in(a_trip(NINE[:3])) == 2


def test_a_trip_that_is_changed_while_it_waits_leaves_no_stop_out():
    a, b, c, d, e, x = NINE[:6]
    aside = trip_aside.to_keep(in_edmc([a, b, c, d, e], 2), [a_trip([a, b, c, d, e])], ONE)
    # The rest in another order: at the first of them.
    assert aside.place_in(a_trip([a, b, e, d, c])) == 2
    # A new one put before the next: at that one.
    assert aside.place_in(a_trip([a, b, x, c, d, e])) == 2
    # One that was behind them taken off, and the next one itself.
    assert aside.place_in(a_trip([b, c, d, e])) == 1 and aside.place_in(a_trip([a, b, d, e])) == 2


BUY = {"system_id64": "3932277478106", "system": "Shinrarta Dezhra", "words": "Buy the claim at Jameson Memorial. The 24 hours start then."}
BEACON = {"system_id64": "2793616165211", "system": "HIP 15304", "words": "Place the beacon within 24 hours of buying the claim."}
SELL = {"system_id64": "164098653", "system": "Achenar", "words": "Sell all samples at Dawes Hub"}


def back_from(stops, done, now=NINE, then=NINE, changed_since=False):
    """What a list that was part way comes back as, and its place in that, when the planned trip is ``now``."""
    trip = a_trip(then)
    if changed_since:
        trip = trip.model_copy(update={"changed_at": datetime(2100, 1, 1, tzinfo=timezone.utc)})
    back = trip_aside.to_keep(in_edmc(stops, done), [trip], ONE).back_in(a_trip(now))
    return [stop.model_dump(exclude_defaults=True) for stop in back.stops], back.done


def test_what_was_put_in_comes_back_in_its_place_while_it_is_still_ahead():
    done, left = NINE[:5], NINE[5:]
    # Not bought, and bought: the station is behind them, the 24 hours run.
    assert back_from([*done, BUY, BEACON, *left], 5) == ([*done, BUY, BEACON, *left], 5)
    assert back_from([*done, BUY, BEACON, *left], 6) == ([*done, BEACON, *left], 5)
    assert back_from([*done, BUY, BEACON, *left], 7) == (NINE, 5)
    # Further on in the trip, before the same stop; and after its last one.
    assert back_from([*NINE[:7], SELL, *NINE[7:]], 5) == ([*NINE[:7], SELL, *NINE[7:]], 5)
    assert back_from([*NINE, SELL], 9) == ([*NINE, SELL], 9) and back_from([*NINE, SELL], 8) == ([*NINE, SELL], 8)
    assert back_from([BUY, BEACON, *NINE], 0) == ([BUY, BEACON, *NINE], 0)


def test_a_claim_in_a_system_of_the_trip_itself_takes_that_stops_place_as_the_page_has_it():
    later = {**BEACON, **{name: NINE[7][name] for name in ("system_id64", "system")}}
    sent = [*NINE[:5], BUY, later, *NINE[5:7], NINE[8]]
    assert back_from(sent, 5) == (sent, 5) and back_from(sent, 6) == ([*NINE[:5], later, *NINE[5:7], NINE[8]], 5)
    # The next stop itself.
    following = {**BUY, **{name: NINE[5][name] for name in ("system_id64", "system")}}
    assert back_from([*NINE[:5], following, BEACON, *NINE[6:]], 5) == ([*NINE[:5], following, BEACON, *NINE[6:]], 5)


def test_a_claim_is_never_left_out_nor_put_off_when_the_trip_is_changed_meanwhile():
    sent, x = [*NINE[:5], BUY, BEACON, *NINE[5:]], OTHER_STOPS[0]
    for now in ([*NINE[:5], *reversed(NINE[5:])], [*NINE[:5], x, *NINE[5:]], [*NINE[:5], *NINE[6:]], [*NINE[:5], x], NINE[:5]):
        stops, done = back_from(sent, 5, now)
        at = min(5, len(now) - 1)
        assert (stops, done) == ([*now[:at], BUY, BEACON, *now[at:]], at)
    # One put in further on goes to the end when the stop it was before is gone, and not behind them in another order.
    further = [*NINE[:7], SELL, *NINE[7:]]
    assert back_from(further, 5, NINE[:7]) == ([*NINE[:7], SELL], 5)
    assert back_from(further, 5, [*NINE[:4], NINE[7], *NINE[4:7], NINE[8]])[0].index(SELL) >= 5


def test_what_the_member_took_off_the_trip_before_shopping_does_not_come_back():
    now = [*NINE[:6], *NINE[7:]]
    # Changed after it was sent: only what is put in by its words is.
    assert back_from([*NINE[:5], BUY, *NINE[5:]], 5, now, now, changed_since=True) == ([*NINE[:5], BUY, NINE[5], *NINE[7:]], 5)
    # Words the member has changed since are as they are now.
    words = [*NINE[:5], {**NINE[5], "words": "Planet 3"}, *NINE[6:]]
    assert back_from(NINE, 5, words, words, changed_since=True) == (words, 5)


def test_more_than_there_is_room_for_loses_what_is_behind_and_nothing_ahead():
    many = [{"system_id64": str(number), "system": "Test System %d" % number} for number in range(1001, 1101)]
    stops, done = back_from([BUY, BEACON, *many[30:]], 0, many, many)
    assert len(stops) == 100 and (stops[done:], done) == ([BUY, BEACON, *many[30:]], 28)


def test_the_words_of_what_is_put_in_are_those_the_pages_write():
    pages = Path(__file__).resolve().parents[1] / "apps/web/src/lib/features"
    written = "".join((pages / name).read_text(encoding="utf-8") for name in ("exobiology/selling.ts", "claims/go-and-claim.ts"))
    assert not [words for words in trip_aside.PUT_IN if "`" + words not in written and "'" + words not in written]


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
    """Whose, which trip, the systems still ahead and how many were behind; before migration 066 the mark."""
    marks = database.execute("SELECT thing, mark FROM v3_private.member_mark WHERE kind = 'trip_aside' ORDER BY thing").fetchall()
    if database.execute("SELECT to_regclass('v3_private.route_aside') IS NULL").fetchone()[0]:
        return marks
    assert marks == []
    return [(fid, trip and str(trip), [one["system"] for one in stops], done) for fid, trip, stops, done in database.execute(
        "SELECT journal_fid, trip_id, stops, stops_done FROM v3_private.route_aside WHERE why = %s ORDER BY journal_fid",
        (why,)).fetchall()]


@pytest.fixture(params=["whole", "a mark, before migration 066"])
def either(request, database):
    """With the table for the lists that wait, and before it."""
    if request.param != "whole":
        database.execute("DROP TABLE v3_private.route_aside")
    return database


def test_a_planned_trip_waits_while_its_commander_shops_and_is_back_after_the_last_stop(either):
    database = either
    trip = a_plan(database)
    a_plan(database, NINE, THEIRS)

    async def scenario(me, them):
        first = await me.sent(NINE, kind="trip", commander=ONE, done=5)
        could = (await me.ask("GET")).json()["can_wait"]
        shopping = (await me.send([*STOPS, SITE], commander=ONE)).json()
        # Other stops to buy at take the place of these, and not that of the trip.
        shopping = (await me.send([STOPS[0], SITE], commander=ONE)).json()
        kept = asides(database)
        now, body = shopping["routes"][0], {"fid": ONE}
        await me.plugin({**body, "move": {"route_id": now["route_id"], "was": 0, "done": 1}})
        still = await me.there(ONE)
        back = (await me.plugin({**body, "move": {"route_id": now["route_id"], "was": 1, "done": 2}})).json()
        # The answer was lost: told again, it is the same.
        again = (await me.plugin({**body, "move": {"route_id": now["route_id"], "was": 1, "done": 2}})).json()
        return first, could, shopping, kept, still, back, again, (await me.ask("GET")).json(), (await them.ask("GET")).json()

    first, could, shopping, kept, still, back, again, after, theirs = through(database, scenario)
    assert could == [first["route_id"]] and shopping["can_wait"] == []
    assert shopping["waiting"] == [{"commander": ONE, "trip_id": trip, "name": "A week out", "done": 5, "stops": 9}]
    assert kept in ([("%s:%s:106" % (ONE, trip), "5")], [(ONE, trip, [one["system"] for one in NINE[5:]], 5)])
    assert still["kind"] == "buying"
    assert back["moved"] is True and again["moved"] is False and back["route"] == again["route"]
    assert (back["route"]["kind"], back["route"]["done"], said(back["route"])) == ("trip", 5, NINE)
    assert after["waiting"] == [] == asides(database) and theirs["routes"] == [] == theirs["waiting"]


def test_taken_off_by_hand_the_trip_is_back_once_and_then_nothing(either):
    database = either
    a_plan(database)

    async def scenario(me, _):
        await me.sent(NINE, kind="trip", commander=ONE, done=2)
        shopping = await me.sent(commander=ONE)
        back = await me.off(shopping)
        return back, await me.off(back["routes"][0])

    back, gone = through(database, scenario)
    assert [(one["kind"], one["done"]) for one in back["routes"]] == [("trip", 2)] and back["waiting"] == []
    assert gone["routes"] == [] == gone["waiting"] == asides(database)


def test_an_errand_sets_a_trip_aside_and_another_planned_one_takes_its_place(either):
    database = either
    a_plan(database)
    a_plan(database, TRIP + STOPS_AS_SYSTEMS, name="Another")

    async def scenario(me, _):
        await me.sent(NINE, kind="trip", commander=ONE, done=2)
        errand = (await me.send(ERRAND, kind="trip", commander=ONE)).json()
        # The other commander's stops have nothing to do with it.
        theirs = await me.sent(commander=TWO)
        await me.off(theirs)
        other = (await me.send(TRIP + STOPS_AS_SYSTEMS, kind="trip", commander=ONE)).json()
        shopping = (await me.send(commander=ONE)).json()
        return errand, other, shopping

    errand, other, shopping = through(database, scenario)
    assert [(one["name"], one["done"]) for one in errand["waiting"]] == [("A week out", 2)]
    assert other["waiting"] == []
    assert [(one["name"], one["done"]) for one in shopping["waiting"]] == [("Another", 0)]


@pytest.mark.parametrize("stops, done", [(TRIP[:1], 0), (TRIP, 0), (TRIP, 1), (NINE, 6)], ids=["one", "two", "two, one done", "nine"])
def test_with_stops_put_among_it_the_trip_goes_along_and_nothing_waits(either, stops, done):
    database = either
    a_plan(database, stops)

    async def scenario(me, _):
        await me.sent(stops, kind="trip", commander=ONE, done=done)
        # As the page puts them in: before what is left (route/next-stop.ts).
        longer = [*stops[:done], *ERRAND, *stops[done:]]
        sent = (await me.send(longer, kind="trip", commander=ONE, done=done)).json()
        # Past what was put in, shopping sets the trip aside at the stop it is at.
        now = await me.move(sent["routes"][0], done + 2)
        shopping = (await me.send(STOPS[:1], commander=ONE)).json()
        back = (await me.off(shopping["routes"][0]))["routes"][0]
        # And flown to its end with other stops in it, it is over.
        again = await me.sent(longer, kind="trip", commander=ONE, done=done)
        await me.move(again, len(longer))
        return sent, now, shopping, back, (await me.ask("GET")).json()

    sent, now, shopping, back, over = through(database, scenario)
    assert sent["waiting"] == [] and sent["can_wait"] == [sent["routes"][0]["route_id"]]
    assert now["done"] == done + 2
    assert [(one["done"], one["stops"]) for one in shopping["waiting"]] == [(done, len(stops))]
    assert (back["kind"], back["done"], said(back)) == ("trip", done, stops)
    assert over["waiting"] == [] == asides(database)
    assert [(one["done"], len(one["stops"])) for one in over["routes"]] == [(len(stops) + 2, len(stops) + 2)]


@pytest.mark.parametrize("what", ["deleted", "emptied", "too long ago", "sent again"])
def test_a_trip_that_is_gone_or_waited_too_long_does_not_come_back(either, what):
    database = either
    trip = a_plan(database)

    async def scenario(me, _):
        await me.sent(NINE, kind="trip", commander=ONE, done=2)
        shopping = await me.sent(STOPS[:1], commander=ONE)
        if what == "deleted":
            database.execute("DELETE FROM v3_private.trip_ahead WHERE trip_id = %s", (trip,))
        elif what == "emptied":
            database.execute("UPDATE v3_private.trip_ahead SET stops = '[]' WHERE trip_id = %s", (trip,))
        elif what == "too long ago":
            for table, column in (("member_mark", "changed_at"), ("route_aside", "aside_at")):
                if database.execute("SELECT to_regclass(%s) IS NOT NULL", ("v3_private." + table,)).fetchone()[0]:
                    database.execute(f"UPDATE v3_private.{table} SET {column} = now() - interval '14 days 1 minute'")
        else:
            await me.send(NINE, kind="trip", commander=ONE, done=7)
            shopping = await me.sent(STOPS[:1], commander=TWO)
        said_waiting = (await me.ask("GET")).json()["waiting"]
        await me.move(shopping, 1)
        return said_waiting, (await me.ask("GET")).json()

    waiting, after = through(database, scenario)
    assert waiting == [] == after["waiting"]
    kinds = {one["commander"]: (one["kind"], one["done"]) for one in after["routes"]}
    assert kinds == ({ONE: ("buying", 1)} if what != "sent again" else {ONE: ("trip", 7), TWO: ("buying", 1)})


def test_a_claim_on_its_way_is_there_again_after_shopping_and_its_24_hours_with_it(database):
    a_plan(database)

    async def scenario(me, _):
        found = []
        for behind in (5, 6, 7):
            await me.send([*NINE[:5], BUY, BEACON, *NINE[5:]], kind="trip", commander=ONE, done=behind)
            shopping = (await me.send([STOPS[0], SITE], commander=ONE)).json()
            # By the plugin, as the ship leaves the last of them.
            told = (await me.plugin({"fid": ONE, "move": {"route_id": shopping["routes"][0]["route_id"], "was": 0, "done": 2}})).json()
            found.append((shopping["waiting"][0]["done"], told["route"]["done"], said(told["route"])))
        return found

    not_bought, bought, placed = through(database, scenario)
    assert not_bought == (5, 5, [*NINE[:5], BUY, BEACON, *NINE[5:]])
    assert bought == (5, 5, [*NINE[:5], BEACON, *NINE[5:]]) and placed == (5, 5, NINE)


def test_with_only_a_claim_left_of_it_a_trip_waits_too(database):
    trip = a_plan(database, TRIP)

    async def scenario(me, _):
        first = (await me.send([*TRIP, BUY, BEACON], kind="trip", commander=ONE, done=3)).json()
        shopping = (await me.send(STOPS[:1], commander=ONE)).json()
        # The trip is changed on its page meanwhile.
        database.execute("UPDATE v3_private.trip_ahead SET stops = %s, changed_at = now() WHERE trip_id = %s",
                         (json.dumps(TRIP[:1]), trip))
        return first, shopping, (await me.off(shopping["routes"][0]))["routes"][0]

    first, shopping, back = through(database, scenario)
    assert first["can_wait"] == [first["routes"][0]["route_id"]]
    assert [(one["done"], one["stops"]) for one in shopping["waiting"]] == [(1, 2)]
    assert (back["done"], said(back)) == (1, [TRIP[0], BEACON])


def test_next_by_mistake_at_the_last_shop_is_taken_back_with_back(database):
    a_plan(database)

    async def scenario(me, _):
        await me.send([*NINE[:5], BUY, BEACON, *NINE[5:]], kind="trip", commander=ONE, done=6)
        shopping = await me.sent([*STOPS, SITE], commander=ONE)
        at_the_last = await me.move(shopping, 3)
        steps = []
        # In EDMC, and then once more on the page.
        for ask in (lambda body: me.plugin({"fid": ONE, "move": body}), lambda body: me.ask("POST", "/move", body)):
            await me.move(at_the_last, 4)
            trip = await me.there(ONE)
            answer = await ask({"route_id": trip["route_id"], "was": trip["done"], "done": trip["done"] - 1})
            # The answer was lost, or the other one pressed it too.
            again = (await me.plugin({"fid": ONE, "move": {"route_id": trip["route_id"], "was": trip["done"], "done": trip["done"] - 1}})).json()
            steps.append((trip, answer.status_code, again["moved"], (await me.ask("GET")).json()))
        await me.move(at_the_last, 4)
        return at_the_last, steps, await me.there(ONE)

    at_the_last, steps, trip = through(database, scenario)
    for before, status, again, after in steps:
        assert (before["kind"], before["done"], status, again) == ("trip", 5, 200, False)
        there, = after["routes"]
        # The same number, by which the plugin knows what was bought.
        assert {**there, "sent_at": None} == {**at_the_last, "sent_at": None} and there["done"] == 3
        assert [one["done"] for one in after["waiting"]] == [5]
    assert (trip["done"], said(trip)) == (5, [*NINE[:5], BEACON, *NINE[5:]])


@pytest.mark.parametrize("what", ["on and back", "half an hour", "new stops", "before migration 066"])
def test_later_back_is_one_stop_back_in_the_trip(database, what):
    a_plan(database)
    if what == "before migration 066":
        database.execute("DROP TABLE v3_private.route_aside")

    async def scenario(me, _):
        await me.sent(NINE, kind="trip", commander=ONE, done=5)
        await me.move(await me.sent(STOPS[:1], commander=ONE), 1)
        trip = await me.there(ONE)
        if what == "on and back":
            trip = await me.move(await me.move(trip, 6), 5)
        elif what == "half an hour":
            database.execute("UPDATE v3_private.route_aside SET aside_at = now() - interval '31 minutes'")
        elif what == "new stops":
            trip = await me.sent(NINE, kind="trip", commander=ONE, done=5)
        return trip, await me.move(trip, 4)

    trip, back = through(database, scenario)
    assert (trip["kind"], trip["done"]) == ("trip", 5) and back == {**trip, "done": 4}
    if what != "before migration 066":
        assert asides(database, "ended") == [] == asides(database)


def test_a_mark_from_before_migration_066_still_brings_its_trip_back(database):
    trip = a_plan(database)
    database.execute("DROP TABLE v3_private.route_aside")

    async def scenario(me, _):
        await me.sent(NINE, kind="trip", commander=ONE, done=5)
        shopping = await me.sent(STOPS[:1], commander=ONE)
        database.execute(ASIDE.read_text(encoding="utf-8"))
        waits = (await me.ask("GET")).json()["waiting"]
        await me.move(shopping, 1)
        return waits, await me.there(ONE)

    waits, back = through(database, scenario)
    assert [(one["trip_id"], one["done"]) for one in waits] == [(trip, 5)]
    assert (back["kind"], back["done"], said(back)) == ("trip", 5, NINE) and asides(database) == []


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
