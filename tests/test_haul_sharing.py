"""A Haul build shared with a friend (edfinder_api/haul/sharing.py, migration
050), at the page's own addresses.

Privacy is what these tests are about. Each edge has one: a build that is not
shared, one shared with one member, one whose sharing was stopped, an account
that is gone, a member who was stopped, a commander who is on no account any
more, and a build that is finished. A question about somebody else's build that
is not shared must get the very answer that a build nobody has gets.

And what sharing is for: the newest docking of either is used for both, once the
friend has ticked the build; a ticked build counts in the sum and in Where to
buy; and "I'm bringing the titanium" is seen by the others until it is
delivered, taken back, or two days old.

The lists are EDDI's published depot samples, on the real construction site
among the twelve real Spansh records, as in tests/test_haul_page.py.

Needs RATINGS_V4_VALIDATION_DATABASE_URL, except for the tests of the rules at
the end. CI sets EDF_DB_TESTS_REQUIRED=1 so none can be skipped there.
"""
from __future__ import annotations

import asyncio
import copy
import json
import os
import re
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx
import psycopg
import pytest
from fastapi import FastAPI

os.environ.setdefault("CORS_ORIGINS", "https://haul-sharing-test.invalid")

from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.haul import keys, sharing, tracker  # noqa: E402
from edfinder_api.haul.becomes import becomes_port  # noqa: E402
from edfinder_api.journal.commanders import ISSUER, associate_verified_commander  # noqa: E402
from edfinder_api.routers import haul as haul_route  # noqa: E402
from edfinder_api.routers import haul_sellers as sellers_route  # noqa: E402
from edfinder_api.routers import haul_sharing as sharing_route  # noqa: E402
from edfinder_api.routers import plugin_events as events_route  # noqa: E402
from edfinder_api.routers import plugin_tracker as tracker_route  # noqa: E402
from tests.test_haul_page import HAUL, database, events_database, send  # noqa: E402,F401
from tests.test_haul_sellers import record_of  # noqa: E402
from tests.test_haul_standing import the_port_stands  # noqa: E402
from tests.test_haul_tables import code_of  # noqa: E402
from tests.test_journal_upload import the_apis_own_pool  # noqa: E402
from tests.test_plugin_events import (  # noqa: E402
    MINE, MY_FID, SECOND_FID, SITE_SYSTEM, THEIR_FID, THEIRS, depot_lists, docked_at, on_the_site, the_site)
from tests.test_ports_seen import galaxy_schema, put_the_stations_in  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "sql" / "v3" / "migrations" / "050_v3_haul_build_share.sql"
ORIGIN = os.environ["CORS_ORIGINS"].split(",")[0].strip()

# "mine" shares; "friend" and "other" are two more members.
OTHER, OTHER_FID = uuid.uuid4(), "F1000015"
ACCOUNTS = {"mine": MINE, "friend": THEIRS, "other": OTHER}
FIDS = {"mine": MY_FID, "friend": THEIR_FID, "other": OTHER_FID}
NAMES = {"mine": "Test Commander One", "friend": "Test Commander Two", "other": "Test Commander Three"}
# A second build of "mine", which is never shared here.
UNSHARED = 3999000001
TITANIUM = "titanium"


def when(text: str) -> datetime:
    return datetime.fromisoformat(text.replace("Z", "+00:00"))


def soon(minutes: int = 5) -> str:
    """A journal time after what the site was told just now."""
    return (datetime.now(timezone.utc) + timedelta(minutes=minutes)).strftime("%Y-%m-%dT%H:%M:%SZ")


async def name_everyone(connection):
    pool = await the_apis_own_pool(connection)
    try:
        async with pool.acquire() as conn, conn.transaction():
            for who, account in ACCOUNTS.items():
                await associate_verified_commander(
                    conn, account_id=account, issuer=ISSUER, fid=FIDS[who],
                    verified_at=datetime.now(timezone.utc), commander_name=NAMES[who])
    finally:
        await pool.close()


@pytest.fixture
def shared_database(database, monkeypatch):
    """Three members with a commander each, nothing read, claimed or shared yet."""
    for table in ("haul_build_share", "haul_build_helper", "haul_build_removed", "haul_system_claim"):
        database.execute("DELETE FROM v3_private.%s" % table)
    database.execute("DELETE FROM v3_identity.account_commander_access")
    # No port is standing: a test here puts one in the galaxy file.
    for table in ("station_service_current", "station_economy_current", "station_placement", "stations"):
        database.execute("DELETE FROM %s.%s" % (galaxy_schema(database), table))
    database.execute("INSERT INTO v3_identity.account (account_id) VALUES (%s) ON CONFLICT DO NOTHING", (OTHER,))
    database.execute("UPDATE v3_identity.account SET account_state = 'ACTIVE' WHERE account_state = 'SUSPENDED'")
    asyncio.run(name_everyone(database))
    tracker.kept.members.clear()

    async def who_is_asking(request):
        account = ACCOUNTS.get(request.headers.get("X-Test-Account", ""))
        # As the real one: a session of an account that is stopped is nobody's.
        if account is None or database.execute(
                "SELECT account_state FROM v3_identity.account WHERE account_id = %s", (account,)
        ).fetchone() != ("ACTIVE",):
            return None
        request.state.member = account
        return AuthenticatedUser(account_id=account, commander_name=None, is_owner=False,
                                 recent_auth_at=datetime.now(timezone.utc), session_id=uuid.uuid4())
    for route in (haul_route, sellers_route, sharing_route):
        monkeypatch.setattr(route, "get_request_user", who_is_asking)
    return database


