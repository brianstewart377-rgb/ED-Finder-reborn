"""Everything of a member's in one file: routers/my_data.py and edfinder_api/my_data.py.

What must hold: every table and column with something of a member's in it is in
the file, or is named among what is left out with its reason; no key, token or
digest is in it, and nothing of another member; a file that was cut off never
looks whole; and one download at a time is all the Pi is asked for.

IF A TEST HERE NAMES A TABLE OR A COLUMN YOU ADDED: give it a place in PARTS
(edfinder_api/my_data.py), or in LEFT_OUT or ``without`` with the reason.

The database tests have the rows of tests/helpers/member_rows.py, which has some
in every table of the members, and need RATINGS_V4_VALIDATION_DATABASE_URL.
"""
from __future__ import annotations

import asyncio
from dataclasses import replace
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import re
import time
import uuid

from fastapi import FastAPI
import httpx
import psycopg
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://my-data-test.invalid")

from edfinder_api import my_data  # noqa: E402
from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.routers import my_data as route  # noqa: E402
from tests.helpers import member_rows  # noqa: E402
from tests.helpers.member_rows import FIDS, ONE, TWO  # noqa: E402
from tests.test_galaxy_scores import galaxy, template  # noqa: E402,F401
from tests.test_journal_upload import the_apis_own_pool  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
REGISTRY = json.loads((ROOT / "sql/v3/governance/personal_data_registry.json").read_text(encoding="utf-8"))
IN_THE_FILE = {part.table: part for part in my_data.PARTS}
SECRET = re.compile(r"sha256|token|secret|sealed|public_key|code_verifier|subject_reference|issuer")


@pytest.fixture(autouse=True)
def nobody_is_downloading(monkeypatch):
    monkeypatch.setattr(my_data, "turn", my_data.Turn())
    limiter.reset()


def ask(pool, who: uuid.UUID | None, monkeypatch, *, signed_in_ago=timedelta(0)):
    async def asking(_):
        return who and AuthenticatedUser(account_id=who, commander_name=None, is_owner=False,
                                         recent_auth_at=datetime.now(timezone.utc) - signed_in_ago, session_id=uuid.uuid4())
    monkeypatch.setattr(route, "get_request_user", asking)
    app = FastAPI()
    app.state.limiter = limiter
    app.include_router(route.router)
    app.dependency_overrides[get_pool] = lambda: pool

    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://mine.test") as client:
            return await client.get("/api/v1/my-data")
    return run()


# -- without a database ---------------------------------------------------------------


def test_every_table_of_the_personal_data_registry_has_its_place():
    placed = set(IN_THE_FILE) | set(my_data.LEFT_OUT)
    forgotten = sorted({one["relation_fq"] for one in REGISTRY["entries"]} - placed)
    assert not forgotten, f"in the registry and not in the file: {forgotten}. See the top of this file."
    assert not set(IN_THE_FILE) & set(my_data.LEFT_OUT)
    assert len(IN_THE_FILE) == len(my_data.PARTS) == len({part.name for part in my_data.PARTS})
    assert all(my_data.LEFT_OUT.values()) and all(part.says for part in my_data.PARTS)


@pytest.mark.parametrize("part", my_data.PARTS, ids=lambda part: part.name)
def test_no_secret_is_asked_for_and_only_the_members_own_rows_are(part):
    asked = my_data.statement(part, "v3_gen_x", further=True)
    given = asked.split(" AS one)")[0].replace("i.subject AS journal_fid", "").replace("i.subject = t.journal_fid", "")
    assert not SECRET.search(given) and "subject" not in given
    assert f"WHERE {part.owner} = $1 AND" in asked and f"LIMIT {part.piece}" in asked
    # An account's number is given once, of the member's own.
    assert part.name == "account" or "account_id" not in given.split("FROM (SELECT")[1]


