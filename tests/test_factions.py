"""Who runs a system, and the history kept of members' own systems: migration
048, routers/factions.py, edfinder_api/factions.py and the nightly
spansh_delta/faction_history.py.

What must hold: a system's factions are the ones Spansh last had, for anybody;
a member's list is their own systems and nobody else's; each night one reading
is kept of each system some member has, only when it is a new one, and dropped
after a year; the nightly work neither fails nor writes where 048 is not
applied or nobody has a system, and never takes the markets down with it; and
nothing a member is told, or a visitor, says that another member has a system:
the history they see starts on the first night they had it themselves, and what a
player saw of a system since the night (migration 062) is told to those who had
it that night and to nobody else.

The systems and factions are real: Spansh's records of ten systems, and what
EDSM had read of them on the nights before (tests/fixtures/factions). EDSM does
not say who was in control, so the one in control now stands there. The members
are made up, and so is which system is whose.

The database tests go through the addresses and the nightly job themselves,
against real PostgreSQL 18 with every migration applied, and need
RATINGS_V4_VALIDATION_DATABASE_URL. CI sets EDF_DB_TESTS_REQUIRED=1 so they
cannot be skipped there.
"""
from __future__ import annotations

import asyncio
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import re
import uuid

from fastapi import FastAPI
import httpx
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://factions-test.invalid")

import spansh_system_state as state  # noqa: E402
from edfinder_api import factions, member_marks  # noqa: E402
from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter  # noqa: E402
from edfinder_api.deps import get_pool, get_readonly_pool  # noqa: E402
from edfinder_api.routers import factions as route  # noqa: E402
from spansh_delta import faction_history, haul_markets, population_history  # noqa: E402
from tests.helpers.finder_seed import _prepared, plan_nodes  # noqa: E402
from tests.test_journal_upload import the_apis_own_pool  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "sql/v3/migrations/048_v3_faction_history.sql"
POPULATION = ROOT / "sql/v3/migrations/065_v3_population_history.sql"
FIXTURES = ROOT / "tests/fixtures/factions"
FOR_THE_WEB = ROOT / "apps/web/cypress/fixtures/journeys"
RECORDS = {one["name"]: one for one in json.loads((FIXTURES / "spansh-systems.json").read_text("utf-8"))}
ONE_FACTION = json.loads((FIXTURES / "one-faction.json").read_text("utf-8"))
EARLIER = json.loads((FIXTURES / "earlier-readings.json").read_text("utf-8"))
MINE, THEIRS = uuid.uuid4(), uuid.uuid4()
ACCOUNTS = {"mine": MINE, "theirs": THEIRS}
LYNCIS, HR_5295, ACHENAR, SOL, HOMAM = (
    RECORDS[name]["id64"] for name in ("32 Lyncis", "HR 5295", "Achenar", "Sol", "Homam"))
NOBODY_THERE = 6131166483162  # LP 634-1
DAY = timedelta(days=1)


def at(text: str) -> datetime:
    return datetime.fromisoformat(text.replace("Z", "+00:00"))


def text_of(when: datetime) -> str:
    return when.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def read(name: str, days_ago: float, **shares: float) -> dict:
    """A real record as if its factions had been read ``days_ago``, and with
    another share for the ones named (their names with _ for a space)."""
    record = deepcopy(RECORDS[name])
    when = text_of(datetime.now(timezone.utc) - days_ago * DAY)
    record["date"] = when
    record["timestamps"] = {"factions": when}
    for one in record["factions"]:
        one["influence"] = shares.get(one["name"].replace(" ", "_"), one["influence"])
    return record


# -- without a database ---------------------------------------------------------------


def who_is_asking_from_a_header(monkeypatch) -> None:
    async def who(request):
        account = ACCOUNTS.get(request.headers.get("X-Test-Account", ""))
        return account and AuthenticatedUser(
            account_id=account, commander_name=None, is_owner=False,
            recent_auth_at=datetime.now(timezone.utc), session_id=uuid.uuid4())
    monkeypatch.setattr(route, "get_request_user", who)


def an_app(pool) -> FastAPI:
    app = FastAPI()
    app.state.limiter = limiter
    app.include_router(route.router)
    app.dependency_overrides[get_pool] = app.dependency_overrides[get_readonly_pool] = lambda: pool
    return app


class NoDatabase:
    def acquire(self):
        raise AssertionError("the database was asked")


def test_only_a_signed_in_member_has_systems_and_history(monkeypatch):
    who_is_asking_from_a_header(monkeypatch)
    limiter.reset()

    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=an_app(NoDatabase())),
                                     base_url="http://factions.test") as client:
            return [(await client.get(address)).status_code for address in (
                "/api/v1/my-factions", f"/api/v1/my-factions/{SOL}/history", f"/api/v1/my-factions/{SOL}/population",
                "/api/v1/my-factions/population",
                "/api/v1/systems/0/factions", "/api/v1/systems/sol/factions")]
    assert asyncio.run(run()) == [401, 401, 401, 401, 422, 422]


def test_a_state_that_has_only_just_gone_is_not_a_state():
    assert factions.states([{"state": "War"}, {"state": "None", "trend": 0.0}, {"state": "War"}, {}, "Boom"]) == ["War"]
    assert factions.states(None) == factions.states({"state": "War"}) == []


def test_only_the_tables_that_are_there_are_asked():
    everything = (factions.CLAIMS, factions.PLANS, factions.NOTES)
    whole = factions.own_systems_sql(everything, True, "$1")
    assert all(table in whole for table in everything) and "NULL::text AS journal_fid" in whole
    before_047 = factions.own_systems_sql((factions.CLAIMS, factions.NOTES), False, "$1")
    assert factions.PLANS not in before_047 and "journal_fid AS journal_fid" not in before_047
    assert factions.own_systems_sql((), True, "$1") is None
    one = factions.own_systems_sql(everything, True, "$1", only="$2")
    assert one.count("owner_account_id = $1 AND system_id64 = $2") == 3
    # A faction they follow is asked of only where the marks are kept.
    assert factions.MARKS not in whole and "followed.owner_account_id = $1" in factions.own_systems_sql(
        (factions.MARKS,), True, "$1")
    # A claim given up is not theirs; before 053 there is no column to ask.
    assert "released_at" not in whole
    assert factions.own_systems_sql(everything, True, "$1", with_release=True).count("released_at") == 2