class Site:
    """The addresses, asked by one member or another."""

    def __init__(self, client: httpx.AsyncClient, plugin_keys: dict[str, str]) -> None:
        self.client, self.keys = client, plugin_keys
        self.site = the_site()
        self.market = self.site["id"]

    async def ask(self, who: str, method: str, path: str, body=None) -> httpx.Response:
        return await self.client.request(
            method, HAUL + path, json=body, headers={"X-Test-Account": who, "Origin": ORIGIN})

    async def haul(self, who: str, counted=None) -> dict:
        answer = await self.ask(who, "GET", "" if counted is None else "?counted=" + ",".join(map(str, counted)))
        assert answer.status_code == 200
        return answer.json()

    async def docks(self, who: str, at: str, depot: dict | None = None, market: int | None = None) -> None:
        """The member docks at the site and the game writes its list."""
        place = {**self.site, "id": market or self.market}
        time = when(at)
        line = on_the_site(depot or depot_lists()[0], place, at)
        await send(self.client, self.keys[who],
                   [docked_at(place, (time - timedelta(seconds=30)).strftime("%Y-%m-%dT%H:%M:%SZ")), line],
                   fid=FIDS[who])

    async def claims(self, who: str, at: str = "2025-04-10T08:00:00Z") -> None:
        await send(self.client, self.keys[who], [
            {"timestamp": at, "event": "ColonisationSystemClaim", "StarSystem": self.site["system_name"],
             "SystemAddress": self.site["system_id64"]}], fid=FIDS[who])

    async def share(self, change: dict, who: str = "mine", market: int | None = None) -> httpx.Response:
        return await self.ask(who, "PUT", "/builds/%d/share" % (market or self.market), change)

    async def tick(self, who: str, ticked: bool = True) -> httpx.Response:
        return await self.ask(who, "PUT", "/shared/%d/ticked" % self.market, {"ticked": ticked})

    async def bring(self, who: str, tonnes: int, symbol: str = TITANIUM) -> httpx.Response:
        return await self.ask(who, "PUT", "/builds/%d/bringing" % self.market, {"symbol": symbol, "tonnes": tonnes})

    async def bring_these(self, who: str, goods: dict[str, int]) -> httpx.Response:
        return await self.ask(who, "POST", "/builds/%d/bringing" % self.market, {
            "goods": [{"symbol": symbol, "tonnes": tonnes} for symbol, tonnes in goods.items()]})

    async def window(self, who: str) -> dict:
        """What the plugin's window over the game is told, of all their builds."""
        answer = await self.client.post(
            "/api/v1/plugin/tracker", json={"fid": FIDS[who], "builds": tracker.ALL},
            headers={"Authorization": "Bearer %s" % self.keys[who]})
        assert answer.status_code == 200, answer.text
        return answer.json()

    async def begin(self) -> None:
        """Mine: a claimed system with two builds, read at 10:00 and 10:05."""
        await self.claims("mine")
        await self.docks("mine", "2025-04-11T10:00:00Z")
        await self.docks("mine", "2025-04-11T10:05:00Z", depot_lists()[1], UNSHARED)


def run(connection, scenario):
    """Run ``scenario(site)``: every address of the page and the plugin's, each
    member with a plugin key."""
    async def go():
        pool = await the_apis_own_pool(connection)
        app = FastAPI()
        app.state.limiter = limiter
        for route in (events_route, haul_route, sellers_route, sharing_route, tracker_route):
            app.include_router(route.router)
        app.dependency_overrides[get_pool] = lambda: pool
        try:
            async with pool.acquire() as conn, conn.transaction():
                plugin_keys = {who: (await keys.make_key(conn, account, "gaming PC"))[1]
                               for who, account in ACCOUNTS.items()}
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                         base_url="http://haul.test") as client:
                return await scenario(Site(client, plugin_keys))
        finally:
            await pool.close()
    return asyncio.run(go())


def after(depot: dict, symbol: str, tonnes: int) -> dict:
    """The same list once so many tonnes more of one good have been delivered."""
    line = copy.deepcopy(depot)
    (good,) = [one for one in line["ResourcesRequired"] if one["Name"].lower() == "$%s_name;" % symbol]
    good["ProvidedAmount"] += tonnes
    return line


def left(depot: dict, symbol: str = TITANIUM) -> int:
    (good,) = [one for one in depot["ResourcesRequired"] if one["Name"].lower() == "$%s_name;" % symbol]
    return good["RequiredAmount"] - good["ProvidedAmount"]


def helpers(connection) -> list:
    return connection.execute("SELECT helper_account_id FROM v3_private.haul_build_helper").fetchall()


def without_the_number(answer: httpx.Response) -> tuple[int, str]:
    return answer.status_code, re.sub(r"[0-9]{10}", "", answer.text)


# -- not shared ---------------------------------------------------------------------------


def test_a_build_that_is_not_shared_answers_others_as_one_that_does_not_exist(shared_database):
    async def scenario(site):
        await site.begin()
        # The friend has even docked there, and knows its number.
        await site.docks("friend", "2025-04-11T09:00:00Z")
        await site.claims("other")
        answers = {}
        for who in ("friend", "other"):
            found = await site.haul(who)
            answers[who] = (found["shared"], found["sharing_ready"], [
                (without_the_number(await site.ask(who, method, path % site.market, body)),
                 without_the_number(await site.ask(who, method, path % 3999000009, body)))
                for method, path, body in (
                    ("PUT", "/shared/%d/ticked", {"ticked": True}),
                    ("PUT", "/builds/%d/bringing", {"symbol": TITANIUM, "tonnes": 10}),
                    ("PUT", "/shared/%d/ticked", {"ticked": False}),
                    ("PUT", "/builds/%d/bringing", {"symbol": TITANIUM, "tonnes": 0}),
                )])
        # The one who has never docked there cannot ask what it needs either.
        where = [await site.ask("other", "GET", "/builds/%d/sellers" % market) for market in (site.market, 3999000009)]
        together = await site.haul("other", [site.market, UNSHARED])
        mine = await site.haul("mine")
        return answers, where, together, mine

    answers, where, together, mine = run(shared_database, scenario)
    for shared, ready, pairs in answers.values():
        assert shared == [] and ready is True
        for theirs, nobodys in pairs:
            assert theirs == nobodys
        assert [theirs[0] for theirs, _ in pairs] == [404, 404, 204, 204]
    assert [answer.status_code for answer in where] == [404, 404]
    assert together["together"]["goods"] == [] and together["builds"] == []
    # And the owner sees a build that nobody else does, with no word of the friend's docking.
    assert len(mine["builds"]) == 2
    assert all(build["sharing"] is None and build["read_by"] is None and build["bringing"] == []
               for build in mine["builds"])
    assert helpers(shared_database) == []


