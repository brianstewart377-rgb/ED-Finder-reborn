"""Which system a member's commanders are in, sent by ED-Finder's EDMC plugin
only while the member has chosen to: routers/plugin_position.py,
edfinder_api/exobiology/position.py and migration 043.

What must hold: one row for each commander, the latest system and its time and
nothing older; only a linked commander's, with a live key; the Exobiology page
starts from it when it is the newest thing known, and says it is from the
plugin, and who is playing on which PC; nobody else can read it; it is deleted when
the member stops, with their last plugin key and with their account; and without the table, or with an
older build, the site works as it did.

The database tests go through the addresses themselves against real PostgreSQL
18 with every migration applied, and need RATINGS_V4_VALIDATION_DATABASE_URL.
CI sets EDF_DB_TESTS_REQUIRED=1 so they cannot be skipped there. The systems
are two of the twelve real Spansh records; the commanders are made up.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import re
import uuid

from fastapi import FastAPI
import httpx
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://plugin-position-test.invalid")

from edfinder_api import playing  # noqa: E402
from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter, settings  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.haul import keys  # noqa: E402
from edfinder_api.journal.commanders import ISSUER, associate_verified_commander  # noqa: E402
from edfinder_api.routers import exobiology as page_route  # noqa: E402
from edfinder_api.routers import plugin_keys as keys_route  # noqa: E402
from edfinder_api.routers import my_route as stops_route  # noqa: E402
from edfinder_api.routers import plugin_position as route  # noqa: E402
from tests.test_edmc_plugin import plugin  # noqa: E402
from tests.test_journal_upload import the_apis_own_pool  # noqa: E402

MIGRATION = Path(__file__).resolve().parents[1] / "sql/v3/migrations/043_v3_commander_position.sql"
ADDRESS, FORGET = plugin.PLACE_ADDRESS, plugin.FORGET_ADDRESS
LAST_SEEN = "/api/v1/exobiology/last-seen"
THE_SITE = settings.cors_origins.split(",")[0].strip().rstrip("/")
MINE, THEIRS = uuid.uuid4(), uuid.uuid4()
MY_FID, SECOND_FID, THEIR_FID = "F1000031", "F1000032", "F1000033"
# Two real systems of the twelve Spansh records.
HERE, THERE = 7780836610810, 10477373803
NOON = datetime(2026, 12, 20, 12, 0, tzinfo=timezone.utc)


def stamp(moment: datetime) -> str:
    return moment.strftime("%Y-%m-%dT%H:%M:%SZ")


def body(system: int = HERE, at: datetime = NOON, fid: str = MY_FID, **more) -> dict:
    return {"fid": fid, "system": system, "at": stamp(at), **more}


# -- without a database ---------------------------------------------------------------


class NoDatabase:
    def acquire(self):
        raise AssertionError("the database was asked")


def refused(address: str, sent: dict, headers: dict | None = None) -> int:
    limiter.reset()
    app = FastAPI()
    app.state.limiter = limiter
    app.include_router(route.router)
    app.dependency_overrides[get_pool] = NoDatabase

    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://plugin.test") as client:
            return (await client.post(address, json=sent, headers=headers or {})).status_code
    return asyncio.run(run())


def test_without_a_key_nothing_is_looked_up():
    for headers in ({}, {"Authorization": "Basic abc"}, {"Authorization": "Bearer "}):
        assert refused(ADDRESS, body(), headers) == 401
        assert refused(FORGET, {}, headers) == 401


@pytest.mark.parametrize("change", [
    {"system": 0}, {"system": -5}, {"system": 2 ** 63}, {"system": "7780836610810"}, {"system": 1.5}, {"system": True},
    {"system": None}, {"at": "yesterday"}, {"at": ""}, {"at": "2026-12-20T12:00:00"}, {"at": None}, {"fid": ""},
    {"at": stamp(datetime.now(timezone.utc) + timedelta(days=3))},
    # Nothing but the system and its time is taken, whatever a plugin might send.
    {"name": "Sol"}, {"StarPos": [0, 0, 0]}, {"events": []}], ids=str)
def test_anything_but_a_system_and_a_time_is_refused_before_the_database(change):
    assert refused(ADDRESS, {**body(), **change}, {"Authorization": "Bearer edfp_key"}) == 422


def test_the_plugin_sends_to_the_addresses_the_site_has():
    from edfinder_api.main import app

    asked = {path for path in app.openapi()["paths"] if path.startswith("/api/v1/plugin/position")}
    assert asked == {plugin.PLACE_ADDRESS, plugin.FORGET_ADDRESS}


def test_what_the_plugin_sends_is_what_the_site_takes():
    sent = []
    saved = {}

    class Config:
        get_str = staticmethod(saved.get)
        set = staticmethod(saved.__setitem__)

    choice = plugin.PlaceChoice(Config)
    choice.choose(True)
    out = plugin.Sender(lambda url, one, key: sent.append(one) or 200, lambda: ("k", "https://x.test"),
                        lambda text: None, choice)
    out.arrived(MY_FID, plugin.Place(2 ** 62 + 1, stamp(NOON), "A far one"))
    out.one_round()
    assert route.PluginPosition(**sent[0]).system == 2 ** 62 + 1


def test_the_migration_creates_one_table_and_nothing_else():
    text = MIGRATION.read_text(encoding="utf-8")
    assert text.lstrip().startswith("--") and "\nBEGIN;\n" in text and text.rstrip().endswith("COMMIT;")
    assert "SET LOCAL lock_timeout = '5s';" in text and b"\r\n" not in MIGRATION.read_bytes()
    code = "\n".join(line.split("--", 1)[0] for line in text.splitlines())
    statements = [" ".join(part.split()) for part in code.split(";") if part.strip()]
    assert [statement.split(" v3_private", 1)[0] for statement in statements] == [
        "BEGIN", "SET LOCAL lock_timeout = '5s'", "CREATE TABLE IF NOT EXISTS", "COMMENT ON TABLE", "COMMIT"]
    # The one DELETE in it is the rule that a row goes with its account.
    assert re.findall(r"\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|COPY|SELECT)\b[ A-Z]*", code) == ["DELETE"]
    assert "ON DELETE CASCADE" in code


# -- with one -------------------------------------------------------------------------

pg = pytest.mark.db


@pytest.fixture(scope="module")
def position_database():
    from tests import test_v3_derived_product_publication as publication
    from tests.helpers import finder_seed
    from tests.ratings_v4_pg_fixture import canonical_database

    with canonical_database() as database:
        connection = database[0]
        for name in finder_seed.migration_names():
            connection.execute((publication.MIGRATIONS / name).read_text(encoding="utf-8"))
        asyncio.run(make_the_members(connection))
        yield connection


async def make_the_members(connection):
    pool = await the_apis_own_pool(connection)
    try:
        async with pool.acquire() as conn, conn.transaction():
            for account in (MINE, THEIRS):
                await conn.execute("INSERT INTO v3_identity.account (account_id) VALUES ($1)", account)
            for account, fid in ((MINE, MY_FID), (MINE, SECOND_FID), (THEIRS, THEIR_FID)):
                await associate_verified_commander(
                    conn, account_id=account, issuer=ISSUER, fid=fid, verified_at=datetime.now(timezone.utc))
    finally:
        await pool.close()


@pytest.fixture
def database(position_database, monkeypatch):
    position_database.execute(MIGRATION.read_text(encoding="utf-8"))
    position_database.execute("DELETE FROM v3_private.commander_position")
    position_database.execute("DELETE FROM v3_identity.plugin_key")
    monkeypatch.setattr(playing, "_seats", {})
    monkeypatch.setattr(playing, "_flying", {})
    limiter.reset()

    async def who_is_asking(request):
        account = {"mine": MINE, "theirs": THEIRS}.get(request.headers.get("X-Test-Account", ""))
        return account and AuthenticatedUser(
            account_id=account, commander_name=None, is_owner=False,
            recent_auth_at=datetime.now(timezone.utc), session_id=uuid.uuid4())

    for module in (page_route, keys_route):
        monkeypatch.setattr(module, "get_request_user", who_is_asking)
    return position_database


class Asker:
    """The plugin with a live key of MINE's, and the pages of either member."""

    def __init__(self, client, pool, key, key_id):
        self.client, self.pool, self.key, self.key_id = client, pool, key, key_id

    async def send(self, *args, key=None, **more):
        return await self.client.post(ADDRESS, json=body(*args, **more),
                                      headers={"Authorization": "Bearer %s" % (key or self.key)})

    async def forget(self, key=None):
        return await self.client.post(FORGET, json={}, headers={"Authorization": "Bearer %s" % (key or self.key)})

    async def page(self, who="mine"):
        return (await self.client.get(LAST_SEEN, headers={"X-Test-Account": who})).json()

    async def cancel(self, key_id):
        return await self.client.delete("/api/v1/plugin/keys/%s" % key_id,
                                        headers={"X-Test-Account": "mine", "Origin": THE_SITE})

    async def another_key(self, account=MINE):
        async with self.pool.acquire() as conn, conn.transaction():
            row, secret = await keys.make_key(conn, account, "laptop")
        return row["plugin_key_id"], secret