def test_the_migration_creates_two_tables_and_nothing_else():
    text = MIGRATION.read_text(encoding="utf-8")
    assert text.lstrip().startswith("--") and "\nBEGIN;\n" in text and text.rstrip().endswith("COMMIT;")
    assert "SET LOCAL lock_timeout = '5s';" in text and b"\r\n" not in MIGRATION.read_bytes()
    code = "\n".join(line.split("--", 1)[0] for line in text.splitlines())
    assert re.findall(r"CREATE TABLE IF NOT EXISTS (\S+)", code) == [factions.READINGS, factions.WATCH]
    # The one DELETE in it is the rule that a member's list goes with the account.
    assert re.findall(r"\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|COPY|SELECT)\b", code) == ["DELETE"]
    # The readings name no member, and say nothing of why they are kept.
    public = code.split(factions.READINGS, 1)[1].split("COMMENT", 1)[0]
    assert "account" not in public and "v3_private" not in public


def test_the_migration_for_the_population_creates_one_table_and_nothing_else():
    text = POPULATION.read_text(encoding="utf-8")
    code = "\n".join(line.split("--", 1)[0] for line in text.splitlines())
    assert re.findall(r"CREATE TABLE IF NOT EXISTS (\S+)", code) == [factions.PEOPLE]
    assert re.findall(r"\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|COPY|SELECT)\b", code) == []
    assert "SET LOCAL lock_timeout = '5s';" in text and "account" not in code
    assert f"-- Seen by:\n--   to_regclass('{factions.PEOPLE}') IS NOT NULL\n" in text


def test_a_failure_with_the_population_is_heard_of_and_takes_nothing_with_it(monkeypatch, capsys):
    import psycopg

    def broken(_connection):
        raise psycopg.OperationalError("canceling statement due to lock timeout 1797859222")
    monkeypatch.setattr(haul_markets.population_history, "keep", broken)
    (told,) = haul_markets._keep_population_history(APretendConnection())
    assert told.startswith("The population history is not up to date: canceling") and "1797859222" not in told
    assert "Population history: FAILED: canceling" in capsys.readouterr().out


class APretendConnection:
    def __enter__(self):
        return self

    def __exit__(self, *_):
        return None


@pytest.mark.parametrize("goes_wrong", [False, True])
def test_the_markets_are_kept_whether_or_not_the_history_is_and_a_failure_is_heard_of(
        monkeypatch, capsys, tmp_path, goes_wrong):
    import psycopg

    def history(_connection):
        if goes_wrong:
            raise psycopg.OperationalError("canceling statement due to lock timeout 1797859222")
        return faction_history.HistoryReport(members=2, systems=9, systems_written=4, rows_written=17)

    stations = tmp_path / "galaxy_stations.json.gz"
    stations.write_bytes(b"")
    kept = []
    monkeypatch.setattr(haul_markets.galaxy, "connect", APretendConnection)
    monkeypatch.setattr(haul_markets.faction_history, "keep", history)
    monkeypatch.setattr(haul_markets, "keep", lambda *_args, **_options: (
        kept.append(True) or haul_markets.MarketsReport(whole_file=True)))
    # The population beside it is kept whatever becomes of the factions, and the other way round.
    monkeypatch.setattr(haul_markets.population_history, "keep", lambda _connection: (
        population_history.PopulationReport(systems=9, written=2)))
    code = haul_markets.main(["apply", str(stations), "--minutes", "40"])
    said = capsys.readouterr().out
    assert kept == [True] and "The whole file was read." in said
    if goes_wrong:
        assert code == 1 and "Faction history: FAILED: canceling statement" in said and "\nDONE" not in said
        # Named last, where the email about a failed run has it.
        assert said.rstrip().splitlines()[-1].startswith("  The factions' history is not up to date: canceling")
        assert "1797859222" not in said
        assert "Population history: 2 of 9 systems had a new figure; 0 old ones dropped." in said
    else:
        assert code == 0 and "9 systems on the lists of 2 members; 4 had a new reading (17 rows" in said
        assert said.rstrip().endswith("DONE")


# -- with one -------------------------------------------------------------------------

pg = pytest.mark.db


@pytest.fixture(scope="module")
def factions_database():
    from tests import test_v3_derived_product_publication as publication
    from tests.helpers import finder_seed
    from tests.ratings_v4_pg_fixture import canonical_database

    with canonical_database() as database:
        connection = database[0]
        for name in finder_seed.migration_names():
            connection.execute((publication.MIGRATIONS / name).read_text(encoding="utf-8"))
        for account in ACCOUNTS.values():
            connection.execute("INSERT INTO v3_identity.account (account_id) VALUES (%s)", (account,))
        yield connection


@pytest.fixture
def database(factions_database, monkeypatch):
    # Again, over tables that are there: the owner may press it twice.
    for migration in (MIGRATION, POPULATION):
        factions_database.execute(migration.read_text(encoding="utf-8"))
    for table in (factions.READINGS, factions.PEOPLE, factions.WATCH, factions.CLAIMS, factions.PLANS, factions.NOTES,
                  factions.MARKS, factions.SEEN, "v3_state.system_state"):
        factions_database.execute(f"DELETE FROM {table}")
    limiter.reset()
    who_is_asking_from_a_header(monkeypatch)
    return factions_database


def the_refresh(connection, *records: dict) -> None:
    """The nightly state refresh, with these records in Spansh's file."""
    with connection.transaction():
        connection.execute("TRUNCATE v3_state.system_stage")
        with connection.cursor() as cursor, cursor.copy(
                f"COPY v3_state.system_stage ({', '.join(state.STAGE_COLUMNS)}) FROM STDIN") as copy:
            for number, record in enumerate(records, 1):
                copy.write(state.copy_line(number, state.system_row(record)))
        connection.execute("SELECT * FROM v3_state.apply_stage(false, 'test')")


def a_night(connection, *records: dict) -> faction_history.HistoryReport:
    if records:
        the_refresh(connection, *records)
    return faction_history.keep(connection)


def claimed(connection, system: int, account: uuid.UUID = MINE, fid: str | None = None) -> None:
    connection.execute(
        f"INSERT INTO {factions.CLAIMS} (owner_account_id, system_id64, system_name, claimed_at, journal_fid) "
        "VALUES (%s, %s, 'as the game wrote it', now(), %s)", (account, system, fid))


def bookmarked(connection, system: int, account: uuid.UUID = MINE, on: bool = True) -> None:
    connection.execute(
        f"INSERT INTO {factions.NOTES} (owner_account_id, system_id64, bookmarked, note, changed_at) "
        "VALUES (%s, %s, %s, 'x', now())", (account, system, on))