def test_no_address_lists_members_or_says_that_somebody_is_stopped(shared_database):
    shared_database.execute("UPDATE v3_identity.account SET account_state = 'SUSPENDED' WHERE account_id = %s", (OTHER,))

    async def scenario(site):
        await site.begin()
        return [without_the_number(await site.share({"add": name}))
                for name in (NAMES["other"], "Nobody Of That Name", "Test Commander", "Verified commander " + THEIR_FID, " ")]

    answers = run(shared_database, scenario)
    assert {answer for answer in answers} == {
        (404, '{"detail":"No member here has a commander of that name. Check the spelling."}')}


# -- shared with one ----------------------------------------------------------------------


def test_a_build_shared_with_one_member_is_seen_by_that_member_alone_and_says_no_more_than_it_should(shared_database):
    shared_database.execute(
        "INSERT INTO v3_private.haul_carrier (owner_account_id, carrier_id, callsign) VALUES (%s, 3700000011, 'ABC-123')",
        (MINE,))

    async def scenario(site):
        await site.begin()
        shared = await site.share({"add": "cmdr test COMMANDER two"})
        return shared, *[await site.haul(who) for who in ("mine", "friend", "other")], site.market

    shared, mine, friend, other, market = run(shared_database, scenario)
    shared_database.execute("DELETE FROM v3_private.haul_carrier")
    assert (shared.status_code, shared.json()) == (200, {"everyone": False, "names": [NAMES["friend"]]})
    by_market = {build["market_id"]: build for build in mine["builds"]}
    assert by_market[market]["sharing"] == shared.json() and by_market[UNSHARED]["sharing"] is None
    assert other["shared"] == [] and NAMES["mine"] not in json.dumps(other)

    # Under its own heading, not in the friend's list or sum.
    (build,) = friend["shared"]
    assert friend["builds"] == [] and friend["together"]["goods"] == []
    assert build["market_id"] == market and build["owner_name"] == NAMES["mine"] == build["read_by"]
    assert build["helping"] is False
    assert build["needs"]["left_t"] == by_market[market]["needs"]["left_t"] > 0
    # Exactly these are said, and nothing of whom else it is shared with. That
    # it will be a port is worked out from the goods, which they see too.
    assert {name for name, value in build.items() if value not in (None, [], False)} == {
        "market_id", "read_at", "system_id64", "system_name", "site_name", "site_type", "progress", "needs",
        "owner_name", "read_by", "becomes_port"}
    assert build["becomes_port"] == becomes_port(
        [*build["needs"]["goods"], *build["needs"]["delivered"]]) is True
    said = json.dumps(friend)
    for private in (MY_FID, str(MINE), "ABC-123", "3700000011", str(UNSHARED)):
        assert private not in said


def test_shared_with_all_members_and_then_with_one_leaves_the_others_out(shared_database):
    async def scenario(site):
        await site.begin()
        everyone = (await site.share({"everyone": True})).json()
        seen = [len((await site.haul(who))["shared"]) for who in ("friend", "other")]
        await site.tick("friend")
        await site.tick("other")
        one = (await site.share({"add": NAMES["friend"]})).json()
        then = [len((await site.haul(who))["shared"]) for who in ("friend", "other")]
        still = helpers(shared_database)
        gone = (await site.share({"remove": NAMES["friend"]})).json()
        return everyone, seen, one, then, still, gone, (await site.haul("friend"))["shared"]

    everyone, seen, one, then, still, gone, last = run(shared_database, scenario)
    assert everyone == {"everyone": True, "names": []} and seen == [1, 1]
    assert one == {"everyone": False, "names": [NAMES["friend"]]} and then == [1, 0]
    # The one who no longer sees it no longer helps; the last name taken off leaves nobody.
    assert still == [(THEIRS,)]
    assert gone == {"everyone": False, "names": []} and last == []
    assert helpers(shared_database) == []


def test_a_shared_build_is_never_in_a_members_own_list_even_before_their_claims_are_known(shared_database):
    async def scenario(site):
        await site.begin()
        await site.docks("friend", "2025-04-11T09:00:00Z")
        before = await site.haul("friend")
        await site.share({"add": NAMES["friend"]})
        after_it = await site.haul("friend")
        # The friend claims the same system later: then it is theirs, and listed once.
        await site.claims("friend", "2025-04-12T08:00:00Z")
        return before, after_it, await site.haul("friend"), site.market

    before, after_it, own, market = run(shared_database, scenario)
    assert before["claims_known"] is False and [one["market_id"] for one in before["builds"]] == [market]
    assert after_it["builds"] == [] and [one["market_id"] for one in after_it["shared"]] == [market]
    assert [one["market_id"] for one in own["builds"]] == [market] and own["shared"] == []


# -- stopped ------------------------------------------------------------------------------


@pytest.mark.parametrize("how", ["stop", "remove the build"])
def test_once_sharing_is_stopped_nothing_of_it_is_left(shared_database, how):
    async def scenario(site):
        await site.begin()
        await site.share({"everyone": True})
        await site.tick("friend")
        await site.bring("friend", 100)
        await site.docks("friend", "2025-04-11T12:00:00Z", depot_lists()[1])
        helped = await site.haul("mine")
        path = "/builds/%d" % site.market + ("/share" if how == "stop" else "")
        ended = await site.ask("mine", "DELETE", path)
        seen = await site.haul("friend")
        refused = [(await site.tick("friend")).status_code, (await site.bring("friend", 5)).status_code]
        left_over = helpers(shared_database)
        mine = await site.haul("mine")
        return helped, ended, seen, refused, left_over, mine, site.market

    helped, ended, seen, refused, left_over, mine, market = run(shared_database, scenario)
    assert {one["market_id"]: one["read_by"] for one in helped["builds"]}[market] == NAMES["friend"]
    assert ended.status_code == (204 if how == "stop" else 200)
    assert seen["shared"] == [] and refused == [404, 404] and left_over == []
    assert shared_database.execute("SELECT count(*) FROM v3_private.haul_build_share").fetchone() == (0,)
    # The owner is back at their own docking: the friend's was lent, not given.
    own = {one["market_id"]: one for one in mine["builds"]}
    if how == "stop":
        assert when(own[market]["read_at"]) == when("2025-04-11T10:00:00Z")
        assert own[market]["read_by"] is None and own[market]["bringing"] == [] and own[market]["sharing"] is None
    else:
        assert market not in own


