"""What each of a member's PCs sends, for "Your PCs": edfinder_api/haul/heard.py,
the addresses the plugin sends to, the list of keys (routers/plugin_keys.py) and
migration 063.

What must hold: for each key and commander one row, with the plugin's version and
the game's own times of the newest line and the newest exploration; a PC is said to
send no exploration only once its commander has been seen in another system and
nothing of that jump has come, and no longer once some has; ferrying inside one
system says nothing; what was missing stays missing while they play on elsewhere; the past says nothing of today's box; a row is written about
once a minute at most, and never at the cost of what was sent; a member sees only
their own; a row goes with its key; and without the table all is as it was.

The database tests go through the addresses themselves against real PostgreSQL 18
with every migration applied, and need RATINGS_V4_VALIDATION_DATABASE_URL. CI sets
EDF_DB_TESTS_REQUIRED=1 so they cannot be skipped there. The stations are real ones
of Sol and Achenar; the commanders are made up.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import hashlib
import os
from pathlib import Path
import re
import uuid

from fastapi import FastAPI
import httpx
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://your-pcs-test.invalid")

from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter, settings  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.haul import heard, keys  # noqa: E402
from edfinder_api.haul.heard import Berth, Heard  # noqa: E402
from edfinder_api.journal import store  # noqa: E402
from edfinder_api.journal.commanders import ISSUER, associate_verified_commander, verified_commanders  # noqa: E402
from edfinder_api.journal.event_contract import JOURNAL_READER  # noqa: E402
from edfinder_api.routers import my_route, plugin_events, plugin_journal, plugin_keys, plugin_position  # noqa: E402
from edfinder_api.routers.plugin_download import plugin_zip  # noqa: E402
from tests.test_edmc_plugin import plugin  # noqa: E402
from tests.test_journal_upload import the_apis_own_pool  # noqa: E402
from tests.test_plugin_journal import asked  # noqa: E402

MIGRATION = Path(__file__).resolve().parents[1] / "sql/v3/migrations/063_v3_plugin_heard.sql"
KEYS = "/api/v1/plugin/keys"
THE_SITE = settings.cors_origins.split(",")[0].strip().rstrip("/")
MINE, THEIRS = uuid.uuid4(), uuid.uuid4()
ONE_FID, TWO_FID, THEIR_FID = "F1000061", "F1000062", "F1000063"
SOL, ACHENAR = 10477373803, 164098653
NOW = datetime.now(timezone.utc).replace(microsecond=0)
NEWEST = plugin_zip()[0]


def ago(minutes: float) -> datetime:
    return NOW - timedelta(minutes=minutes)


def line(kind: str, at: datetime, **more) -> dict:
    return {"timestamp": at.strftime("%Y-%m-%dT%H:%M:%SZ"), "event": kind, **more}


def docked(system: int, at: datetime) -> dict:
    name, market = ("Abraham Lincoln", 128016640) if system == SOL else ("Dawes Hub", 128129272)
    return line("Docked", at, StationName=name, StationType="Orbis", MarketID=market, SystemAddress=system)


# -- whether they have jumped --------------------------------------------------------------


def test_a_docking_in_another_system_says_since_when_a_jump_is_missing():
    there, since = heard.flown(None, [docked(SOL, ago(20))], NOW)
    assert (there, since) == (Berth(SOL, ago(20)), None)
    there, since = heard.flown(there, [docked(ACHENAR, ago(5))], NOW)
    assert (there, since) == (Berth(ACHENAR, ago(5)), ago(20))
    # Of two at once, from the first on.
    assert heard.flown(None, [docked(SOL, ago(30)), docked(ACHENAR, ago(20)), docked(SOL, ago(9))], NOW)[1] == ago(30)


@pytest.mark.parametrize("between", [
    [docked(SOL, ago(10))],
    [line("LoadGame", ago(8)), docked(ACHENAR, ago(5))],
    [line("Location", ago(8), Docked=False), docked(ACHENAR, ago(5))],
    [docked(ACHENAR, ago(8)) | {"event": "Location", "Docked": True}],
    [line("MarketBuy", ago(8)), line("CargoTransfer", ago(7), Transfers=[])],
    # What cannot be read is no reason to say anything.
    [docked(ACHENAR, ago(5)) | {"SystemAddress": "x"}], [docked(ACHENAR, ago(5)) | {"timestamp": "today"}], ["Docked", None],
], ids=["ferrying inside one system", "another session", "a session in space", "a session that starts docked", "a market",
        "no system", "no time", "no line"])
def test_nothing_else_does(between):
    assert heard.flown(Berth(SOL, ago(20)), between, NOW)[1] is None


def test_past_journals_say_nothing_of_todays_box_and_do_not_move_the_ship():
    then = NOW - timedelta(days=30)
    past = [docked(SOL, then), docked(ACHENAR, then + timedelta(minutes=9))]
    assert heard.flown(None, past, NOW)[1] is None
    # The newest go first, and the ones before them come after.
    assert heard.flown(Berth(SOL, ago(3)), past, NOW) == (Berth(SOL, ago(3)), None)


# -- what is kept ------------------------------------------------------------------------------


def test_a_row_is_written_for_news_and_not_for_every_batch():
    kept = Heard(ago(10), "0.13.0", ago(10))
    assert heard.after(None, kept) == kept
    for little in (Heard(ago(10), "0.13.0"), Heard(ago(9.5), "0.13.0"), Heard(ago(9.5), None, ago(9.5)), Heard(ago(5000), None)):
        assert heard.after(kept, little) is None
    assert heard.after(kept, Heard(ago(9), None)) == Heard(ago(9), "0.13.0", ago(10))
    assert heard.after(kept, Heard(ago(10), "0.13.1")) == Heard(ago(10), "0.13.1", ago(10))
    assert heard.after(Heard(ago(10), "0.13.0"), Heard(ago(10), "0.13.0", ago(10))) == kept
    # The first exploration of a PC, in lines from long ago.
    assert heard.after(Heard(ago(10)), Heard(ago(9000), None, ago(9000))) == Heard(ago(10), None, ago(9000))


def test_a_missing_jump_is_kept_from_its_first_and_cleared_by_what_comes():
    first = heard.after(Heard(ago(40), "0.13.0", ago(40)), Heard(ago(20), unexplored_since=ago(30)))
    assert first == Heard(ago(20), "0.13.0", ago(40), ago(30))
    assert heard.after(first, Heard(ago(10), unexplored_since=ago(20))) == Heard(ago(10), "0.13.0", ago(40), ago(30))
    # Exploration of before it changes nothing of that; one since then does.
    assert heard.after(first, Heard(ago(35), explored_at=ago(35))).unexplored_since == ago(30)
    assert heard.after(first, Heard(ago(25), explored_at=ago(25))).unexplored_since is None
    # Once the box is ticked what was flown before comes, and all of it may be older.
    assert heard.after(first, Heard(ago(35), explored_at=ago(35)), ticked=True).unexplored_since is None
    assert heard.after(first, Heard(ago(15)), ticked=True).unexplored_since == ago(30)
    # It had come already, or up to a minute before, which is not written each time.
    for explored in (ago(28), ago(30), ago(30.5)):
        assert heard.after(Heard(ago(40), None, explored), Heard(ago(20), unexplored_since=ago(30))).unexplored_since is None


def test_an_empty_box_is_kept_from_the_first_line_that_comes_then():
    """So it is known after a start of the API too, while that PC is off."""
    kept = heard.after(Heard(ago(90), "0.24.0", ago(90)), Heard(ago(60), "0.24.0"), ticked=False)
    assert kept == Heard(ago(60), "0.24.0", ago(90), ago(60))
    assert heard.after(kept, Heard(ago(20)), ticked=False) == Heard(ago(20), "0.24.0", ago(90), ago(60))
    assert heard.after(None, Heard(ago(60)), ticked=False) == Heard(ago(60), None, None, ago(60))
    # A jump that is known to be missing goes before it. With the box ticked it is on its way.
    jumped = Heard(ago(60), unexplored_since=ago(70))
    assert [heard.after(None, jumped, ticked).unexplored_since for ticked in (False, None, True)] == [ago(70), ago(70), None]
    for ticked in (True, None):
        assert heard.after(None, Heard(ago(60)), ticked=ticked).unexplored_since is None
    # The box was ticked until just now, and what they flew then has come.
    assert heard.after(Heard(ago(60.2), None, ago(60.2)), Heard(ago(60)), ticked=False) is None


@pytest.mark.parametrize("ticked, since, missing", [
    (False, 1, True), (False, 9000, True), (True, 1, True), (True, 9000, True),
    # It may still be on its way, and is not any more.
    (None, 9, False), (None, 11, True)])
def test_what_has_not_come_is_missing_once_it_can_be_on_its_way_no_longer(ticked, since, missing):
    assert heard.is_missing(ticked, ago(since), NOW) is missing and heard.is_missing(ticked, None, NOW) is False


def test_an_empty_box_does_not_take_a_commander_from_where_they_are(monkeypatch):
    pc = uuid.uuid4()
    line = [heard.Newest(pc, ONE_FID, ago(3), None, ago(20))]
    jumped = [heard.Newest(pc, ONE_FID, ago(3), ago(36), ago(20))]
    for box, there in ((None, None), (True, None), (False, ago(3))):
        monkeypatch.setattr(heard, "_boxes", {} if box is None else {pc: box})
        # It tells each system, so it would have said that they left. By exploration alone it would not.
        assert heard.still_there(line, ONE_FID, ago(36), True) == there
        assert heard.still_there(jumped, ONE_FID, ago(36), False) is None


def test_who_is_on_foot_for_half_an_hour_is_there_still():
    pc, laptop = uuid.uuid4(), uuid.uuid4()

    def until(*lines, plugin_told=True):
        return heard.still_there([heard.Newest(*line) for line in lines], ONE_FID, ago(36), plugin_told)

    # The plugin told the system as they jumped in, and has sent lines of them since.
    assert until((pc, ONE_FID, ago(3))) == ago(3)
    # So it is where the jump came as exploration, and that comes still.
    assert until((pc, ONE_FID, ago(3), ago(3)), plugin_told=False) == ago(3)
    assert until((pc, ONE_FID, ago(3), ago(36)), plugin_told=False) == ago(3)
    # A PC that would not say that they have left: no exploration comes from it, or
    # not of what they have done since, or a jump of it is missing.
    for explored, missing in ((None, None), (ago(500), None), (ago(36), ago(20))):
        assert until((pc, ONE_FID, ago(3), explored, missing), plugin_told=False) is None
    assert until((pc, ONE_FID, ago(3), None, ago(20))) is None
    # Which of two PCs would have said so is not known. One from before says nothing.
    assert until((pc, ONE_FID, ago(30)), (laptop, ONE_FID, ago(3))) is None
    assert until((pc, ONE_FID, ago(3)), (laptop, ONE_FID, ago(50)), (laptop, TWO_FID, ago(1))) == ago(3)
    # Nothing newer, and nothing of them at all.
    assert until((pc, ONE_FID, ago(36.5))) is until((pc, TWO_FID, ago(1))) is until() is None


def test_versions_are_compared_by_their_numbers():
    assert heard.version_of("0.13.0") == "0.13.0"
    assert [heard.version_of(odd) for odd in ("", "0.13", "0.13.0-dev", "x", "0.13.0\n")] == [None] * 5
    assert heard.is_older("0.9.0", "0.13.0") and heard.is_older("0.13.0", "0.13.1")
    assert not any(heard.is_older(*two) for two in (("0.13.0", "0.13.0"), ("0.14.0", "0.13.9"), (None, "0.13.0"), ("0.1.0", None)))


def test_the_migration_creates_one_table_and_nothing_else():
    text = MIGRATION.read_text(encoding="utf-8")
    code = "\n".join(part.split("--", 1)[0] for part in text.splitlines())
    statements = [" ".join(part.split()) for part in code.split(";") if part.strip()]
    assert [statement.split(" v3_private", 1)[0] for statement in statements] == [
        "BEGIN", "SET LOCAL lock_timeout = '5s'", "CREATE TABLE IF NOT EXISTS", "COMMENT ON TABLE", "COMMIT"]
    # The one DELETE in it is the rule that a row goes with its key.
    assert re.findall(r"\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|COPY|SELECT)\b", code) == ["DELETE"]
    assert "-- Seen by:" in text and b"\r\n" not in MIGRATION.read_bytes()


# -- through the addresses, in the database ------------------------------------------------

pg = pytest.mark.db


@pytest.fixture(scope="module")
def pcs_database():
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
            for account, fid, name in ((MINE, ONE_FID, "Test Commander One"), (MINE, TWO_FID, "Test Commander Two"),
                                       (THEIRS, THEIR_FID, "Test Commander Three")):
                await associate_verified_commander(conn, account_id=account, issuer=ISSUER, fid=fid,
                                                   verified_at=datetime.now(timezone.utc), commander_name=name)
    finally:
        await pool.close()


@pytest.fixture
def database(pcs_database, monkeypatch):
    pcs_database.execute(MIGRATION.read_text(encoding="utf-8"))
    for table in ("v3_private.haul_site_reading", "v3_private.commander_position", "v3_identity.plugin_key"):
        pcs_database.execute("DELETE FROM %s" % table)
    limiter.reset()
    monkeypatch.setattr(heard, "_berths", {})
    monkeypatch.setattr(heard, "_boxes", {})

    async def who_is_asking(request):
        account = {"mine": MINE, "theirs": THEIRS}.get(request.headers.get("X-Test-Account", ""))
        return account and AuthenticatedUser(account_id=account, commander_name=None, is_owner=False,
                                             recent_auth_at=datetime.now(timezone.utc), session_id=uuid.uuid4())
    monkeypatch.setattr(plugin_keys, "get_request_user", who_is_asking)
    return pcs_database


class PCs:
    """MINE's gaming PC and laptop, and THEIRS' own, each with its key."""

    def __init__(self, client, pool):
        self.client, self.pool = client, pool
        self.keys: dict[str, tuple[uuid.UUID, str]] = {}

    async def make(self, name: str, account=MINE):
        async with self.pool.acquire() as conn, conn.transaction():
            row, secret = await keys.make_key(conn, account, name)
        self.keys[name] = (row["plugin_key_id"], secret)

    async def post(self, pc: str, address: str, body: dict) -> int:
        answer = await self.client.post(address, json=body, headers={"Authorization": "Bearer %s" % self.keys[pc][1]})
        return answer.status_code

    async def plays(self, pc: str, *events: dict, fid: str = ONE_FID, version: str = NEWEST, status: int = 200):
        assert await self.post(pc, plugin.ADDRESS, {"fid": fid, "plugin_version": version, "events": list(events)}) == status

    async def explores(self, pc: str, at: datetime, fid: str = ONE_FID, version: str = NEWEST):
        body, own = asked(), hashlib.sha256(("%s %s" % (fid, at)).encode()).hexdigest()
        event = {**body["events"][0], "event_timestamp": at.isoformat(), "source_record_hash": own}
        assert await self.post(pc, plugin.JOURNAL_ADDRESS, {
            **body, "fid": fid, "plugin_version": version, "events": [event],
            "files": [{**body["files"][0], "content_sha256": own}]}) == 200

    async def listed(self, who: str = "mine") -> dict[str, dict]:
        answer = await self.client.get(KEYS, headers={"X-Test-Account": who})
        assert answer.status_code == 200, answer.text
        return {one["label"]: one for one in answer.json()}

    async def cancel(self, pc: str) -> int:
        return (await self.client.delete("%s/%s" % (KEYS, self.keys[pc][0]),
                                         headers={"X-Test-Account": "mine", "Origin": THE_SITE})).status_code


def through(connection, scenario):
    async def run():
        pool = await the_apis_own_pool(connection)
        app = FastAPI()
        app.state.limiter = limiter
        for one in (plugin_events, plugin_journal, plugin_position, plugin_keys, my_route):
            app.include_router(one.router)
        app.dependency_overrides[get_pool] = lambda: pool
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://pcs.test") as client:
                pcs = PCs(client, pool)
                await pcs.make("gaming PC")
                await pcs.make("laptop")
                await pcs.make("their PC", THEIRS)
                return await scenario(pcs)
        finally:
            await pool.close()
    return asyncio.run(run())


def said(pc: dict) -> list[tuple]:
    return [(one["name"][len("Test Commander "):], datetime.fromisoformat(one["game_at"]),
             one["explored_at"] and datetime.fromisoformat(one["explored_at"]), one["sends_no_exploration"])
            for one in pc["commanders"]]


def rows(connection) -> int:
    return connection.execute("SELECT count(*) FROM v3_private.plugin_heard").fetchone()[0]


@pg
def test_each_pc_says_who_is_played_there_and_which_sends_no_exploration(database):
    async def scenario(pcs):
        first = await pcs.listed()
        # On the gaming PC with the box ticked, on the laptop without.
        await pcs.plays("gaming PC", docked(SOL, ago(40)))
        await pcs.explores("gaming PC", ago(33))
        await pcs.plays("gaming PC", docked(ACHENAR, ago(30)))
        await pcs.plays("laptop", docked(SOL, ago(25)), fid=TWO_FID, version="0.9.0")
        ferrying = await pcs.listed()
        await pcs.plays("laptop", docked(ACHENAR, ago(12)), fid=TWO_FID, version="0.9.0")
        await pcs.plays("laptop", line("LoadGame", ago(3)), fid=ONE_FID, version="0.9.0")
        apart = await pcs.listed()
        # The box is ticked there, and the next jump comes.
        await pcs.explores("laptop", ago(2), fid=TWO_FID, version=NEWEST)
        return first, ferrying, apart, await pcs.listed(), await pcs.listed("theirs")

    first, ferrying, apart, ticked, theirs = through(database, scenario)
    assert [(one["plugin_version"], one["newer_version"], one["commanders"]) for one in first.values()] == [(None, None, [])] * 2
    assert said(ferrying["laptop"]) == [("Two", ago(25), None, False)]
    assert said(apart["gaming PC"]) == [("One", ago(30), ago(33), False)]
    assert said(apart["laptop"]) == [("One", ago(3), None, False), ("Two", ago(12), None, True)]
    assert (apart["gaming PC"]["plugin_version"], apart["gaming PC"]["newer_version"]) == (NEWEST, None)
    assert (apart["laptop"]["plugin_version"], apart["laptop"]["newer_version"]) == ("0.9.0", NEWEST)
    assert said(ticked["laptop"]) == [("Two", ago(2), ago(2), False), ("One", ago(3), None, False)]
    assert (ticked["laptop"]["plugin_version"], ticked["laptop"]["newer_version"]) == (NEWEST, None)
    # Another member sees their own PC, of which nothing is known.
    assert list(theirs) == ["their PC"] and theirs["their PC"]["commanders"] == []


@pg
def test_a_pc_is_told_what_another_one_of_theirs_sends(database):
    async def scenario(pcs):
        async def elsewhere(pc, **more):
            answer = await pcs.client.post("/api/v1/plugin/route", json={"fid": ONE_FID, **more},
                                           headers={"Authorization": "Bearer %s" % pcs.keys[pc][1]})
            assert answer.status_code == 200, answer.text
            return answer.json()["sent_elsewhere"]
        found = [await elsewhere("laptop", elsewhere=True)]
        # Of long ago, and of this PC's own: neither says anything of another today.
        await pcs.explores("gaming PC", ago(60 * 24 * 40))
        await pcs.explores("laptop", ago(20))
        found.append(await elsewhere("laptop", elsewhere=True))
        await pcs.explores("gaming PC", ago(10), fid=TWO_FID)
        found.append(await elsewhere("laptop", elsewhere=True))
        assert await pcs.post("gaming PC", plugin.PLACE_ADDRESS, {
            "fid": ONE_FID, "system": SOL, "at": ago(5).strftime("%Y-%m-%dT%H:%M:%SZ")}) == 200
        database.execute("INSERT INTO v3_private.haul_carrier (owner_account_id, carrier_id, callsign, jump_told_at) "
                         "VALUES (%s, 3700000001, 'AAA-000', %s)", (MINE, ago(5)))
        found.append(await elsewhere("laptop", elsewhere=True))
        # Only where it is asked for, and never another member's.
        found += [await elsewhere("laptop"), await elsewhere("their PC", elsewhere=True)]
        # The place and the carrier are by account: with one PC left they are its own.
        await pcs.cancel("gaming PC")
        found.append(await elsewhere("laptop", elsewhere=True))
        return found

    try:
        assert through(database, scenario) == [
            [], [], ["exploration"], ["place", "carrier", "exploration"], None, [], []]
    finally:
        database.execute("DELETE FROM v3_private.haul_carrier")


@pg
def test_what_the_plugin_says_of_the_box_counts_before_what_is_worked_out(database):
    async def scenario(pcs):
        async def asks(pc, **says):
            assert await pcs.post(pc, "/api/v1/plugin/route", {"fid": ONE_FID, **says}) == 200
        # A visit to one system says nothing of the box, and the plugin does.
        await pcs.plays("laptop", docked(SOL, ago(5)))
        await asks("laptop", sends_exploration=False)
        empty = await pcs.listed()
        await asks("laptop", sends_exploration=True)
        ticked = await pcs.listed()
        # An older plugin has shown by its dockings that it sends none, until it is a new one that says so.
        await pcs.plays("gaming PC", docked(SOL, ago(40)), docked(ACHENAR, ago(30)))
        await asks("gaming PC")
        older = await pcs.listed()
        await asks("gaming PC", sends_exploration=True)
        newer = await pcs.listed()
        await asks("laptop", sends_exploration=False)
        await pcs.cancel("laptop")
        return [one[pc]["commanders"][0]["sends_no_exploration"] for one, pc in (
            (empty, "laptop"), (ticked, "laptop"), (older, "gaming PC"), (newer, "gaming PC"))]

    assert through(database, scenario) == [True, False, True, False]
    assert len(heard._boxes) == 1


def silent(pc: dict) -> list:
    return [one["silent_until"] and datetime.fromisoformat(one["silent_until"]) for one in pc["commanders"]]


@pg
def test_a_pc_says_up_to_when_they_played_there_unheard(database):
    async def scenario(pcs):
        async def box(pc, ticked):
            assert await pcs.post(pc, "/api/v1/plugin/route", {"fid": ONE_FID, "sends_exploration": ticked}) == 200
        found = []

        async def look():
            found.append(silent((await pcs.listed())["laptop"]))
        await box("laptop", False)
        await pcs.plays("laptop", docked(SOL, ago(50)))
        await look()
        # They go on where all is sent, and the API is started anew: it stays.
        await box("gaming PC", True)
        await pcs.explores("gaming PC", ago(30))
        heard._boxes.clear()
        await look()
        assert silent((await pcs.listed())["gaming PC"]) == [None]
        # Ticked now, and nothing has come of that evening. Then it has.
        await box("laptop", True)
        await look()
        await pcs.explores("laptop", ago(55))
        await look()
        return found

    assert through(database, scenario) == [[ago(50)], [ago(50)], [ago(50)], [None]]


@pg
def test_a_journal_that_was_uploaded_says_what_they_did_there(database):
    from tests import test_journal_upload as upload

    async def scenario(pcs):
        assert await pcs.post("laptop", "/api/v1/plugin/route", {"fid": TWO_FID, "sends_exploration": False}) == 200
        await pcs.plays("laptop", docked(SOL, ago(50)), fid=TWO_FID)
        # From the other PC, by its plugin, minutes before.
        await pcs.explores("gaming PC", ago(58), fid=TWO_FID)
        before = silent((await pcs.listed())["laptop"])
        # They play on there after it: what they do then is not in what was uploaded.
        after = ago(-20)
        async with pcs.pool.acquire() as conn:
            commander = next(one["commander_id"] for one in await verified_commanders(conn, MINE) if one["journal_fid"] == TWO_FID)
        file, events = upload.as_the_page_sends_it([line("Commander", ago(70), FID=TWO_FID, Name="Test Commander Two"),
                                                    line("Location", ago(55), StarSystem="Sol", SystemAddress=SOL, StarPos=[0, 0, 0])])
        await store.import_journal_batch(pcs.pool, account_id=MINE, commander_id=commander, commander_fid=TWO_FID,
                                         parser_version=JOURNAL_READER, files=[file], events=events)
        uploaded = silent((await pcs.listed())["laptop"])
        database.execute("UPDATE v3_private.plugin_heard SET game_at = %s", (after,))
        return before, uploaded, silent((await pcs.listed())["laptop"])

    assert through(database, scenario) == ([ago(50)], [None], [ago(-20)])


@pg
def test_a_system_counts_as_heard_and_a_refused_commander_does_not(database):
    async def scenario(pcs):
        place = {"fid": ONE_FID, "system": SOL, "at": ago(7).isoformat()}
        assert await pcs.post("laptop", plugin.PLACE_ADDRESS, place) == 200
        await pcs.plays("laptop", docked(SOL, ago(5)), fid=THEIR_FID, status=403)
        await pcs.plays("laptop", {"event": "CapiFleetCarrier", "timestamp": ago(1).isoformat(), "Callsign": "T3T-T3T", "Cargo": []})
        return await pcs.listed()

    listed = through(database, scenario)
    assert said(listed["laptop"]) == [("One", ago(7), None, False)] and listed["laptop"]["plugin_version"] is None
    assert rows(database) == 1


@pg
def test_another_name_keeps_what_is_known_of_the_pc(database):
    async def scenario(pcs):
        await pcs.plays("laptop", docked(SOL, ago(5)))
        answer = await pcs.client.patch("%s/%s" % (KEYS, pcs.keys["laptop"][0]), json={"label": "the old laptop"},
                                        headers={"X-Test-Account": "mine", "Origin": THE_SITE})
        # The plugin goes on with the same key.
        await pcs.plays("laptop", docked(SOL, ago(1)))
        return answer.json(), await pcs.listed()

    renamed, listed = through(database, scenario)
    assert renamed["label"] == "the old laptop" and said(renamed) == [("One", ago(5), None, False)]
    assert sorted(listed) == ["gaming PC", "the old laptop"] and said(listed["the old laptop"]) == [("One", ago(1), None, False)]


@pg
def test_what_is_known_of_a_pc_goes_with_its_key(database):
    async def scenario(pcs):
        for pc in ("gaming PC", "laptop"):
            await pcs.plays(pc, docked(SOL, ago(5)))
        assert await pcs.cancel("laptop") == 204
        return await pcs.listed()

    listed = through(database, scenario)
    assert [len(listed[pc]["commanders"]) for pc in ("gaming PC", "laptop")] == [1, 0] and rows(database) == 1
    database.execute("DELETE FROM v3_identity.plugin_key WHERE label = 'gaming PC'")
    assert rows(database) == 0


@pg
def test_without_the_table_what_is_sent_is_kept_and_nothing_is_said(database):
    database.execute("DROP TABLE v3_private.plugin_heard")

    async def scenario(pcs):
        await pcs.plays("laptop", docked(SOL, ago(5)))
        await pcs.explores("laptop", ago(4))
        before = await pcs.listed()
        # The table comes while the site runs.
        database.execute(MIGRATION.read_text(encoding="utf-8"))
        await pcs.plays("laptop", docked(SOL, ago(1)))
        after = await pcs.listed()
        assert await pcs.cancel("laptop") == 204
        return before, after

    before, after = through(database, scenario)
    assert before["laptop"]["commanders"] == [] and before["laptop"]["last_used_at"]
    assert said(after["laptop"]) == [("One", ago(1), None, False)]