def planned(connection, system: int, builds: int = 1, starred: bool = False, copy_id: int = 0) -> None:
    plan = json.dumps({"sites": [{"site_id": str(number)} for number in range(builds)]})
    connection.execute(
        f"INSERT INTO {factions.PLANS} (owner_account_id, system_id64, copy_id, plan, favourite, version, changed_at) "
        "VALUES (%s, %s, %s, %s::jsonb, %s, 1, now())", (MINE, system, uuid.UUID(int=copy_id), plan, starred))


def follows(connection, *names: str, account: uuid.UUID = MINE) -> None:
    for place, name in enumerate(names):
        connection.execute(
            f"INSERT INTO {factions.MARKS} (owner_account_id, kind, thing, mark, changed_at) "
            "VALUES (%s, 'faction', %s, 'follow', now() - interval '400 days' + %s * interval '1 day')",
            (account, name, place))


def rows(connection, system: int | None = None) -> list[tuple]:
    return connection.execute(
        f"SELECT system_id64, read_at, faction_name, round(influence::numeric, 6)::float8, is_controlling "
        f"FROM {factions.READINGS} WHERE %s::bigint IS NULL OR system_id64 = %s ORDER BY 1, 2, 3",
        (system, system)).fetchall()


def ask(connection, *questions: tuple[str, str]):
    """The answers to (who, address), each as it came."""
    async def run():
        pool = await the_apis_own_pool(connection)
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=an_app(pool)),
                                         base_url="http://factions.test") as client:
                found = []
                for who, address in questions:
                    answer = await client.get("/api/v1" + address, headers={"X-Test-Account": who})
                    assert answer.status_code == 200, answer.text
                    found.append(answer.json())
                return found
        finally:
            await pool.close()
    return asyncio.run(run())


def history(connection, who: str = "mine", system: int = LYNCIS) -> dict:
    return ask(connection, (who, f"/my-factions/{system}/history"))[0]


@pg
def test_anybody_sees_a_systems_factions_as_spansh_has_them(database):
    the_refresh(database, *RECORDS.values())
    lyncis, hr_5295, nobody = ask(database, *[
        ("nobody", f"/systems/{system}/factions") for system in (LYNCIS, HR_5295, NOBODY_THERE)])
    # What the web app's own tests are given is what the site answers.
    for answer, name in ((lyncis, "factions/32-lyncis"), (hr_5295, "factions/hr-5295"),
                         (nobody, "lp-634-1/factions")):
        assert answer == json.loads((FOR_THE_WEB / f"{name}.json").read_text("utf-8"))
    assert [(one["name"], one["controlling"], one["active"]) for one in hr_5295["factions"]][:2] == [
        ("Constitution Party of Daii", False, ["War"]), ("Mako Militia", True, ["War"])]


@pg
def test_a_members_list_is_their_own_systems_with_a_reading_to_measure_from(database):
    the_refresh(database, *RECORDS.values())
    expected = json.loads((FOR_THE_WEB / "factions/my-factions.json").read_text("utf-8"))
    for one in expected["systems"]:
        system = int(one["system_id64"])
        if one["claimed"]:
            claimed(database, system, fid=one["journal_fid"])
        if one["planned"]:
            planned(database, system)
        if not one["claimed"] and not one["planned"]:
            bookmarked(database, system)
        database.execute(f"INSERT INTO {factions.WATCH} VALUES (%s, %s, '2026-01-01T00:00:00Z')", (MINE, system))
        ruler = next(faction["name"] for faction in one["factions"] if faction["controlling"])
        for reading in EARLIER[one["system_id64"]]:
            for name, share in reading["shares"].items():
                database.execute(f"INSERT INTO {factions.READINGS} VALUES (%s, %s, %s, %s, %s)",
                                 (system, reading["read_at"], name, share, name == ruler))
    # Two that nobody lives in, and one that is somebody else's.
    bookmarked(database, NOBODY_THERE)
    planned(database, 10477373804)
    claimed(database, HOMAM, THEIRS)
    mine, theirs = ask(database, ("mine", "/my-factions"), ("theirs", "/my-factions"))
    # The commanders are linked to no account here; the pages' tests give them.
    assert mine == {**expected, "my_commanders": []}
    assert [one["system_id64"] for one in theirs["systems"]] == [str(HOMAM)]
    assert theirs["systems"][0]["before"] is None and theirs["without_factions"] == 0


@pg
def test_each_night_keeps_the_members_systems_and_only_a_new_reading(database):
    claimed(database, LYNCIS)
    bookmarked(database, ACHENAR, THEIRS)
    bookmarked(database, HR_5295, on=False)
    bookmarked(database, NOBODY_THERE)
    first = a_night(database, read("32 Lyncis", 3), read("Achenar", 2), read("HR 5295", 1), read("Sol", 1))
    assert (first.members, first.systems, first.systems_written) == (2, 2, 2)
    kept = rows(database)
    assert {row[0] for row in kept} == {LYNCIS, ACHENAR} and first.rows_written == len(kept)
    assert [(row[2], row[3], row[4]) for row in rows(database, LYNCIS)] == sorted(
        (one["name"], one["influence"], one["name"] == "The Armory Coalition")
        for one in RECORDS["32 Lyncis"]["factions"])
    # The same night again, and a night on which nobody has been there.
    for again in (a_night(database), a_night(database, read("Sol", 0.5))):
        assert (again.systems_written, again.rows_written, again.rows_dropped) == (0, 0, 0)
    assert rows(database) == kept
    # A station's news is not the factions': the time of theirs is what counts.
    busy = read("32 Lyncis", 3)
    busy["timestamps"]["factions"] = text_of(rows(database, LYNCIS)[0][1])
    busy["date"] = text_of(datetime.now(timezone.utc) - DAY)
    assert a_night(database, busy).rows_written == 0
    # And a new reading, with other shares.
    third = a_night(database, read("32 Lyncis", 0.2, The_Armory_Coalition=0.46, The_Fatherhood=0.47))
    assert (third.systems_written, third.rows_written) == (1, 3) and len(rows(database, LYNCIS)) == 6
    shown = history(database)
    assert shown["ready"] and shown["mine"] and [one["shares"]["The Fatherhood"] for one in shown["readings"]] == [
        0.444444, 0.47]
    assert shown["readings"][0]["controlling"] == "The Armory Coalition"
    listed = ask(database, ("mine", "/my-factions"))[0]["systems"][0]
    assert listed["before"] == shown["readings"][0]