def test_sharing_it_again_starts_with_nobody_helping(shared_database):
    async def scenario(site):
        await site.begin()
        await site.share({"everyone": True})
        await site.tick("friend")
        await site.ask("mine", "DELETE", "/builds/%d/share" % site.market)
        await site.share({"everyone": True})
        return (await site.haul("friend"))["shared"]

    (build,) = run(shared_database, scenario)
    assert build["helping"] is False


# -- accounts that are gone or stopped, and commanders that move --------------------------


def test_what_is_shared_goes_with_either_account(shared_database):
    """The two tables go with the account by themselves (ON DELETE CASCADE)."""
    leaver, stayer = uuid.uuid4(), uuid.uuid4()
    for account in (leaver, stayer):
        shared_database.execute("INSERT INTO v3_identity.account (account_id) VALUES (%s)", (account,))
    share = "INSERT INTO v3_private.haul_build_share (owner_account_id, market_id) VALUES (%s, 3700000101)"
    help_with = ("INSERT INTO v3_private.haul_build_helper (owner_account_id, market_id, helper_account_id) "
                 "VALUES (%s, 3700000101, %s)")
    for owner, helper in ((leaver, stayer), (stayer, leaver)):
        shared_database.execute(share, (owner,))
        shared_database.execute(help_with, (owner, helper))
    shared_database.execute("DELETE FROM v3_identity.account WHERE account_id = %s", (leaver,))
    assert shared_database.execute(
        "SELECT owner_account_id FROM v3_private.haul_build_share").fetchall() == [(stayer,)]
    assert helpers(shared_database) == []


def test_a_stopped_owners_builds_are_seen_by_nobody_until_they_are_let_back_in(shared_database):
    state = "UPDATE v3_identity.account SET account_state = %s WHERE account_id = %s"

    async def scenario(site):
        await site.begin()
        await site.share({"everyone": True})
        await site.tick("friend")
        shared_database.execute(state, ("SUSPENDED", MINE))
        stopped = await site.haul("friend")
        refused = (await site.bring("friend", 5)).status_code
        where = (await site.ask("friend", "GET", "/builds/%d/sellers" % site.market)).status_code
        shared_database.execute(state, ("ACTIVE", MINE))
        return stopped, refused, where, await site.haul("friend")

    stopped, refused, where, back = run(shared_database, scenario)
    assert stopped["shared"] == [] and stopped["together"]["goods"] == [] and (refused, where) == (404, 404)
    assert len(back["shared"]) == 1


def test_a_stopped_members_dockings_and_promises_are_no_longer_used(shared_database):
    async def scenario(site):
        await site.begin()
        await site.share({"add": NAMES["friend"]})
        await site.bring("friend", 100)
        await site.docks("friend", "2025-04-11T12:00:00Z", depot_lists()[1])
        shared_database.execute(
            "UPDATE v3_identity.account SET account_state = 'SUSPENDED' WHERE account_id = %s", (THEIRS,))
        asked = await site.ask("friend", "GET", "")
        return asked, await site.haul("mine"), site.market

    asked, mine, market = run(shared_database, scenario)
    assert asked.status_code == 401
    (build,) = [one for one in mine["builds"] if one["market_id"] == market]
    assert when(build["read_at"]) == when("2025-04-11T10:00:00Z")
    assert build["read_by"] is None and build["bringing"] == []
    # The owner named them, and can still take the name off. Nothing says that they are stopped.
    assert build["sharing"] == {"everyone": False, "names": [NAMES["friend"]]}


def test_a_commander_who_is_on_another_account_now_takes_what_was_shared_with_them_along(shared_database):
    async def scenario(site):
        await site.begin()
        await site.share({"add": NAMES["friend"]})
        await site.tick("friend")
        shared_database.execute(
            "UPDATE v3_identity.account_commander_access SET revoked_at = now() WHERE account_id = %s", (THEIRS,))
        unlinked = [len((await site.haul(who))["shared"]) for who in ("friend", "other")]
        shared_database.execute(
            "INSERT INTO v3_identity.account_commander_access (account_id, commander_id, access_role) "
            "SELECT %s, commander_id, 'OWNER' FROM v3_identity.account_commander_access WHERE account_id = %s",
            (OTHER, THEIRS))
        return unlinked, [(await site.haul(who))["shared"] for who in ("friend", "other")]

    unlinked, (friend, other) = run(shared_database, scenario)
    assert unlinked == [0, 0]
    assert friend == [] and len(other) == 1 and other[0]["helping"] is False


def test_sharing_never_tells_that_two_commanders_are_one_persons(shared_database):
    """A member goes by one name on a build: the one the build is listed under,
    or the one the owner named."""
    second = "Test Commander Four"

    async def link_a_second(account, fid):
        pool = await the_apis_own_pool(shared_database)
        try:
            async with pool.acquire() as conn, conn.transaction():
                await associate_verified_commander(
                    conn, account_id=account, issuer=ISSUER, fid=fid, verified_at=datetime.now(timezone.utc),
                    commander_name=second)
        finally:
            await pool.close()

    async def scenario(site):
        await link_a_second(MINE, SECOND_FID)
        await site.claims("mine")
        await send(site.client, site.keys["mine"],
                   [docked_at(site.site, "2025-04-11T09:59:00Z"),
                    on_the_site(depot_lists()[0], site.site, "2025-04-11T10:00:00Z")], fid=SECOND_FID)
        await site.share({"everyone": True})
        await site.bring("mine", 50)
        yourself = await site.share({"add": second})
        return await site.haul("friend"), yourself

    friend, yourself = run(shared_database, scenario)
    (build,) = friend["shared"]
    assert build["owner_name"] == build["read_by"] == build["bringing"][0]["who"] == NAMES["mine"]
    assert second not in json.dumps(friend) and SECOND_FID not in json.dumps(friend)
    assert (yourself.status_code, yourself.json()["detail"]) == (409, "That is you.")