def through(connection, scenario):
    async def run():
        pool = await the_apis_own_pool(connection)
        app = FastAPI()
        app.state.limiter = limiter
        for one in (route, page_route, keys_route, stops_route):
            app.include_router(one.router)
        app.dependency_overrides[get_pool] = lambda: pool
        try:
            async with pool.acquire() as conn, conn.transaction():
                row, key = await keys.make_key(conn, MINE, "gaming PC")
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                         base_url="http://plugin.test") as client:
                return await scenario(Asker(client, pool, key, row["plugin_key_id"]))
        finally:
            await pool.close()
    return asyncio.run(run())


def rows(connection) -> list[tuple]:
    return connection.execute("SELECT owner_account_id, journal_fid, system_id64, seen_at "
                              "FROM v3_private.commander_position ORDER BY journal_fid").fetchall()


@pg
def test_only_the_latest_system_of_each_commander_is_kept(database):
    later = NOON + timedelta(minutes=5)

    async def scenario(ask):
        kept = [(await ask.send(HERE)).json(), (await ask.send(THERE, later)).json()]
        # An older one, and the same one again, as after "OK" in EDMC's settings.
        kept += [(await ask.send(HERE)).json(), (await ask.send(THERE, later)).json()]
        kept.append((await ask.send(HERE, fid=SECOND_FID)).json())
        return [one["kept"] for one in kept]

    assert through(database, scenario) == [True, True, False, True, True]
    assert rows(database) == [(MINE, MY_FID, THERE, later), (MINE, SECOND_FID, HERE, NOON)]