@pg
def test_nothing_says_that_another_member_has_a_system(database):
    claimed(database, LYNCIS)
    question = f"/my-factions/{LYNCIS}/history"
    a_night(database, read("32 Lyncis", 9), read("Achenar", 9))
    a_night(database, read("32 Lyncis", 6, The_Fatherhood=0.41))
    assert len(history(database)["readings"]) == 2
    # To the other member, a system that is watched and one that is not are the
    # same; and the public address says no more than the game does.
    watched, unwatched, public = ask(database, ("theirs", question), ("theirs", f"/my-factions/{ACHENAR}/history"),
                                     ("nobody", f"/systems/{LYNCIS}/factions"))
    assert watched == unwatched == {"ready": True, "mine": False, "readings": []}
    assert set(public) == {"system_id64", "population", "read_at", "factions"}
    # They bookmark both to find out. That day, neither has a history.
    bookmarked(database, LYNCIS, THEIRS)
    bookmarked(database, ACHENAR, THEIRS)
    watched, unwatched, listed = ask(database, ("theirs", question), ("theirs", f"/my-factions/{ACHENAR}/history"),
                                     ("theirs", "/my-factions"))
    assert watched == unwatched == {"ready": True, "mine": True, "readings": []}
    assert [one["before"] for one in listed["systems"]] == [None, None]
    # That night both start, at the reading there was then, and no earlier.
    a_night(database)
    watched, unwatched, listed = ask(database, ("theirs", question), ("theirs", f"/my-factions/{ACHENAR}/history"),
                                     ("theirs", "/my-factions"))
    assert len(watched["readings"]) == len(unwatched["readings"]) == 1
    assert watched["readings"][0]["shares"]["The Fatherhood"] == 0.41
    assert [one["before"] for one in listed["systems"]] == [None, None]
    # From the next reading on they have a change, measured from that one.
    a_night(database, read("32 Lyncis", 0.1))
    theirs, mine = ask(database, ("theirs", "/my-factions"), ("mine", question))
    lyncis = next(one for one in theirs["systems"] if one["system_id64"] == str(LYNCIS))
    assert lyncis["before"]["shares"]["The Fatherhood"] == 0.41 and len(mine["readings"]) == 3


@pg
def test_what_makes_a_system_a_members_own(database):
    everyone = [read(name, 1) for name in RECORDS]
    planned(database, LYNCIS)
    planned(database, HR_5295, builds=0)  # abandoned
    planned(database, ACHENAR, builds=0, starred=True)
    planned(database, SOL, copy_id=7)  # a named copy alone
    bookmarked(database, HOMAM)
    assert a_night(database, *everyone).systems == 3
    answer = ask(database, ("mine", "/my-factions"))[0]
    assert {int(one["system_id64"]): (one["claimed"], one["planned"]) for one in answer["systems"]} == {
        LYNCIS: (False, True), ACHENAR: (False, True), HOMAM: (False, False)}
    # The bookmark comes off: gone from the page at once, and from the list that night.
    database.execute(f"DELETE FROM {factions.NOTES}")
    assert history(database, system=HOMAM) == {"ready": True, "mine": False, "readings": []}
    a_night(database)
    assert {row[0] for row in database.execute(f"SELECT system_id64 FROM {factions.WATCH}").fetchall()} == {
        LYNCIS, ACHENAR}


@pg
def test_a_member_with_very_many_systems_is_told_how_many_do_not_fit(database, monkeypatch):
    monkeypatch.setattr(factions, "MAX_SYSTEMS", 2)
    claimed(database, SOL)
    for system in (LYNCIS, HOMAM, NOBODY_THERE):
        bookmarked(database, system)
    assert a_night(database, *[read(name, 1) for name in RECORDS]).systems == 2
    answer = ask(database, ("mine", "/my-factions"))[0]
    assert [int(one["system_id64"]) for one in answer["systems"]] == [SOL, min(LYNCIS, HOMAM)]
    assert (answer["left_out"], answer["without_factions"]) == (1, 1)


@pg
def test_a_faction_they_follow_brings_the_systems_it_is_in(database):
    the_refresh(database, *ONE_FACTION["systems"], RECORDS["Sol"])
    expected = json.loads((FOR_THE_WEB / "factions/my-factions-followed.json").read_text("utf-8"))
    follows(database, ONE_FACTION["faction"])
    for one in expected["systems"]:
        system = int(one["system_id64"])
        if one["claimed"]:
            claimed(database, system, fid=one["journal_fid"])
        if one["planned"]:
            planned(database, system)
        database.execute(f"INSERT INTO {factions.WATCH} VALUES (%s, %s, '2026-01-01T00:00:00Z')", (MINE, system))
        ruler = next(faction["name"] for faction in one["factions"] if faction["controlling"])
        for reading in ONE_FACTION["earlier"][one["system_id64"]]:
            for name, share in reading["shares"].items():
                database.execute(f"INSERT INTO {factions.READINGS} VALUES (%s, %s, %s, %s, %s)",
                                 (system, reading["read_at"], name, share, name == ruler))
    not_theirs = int(expected["systems"][-1]["system_id64"])
    question = f"/my-factions/{not_theirs}/history"
    mine, theirs, kept, nothing = ask(database, ("mine", "/my-factions"), ("theirs", "/my-factions"),
                                      ("mine", question), ("theirs", question))
    assert mine == {**expected, "my_commanders": []}
    # The other member follows nobody, and learns nothing of who does.
    assert theirs["systems"] == theirs["followed"] == []
    assert kept["mine"] and len(kept["readings"]) == 6
    assert nothing == {"ready": True, "mine": False, "readings": []}
    # They stop: its other systems are gone from the page at once.
    database.execute(f"DELETE FROM {factions.MARKS}")
    after, kept = ask(database, ("mine", "/my-factions"), ("mine", question))
    assert after["followed"] == [] and len(after["systems"]) == 3 and kept["mine"] is False


@pg
def test_the_systems_of_a_faction_they_follow_are_kept_each_night_from_then_on(database, monkeypatch):
    everyone = [*ONE_FACTION["systems"], *RECORDS.values()]
    ids = {one["id64"] for one in ONE_FACTION["systems"]}
    claimed(database, LYNCIS)
    assert a_night(database, *everyone).systems == 1
    follows(database, ONE_FACTION["faction"], "The Fatherhood")
    report = a_night(database)
    assert (report.members, report.systems, report.systems_written) == (1, 1 + len(ids), len(ids))
    assert {row[0] for row in rows(database)} == ids | {LYNCIS}
    answer = ask(database, ("mine", "/my-factions"))[0]
    assert [(one["name"], one["systems"]) for one in answer["followed"]] == [
        (ONE_FACTION["faction"], len(ids)), ("The Fatherhood", 1)]
    # No room for all of a large one: the ones it runs come first, the count is
    # the true one, and none of the member's own is said to be left out.
    monkeypatch.setattr(factions, "MAX_FOLLOWED", 2)
    answer = ask(database, ("mine", "/my-factions"))[0]
    assert len(answer["systems"]) == 3 and answer["left_out"] == 0 and answer["followed"][0]["systems"] == len(ids)
    assert all(faction["controlling"] for one in answer["systems"][1:] for faction in one["factions"]
               if faction["name"] == ONE_FACTION["faction"])