def test_what_somebody_else_wrote_about_the_member_is_not_given():
    """The note on the invite they came in with, and why an import was taken back."""
    for table, column in (("v3_identity.invite", "note"), ("v3_private.private_import", "withdrawal_reason")):
        part = IN_THE_FILE[table]
        assert column in part.without and not any(column in one for one in part.columns)


def without_an_entry(tables: set[str]) -> str:
    missing = sorted(tables - {one["relation_fq"] for one in REGISTRY["entries"]})
    return f"without an entry in sql/v3/governance/personal_data_registry.json: {missing}" if missing else ""


def test_every_table_a_migration_makes_for_members_has_one_whole_entry_in_the_registry():
    made = {name for file in (ROOT / "sql/v3/migrations").glob("*.sql") for name in re.findall(
        r"^\s*CREATE TABLE (?:IF NOT EXISTS )?(v3_(?:identity|private)\.\w+)", file.read_text(encoding="utf-8"), re.MULTILINE)}
    assert len(made) > 45 and not without_an_entry(made), without_an_entry(made)
    names = [one["relation_fq"] for one in REGISTRY["entries"]]
    assert len(names) == len(set(names)) and set(names) <= made
    for one in REGISTRY["entries"]:
        assert one["relation_fq"] == f"{one['schema']}.{one['relation']}"
        assert set(one) == set(REGISTRY["entries"][0]) and all(one.values()), one["relation_fq"]


class Rows:
    """A database of one part that has so many rows, and may break off after some pieces."""

    def __init__(self, many: int, broken_after: int = 99):
        self.many, self.left, self.asked = many, broken_after, []

    async def piece(self, _pool, part, _galaxy, account, after):
        self.asked.append(after)
        if part.name != "notes":
            return []
        if not self.left:
            raise ConnectionError("the database went away")
        self.left -= 1
        first = after[0] + 1 if after else 0
        return [{"said": json.dumps({"n": number, "note": 'a "quote"\n'}), "k0": number}
                for number in range(first, min(first + part.piece, self.many))]


async def the_file(monkeypatch, rows: Rows, piece: int = 3) -> bytes:
    monkeypatch.setattr(my_data, "_piece", rows.piece)
    parts = [replace(part, piece=piece) for part in my_data.PARTS if part.name in ("notes", "plans")]
    said = b""
    mine = my_data.turn.take(time.monotonic())
    async for some in my_data.whole_file(None, parts, None, ONE, mine):
        said += some
    return said


@pytest.mark.parametrize("many", [0, 1, 3, 7])
def test_the_pieces_make_one_whole_file(monkeypatch, many):
    said = json.loads(asyncio.run(the_file(monkeypatch, Rows(many))))
    assert [one["n"] for one in said["notes"]] == list(range(many)) and said["plans"] == []
    assert said["complete"] is True and said["how_many"] == {"plans": 0, "notes": many}
    assert set(said["what_is_in_here"]["parts"]) == {"plans", "notes"}
    assert my_data.turn.take(time.monotonic()), "the turn was not given back"


def test_what_goes_wrong_on_the_way_breaks_the_file_off(monkeypatch):
    with pytest.raises(ConnectionError):
        asyncio.run(the_file(monkeypatch, Rows(7, broken_after=1)))
    monkeypatch.setattr(my_data, "LONGEST_SECONDS", -1.0)
    with pytest.raises(my_data.TooLong):
        asyncio.run(the_file(monkeypatch, Rows(1)))


def test_one_at_a_time_and_a_browser_that_went_away_does_not_hold_it_for_ever(monkeypatch):
    now = time.monotonic()
    mine = my_data.turn.take(now)
    answer = asyncio.run(ask(None, ONE, monkeypatch))
    assert answer.status_code == 503 and answer.headers["Retry-After"] == "60"
    later = my_data.turn.take(now + my_data.LONGEST_SECONDS + 1)
    assert later
    my_data.turn.give_back(mine)
    assert my_data.turn.take(now + my_data.LONGEST_SECONDS + 2) is None, "the late one ended somebody else's turn"