@pg
def test_only_a_linked_commanders_and_only_with_a_live_key(database):
    async def scenario(ask):
        answers = [await ask.send(fid=THEIR_FID), await ask.send(fid="F9999999"), await ask.send(fid="nobody"),
                   await ask.send(key="edfp_" + "x" * 43), await ask.forget(key="edfp_" + "x" * 43)]
        return [one.status_code for one in answers]

    assert through(database, scenario) == [403, 403, 403, 401, 401]
    assert rows(database) == []


@pg
def test_the_page_starts_from_it_when_it_is_the_newest_and_only_for_its_own_member(database):
    async def scenario(ask):
        nothing = await ask.page()
        await ask.send(HERE)
        await ask.send(THERE, NOON + timedelta(hours=1), fid=SECOND_FID)
        return nothing, await ask.page(), await ask.page("theirs")

    nothing, mine, theirs = through(database, scenario)
    assert nothing["system"] is None and theirs == {**nothing, "commanders": []}
    assert [one["system"] for one in nothing["commanders"]] == [None, None]
    # Of two commanders, the one who moved last.
    assert (mine["system"]["id64"], mine["source"]) == (str(THERE), "plugin")
    assert datetime.fromisoformat(mine["seen_at"]) == NOON + timedelta(hours=1)
    # Each of them has a place of their own, the one who moved last first.
    assert [(one["journal_fid"], one["system"]["id64"], datetime.fromisoformat(one["seen_at"]))
            for one in mine["commanders"]] == [
        (SECOND_FID, str(THERE), NOON + timedelta(hours=1)), (MY_FID, str(HERE), NOON)]