@pg
def test_the_systems_of_a_faction_are_found_by_its_name(database):
    # Made-up rows, only for their number: 6,000 systems with 6 factions each.
    the_refresh(database, read("32 Lyncis", 0.1))
    database.execute(
        "INSERT INTO v3_state.system_state SELECT copy.* FROM v3_state.system_state AS real "
        "CROSS JOIN generate_series(1, 6000) AS system "
        "CROSS JOIN LATERAL jsonb_populate_record(real, jsonb_build_object('system_id64', system)) AS copy")
    database.execute(
        "INSERT INTO v3_state.system_faction (system_id64, faction_name, influence) "
        "SELECT system, 'Faction ' || (system * 6 + faction) / 4, 0.1 "
        "FROM generate_series(1, 6000) AS system, generate_series(1, 6) AS faction ON CONFLICT DO NOTHING")
    follows(database, "Faction 77", "The Fatherhood")
    for table in ("v3_state.system_faction", factions.MARKS):
        database.execute(f"ANALYZE {table}")
    asked = Written()

    async def fetchval(*_values):
        return True
    asked.fetchval = fetchval
    asyncio.run(factions.followed(asked, MINE))
    statements = [*asked.statements, (factions.own_systems_sql((factions.MARKS,), True, "$1"), [MINE])]
    assert len(statements) == 2
    for statement, values in statements:
        plan = _prepared(database, statement, values, "EXPLAIN (FORMAT JSON) ")[0][0]
        nodes = list(plan_nodes((json.loads(plan) if isinstance(plan, str) else plan)[0]["Plan"]))
        assert any(node.get("Index Name") == "system_faction_by_name" for node in nodes), nodes
        assert not [node for node in nodes if node["Node Type"] == "Seq Scan"
                    and node["Relation Name"] == "system_faction"], nodes


@pg
def test_a_year_is_kept_and_what_nobody_has_goes_after_a_month(database, monkeypatch):
    monkeypatch.setattr(faction_history, "DROP_ROWS", 2)
    monkeypatch.setattr(faction_history, "BATCH_SYSTEMS", 1)
    claimed(database, LYNCIS)
    a_night(database, read("32 Lyncis", 1), read("Achenar", 1))

    def held(system: int, *days: int) -> None:
        for ago in days:
            for name in ("The Fatherhood", "HIP 43296 Labour", "The Armory Coalition"):
                database.execute(f"INSERT INTO {factions.READINGS} VALUES (%s, now() - %s * interval '1 day', %s, 0.3, false)",
                                 (system, ago, name))
    held(LYNCIS, 400, 366, 364, 100)
    held(SOL, 45, 31)  # on nobody's list any more
    held(HOMAM, 45, 29)
    report = a_night(database)
    assert report.rows_dropped == 12 and report.rows_written == 0
    ages = {system: sorted({round((datetime.now(timezone.utc) - row[1]) / DAY) for row in rows(database, system)})
            for system in (LYNCIS, SOL, HOMAM)}
    assert ages == {LYNCIS: [1, 100, 364], SOL: [], HOMAM: [29, 45]}


@pg
def test_a_reading_from_over_a_year_ago_is_not_kept_only_to_be_dropped_again(database):
    claimed(database, LYNCIS)
    report = a_night(database, read("32 Lyncis", 400))
    assert (report.systems, report.rows_written, report.rows_dropped) == (1, 0, 0) and rows(database) == []
    # Nor one whose time is not known.
    unknown = read("32 Lyncis", 1)
    del unknown["timestamps"]
    assert a_night(database, unknown).rows_written == 0
    assert ask(database, ("nobody", f"/systems/{LYNCIS}/factions"))[0]["read_at"] is None


@pg
def test_a_night_when_nobody_has_a_system(database):
    report = a_night(database, read("32 Lyncis", 1))
    assert report.as_dict() | {"seconds": 0} == {
        "members": 0, "systems": 0, "systems_written": 0, "rows_written": 0, "rows_dropped": 0, "seen_cleared": 0,
        "seconds": 0}


@pg
@pytest.mark.parametrize("missing", ["048", "048 and 047", "037 to 047", "057"])
def test_the_night_and_the_pages_do_without_the_tables(database, missing):
    claimed(database, LYNCIS)
    bookmarked(database, ACHENAR)
    the_refresh(database, read("32 Lyncis", 1), read("Achenar", 1))
    gone = {"048": (factions.READINGS, factions.WATCH),
            "048 and 047": (factions.READINGS, factions.WATCH, factions.PLANS),
            "037 to 047": (factions.PLANS, factions.CLAIMS, factions.NOTES), "057": (factions.MARKS,)}[missing]
    renamed = [(table, table.split(".")[1], table.split(".")[1] + "_away") for table in gone]
    for table, _, away in renamed:
        database.execute(f"ALTER TABLE {table} RENAME TO {away}")
    try:
        report = faction_history.keep(database)
        answer, one = ask(database, ("mine", "/my-factions"), ("mine", f"/my-factions/{LYNCIS}/history"))
    finally:
        for table, name, away in renamed:
            database.execute(f"ALTER TABLE {table.split('.')[0]}.{away} RENAME TO {name}")
    if missing == "037 to 047":
        assert report.skipped is None and (report.systems, report.rows_written) == (0, 0)
        assert answer["systems"] == [] and one == {"ready": True, "mine": False, "readings": []}
    elif missing == "057":
        assert report.systems == len(answer["systems"]) == 2 and answer["followed"] == [] and one["mine"] is True
    else:
        assert report.lines() == ["Faction history: " + faction_history.NOT_KEPT]
        assert len(answer["systems"]) == 2 and answer["ready"] is False
        assert one == {"ready": False, "mine": True, "readings": []}


@pg
def test_a_members_list_goes_with_the_account_and_the_readings_stay(database):
    leaving = uuid.uuid4()
    database.execute("INSERT INTO v3_identity.account (account_id) VALUES (%s)", (leaving,))
    bookmarked(database, LYNCIS, leaving)
    a_night(database, read("32 Lyncis", 1))
    before = rows(database)
    database.execute("DELETE FROM v3_identity.account WHERE account_id = %s", (leaving,))
    assert database.execute(f"SELECT count(*) FROM {factions.WATCH}").fetchone() == (0,)
    assert rows(database) == before != []