# -- finished -----------------------------------------------------------------------------


@pytest.mark.parametrize("who", ["mine", "friend"])
@pytest.mark.parametrize("end", ["ConstructionComplete", "ConstructionFailed"])
def test_a_finished_build_leaves_both_lists_whoever_docked_there(shared_database, who, end):
    last = {**depot_lists()[0], end: True}

    async def scenario(site):
        await site.begin()
        await site.share({"add": NAMES["friend"]})
        await site.tick("friend")
        await site.bring("friend", 100)
        before = [len((await site.haul("friend"))["shared"]), len((await site.haul("mine"))["builds"])]
        await site.docks(who, "2025-04-12T10:00:00Z", last)
        sites = (await site.ask("mine", "GET", "/sites")).json()["sites"]
        return before, await site.haul("friend"), await site.haul("mine"), (await site.bring("friend", 5)).status_code, \
            {one["market_id"]: one["state"] for one in sites}[site.market]

    before, friend, mine, refused, state = run(shared_database, scenario)
    assert before == [1, 2]
    assert friend["shared"] == [] and friend["together"]["goods"] == []
    assert [one["market_id"] for one in mine["builds"]] == [UNSHARED]
    assert refused == 404
    # The plan of the owner's hears of it too.
    assert state == ("complete" if end == "ConstructionComplete" else "failed")


def test_a_build_whose_port_is_seen_standing_leaves_the_friend_too(shared_database):
    """Nobody of theirs has docked there since: other players' reports say so (haul/standing.py)."""
    put_the_stations_in(shared_database, record_of(SITE_SYSTEM))

    async def scenario(site):
        await site.begin()
        await site.share({"everyone": True})
        await site.tick("friend")
        before = await site.haul("friend")
        # Seen after the friend's own docking, which is the newest of the two.
        await site.docks("friend", "2025-04-11T12:00:00Z", depot_lists()[1])
        the_port_stands(shared_database, site.site, when("2025-04-11T11:00:00Z"))
        still = await site.haul("friend")
        the_port_stands(shared_database, site.site, when("2025-04-15T11:00:00Z"))
        gone, mine = await site.haul("friend"), await site.haul("mine")
        # The last is asked by one who never docked there: the friend has a reading of their own to go by.
        refused = [await site.share({"add": NAMES["other"]}), await site.bring("friend", 5), await site.bring("mine", 5),
                   await site.ask("other", "GET", "/builds/%d/sellers" % site.market)]
        # The game's own list says otherwise at the owner's next docking: it is back for both.
        await site.docks("mine", "2025-04-16T10:00:00Z")
        return before, still, gone, mine, refused, await site.haul("friend"), site.market

    before, still, gone, mine, refused, back, market = run(shared_database, scenario)
    assert len(before["shared"]) == len(still["shared"]) == len(back["shared"]) == 1
    assert gone["shared"] == [] and gone["builds"] == [] and gone["together"]["goods"] == []
    assert [one["market_id"] for one in mine["finished"]] == [market]
    assert [one["market_id"] for one in mine["builds"]] == [UNSHARED]
    assert [answer.status_code for answer in refused] == [409, 404, 404, 404]


def test_a_system_the_owner_gave_up_is_no_longer_shared(shared_database):
    async def scenario(site):
        await site.begin()
        await site.share({"everyone": True})
        before = len((await site.haul("friend"))["shared"])
        await send(site.client, site.keys["mine"], [
            {"timestamp": "2025-04-13T08:00:00Z", "event": "ColonisationSystemClaimRelease",
             "StarSystem": site.site["system_name"], "SystemAddress": site.site["system_id64"]}], fid=MY_FID)
        return before, (await site.haul("friend"))["shared"], (await site.tick("friend")).status_code

    assert run(shared_database, scenario) == (1, [], 404)


def test_the_plugins_window_has_a_ticked_build_and_lets_go_of_it_the_moment_sharing_stops(shared_database):
    async def scenario(site):
        await site.begin()
        await site.share({"everyone": True})
        looks = [await site.window("friend")]
        await site.tick("friend")
        looks.append(await site.window("friend"))
        await site.ask("mine", "DELETE", "/builds/%d/share" % site.market)
        looks.append(await site.window("friend"))
        return looks, site.market

    (unticked, ticked, stopped), market = run(shared_database, scenario)
    for nothing in (unticked, stopped):
        assert nothing["builds"] == [] and nothing["goods"] == []
    assert [(one["market_id"], one["counted"]) for one in ticked["builds"]] == [(market, True)]
    assert ticked["left_t"] == sum(good["left"] for good in ticked["goods"]) > 0


# -- the newest docking of either ---------------------------------------------------------