def test_signed_out_there_is_no_file(monkeypatch):
    assert asyncio.run(ask(None, None, monkeypatch)).status_code == 401
    assert my_data.turn.take(time.monotonic()), "a visitor took the turn"


def test_a_browser_that_was_left_open_does_not_hand_it_out(monkeypatch):
    """No database here: whoever gets past the question meets that."""
    refused = asyncio.run(ask(None, ONE, monkeypatch, signed_in_ago=timedelta(minutes=16)))
    assert (refused.status_code, refused.json()["detail"]) == (403, "Sign in again to download what is yours")
    # It has taken nobody's turn.
    assert my_data.turn.take(time.monotonic()) is not None


# -- with one ---------------------------------------------------------------------------


@pytest.fixture
def members(galaxy):  # noqa: F811
    member_rows.fill(galaxy.conninfo)
    return galaxy


def test_every_table_and_column_of_the_database_has_its_place(members):
    with psycopg.connect(members.conninfo) as connection:
        there: dict[str, set[str]] = {}
        for table, column in connection.execute(
                "SELECT format('%s.%s', s.nspname, r.relname), a.attname FROM pg_attribute a JOIN pg_class r ON r.oid = a.attrelid "
                "JOIN pg_namespace s ON s.oid = r.relnamespace WHERE s.nspname IN ('v3_identity', 'v3_private') "
                "AND r.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped"):
            there.setdefault(table, set()).add(column)
        elsewhere = connection.execute(
            "SELECT DISTINCT conrelid::regclass::text FROM pg_constraint WHERE confrelid = 'v3_identity.account'::regclass "
            "AND conrelid::regclass::text !~ '^v3_(identity|private)[.]'").fetchall()
    assert not elsewhere, f"a table with members in it, outside the two parts of the database this looks at: {elsewhere}"
    assert not without_an_entry(set(there)), without_an_entry(set(there))
    assert set(there) == set(IN_THE_FILE) | set(my_data.LEFT_OUT), "a table without a place. See the top of this file."
    wrong = {}
    for table, part in IN_THE_FILE.items():
        given = set(re.findall(r"\bt\.(\w+)", " ".join([*part.columns, part.owner])))
        placed = given | set(part.without)
        if placed != there[table] or given & set(part.without):
            wrong[table] = {"without a place": there[table] - placed, "not there": placed - there[table],
                            "in both": given & set(part.without)}
    assert not wrong, f"{wrong}. See the top of this file."


def the_files(members, monkeypatch) -> dict[uuid.UUID, str]:
    async def run():
        pool = await the_apis_own_pool(members.connection)
        try:
            files = {}
            for who in (ONE, TWO):
                answer = await ask(pool, who, monkeypatch)
                assert answer.status_code == 200 and re.search(
                    r'filename="ed-finder-\d{4}-\d\d-\d\d\.json"', answer.headers["Content-Disposition"])
                files[who] = answer.text
            return files
        finally:
            await pool.close()
    return asyncio.run(run())