class Written:
    """Takes down every statement the pages' code runs, with its values."""

    def __init__(self):
        self.statements: list[tuple[str, list]] = []

    async def fetch(self, statement, *values):
        self.statements.append((statement, list(values)))
        return []


@pg
def test_every_question_finds_its_readings_by_the_primary_key(database):
    # Made-up rows, only for their number: 400 systems with 70 readings each.
    the_refresh(database, read("32 Lyncis", 0.1))
    database.execute(
        f"""INSERT INTO {factions.READINGS}
            SELECT system, now() - night * interval '1 day', 'Faction ' || faction, 0.25, faction = 1
              FROM generate_series(1, 400) AS system, generate_series(1, 70) AS night, generate_series(1, 4) AS faction""")
    database.execute(f"INSERT INTO {factions.WATCH} SELECT %s, system, now() - interval '90 days' "
                     "FROM generate_series(1, 400) AS system", (MINE,))
    database.execute(f"ANALYZE {factions.READINGS}")
    database.execute(f"ANALYZE {factions.WATCH}")
    now, asked = datetime.now(timezone.utc), Written()
    asyncio.run(factions.before(asked, MINE, [factions.Picture(system, "", 1, now) for system in range(1, 41)]))
    asyncio.run(factions.readings(asked, MINE, 7))
    import psycopg

    plans = [_prepared(database, statement, values, "EXPLAIN (FORMAT JSON) ")[0][0]
             for statement, values in asked.statements]
    # The nightly statements are written for psycopg.
    values = {"systems": [LYNCIS, 5, 6], "keep_days": 365, "unwatched_days": 30, "days": 60, "rows": 100}
    for statement in (faction_history.NEW_READINGS, faction_history.HELD, faction_history.DROP):
        plans.append(psycopg.ClientCursor(database).execute(
            "EXPLAIN (FORMAT JSON) " + statement, values).fetchone()[0])
    assert len(plans) == 5
    for plan in plans:
        nodes = list(plan_nodes((json.loads(plan) if isinstance(plan, str) else plan)[0]["Plan"]))
        assert any(node.get("Index Name") == "faction_reading_pkey" for node in nodes), nodes
        assert not [node for node in nodes
                    if node["Node Type"] == "Seq Scan" and node["Relation Name"] == "faction_reading"], nodes


# -- what a player saw since the night (migration 062) ---------------------------------------------


def seen(connection, name: str, days_ago: float, population: int = 77, **shares: float) -> datetime:
    """Somebody came by, and the listener kept it: the real record, with other shares."""
    record = read(name, days_ago, **shares)
    kept = [{"name": one["name"], "allegiance": one["allegiance"], "government": one["government"],
             "influence": one["influence"], "active": ["Boom"], "coming": [], "ending": []} for one in record["factions"]]
    when = at(record["date"])
    connection.execute(
        f"INSERT INTO {factions.SEEN} (system_id64, seen_at, population, controlling_faction, factions) "
        "VALUES (%s, %s, %s, %s, %s::jsonb) ON CONFLICT (system_id64) DO UPDATE SET seen_at = excluded.seen_at, "
        "population = excluded.population, controlling_faction = excluded.controlling_faction, factions = excluded.factions",
        (record["id64"], when, population, max(kept, key=lambda one: one["influence"])["name"], json.dumps(kept)))
    return when


def days_pass(connection, days: int = 3) -> None:
    """The night the systems came on the lists was so long ago."""
    connection.execute(f"UPDATE {factions.MARKS} SET changed_at = changed_at - %s * interval '1 day' WHERE kind = %s",
                       (days, member_marks.LISTED))


def noted(connection) -> list[tuple]:
    return connection.execute(f"SELECT owner_account_id, thing FROM {factions.MARKS} WHERE kind = %s ORDER BY 1, 2",
                              (member_marks.LISTED,)).fetchall()


THREE = (("mine", f"/systems/{LYNCIS}/factions"), ("theirs", f"/systems/{LYNCIS}/factions"),
         ("nobody", f"/systems/{LYNCIS}/factions"))
TURNED = {"The_Armory_Coalition": 0.444444, "The_Fatherhood": 0.482482}


@pg
def test_a_member_sees_what_a_player_saw_since_whole_and_nobody_else_can_tell(database):
    claimed(database, LYNCIS)
    a_night(database, read("32 Lyncis", 6))
    a_night(database, read("32 Lyncis", 1))
    days_pass(database)
    was, *_ = ask(database, *THREE)
    kept = rows(database)
    when = seen(database, "32 Lyncis", 0.01, **TURNED)
    mine, theirs, visitor = ask(database, *THREE)
    # To anybody else the system is as the night left it: the same answer, to the letter.
    assert theirs == visitor == was and was["read_at"] < text_of(when)
    assert (mine["read_at"], mine["population"]) == (text_of(when), 77)
    assert [(one["name"], one["influence"], one["controlling"], one["active"]) for one in mine["factions"]] == [
        ("The Fatherhood", 0.482482, True, ["Boom"]), ("The Armory Coalition", 0.444444, False, ["Boom"]),
        ("HIP 43296 Labour", 0.073073, False, ["Boom"])]
    # On the Factions page too, with the change since the first night's reading. The history has none of it.
    listed = ask(database, ("mine", "/my-factions"))[0]["systems"][0]
    assert (listed["system_name"], listed["read_at"], listed["factions"]) == ("32 Lyncis", mine["read_at"], mine["factions"])
    assert listed["before"]["controlling"] == "The Armory Coalition" and rows(database) == kept
    assert len(history(database)["readings"]) == 2


@pg
def test_two_members_with_one_system_cannot_tell_it_of_each_other(database):
    claimed(database, LYNCIS)
    a_night(database, read("32 Lyncis", 1))
    days_pass(database)
    when = seen(database, "32 Lyncis", 0.02, **TURNED)
    before = ask(database, *THREE)
    assert before[0]["read_at"] == text_of(when) and before[1] == before[2]
    # The second bookmarks it to find out: that day, and after the night, they see the night's picture. And of
    # the one who has it already no time goes back: that would say that it is new on somebody's list.
    bookmarked(database, LYNCIS, THEIRS)
    assert ask(database, *THREE) == before
    assert a_night(database).seen_cleared == 0 and ask(database, *THREE) == before
    # Nor from a message of before that night that comes in after it.
    late = text_of(seen(database, "32 Lyncis", 0.01, **TURNED))
    mine, theirs, visitor = ask(database, *THREE)
    assert mine["read_at"] == late and theirs == visitor == before[2] and noted(database) == [(THEIRS, str(LYNCIS))]
    # From the next player on both see the same.
    when = seen(database, "32 Lyncis", -0.001, **TURNED)
    mine, theirs, visitor = ask(database, *THREE)
    assert mine == theirs and mine["read_at"] == text_of(when) and visitor == before[2]


