"""A member's own notes and bookmarks on systems: routers/system_notes.py,
edfinder_api/system_notes.py and migration 045.

What must hold: only the signed-in member reads or changes their own, from the
site's own pages; a note is kept exactly as text, up to its length; a note
changed somewhere else in the meantime is never written over, and the member
is told what is there now; a bookmark and a note live apart; the systems a
browser had saved can be brought over without changing anything kept; it all
goes with the account; and without the table the site says "not yet".

The database tests go through the addresses themselves against real PostgreSQL
18 with every migration applied, and need RATINGS_V4_VALIDATION_DATABASE_URL.
CI sets EDF_DB_TESTS_REQUIRED=1 so they cannot be skipped there. The systems
are of the twelve real Spansh records; the members and their words are made up.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import os
from pathlib import Path
import re
import uuid

from fastapi import FastAPI
import httpx
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://system-notes-test.invalid")

from edfinder_api import system_notes as notes  # noqa: E402
from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter, settings  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.routers import system_notes as route  # noqa: E402
from tests.test_journal_upload import the_apis_own_pool  # noqa: E402

MIGRATION = Path(__file__).resolve().parents[1] / "sql/v3/migrations/045_v3_system_note.sql"
ADDRESS = "/api/v1/notes"
THE_SITE = settings.cors_origins.split(",")[0].strip().rstrip("/")
MINE, THEIRS = uuid.uuid4(), uuid.uuid4()
# Two real systems of the twelve Spansh records, and a number no table has.
HERE, THERE, NOWHERE = 7780836610810, 10477373803, 42


def who_is_asking_from_a_header(monkeypatch) -> None:
    async def who(request):
        account = {"mine": MINE, "theirs": THEIRS}.get(request.headers.get("X-Test-Account", ""))
        return account and AuthenticatedUser(
            account_id=account, commander_name=None, is_owner=False,
            recent_auth_at=datetime.now(timezone.utc), session_id=uuid.uuid4())
    monkeypatch.setattr(route, "get_request_user", who)


class Member:
    """One of the two members, at a page of the site."""

    def __init__(self, client, who: str = "mine", origin: str | None = THE_SITE):
        self.client = client
        self.headers = {"X-Test-Account": who, **({"Origin": origin} if origin else {})}

    async def all(self):
        return await self.client.get(ADDRESS, headers=self.headers)

    async def list(self) -> list[dict]:
        return (await self.all()).json()["notes"]

    async def write(self, note: str, was: str = "", system: int = HERE):
        return await self.client.put(f"{ADDRESS}/{system}/note", json={"note": note, "was": was}, headers=self.headers)

    async def star(self, on: bool = True, system: int = HERE):
        return await self.client.put(f"{ADDRESS}/{system}/bookmark", json={"bookmarked": on}, headers=self.headers)

    async def bring(self, *systems: int):
        return await self.client.post(
            f"{ADDRESS}/bookmarks", json={"systems": [str(one) for one in systems]}, headers=self.headers)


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

    async def fetchrow(self, *_):
        raise AssertionError("the database was asked")


def without_a_database(scenario):
    limiter.reset()

    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=an_app(NoDatabase())),
                                     base_url="http://notes.test") as client:
            return await scenario(client)
    return asyncio.run(run())


def test_signed_out_nothing_is_read_or_written(monkeypatch):
    who_is_asking_from_a_header(monkeypatch)

    async def scenario(client):
        visitor = Member(client, "nobody")
        return [(await one).status_code for one in (
            visitor.all(), visitor.write("Mine"), visitor.star(), visitor.bring(HERE))]

    assert without_a_database(scenario) == [401] * 4


@pytest.mark.parametrize("origin", [None, "https://somewhere-else.example"])
def test_another_site_cannot_write_them(monkeypatch, origin):
    who_is_asking_from_a_header(monkeypatch)

    async def scenario(client):
        elsewhere = Member(client, origin=origin)
        return [(await one).status_code for one in (elsewhere.write("Mine"), elsewhere.star(), elsewhere.bring(HERE))]

    assert without_a_database(scenario) == [403] * 3


@pytest.mark.parametrize("sent", [
    {"note": "x" * (notes.MAX_NOTE + 1), "was": ""}, {"note": "", "was": "x" * (notes.MAX_NOTE + 1)},
    {"note": "a\x00b", "was": ""}, {"note": None, "was": ""}, {"note": 1, "was": ""},
    # Without the text it was changed from, nobody could say what it writes over.
    {"note": "Mine"}, {"note": "Mine", "was": "", "owner_account_id": str(THEIRS)}], ids=lambda one: repr(one)[:40])
def test_only_a_text_of_the_right_length_is_taken(monkeypatch, sent):
    who_is_asking_from_a_header(monkeypatch)

    async def scenario(client):
        return await client.put(f"{ADDRESS}/{HERE}/note", json=sent, headers=Member(client).headers)
    assert without_a_database(scenario).status_code == 422


def test_half_an_emoji_does_not_stop_the_rest_being_kept():
    # A text cut off in the middle of one, as a browser can send it.
    note = route.SystemNoteSave(note="Good \ud83d", was="caf\u00e9 \U0001f680")
    assert note.note.startswith("Good \ufffd") and note.was == "caf\u00e9 \U0001f680"
    note.model_dump_json().encode()


@pytest.mark.parametrize("systems", [[], ["0"], ["-1"], ["x"], [HERE], [str(2 ** 63)],
                                     ["1"] * (notes.MAX_SYSTEMS + 1)], ids=lambda one: repr(one)[:20])
def test_only_systems_numbers_are_brought_over(monkeypatch, systems):
    who_is_asking_from_a_header(monkeypatch)

    async def scenario(client):
        return await client.post(f"{ADDRESS}/bookmarks", json={"systems": systems}, headers=Member(client).headers)
    assert without_a_database(scenario).status_code == 422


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
    assert f"char_length(note) <= {notes.MAX_NOTE}" in code


# -- with one -------------------------------------------------------------------------

pg = pytest.mark.db


@pytest.fixture(scope="module")
def notes_database():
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
def database(notes_database, monkeypatch):
    # Again, over a table that is there: the owner may press it twice.
    notes_database.execute(MIGRATION.read_text(encoding="utf-8"))
    notes_database.execute("DELETE FROM v3_private.system_note")
    limiter.reset()
    who_is_asking_from_a_header(monkeypatch)
    return notes_database


def through(connection, scenario):
    async def run():
        pool = await the_apis_own_pool(connection)
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=an_app(pool)),
                                         base_url="http://notes.test") as client:
                return await scenario(Member(client), Member(client, "theirs"))
        finally:
            await pool.close()
    return asyncio.run(run())


def rows(connection) -> list[tuple]:
    return connection.execute("SELECT owner_account_id, system_id64, bookmarked, note "
                              "FROM v3_private.system_note ORDER BY system_id64").fetchall()


@pg
def test_a_member_reads_their_own_and_nobody_elses(database):
    name, x = database.execute(
        "SELECT name, x_ly FROM {}.systems WHERE id64 = %s".format(the_galaxy(database)), (HERE,)).fetchone()

    async def scenario(me, them):
        saved = await me.write("Two landable moons.")
        await me.star(system=THERE)
        # Their own note on the same system is another row.
        theirs = [await them.list(), (await them.write("Taken?")).json()["saved"], await them.list()]
        await them.star(False)
        return saved, await me.all(), theirs

    saved, mine, (before, wrote, after) = through(database, scenario)
    assert saved.headers["cache-control"] == mine.headers["cache-control"] == "private, no-store"
    assert mine.json()["ready"] is True
    assert [(one["system_id64"], one["bookmarked"], one["note"]) for one in mine.json()["notes"]] == [
        (str(THERE), True, ""), (str(HERE), False, "Two landable moons.")]
    assert mine.json()["notes"][1]["system_name"] == name and mine.json()["notes"][1]["place"]["x"] == x
    assert saved.json() == {"saved": True, "now": mine.json()["notes"][1]}
    assert before == [] and wrote is True and [one["note"] for one in after] == ["Taken?"]


@pg
def test_a_system_the_galaxy_does_not_have_is_still_kept(database):
    async def scenario(me, them):
        await me.write("Not on the site yet", system=NOWHERE)
        return await me.list()

    (one,) = through(database, scenario)
    assert (one["system_id64"], one["system_name"], one["place"]) == ("42", None, None)


@pg
@pytest.mark.parametrize("text", [
    "<img src=x onerror=alert(1)> & \"quotes\" ' ; DROP TABLE v3_private.system_note; --",
    'Moons:\n  "id64": 9007199254740993,\n\t\u2728 caf\u00e9 \U0001f680', "x" * notes.MAX_NOTE,
    "\U0001f680" * notes.MAX_NOTE], ids=["markup", "lines", "longest", "longest of wide characters"])
def test_a_note_is_kept_exactly_as_it_was_written(database, text):
    async def scenario(me, them):
        await me.write(text)
        return (await me.list())[0]["note"]
    assert through(database, scenario) == text


@pg
def test_a_note_changed_somewhere_else_is_not_written_over(database):
    async def scenario(me, them):
        first = (await me.write("One")).json()
        # The other tab still shows an empty box, and then the old text.
        late = [(await me.write("Two", was="")).json(), (await me.write("Three", was="Zero")).json()]
        # Emptying it is a change like any other.
        late.append((await me.write("", was="Zero")).json())
        return first, late, (await me.write("One and two", was="One")).json(), await me.list()

    first, late, last, now = through(database, scenario)
    assert [one["saved"] for one in late] == [False] * 3
    assert all(one["now"] == first["now"] for one in late), "it is told what is there now"
    assert last["saved"] is True and [one["note"] for one in now] == ["One and two"]


@pg
def test_a_note_removed_somewhere_else_is_not_put_back_unasked(database):
    async def scenario(me, them):
        await me.write("One")
        await me.write("", was="One")
        return (await me.write("One more", was="One")).json(), (await me.write("One more", was="")).json()["saved"]

    assert through(database, scenario) == ({"saved": False, "now": None}, True)


@pg
def test_the_same_text_sent_twice_is_saved_and_changes_nothing(database):
    async def scenario(me, them):
        first = (await me.write("One")).json()
        # The answer to the first was lost on the way.
        return first, (await me.write("One")).json()

    first, again = through(database, scenario)
    assert again == first and again["saved"] is True


@pg
def test_of_two_saves_at_the_same_moment_one_is_told(database):
    async def scenario(me, them):
        answers = await asyncio.gather(me.write("From the PC"), me.write("From the phone"))
        return [one.json() for one in answers], await me.list()

    answers, (kept,) = through(database, scenario)
    assert sorted(one["saved"] for one in answers) == [False, True]
    assert all(one["now"]["note"] == kept["note"] for one in answers)


@pg
def test_a_bookmark_and_a_note_live_apart(database):
    async def scenario(me, them):
        steps = [await me.star(), await me.write("Good moons"), await me.star(False), await me.star(),
                 # Bookmarked in one tab while the note is open in another.
                 await me.write("Good moons, three", was="Good moons"), await me.write("  \n ", was="Good moons, three"),
                 await me.star(False), await me.star(False)]
        return [one.json()["now"] and (one.json()["now"]["bookmarked"], one.json()["now"]["note"]) for one in steps]

    assert through(database, scenario) == [
        (True, ""), (True, "Good moons"), (False, "Good moons"), (True, "Good moons"), (True, "Good moons, three"),
        (True, ""), None, None]
    assert rows(database) == [], "neither a bookmark nor a note: no row"


@pg
def test_a_browsers_saved_systems_are_brought_over_and_nothing_kept_is_changed(database):
    async def scenario(me, them):
        await me.write("Mine already", system=THERE)
        brought = (await me.bring(HERE, THERE, NOWHERE, HERE)).json()
        again = (await me.bring(HERE, THERE, NOWHERE)).json()
        return brought, again, await me.list(), await them.list()

    brought, again, mine, theirs = through(database, scenario)
    assert brought == again == {"bookmarked": 3, "left_out": []} and theirs == []
    # In the order they were given, and the note is as it was.
    assert [(one["system_id64"], one["bookmarked"], one["note"]) for one in mine] == [
        (str(HERE), True, ""), (str(THERE), True, "Mine already"), (str(NOWHERE), True, "")]


@pg
def test_there_is_a_most_and_it_says_so(database, monkeypatch):
    monkeypatch.setattr(notes, "MAX_SYSTEMS", 2)

    async def scenario(me, them):
        brought = (await me.bring(HERE, THERE, NOWHERE)).json()
        full = [await me.star(system=NOWHERE), await me.write("One more", system=NOWHERE)]
        # What is there already can still be written about, and taken off.
        room = [await me.write("Still works"), await me.star(False, system=THERE), await me.star(system=NOWHERE)]
        return brought, [one.status_code for one in full], [one.status_code for one in room]

    assert through(database, scenario) == ({"bookmarked": 2, "left_out": [str(NOWHERE)]}, [409, 409], [200] * 3)


@pg
def test_they_go_with_the_account_and_nobody_elses_do(database):
    account = uuid.uuid4()
    database.execute("INSERT INTO v3_identity.account (account_id) VALUES (%s)", (account,))
    for owner in (account, THEIRS):
        database.execute("INSERT INTO v3_private.system_note VALUES (%s, %s, true, 'Words', now())", (owner, HERE))
    database.execute("DELETE FROM v3_identity.account WHERE account_id = %s", (account,))
    assert rows(database) == [(THEIRS, HERE, True, "Words")]


@pg
def test_without_the_table_the_site_says_not_yet_and_takes_it_up_without_a_restart(database):
    async def scenario(me, them):
        database.execute("DROP TABLE v3_private.system_note")
        before = (await me.all()).json(), [
            (one.status_code, one.json()["detail"]) for one in (await me.write("Mine"), await me.star(), await me.bring(HERE))]
        database.execute(MIGRATION.read_text(encoding="utf-8"))
        return before, (await me.star()).status_code, (await me.all()).json()["ready"]

    before, starred, ready = through(database, scenario)
    assert before == ({"ready": False, "notes": []}, [(503, route.NOT_READY)] * 3)
    assert starred == 200 and ready is True


def the_galaxy(connection) -> str:
    return connection.execute(
        "SELECT relation_schema FROM v3_meta.current_canonical_generation JOIN v3_meta.canonical_generation "
        "USING (generation_id)").fetchone()[0]