@pg
def test_a_system_nobody_can_name_is_said_to_have_been_told_and_only_to_its_own_member(database):
    """The galaxy here does not have it and no line of theirs names it: the page has no system,
    and knows that the plugin said one, so that it does not say to tick a box that is ticked."""
    nowhere = 987_654_321

    async def scenario(ask):
        await ask.send(nowhere)
        told = await ask.page(), await ask.page("theirs")
        await ask.send(HERE, NOON + timedelta(hours=2))
        named = await ask.page()
        await ask.forget()
        return (*told, named, await ask.page())

    mine, theirs, named, forgotten = through(database, scenario)
    assert mine["system"] is None and datetime.fromisoformat(mine["told_at"]) == NOON
    assert [(one["journal_fid"], one["system"], one["told_at"] and datetime.fromisoformat(one["told_at"]))
            for one in mine["commanders"]] == [(MY_FID, None, NOON), (SECOND_FID, None, None)]
    assert (theirs["system"], theirs["told_at"], theirs["commanders"]) == (None, None, [])
    # With a system that has a name it goes by that, and says nothing more.
    assert (named["system"]["id64"], named["told_at"]) == (str(HERE), None)
    assert (forgotten["system"], forgotten["told_at"]) == (None, None)


@pg
def test_the_pages_say_who_is_playing_and_on_which_pc(database):
    async def scenario(ask):
        laptop_id, laptop = await ask.another_key()

        async def asks(fid: str, runs: bool, key=None):
            answer = await ask.client.post("/api/v1/plugin/route", json={"fid": fid, "playing": runs},
                                           headers={"Authorization": "Bearer %s" % (key or ask.key)})
            assert answer.status_code == 200, answer.text

        async def told():
            page = (await ask.page())["commanders"]
            keys_page = await ask.client.get("/api/v1/plugin/keys", headers={"X-Test-Account": "mine"})
            return ({one["journal_fid"]: one["plays"] and one["plays"]["pc"] for one in page if one["plays"] and one["plays"]["now"]},
                    {one["label"]: len(one["playing"]) for one in keys_page.json()})

        for fid in (MY_FID, SECOND_FID):
            await ask.send(HERE, fid=fid)
        nobody = await told()
        await asks(MY_FID, True)
        one_pc = await told()
        await asks(SECOND_FID, True)
        changed = await told()
        await asks(MY_FID, True, laptop)
        both = await told()
        await asks(SECOND_FID, False)
        shut = await told()
        await ask.cancel(laptop_id)
        return nobody, one_pc, changed, both, shut, await told(), (await ask.page("theirs"))["plays"]

    nobody, one_pc, changed, both, shut, cancelled, theirs = through(database, scenario)
    assert nobody == ({}, {"gaming PC": 0, "laptop": 0})
    assert one_pc == ({MY_FID: "gaming PC"}, {"gaming PC": 1, "laptop": 0})
    assert changed == ({SECOND_FID: "gaming PC"}, {"gaming PC": 1, "laptop": 0})
    assert both == ({SECOND_FID: "gaming PC", MY_FID: "laptop"}, {"gaming PC": 1, "laptop": 1})
    assert shut == ({MY_FID: "laptop"}, {"gaming PC": 0, "laptop": 1})
    assert cancelled == ({}, {"gaming PC": 0, "laptop": 0})
    assert not theirs or not theirs["now"]