@pg
def test_the_night_a_system_came_on_a_list_is_noted_for_as_long_as_it_matters_and_is_on_no_page(database):
    assert member_marks.LISTED not in member_marks.MARKS
    claimed(database, LYNCIS)
    bookmarked(database, ACHENAR)
    a_night(database, read("32 Lyncis", 5), read("Achenar", 5))
    assert {thing for _, thing in noted(database)} == {str(LYNCIS), str(ACHENAR)}
    seen(database, "32 Lyncis", 4)
    days_pass(database)
    a_night(database)
    # Of the one there is still a reading from before.
    assert noted(database) == [(MINE, str(LYNCIS))]
    # Off the list, and it is forgotten; back on it, and it is that night's.
    database.execute(f"DELETE FROM {factions.CLAIMS}")
    a_night(database)
    assert noted(database) == []
    claimed(database, LYNCIS)
    a_night(database)
    assert noted(database) == [(MINE, str(LYNCIS))]


@pg
def test_the_newer_of_the_two_counts_and_the_night_clears_what_its_picture_has(database):
    claimed(database, LYNCIS)
    bookmarked(database, ACHENAR)
    a_night(database, read("32 Lyncis", 2), read("Achenar", 2))
    days_pass(database)
    seen(database, "32 Lyncis", 1.5, **TURNED)
    seen(database, "Achenar", 0.1)
    # The night's file has a later reading of one, and is behind for the other.
    the_refresh(database, read("32 Lyncis", 1), read("Achenar", 1))
    lyncis, achenar = ask(database, ("mine", f"/systems/{LYNCIS}/factions"), ("mine", f"/systems/{ACHENAR}/factions"))
    assert lyncis["factions"][0]["name"] == "The Armory Coalition" and achenar["population"] == 77
    kept = len(rows(database))
    report = faction_history.keep(database)
    held = [row[0] for row in database.execute(f"SELECT system_id64 FROM {factions.SEEN}").fetchall()]
    assert (report.seen_cleared, held) == (1, [ACHENAR])
    # Of each a night's reading more, by the file's own time, and nothing of the player's: no day twice, none mixed.
    assert len(rows(database)) == kept + 3 + len(RECORDS["Achenar"]["factions"])
    assert {row[1] for row in rows(database, ACHENAR)} == {
        at(ask(database, ("nobody", f"/systems/{ACHENAR}/factions"))[0]["read_at"]), rows(database, ACHENAR)[0][1]}
    # Nobody has it any more: it goes, however new.
    database.execute(f"DELETE FROM {factions.NOTES}")
    assert faction_history.keep(database).seen_cleared == 1
    assert database.execute(f"SELECT count(*) FROM {factions.SEEN}").fetchone() == (0,)


@pg
def test_before_062_every_answer_is_the_nights(database):
    claimed(database, LYNCIS)
    a_night(database, read("32 Lyncis", 1))
    asked = (*THREE, ("mine", "/my-factions"))
    empty = ask(database, *asked)
    database.execute(f"ALTER TABLE {factions.SEEN} RENAME TO system_seen_away")
    try:
        assert ask(database, *asked) == empty and faction_history.keep(database).seen_cleared == 0
    finally:
        database.execute("ALTER TABLE v3_observe.system_seen_away RENAME TO system_seen")
    assert empty[0] == empty[1] == empty[2]


# -- how many people live there (migration 065) ----------------------------------------------------


def lived(name: str, days_ago: float, population: int) -> dict:
    """A real record as if so many had lived there then."""
    return {**read(name, days_ago), "population": population}


def a_count(connection, *records: dict) -> population_history.PopulationReport:
    """A night: the refresh, the lists and the factions, and then the population."""
    a_night(connection, *records)
    return population_history.keep(connection)


def counted(connection) -> list[tuple]:
    return connection.execute(f"SELECT system_id64, population FROM {factions.PEOPLE} ORDER BY 1, read_at").fetchall()


def people(connection, who: str = "mine", system: int = LYNCIS) -> dict:
    return ask(connection, (who, f"/my-factions/{system}/population"))[0]


def the_day(record: dict) -> str:
    return record["date"]


@pg
def test_a_figure_is_kept_only_when_it_is_another_one(database):
    claimed(database, LYNCIS)
    # Before the first night the figure is there, and nothing to compare it with.
    the_refresh(database, first := lived("32 Lyncis", 9, 9_300), lived("Achenar", 9, 5))
    assert people(database) == {"ready": True, "mine": True, "population": 9_300, "read_at": the_day(first),
                                "since": None, "population_then": None}
    assert (report := population_history.keep(database)).written == 0 and report.systems == 0
    assert a_count(database).written == 1 and counted(database) == [(LYNCIS, 9_300)]
    # Again, and somebody came by where as many live as before.
    assert a_count(database).written == a_count(database, lived("32 Lyncis", 8, 9_300)).written == 0
    assert a_count(database, lived("32 Lyncis", 5, 11_000)).written == 1
    assert a_count(database, last := lived("32 Lyncis", 2, 12_400)).written == 1
    assert counted(database) == [(LYNCIS, 9_300), (LYNCIS, 11_000), (LYNCIS, 12_400)]
    assert people(database) == {"ready": True, "mine": True, "population": 12_400, "read_at": the_day(last),
                                "since": the_day(first), "population_then": 9_300}
    assert people(database, "theirs") == {"ready": True, "mine": False, "population": None, "read_at": None,
                                          "since": None, "population_then": None}


@pg
def test_who_has_a_system_later_is_told_no_more_than_if_nobody_had_had_it(database):
    # Made once: made again a second later, they would have another time.
    before, between, today = (lived("32 Lyncis", *one) for one in ((9, 9_300), (5, 12_400), (2, 12_400)))
    # Once with another member who had it all along, and nothing changed on the last visit; once without.
    told = []
    for somebody_had_it in (True, False):
        for table in (factions.WATCH, factions.PEOPLE, factions.NOTES, factions.CLAIMS, "v3_state.system_state"):
            database.execute(f"DELETE FROM {table}")
        if somebody_had_it:
            claimed(database, LYNCIS)
        a_count(database, before)
        a_count(database, between)
        bookmarked(database, LYNCIS, THEIRS)
        # The day they put it on their list, and the night after it.
        told.append([people(database, "theirs"), a_count(database, today) and people(database, "theirs")])
    assert told[0] == told[1]
    assert told[0][1] == {"ready": True, "mine": True, "population": 12_400, "read_at": the_day(today),
                          "since": the_day(today), "population_then": 12_400}