def test_a_friends_newer_docking_is_used_for_both_only_once_they_have_ticked_the_build(shared_database):
    newer = depot_lists()[1]

    async def scenario(site):
        await site.begin()
        await site.share({"add": NAMES["friend"]})
        await site.docks("friend", "2025-04-11T12:00:00Z", newer)

        async def looks():
            (theirs,) = (await site.haul("friend"))["shared"]
            (own,) = [one for one in (await site.haul("mine"))["builds"] if one["market_id"] == site.market]
            return own, theirs
        unticked = await looks()
        await site.tick("friend")
        ticked = await looks()
        await site.docks("mine", "2025-04-11T13:00:00Z", after(newer, TITANIUM, 100))
        owner_last = await looks()
        await site.docks("friend", "2025-04-11T14:00:00Z", after(newer, TITANIUM, 200))
        await site.tick("friend", False)
        return unticked, ticked, owner_last, await looks()

    unticked, ticked, owner_last, again = run(shared_database, scenario)
    ten, noon = when("2025-04-11T10:00:00Z"), when("2025-04-11T12:00:00Z")
    # Not ticked: the owner is told nothing of it, and the friend sees what they read themselves.
    assert (when(unticked[0]["read_at"]), unticked[0]["read_by"]) == (ten, None)
    assert (when(unticked[1]["read_at"]), unticked[1]["read_by"]) == (noon, None)
    # Ticked: both have the newest list, and the owner is told whose it is.
    assert (when(ticked[0]["read_at"]), ticked[0]["read_by"]) == (noon, NAMES["friend"])
    assert (when(ticked[1]["read_at"]), ticked[1]["read_by"]) == (noon, None)
    assert ticked[0]["needs"]["left_t"] == ticked[1]["needs"]["left_t"] != unticked[0]["needs"]["left_t"]
    assert ticked[0]["progress"] == pytest.approx(newer["ConstructionProgress"], abs=1e-6)
    # It is still the owner's build, under the owner's commander and name.
    assert ticked[0]["journal_fid"] == MY_FID and ticked[1]["journal_fid"] is None
    assert ticked[0]["site_name"] == unticked[0]["site_name"]
    one = when("2025-04-11T13:00:00Z")
    assert [(when(each["read_at"]), each["read_by"]) for each in owner_last] == [(one, None), (one, NAMES["mine"])]
    # Unticked again: taken back.
    assert (when(again[0]["read_at"]), again[0]["read_by"]) == (one, None)
    assert when(again[1]["read_at"]) == when("2025-04-11T14:00:00Z")


def test_a_ticked_build_counts_in_the_sum_and_in_where_to_buy(shared_database):
    async def scenario(site):
        await site.begin()
        await site.share({"add": NAMES["friend"]})
        unticked = await site.haul("friend")
        await site.tick("friend")
        return unticked, await site.haul("friend"), await site.haul("friend", []), await site.haul("friend", [site.market]), \
            await site.ask("friend", "GET", "/builds/%d/sellers" % site.market), await site.ask("friend", "GET", "/sellers")

    unticked, ticked, none, asked, one, together = run(shared_database, scenario)
    (build,) = ticked["shared"]
    assert unticked["together"]["left_t"] == 0 and build["helping"] is True
    assert ticked["together"]["goods"] == build["needs"]["goods"] == asked["together"]["goods"] != []
    assert none["together"]["goods"] == []
    for answer in (one, together):
        assert answer.status_code == 200
        assert {good["symbol"]: good["to_buy"] for good in answer.json()["goods"]} == {
            good["symbol"]: good["to_buy"] for good in build["needs"]["goods"]}
        assert answer.json()["system_id64"] == build["system_id64"]


# -- "I'm bringing the titanium" ----------------------------------------------------------


def test_what_a_member_is_bringing_is_seen_by_all_who_see_the_build_and_ticks_it(shared_database):
    needed = left(depot_lists()[0])

    async def scenario(site):
        await site.begin()
        nobody_to_tell = await site.bring("mine", 100)
        await site.share({"everyone": True})
        said = [await site.bring("friend", 400), await site.bring("mine", needed + 1000)]
        refused = [await site.bring("friend", 5, "water"), await site.bring("friend", 5, "nosuchgood")]
        looks = {}
        for who in ACCOUNTS:
            answer = await site.haul(who)
            (build,) = [one for one in (*answer["builds"], *answer["shared"]) if one["market_id"] == site.market]
            looks[who] = build
        await site.bring("friend", 0)
        return nobody_to_tell, said, refused, looks, (await site.haul("friend"))["shared"][0]

    nobody_to_tell, said, refused, looks, taken_back = run(shared_database, scenario)
    assert nobody_to_tell.status_code == 404 and [one.status_code for one in said] == [204, 204]
    # The site has all the water it wants, and never asked for the other.
    assert [one.status_code for one in refused] == [409, 409]
    # Never more than the site still needs.
    assert {who: sorted(((one["who"], one["tonnes"]) for one in build["bringing"]), key=lambda one: one[1])
            for who, build in looks.items()} == {
        "mine": [(NAMES["friend"], 400), (None, needed)],
        "friend": [(None, 400), (NAMES["mine"], needed)],
        "other": [(NAMES["friend"], 400), (NAMES["mine"], needed)]}
    assert all(one["symbol"] == TITANIUM for build in looks.values() for one in build["bringing"])
    in_two_days = datetime.now(timezone.utc) + timedelta(days=2)
    assert all(abs(when(one["until"]) - in_two_days) < timedelta(minutes=5) for one in looks["mine"]["bringing"])
    # Nothing is taken off what is to buy: it is a word, not a delivery.
    assert looks["friend"]["helping"] is True and looks["other"]["helping"] is False
    assert {good["symbol"]: good["to_buy"] for good in looks["mine"]["needs"]["goods"]}[TITANIUM] == needed
    assert [one["who"] for one in taken_back["bringing"]] == [NAMES["mine"]] and taken_back["helping"] is True


def test_what_is_in_the_stops_just_sent_is_said_in_one_go(shared_database):
    needed = left(depot_lists()[0])

    async def scenario(site):
        await site.begin()
        nobody_to_tell = await site.bring_these("friend", {TITANIUM: 100})
        await site.share({"everyone": True})
        first = await site.bring("friend", 40, "steel")
        # The site has all the water it wants: the rest is said all the same.
        said = await site.bring_these("friend", {TITANIUM: needed + 1000, "aluminium": 300, "water": 5})
        refused = await site.bring_these("friend", {"water": 5, "nosuchgood": 1})
        wrong = [(await site.ask("friend", "POST", "/builds/%d/bringing" % site.market, {"goods": goods})).status_code
                 for goods in ([], [{"symbol": TITANIUM, "tonnes": 0}], [{"symbol": TITANIUM, "tonnes": 1}] * 2)]
        return nobody_to_tell, [first, said, refused], wrong, await site.haul("mine")

    nobody_to_tell, said, wrong, mine = run(shared_database, scenario)
    assert nobody_to_tell.status_code == 404 and [one.status_code for one in said] == [204, 204, 409]
    assert wrong == [422] * 3
    (build,) = [one for one in mine["builds"] if one["market_id"] == the_site()["id"]]
    # What they had said before stays.
    assert {(one["symbol"], one["who"], one["tonnes"]) for one in build["bringing"]} == {
        ("steel", NAMES["friend"], 40), (TITANIUM, NAMES["friend"], needed), ("aluminium", NAMES["friend"], 300)}


