"""What a member marks on the site, on their account: routers/member_marks.py,
edfinder_api/member_marks.py and migration 057.

What must hold: only the signed-in member reads or changes their own, from the
site's own pages; of two devices the one that marked a thing last is right,
also when what it did comes in late; what a browser held before the account did
is added and never writes over anything; old marks go; it all goes with the
account; and without the table the site says "not yet".

The database tests go through the address itself against real PostgreSQL 18
with every migration applied, and need RATINGS_V4_VALIDATION_DATABASE_URL. CI
sets EDF_DB_TESTS_REQUIRED=1 so they cannot be skipped there. The planets are
real ones near Eta Carinae; the members are made up.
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

os.environ.setdefault("CORS_ORIGINS", "https://member-marks-test.invalid")

from edfinder_api import member_marks as marks  # noqa: E402
from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter, settings  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.exobiology import rules  # noqa: E402
from edfinder_api.routers import member_marks as route  # noqa: E402
from tests.helpers import exobiology_systems as real  # noqa: E402
from tests.test_journal_upload import the_apis_own_pool  # noqa: E402

MIGRATION = Path(__file__).resolve().parents[1] / "sql/v3/migrations/057_v3_member_mark.sql"
ADDRESS = "/api/v1/marks"
THE_SITE = settings.cors_origins.split(",")[0].strip().rstrip("/")
MINE, THEIRS = uuid.uuid4(), uuid.uuid4()
ONE, TWO, THREE = (str(one.body_pk) for one in real.found_near(
    rules.CHOICES[rules.STRATUM].species, radius_ly=50).planets[:3])
BUILD, STEP = "3960000001", "7c9e6679-7425-40de-944b-e07fc1f90ae7"
HAUL = ("build", "planned", "finished")
DAY = 24 * 60
# A claim: the system's number, and the second it was claimed in.
CLAIM = "10477373803.1766232000"


def who_is_asking_from_a_header(monkeypatch) -> None:
    async def who(request):
        account = {"mine": MINE, "theirs": THEIRS}.get(request.headers.get("X-Test-Account", ""))
        return account and AuthenticatedUser(
            account_id=account, commander_name=None, is_owner=False,
            recent_auth_at=datetime.now(timezone.utc), session_id=uuid.uuid4())
    monkeypatch.setattr(route, "get_request_user", who)


def said(kind: str, thing: str, mark: str | None, minutes_ago: int = 0) -> dict:
    return {"kind": kind, "thing": thing, "mark": mark, "minutes_ago": minutes_ago}


class Device:
    """One of the two members, at a page of the site."""

    def __init__(self, client, who: str = "mine", origin: str | None = THE_SITE):
        self.client = client
        self.headers = {"X-Test-Account": who, **({"Origin": origin} if origin else {})}

    async def look(self, *kinds: str):
        return await self.client.get(ADDRESS, params={"kinds": kinds or ("planet",)}, headers=self.headers)

    async def marks(self, *kinds: str) -> dict:
        return (await self.look(*kinds)).json()["marks"]

    async def mark(self, *changes: dict, kinds=("planet",), **more):
        return await self.client.post(ADDRESS, params={"kinds": kinds}, json={"changes": list(changes), **more},
                                      headers=self.headers)


def an_app(pool) -> FastAPI:
    app = FastAPI()
    app.state.limiter = limiter
    app.include_router(route.router)
    app.dependency_overrides[get_pool] = lambda: pool
    return app


# -- without a database ---------------------------------------------------------------


class NoDatabase:
    def acquire(self):
        raise AssertionError("the database was asked")


def without_a_database(monkeypatch, scenario):
    limiter.reset()
    who_is_asking_from_a_header(monkeypatch)

    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=an_app(NoDatabase())),
                                     base_url="http://marks.test") as client:
            return await scenario(client)
    return asyncio.run(run())


def test_signed_out_nothing_is_read_or_written(monkeypatch):
    async def scenario(client):
        visitor = Device(client, "nobody")
        return [(await visitor.look()).status_code, (await visitor.mark(said("planet", ONE, "done"))).status_code]
    assert without_a_database(monkeypatch, scenario) == [401, 401]


@pytest.mark.parametrize("origin", [None, "https://somewhere-else.example"])
def test_another_site_cannot_mark_anything(monkeypatch, origin):
    async def scenario(client):
        return (await Device(client, origin=origin).mark(said("planet", ONE, "done"))).status_code
    assert without_a_database(monkeypatch, scenario) == 403


@pytest.mark.parametrize("change", [
    said("planet", ONE, "on"), said("build", BUILD, "done"), said("planned", STEP, "off"), said("finished", BUILD, "on"),
    said("star", "1", "done"), said("system", "Sol", "done"), said("system", "1", "on"), said("system", str(2 ** 63), "done"),
    said("planet", ONE, "gone"), said("planet", "D 4", "done"), said("build", STEP, "on"),
    said("planet", str(2 ** 63), "done"), said("planned", "", "on"), said("planned", "x" * 101, "on"),
    said("planned", "a step", "on"), said("planet", ONE, "done", -1),
    said("faction", "Mother Gaia", "done"), said("planet", ONE, "follow"), said("faction", " Mother Gaia", "follow"),
    said("faction", "Mother\nGaia", "follow"), said("faction", "x" * 101, "follow"), said("faction", "", "follow"),
    said("news", "trip.1", "seen"), said("news", f"trip.{uuid.UUID(int=7)}", "done"),
    said("claim", f"gone.{CLAIM}", "2027-01-17"), said("claim", f"due.{CLAIM}", "gone"), said("claim", f"due.{CLAIM}", "2027-02-30"),
    said("claim", f"due.{CLAIM}", "17 January"), said("claim", CLAIM, "gone"), said("claim", "gone.10477373803", "gone"),
    said("claim", f"gone.{2 ** 63}.1766232000", "gone"), said("planet", ONE, "2027-01-17"),
    {**said("planet", ONE, "done"), "owner_account_id": str(THEIRS)}], ids=lambda one: repr(one)[:60])
def test_only_what_can_be_said_of_such_a_thing_is_taken(monkeypatch, change):
    async def scenario(client):
        return (await Device(client).mark(change)).status_code
    assert without_a_database(monkeypatch, scenario) == 422


def test_as_many_at_once_as_there_may_be_and_no_more(monkeypatch):
    async def scenario(client):
        many = [said("planet", str(one + 1), "done") for one in range(route.CHANGES_MAX + 1)]
        return [(await Device(client).mark(*some)).status_code for some in ([], many)]
    assert without_a_database(monkeypatch, scenario) == [422, 422]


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
    # What it says of when marks go is what the code does.
    assert "more than a year old" in text and marks.MAX_AGE.days == 365
    assert f"{marks.MAX_OF_A_KIND:,} of one kind" in " ".join(text.split())


# -- with one -------------------------------------------------------------------------

pg = pytest.mark.db


@pytest.fixture(scope="module")
def marks_database():
    from tests import test_v3_derived_product_publication as publication
    from tests.helpers import finder_seed
    from tests.ratings_v4_pg_fixture import canonical_database

    with canonical_database() as database:
        connection = database[0]
        for name in finder_seed.migration_names():
            connection.execute((publication.MIGRATIONS / name).read_text(encoding="utf-8"))
        for account in (MINE, THEIRS):
            connection.execute("INSERT INTO v3_identity.account (account_id) VALUES (%s)", (account,))
        yield connection


@pytest.fixture
def database(marks_database, monkeypatch):
    # Again, over a table that is there: the owner may press it twice.
    marks_database.execute(MIGRATION.read_text(encoding="utf-8"))
    marks_database.execute("DELETE FROM v3_private.member_mark")
    limiter.reset()
    who_is_asking_from_a_header(monkeypatch)
    return marks_database


def through(connection, scenario):
    async def run():
        pool = await the_apis_own_pool(connection)
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=an_app(pool)),
                                         base_url="http://marks.test") as client:
                return await scenario(Device(client), Device(client, "theirs"))
        finally:
            await pool.close()
    return asyncio.run(run())


@pg
def test_a_member_reads_and_changes_their_own_and_nobody_elses(database):
    async def scenario(me, them):
        first = await me.mark(said("planet", ONE, "done"), said("planet", TWO, "skip"))
        looks = [await them.marks()]
        # The same planet, marked by another member, is another mark.
        await them.mark(said("planet", ONE, "skip"))
        looks.append(await me.marks())
        await them.mark(said("planet", ONE, None), said("planet", TWO, None))
        return first, looks, await me.look(), await them.marks()

    first, (theirs, mine), last, gone = through(database, scenario)
    assert first.json() == {"ready": True, "marks": {"planet": {ONE: "done", TWO: "skip"}}} == last.json()
    assert first.headers["cache-control"] == last.headers["cache-control"] == "private, no-store"
    assert theirs == gone == {"planet": {}} and mine == {"planet": {ONE: "done", TWO: "skip"}}


@pg
def test_who_only_knows_planets_never_hears_of_a_system_that_is_marked(database):
    """A page from before the kind "system", and the plugin's stops, ask for
    planets: a system with the same number as one is another thing, and the
    table takes the new kind as it is."""
    async def scenario(me, them):
        new = await me.mark(said("system", ONE, "done"), said("system", TWO, "skip"), kinds=("system",))
        old = await me.mark(said("planet", THREE, "done"))
        both = await me.marks("planet", "system")
        await me.mark(said("planet", ONE, None))
        return new.json(), old.json(), both, await me.marks("system"), await them.marks("system")

    new, old, both, after, theirs = through(database, scenario)
    systems = {"system": {ONE: "done", TWO: "skip"}}
    assert new == {"ready": True, "marks": systems} and after == systems and theirs == {"system": {}}
    assert old == {"ready": True, "marks": {"planet": {THREE: "done"}}} and both == {**systems, "planet": {THREE: "done"}}

    async def in_the_window(connection):
        return (await marks.planets(connection, MINE),
                await marks.planets_lately(connection, MINE, timedelta(days=1), 10))

    async def run():
        pool = await the_apis_own_pool(database)
        try:
            async with pool.acquire() as connection:
                return await in_the_window(connection)
        finally:
            await pool.close()
    assert asyncio.run(run()) == ({int(THREE)}, [int(THREE)])


@pg
def test_a_page_gets_the_kinds_it_asks_for(database):
    async def scenario(me, them):
        changed = await me.mark(said("build", BUILD, "off"), said("planned", STEP, "on"),
                                said("finished", BUILD, "put_back"), said("planet", ONE, "done"), kinds=HAUL)
        return changed.json()["marks"], await me.marks("planet"), await me.marks(*HAUL)

    changed, planets, haul = through(database, scenario)
    assert changed == haul == {"build": {BUILD: "off"}, "planned": {STEP: "on"}, "finished": {BUILD: "put_back"}}
    assert planets == {"planet": {ONE: "done"}}


@pg
def test_what_was_said_of_a_claim_goes_with_that_claim_and_the_first_browser_to_bring_its_own_is_right(database):
    gone, due, later = f"gone.{CLAIM}", f"due.{CLAIM}", "due.10477373803.1766900000"

    async def scenario(me, them):
        # Two browsers that each kept their own bring it over, one after the other.
        await me.mark(said("claim", due, "2027-01-14"), from_before=True)
        await me.mark(said("claim", due, "2027-01-15"), said("claim", gone, "gone"), from_before=True)
        brought = await me.marks("claim")
        # What is said after that counts, whichever browser says it.
        await me.mark(said("claim", due, "2027-01-16"), said("claim", gone, None), said("claim", later, "2027-01-20"))
        return brought, await me.marks("claim"), await them.marks("claim")

    brought, after, theirs = through(database, scenario)
    assert brought == {"claim": {due: "2027-01-14", gone: "gone"}}
    assert after == {"claim": {due: "2027-01-16", later: "2027-01-20"}} and theirs == {"claim": {}}


@pg
def test_of_two_devices_the_one_that_marked_it_last_is_right(database):
    async def scenario(me, them):
        await me.mark(said("planet", ONE, "done", 10), said("planet", TWO, "done", 10), said("planet", THREE, "done", 10))
        # Another device was away, and now sends what it did an hour ago, five
        # minutes ago, and an hour ago.
        late = await me.mark(said("planet", ONE, "skip", 60), said("planet", TWO, "skip", 5),
                             said("planet", THREE, None, 60))
        return late.json()["marks"]["planet"], (await me.mark(said("planet", THREE, None))).json()["marks"]["planet"]

    late, last = through(database, scenario)
    assert late == {ONE: "done", TWO: "skip", THREE: "done"} and last == {ONE: "done", TWO: "skip"}


@pg
def test_of_two_changes_sent_together_the_last_is_kept(database):
    async def scenario(me, them):
        return (await me.mark(said("planet", ONE, "done"), said("planet", ONE, "skip"),
                              said("planet", TWO, "done"), said("planet", TWO, None))).json()["marks"]["planet"]
    assert through(database, scenario) == {ONE: "skip"}


@pg
def test_what_a_browser_held_before_is_added_and_writes_over_nothing(database):
    async def scenario(me, them):
        await me.mark(said("planet", ONE, "skip", 30 * DAY))
        brought = (said("planet", ONE, "done"), said("planet", TWO, "done"))
        # Twice, as two tabs may.
        await me.mark(*brought, from_before=True)
        return (await me.mark(*brought, from_before=True)).json()["marks"]["planet"]
    assert through(database, scenario) == {ONE: "skip", TWO: "done"}


@pg
def test_two_devices_at_the_same_moment(database):
    async def scenario(me, them):
        both = [said("planet", ONE, "done"), said("planet", TWO, "done")]
        answers = await asyncio.gather(*(me.mark(*some) for some in (both, both[::-1], both, both[::-1])))
        return [one.status_code for one in answers], await me.marks()
    assert through(database, scenario) == ([200] * 4, {"planet": {ONE: "done", TWO: "done"}})


@pg
def test_old_marks_go_and_so_do_the_oldest_of_too_many(database, monkeypatch):
    monkeypatch.setattr(marks, "MAX_OF_A_KIND", 2)

    async def scenario(me, them):
        await them.mark(said("planet", ONE, "done", 364 * DAY))
        await me.mark(said("build", BUILD, "off", 366 * DAY), said("planet", ONE, "done", 3), kinds=HAUL)
        after_a_year = await me.marks("planet", *HAUL)
        await me.mark(said("planet", TWO, "done", 2))
        return after_a_year, (await me.mark(said("planet", THREE, "done"))).json()["marks"], await them.marks()

    after_a_year, last, theirs = through(database, scenario)
    assert after_a_year == {"planet": {ONE: "done"}, "build": {}, "planned": {}, "finished": {}}
    assert last == {"planet": {TWO: "done", THREE: "done"}} and theirs == {"planet": {ONE: "done"}}


@pg
def test_a_claim_that_is_no_longer_theirs_does_not_come_back_after_a_year(database):
    async def scenario(me, them):
        await me.mark(said("claim", f"gone.{CLAIM}", "gone", 800 * DAY), said("planet", TWO, "done", 800 * DAY))
        await me.mark(said("planet", ONE, "done"))
        return await me.marks("claim", "planet")
    assert through(database, scenario) == {"claim": {f"gone.{CLAIM}": "gone"}, "planet": {ONE: "done"}}


@pg
def test_a_faction_followed_stays_for_good_and_two_at_most(database):
    names = ("The Fatherhood", "Sol Workers' Party", "78 o Virginis Ltd.")

    async def scenario(me, them):
        await me.mark(said("faction", names[0], "follow", 800 * DAY), kinds=("faction",))
        await me.mark(said("faction", names[1], "follow", 2), kinds=("faction",))
        # Another mark, years later, clears the old ones of other kinds only.
        await me.mark(said("planet", ONE, "done"))
        two = await me.marks("faction")
        await me.mark(said("faction", names[2], "follow"), kinds=("faction",))
        three = await me.marks("faction")
        await me.mark(said("faction", names[1], None), kinds=("faction",))
        return two, three, await me.marks("faction"), await them.marks("faction")
    two, three, one, theirs = through(database, scenario)
    assert two == {"faction": {names[0]: "follow", names[1]: "follow"}}
    assert three == {"faction": {names[1]: "follow", names[2]: "follow"}}
    assert one == {"faction": {names[2]: "follow"}} and theirs == {"faction": {}}


@pg
def test_the_window_is_told_of_the_planets_alone(database):
    async def scenario(me, them):
        await me.mark(said("planet", ONE, "done"), said("planet", TWO, "skip"), said("build", BUILD, "off"))
        async with me.client._transport.app.dependency_overrides[get_pool]().acquire() as conn:
            return await marks.planets(conn, MINE), await marks.planets(conn, THEIRS)
    assert through(database, scenario) == (frozenset({int(ONE), int(TWO)}), frozenset())


@pg
def test_a_mark_of_a_later_build_is_not_an_error(database):
    database.execute("INSERT INTO v3_private.member_mark VALUES (%s, 'planet', %s, 'later', now()), (%s, 'claim', %s, 'later', now())",
                     (MINE, ONE, MINE, f"due.{CLAIM}"))

    async def scenario(me, them):
        return (await me.look("planet", "claim")).json()
    assert through(database, scenario) == {"ready": True, "marks": {"planet": {}, "claim": {}}}


@pg
def test_it_goes_with_the_account(database):
    leaver = uuid.uuid4()
    database.execute("INSERT INTO v3_identity.account (account_id) VALUES (%s)", (leaver,))
    database.execute("INSERT INTO v3_private.member_mark VALUES (%s, 'planet', %s, 'done', now())", (leaver, ONE))
    database.execute("DELETE FROM v3_identity.account WHERE account_id = %s", (leaver,))
    assert database.execute("SELECT count(*) FROM v3_private.member_mark").fetchone() == (0,)


@pg
def test_before_the_migration_the_pages_are_told_and_nothing_fails(database):
    database.execute("ALTER TABLE v3_private.member_mark RENAME TO member_mark_away")
    try:
        async def scenario(me, them):
            async with me.client._transport.app.dependency_overrides[get_pool]().acquire() as conn:
                planets = await marks.planets(conn, MINE)
            return [one.json() for one in (await me.look(), await me.mark(said("planet", ONE, "done")))], planets
        assert through(database, scenario) == ([{"ready": False, "marks": {}}] * 2, frozenset())
    finally:
        database.execute("ALTER TABLE v3_private.member_mark_away RENAME TO member_mark")