def test_each_member_gets_all_of_theirs_and_nothing_of_anothers(members, monkeypatch):
    files = the_files(members, monkeypatch)
    found = {who: json.loads(text) for who, text in files.items()}
    with psycopg.connect(members.conninfo) as connection:
        secrets = [one for table, column in (("v3_identity.session", "session_token_sha256"), ("v3_identity.plugin_key", "key_sha256"),
                                             ("v3_identity.invite", "secret_sha256"), ("v3_private.haul_frontier_link", "sealed_key"),
                                             ("v3_private.member_phone", "phone_key"), ("v3_private.member_phone", "phone_secret"))
                   for (one,) in connection.execute(f"SELECT encode({column}, 'hex') FROM {table}")]
        secrets += [one for (one,) in connection.execute("SELECT push_address FROM v3_private.member_phone")]
        for part in my_data.PARTS:
            for who, file in found.items():
                many = connection.execute(f"SELECT count(*) FROM {part.table} t {part.beside} WHERE {part.owner} = %s"
                                          + (f" AND {part.where}" if part.where else ""), (who,)).fetchone()[0]
                assert len(file[part.name]) == file["how_many"][part.name] == many, (part.name, who)
    # The made-up rows have something of one of the two in every part.
    assert not [part.name for part in my_data.PARTS if not found[ONE][part.name] and not found[TWO][part.name]]
    for who, other in ((ONE, TWO), (TWO, ONE)):
        assert FIDS[who] in files[who] and str(who) in files[who]
        assert FIDS[other] not in files[who] and str(other) not in files[who]
        assert not [one for one in secrets if one in files[who]]
        assert found[who]["complete"] is True
    # What the one who made the invite wrote about them was not written for them.
    assert found[TWO]["invite"][0]["used_at"] and "from the squadron" not in files[TWO] and "from the squadron" not in files[ONE]
    # Whose they are is said by name, and long numbers are text.
    assert found[ONE]["notes"][0] | {"changed_at": ""} == {
        "system": "Sol", "system_id64": "10477373803", "bookmarked": True, "note": member_rows.AWKWARD, "changed_at": ""}
    assert found[ONE]["ships"][0]["commander"] == found[ONE]["commanders"][0]["commander"]
    assert [one["put_in"] for one in found[ONE]["behind_edmc"][0]["stops"]] == [True, True]
    assert found[TWO]["builds_helped"][0]["bringing"]["titanium"]["tonnes"] == 400
    assert {one["shared_with"] for one in found[ONE]["builds_shared"]} == {"one commander", "all members"}
    assert "gaming PC, upstairs" not in files[ONE] and found[TWO]["pcs"][0]["pc"] == "gaming PC, upstairs"
    assert [one["goes_through"] for who in (ONE, TWO) for one in found[who]["phones"]] == [
        "fcm.googleapis.com", "updates.push.services.mozilla.com"]
    lines = [one["event_timestamp"] for one in found[ONE]["journal"]]
    assert lines == sorted(lines) and len(lines) > 5 and all(one.endswith("+00:00") for one in lines)


def test_read_two_rows_at_a_time_it_is_the_same_file(members, monkeypatch):
    whole = the_files(members, monkeypatch)
    monkeypatch.setattr(my_data, "PARTS", tuple(replace(part, piece=2) for part in my_data.PARTS))
    pieces = the_files(members, monkeypatch)
    for who in (ONE, TWO):
        one, other = json.loads(whole[who]), json.loads(pieces[who])
        for file in (one, other):
            file["what_is_in_here"].pop("made_at")
        assert one == other


def test_the_long_parts_are_read_by_the_members_own_index(members):
    after = {"journal": (datetime(2026, 1, 1, tzinfo=timezone.utc), uuid.UUID(int=0)),
             "builds": (1, datetime(2026, 1, 1, tzinfo=timezone.utc)), "marks": ("a", "a"), "mining_sales": ("F1", datetime(2026, 1, 1, tzinfo=timezone.utc), "a", 1), "journal_files": (b"\0" * 32,)}
    by_name = {part.name: part for part in my_data.PARTS}
    with psycopg.connect(members.conninfo, autocommit=True) as connection:
        connection.execute("SET enable_seqscan = off; SET enable_bitmapscan = off; SET enable_sort = off; SET plan_cache_mode = force_generic_plan")
        for name, values in after.items():
            asked = my_data.statement(by_name[name], members.schema, further=True)
            plan = json.dumps(connection.execute(
                "EXPLAIN (FORMAT JSON) " + re.sub(r"\$\d", "%s", asked.replace("%", "%%")),
                (ONE, values[0], *values)).fetchone()[0])
            assert re.search(r'"Index Cond": "[^"]*owner_account_id = ', plan), (name, plan)
            assert '"Node Type": "Sort"' not in plan and '"Node Type": "Seq Scan"' not in plan, (name, plan)