def test_a_promise_goes_as_it_is_delivered_and_after_two_days(shared_database):
    first = depot_lists()[0]

    async def scenario(site):
        await site.begin()
        await site.share({"add": NAMES["friend"]})
        await site.bring("friend", 400)

        async def brought():
            (build,) = [one for one in (await site.haul("mine"))["builds"] if one["market_id"] == site.market]
            return [one["tonnes"] for one in build["bringing"]]
        seen = [await brought()]
        # Somebody else's delivery, read by the owner, is not the friend's.
        await site.docks("mine", soon(1), after(first, TITANIUM, 300))
        seen.append(await brought())
        # The friend's own next docking says how much of it the site has had since.
        await site.docks("friend", soon(2), after(first, TITANIUM, 300))
        seen.append(await brought())
        await site.docks("friend", soon(3), after(first, TITANIUM, 400))
        seen.append(await brought())
        await site.bring("friend", 250)
        seen.append(await brought())
        shared_database.execute(
            "UPDATE v3_private.haul_build_helper SET bringing = jsonb_set(bringing, '{titanium,at}', to_jsonb(%s::text))",
            ((datetime.now(timezone.utc) - timedelta(days=2, minutes=1)).isoformat(),))
        seen.append(await brought())
        # The next thing said clears the old one out of the table.
        await site.bring("friend", 7, "steel")
        return seen, shared_database.execute("SELECT bringing FROM v3_private.haul_build_helper").fetchall()

    seen, ((kept,),) = run(shared_database, scenario)
    assert seen == [[400], [400], [100], [], [250], []]
    assert list(kept) == ["steel"]


# -- who may ask --------------------------------------------------------------------------


def test_only_a_build_in_a_system_the_member_has_claimed_can_be_shared(shared_database):
    async def scenario(site):
        await site.docks("friend", "2025-04-11T09:00:00Z")
        unknown = await site.share({"everyone": True}, "friend")
        await site.begin()
        # The friend's claims are known now, and this system is not among them.
        await send(site.client, site.keys["friend"], [
            {"timestamp": "2025-04-10T08:00:00Z", "event": "ColonisationSystemClaim", "StarSystem": "Sol",
             "SystemAddress": 10477373803}], fid=THEIR_FID)
        not_theirs = await site.share({"everyone": True}, "friend")
        no_such = await site.share({"everyone": True}, "friend", 3999000009)
        return unknown, not_theirs, no_such

    unknown, not_theirs, no_such = run(shared_database, scenario)
    assert unknown.status_code == 409 and "Send past journals" in unknown.json()["detail"]
    assert not_theirs.status_code == no_such.status_code == 404 and not_theirs.text == no_such.text
    assert shared_database.execute("SELECT count(*) FROM v3_private.haul_build_share").fetchone() == (0,)


def test_two_members_with_a_commander_of_one_name_are_not_guessed_between(shared_database):
    shared_database.execute(
        "UPDATE v3_identity.commander SET commander_name = %s WHERE commander_name = %s", (NAMES["friend"], NAMES["other"]))

    async def scenario(site):
        await site.begin()
        return await site.share({"add": NAMES["friend"]})

    answer = run(shared_database, scenario)
    assert answer.status_code == 409
    assert shared_database.execute("SELECT count(*) FROM v3_private.haul_build_share").fetchone() == (0,)


def test_changing_anything_needs_a_sign_in_and_the_sites_own_origin(shared_database):
    asks = [("PUT", "/builds/%d/share", {"everyone": True}), ("DELETE", "/builds/%d/share", None),
            ("PUT", "/shared/%d/ticked", {"ticked": True}),
            ("PUT", "/builds/%d/bringing", {"symbol": TITANIUM, "tonnes": 5}),
            ("POST", "/builds/%d/bringing", {"goods": [{"symbol": TITANIUM, "tonnes": 5}]})]

    async def scenario(site):
        await site.begin()
        found = []
        for method, path, body in asks:
            for headers in ({"Origin": ORIGIN}, {"X-Test-Account": "mine"},
                            {"X-Test-Account": "mine", "Origin": "https://elsewhere.invalid"}):
                found.append((await site.client.request(
                    method, HAUL + path % site.market, json=body, headers=headers)).status_code)
        bad = [(await site.share(change)).status_code for change in (
            {}, {"everyone": False}, {"everyone": True, "add": "x"}, {"add": ""}, {"with": "all"})]
        return found, bad

    found, bad = run(shared_database, scenario)
    assert found == [401, 403, 403] * len(asks)
    assert bad == [422] * 5


# -- before and after the migration -------------------------------------------------------


def test_a_site_whose_database_has_not_had_migration_050_works_as_before_and_then_takes_it_up(shared_database):
    shared_database.execute("DROP TABLE v3_private.haul_build_share, v3_private.haul_build_helper")

    async def scenario(site):
        await site.begin()
        before = await site.haul("mine")
        refused = [(await site.share({"everyone": True})).status_code, (await site.tick("friend")).status_code,
                   (await site.bring("friend", 5)).status_code,
                   (await site.ask("mine", "DELETE", "/builds/%d/share" % site.market)).status_code]
        others = [(await site.ask("mine", "GET", path)).status_code for path in ("/sites", "/colonies", "/sellers")]
        removed = (await site.ask("mine", "DELETE", "/builds/%d" % UNSHARED)).status_code
        shared_database.execute(MIGRATION.read_text(encoding="utf-8"))
        await site.share({"everyone": True})
        return before, refused, others, removed, await site.haul("mine"), await site.haul("friend")

    try:
        before, refused, others, removed, now, friend = run(shared_database, scenario)
    finally:
        shared_database.execute(MIGRATION.read_text(encoding="utf-8"))
    assert before["sharing_ready"] is False and before["shared"] == [] and len(before["builds"]) == 2
    assert refused == [503] * 4 and others == [200] * 3 and removed == 200
    assert now["sharing_ready"] is True and len(friend["shared"]) == 1