@pg
def test_builds_list_has_the_members_own_systems_with_people_in_one_answer(database, monkeypatch):
    claimed(database, LYNCIS)
    claimed(database, NOBODY_THERE)
    bookmarked(database, HOMAM)
    bookmarked(database, ACHENAR, THEIRS)
    # Only a faction they follow is in this one, so it is not theirs.
    follows(database, RECORDS["HR 5295"]["factions"][0]["name"])
    the_refresh(database, first := lived("32 Lyncis", 9, 9_300), lived("Achenar", 9, 5), lived("Homam", 9, 70),
                read("HR 5295", 9))
    alone = {"since": None, "population_then": None}
    assert ask(database, ("mine", "/my-factions/population"))[0] == {"systems": [
        {"system_id64": str(LYNCIS), "population": 9_300, **alone}, {"system_id64": str(HOMAM), "population": 70, **alone}]}
    a_count(database)
    a_count(database, lived("32 Lyncis", 2, 12_400))
    days_pass(database)
    seen(database, "Homam", 0.1, population=71)
    mine, theirs = ask(database, ("mine", "/my-factions/population"), ("theirs", "/my-factions/population"))
    assert [(one["system_id64"], one["population"], one["population_then"]) for one in mine["systems"]] == [
        (str(LYNCIS), 12_400, 9_300), (str(HOMAM), 71, 70)]
    assert mine["systems"][0]["since"] == the_day(first)
    assert [one["system_id64"] for one in theirs["systems"]] == [str(ACHENAR)]
    # Each as the system's own page has it.
    page = people(database)
    assert {name: page[name] for name in ("population", "since", "population_then")} == {
        name: mine["systems"][0][name] for name in ("population", "since", "population_then")}
    # No more of them than are ever listed.
    monkeypatch.setattr(factions, "MAX_SYSTEMS", 1)
    assert len(ask(database, ("mine", "/my-factions/population"))[0]["systems"]) == 1


@pg
def test_what_is_on_nobodys_list_goes_the_same_night(database, monkeypatch):
    monkeypatch.setattr(population_history, "DROP_ROWS", 1)
    claimed(database, LYNCIS)
    bookmarked(database, ACHENAR)
    bookmarked(database, ACHENAR, THEIRS)
    a_count(database, lived("32 Lyncis", 9, 9_300), lived("Achenar", 9, 5))
    a_count(database, lived("32 Lyncis", 5, 11_000), lived("Achenar", 5, 6))
    for table in (factions.CLAIMS, factions.NOTES):
        database.execute(f"DELETE FROM {table} WHERE owner_account_id = %s", (MINE,))
    assert people(database)["mine"] is False
    assert a_count(database).dropped == 2 and counted(database) == [(ACHENAR, 5), (ACHENAR, 6)]


@pg
def test_what_a_player_saw_since_the_night_is_the_newest_figure(database):
    claimed(database, LYNCIS)
    a_count(database, first := lived("32 Lyncis", 9, 9_300))
    days_pass(database)
    came_by = seen(database, "32 Lyncis", 0.1, population=12_400)
    answer = people(database)
    assert (answer["population"], answer["population_then"]) == (12_400, 9_300)
    assert (at(answer["read_at"]), answer["since"]) == (came_by, the_day(first))
    # The night's work keeps the night's figure, never this one.
    assert population_history.keep(database).written == 0 and counted(database) == [(LYNCIS, 9_300)]


@pg
@pytest.mark.parametrize("gone", [factions.PEOPLE, factions.WATCH])
def test_the_night_and_the_page_do_without_the_table(database, gone):
    claimed(database, LYNCIS)
    the_refresh(database, read("32 Lyncis", 1))
    schema, name = gone.split(".")
    database.execute(f"ALTER TABLE {gone} RENAME TO {name}_away")
    try:
        assert population_history.keep(database).lines() == ["Population history: " + population_history.NOT_KEPT]
        assert people(database)["ready"] is False and people(database)["population"] is None
        # Build's cards have today's figure all the same.
        (one,) = ask(database, ("mine", "/my-factions/population"))[0]["systems"]
        assert one["population"] == RECORDS["32 Lyncis"]["population"] and one["since"] is None
    finally:
        database.execute(f"ALTER TABLE {schema}.{name}_away RENAME TO {name}")


@pg
def test_the_web_apps_own_answer_is_the_sites(database):
    claimed(database, LYNCIS)
    a_count(database, RECORDS["32 Lyncis"])
    assert people(database) == json.loads((FOR_THE_WEB / "factions/32-lyncis-population.json").read_text("utf-8"))


@pg
def test_the_population_is_found_by_the_primary_key(database):
    import psycopg

    the_refresh(database, read("32 Lyncis", 0.1))
    # Made-up rows, only for their number.
    database.execute(f"INSERT INTO {factions.PEOPLE} SELECT system, now() - night * interval '1 day', night "
                     "FROM generate_series(1, 2000) AS system, generate_series(1, 50) AS night")
    database.execute(f"INSERT INTO {factions.WATCH} SELECT %s, system, now() - interval '20 days' "
                     "FROM generate_series(1, 400) AS system", (MINE,))
    for table in (factions.PEOPLE, factions.WATCH):
        database.execute(f"ANALYZE {table}")

    # One system, and as many as a member can have.
    asked = Written()
    for systems in ([7], list(range(1, factions.MAX_SYSTEMS + 1))):
        asyncio.run(factions.people_then(asked, MINE, systems))
    plans = [*(_prepared(database, statement, values, "EXPLAIN (FORMAT JSON) ")[0][0]
               for statement, values in asked.statements),
             psycopg.ClientCursor(database).execute("EXPLAIN (FORMAT JSON) " + population_history.NEW_FIGURES,
                                                    {"systems": [LYNCIS, 5, 6]}).fetchone()[0]]
    for plan in plans:
        nodes = list(plan_nodes((json.loads(plan) if isinstance(plan, str) else plan)[0]["Plan"]))
        assert any(node.get("Index Name") == "population_reading_pkey" for node in nodes), nodes
        assert not [node for node in nodes
                    if node["Node Type"] == "Seq Scan" and node["Relation Name"] == "population_reading"], nodes