@pg
def test_something_newer_from_haul_is_used_before_it(database):
    def docked(at):
        database.execute(
            "INSERT INTO v3_private.haul_site_reading (owner_account_id, market_id, read_at, system_id64, progress, "
            "complete, failed, needs) VALUES (%s, 1, %s, %s, 0, false, false, '[]')", (MINE, at, THERE))

    async def scenario(ask):
        await ask.send(HERE)
        docked(NOON - timedelta(hours=1))
        before = await ask.page()
        docked(NOON + timedelta(hours=1))
        return before["source"], (await ask.page())["source"]

    try:
        assert through(database, scenario) == ("plugin", "construction_site")
    finally:
        database.execute("DELETE FROM v3_private.haul_site_reading")


@pg
def test_forgetting_takes_all_of_the_members_and_nobody_elses(database):
    async def scenario(ask):
        _, their_key = await ask.another_key(THEIRS)
        await ask.send(HERE)
        await ask.send(HERE, fid=SECOND_FID)
        await ask.send(HERE, fid=THEIR_FID, key=their_key)
        return [(await ask.forget()).json(), (await ask.forget()).json(), await ask.page()]

    first, again, page = through(database, scenario)
    assert first == {"forgotten": 2} and again == {"forgotten": 0} and page["system"] is None
    assert [row[1] for row in rows(database)] == [THEIR_FID]


@pg
def test_it_goes_with_the_members_last_plugin_key(database):
    async def scenario(ask):
        other_id, _ = await ask.another_key()
        await ask.send(HERE)
        first = (await ask.cancel(other_id)).status_code
        left = len(rows(database))
        return first, left, (await ask.cancel(ask.key_id)).status_code

    assert through(database, scenario) == (204, 1, 204)
    assert rows(database) == []


@pg
def test_it_goes_with_the_account(database):
    account = uuid.uuid4()
    database.execute("INSERT INTO v3_identity.account (account_id) VALUES (%s)", (account,))
    database.execute("INSERT INTO v3_private.commander_position VALUES (%s, 'F1000034', %s, %s)",
                     (account, HERE, NOON))
    database.execute("DELETE FROM v3_identity.account WHERE account_id = %s", (account,))
    assert rows(database) == []


@pg
def test_without_the_table_the_site_works_as_it_did_and_takes_it_up_when_it_is_made(database):
    async def scenario(ask):
        other_id, _ = await ask.another_key()
        database.execute("DROP TABLE v3_private.commander_position")
        answers = [(await ask.send()).status_code, (await ask.forget()).status_code,
                   (await ask.page())["system"], (await ask.cancel(other_id)).status_code]
        # Applied while the site runs, and again: no restart, and no harm.
        for _ in range(2):
            database.execute(MIGRATION.read_text(encoding="utf-8"))
        return answers, (await ask.send()).json(), (await ask.page())["source"]

    assert through(database, scenario) == ([503, 503, None, 204], {"kept": True}, "plugin")


@pg
def test_the_table_takes_only_a_commander_a_system_and_a_time(database):
    import psycopg

    assert [name for name, in database.execute(
        "SELECT column_name FROM information_schema.columns WHERE table_name = 'commander_position' "
        "ORDER BY ordinal_position")] == ["owner_account_id", "journal_fid", "system_id64", "seen_at"]
    insert = "INSERT INTO v3_private.commander_position VALUES (%s, %s, %s, %s)"
    for fid, system, at in (("nobody", HERE, NOON), (MY_FID, 0, NOON), (MY_FID, None, NOON), (MY_FID, HERE, None)):
        with pytest.raises(psycopg.errors.IntegrityError), database.transaction():
            database.execute(insert, (MINE, fid, system, at))
    with pytest.raises(psycopg.errors.ForeignKeyViolation), database.transaction():
        database.execute(insert, (uuid.uuid4(), MY_FID, HERE, NOON))