def test_migration_050_makes_two_empty_tables_and_nothing_else():
    text = MIGRATION.read_text(encoding="utf-8")
    assert text.lstrip().startswith("--")
    assert "\nBEGIN;\n" in text and text.rstrip().endswith("COMMIT;")
    assert "SET LOCAL lock_timeout = '5s';" in text
    assert b"\r\n" not in MIGRATION.read_bytes()
    statements = [" ".join(part.split()) for part in code_of(text).split(";") if part.strip()]
    allowed = ("BEGIN", "COMMIT", "SET LOCAL lock_timeout", "CREATE TABLE IF NOT EXISTS ", "COMMENT ON TABLE ")
    for statement in statements:
        assert statement.startswith(allowed), statement
    assert re.findall(r"CREATE TABLE IF NOT EXISTS (\w+)\.(\w+)", text) == [
        ("v3_private", "haul_build_share"), ("v3_private", "haul_build_helper")]
    # Every account and commander named in them takes its rows along.
    assert text.count("REFERENCES") == text.count("ON DELETE CASCADE") == 4


def test_the_tables_hold_one_row_for_each_commander_and_one_for_all_members(shared_database):
    commander = shared_database.execute("SELECT commander_id FROM v3_identity.commander LIMIT 1").fetchone()[0]
    share = ("INSERT INTO v3_private.haul_build_share (owner_account_id, market_id, with_commander_id) "
             "VALUES (%s, %s, %s)")
    for who in (None, commander):
        shared_database.execute(share, (MINE, 3700000101, who))
        with pytest.raises(psycopg.errors.UniqueViolation), shared_database.transaction():
            shared_database.execute(share, (MINE, 3700000101, who))
    with pytest.raises(psycopg.errors.CheckViolation), shared_database.transaction():
        shared_database.execute(share, (MINE, 0, None))
    with pytest.raises(psycopg.errors.ForeignKeyViolation), shared_database.transaction():
        shared_database.execute(share, (MINE, 3700000101, uuid.uuid4()))
    helper = ("INSERT INTO v3_private.haul_build_helper (owner_account_id, market_id, helper_account_id, bringing) "
              "VALUES (%s, 3700000101, %s, %s::jsonb)")
    shared_database.execute(helper, (MINE, THEIRS, "{}"))
    with pytest.raises(psycopg.errors.UniqueViolation), shared_database.transaction():
        shared_database.execute(helper, (MINE, THEIRS, "{}"))
    for wrong in ("[]", '{"a": "%s"}' % ("x" * 70000)):
        with pytest.raises(psycopg.errors.CheckViolation), shared_database.transaction():
            shared_database.execute(helper, (MINE, OTHER, wrong))


# -- the rules, without a database --------------------------------------------------------


def test_a_name_is_given_as_the_member_has_it_and_never_as_a_frontier_number():
    assert sharing.shown_name("Test Commander One") == "Test Commander One"
    for nothing in (None, "", "  ", "Verified commander", "Verified commander F1000011"):
        assert sharing.shown_name(nothing) == sharing.A_MEMBER
    assert [sharing.typed_name(text) for text in ("  Test  Commander One ", "CMDR Test Commander One", "cmdr x", "Cmdrson")] == [
        "Test Commander One", "Test Commander One", "x", "Cmdrson"]


def reading(at: datetime, provided: int) -> dict:
    return {"market_id": 1, "read_at": at, "progress": 0.5, "complete": False, "failed": False,
            "needs": [{"symbol": TITANIUM, "required": 1000, "provided": provided}]}


def test_the_newest_reading_wins_and_the_site_keeps_the_owners_name_for_it():
    now = datetime(2026, 12, 22, 12, 0, tzinfo=timezone.utc)
    friend = uuid.uuid4()
    own = {**reading(now, 100), "site_name": "Judson Depot"}
    assert sharing.freshest(own, [(friend, None), (friend, reading(now, 500))])["read_by"] is None
    newer = sharing.freshest(own, [(friend, reading(now + timedelta(seconds=1), 500))])
    assert newer["read_by"] == friend and newer["site_name"] == "Judson Depot"
    assert newer["needs"][0]["provided"] == 500 and own["needs"][0]["provided"] == 100


def test_what_is_left_of_a_promise():
    said = datetime(2026, 12, 22, 12, 0, tzinfo=timezone.utc)
    friend = uuid.uuid4()

    def left_of(now=said, tonnes=400, provided=100, own=None, site=100, symbol=TITANIUM):
        bringing = {symbol: {"tonnes": tonnes, "provided": provided, "at": said.isoformat()}}
        row = {**reading(said, site), "helpers": [sharing.Helper(friend, bringing, own)]}
        return [one.tonnes for one in sharing.promises(row, now)]

    later = said + timedelta(hours=1)
    assert left_of() == [400]
    # A docking from before it was said tells nothing.
    assert left_of(own=reading(said, 900)) == [400]
    assert left_of(own=reading(later, 100)) == [400]
    assert left_of(own=reading(later, 250)) == [250]
    assert left_of(own=reading(later, 500)) == [] == left_of(own=reading(later, 900))
    # Never more than the site still needs, and nothing once it needs none.
    assert left_of(site=900) == [100] and left_of(site=1000) == []
    assert left_of(now=said + timedelta(days=2) - timedelta(seconds=1)) == [400]
    assert left_of(now=said + timedelta(days=2)) == []
    # A good the site does not ask for.
    assert left_of(symbol="water") == []
