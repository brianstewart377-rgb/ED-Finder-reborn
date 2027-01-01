"""The table of the codex's pictures (migration 064), and what the nightly work makes
of it (spansh_delta.codex_pictures).

A web server on this machine stands in for Canonn's; every picture, name and
address is made up. The members' journals go in through the site's own upload.

Runs on PostgreSQL 18 with every migration applied; needs
RATINGS_V4_VALIDATION_DATABASE_URL, like the other database tests.
"""
from __future__ import annotations

from datetime import datetime, timezone
import json
from pathlib import Path

import psycopg
import pytest

from tests import test_journal_upload as upload  # noqa: E402 (sets the API's settings first)
from tests.test_journal_upload import database, journal_database  # noqa: E402, F401
from tests.test_codex_pictures import canonn, picture_file  # noqa: E402, F401
from tests.test_codex_pictures import tool as launcher  # noqa: E402 (deploy/codex_pictures.py)
from tests.test_my_samples_database import DAY, many_members, on_a_pool, send, site  # noqa: E402, F401
from tests.helpers import my_journal as j  # noqa: E402
from tests.helpers.finder_seed import plan_nodes  # noqa: E402
from edfinder_api.exobiology import codex, codex_pictures as kept  # noqa: E402
from edfinder_api.exobiology.my_samples import species_code  # noqa: E402
from spansh_delta import codex_picture_maker as maker  # noqa: E402
from spansh_delta import codex_pictures as job  # noqa: E402

pytestmark = pytest.mark.db

FOUND = species_code(j.sampled("Frutexa Acus", j.WU_F_A2, DAY(1))["Species"])
CODES = [f"{FOUND}_k", "wide_01_k", "narrow_01_k", *(f"other_{at:02}_k" for at in range(27))]


@pytest.fixture
def pictures(site, canonn, tmp_path, monkeypatch):  # noqa: F811
    """The table, empty before and after, and Canonn's list with a picture for each of CODES."""
    monkeypatch.setattr(job, "LIST", canonn.origin + "/list")
    monkeypatch.setattr(job, "PICTURES", canonn.origin + "/pictures/")
    monkeypatch.setattr(job, "LIST_LEAST", 5)
    monkeypatch.setattr(job, "PAUSE_SECONDS", 0)
    good = picture_file(size=(320, 200))

    class Pictures:
        connection, folder, listed = site, tmp_path / "work", dict.fromkeys(CODES, "Test Commander One")
        address = "{}.png".format

        def list_says(self) -> None:
            canonn.answers["/list"] = (200, {}, json.dumps({str(at): {
                "name": f"$Codex_Ent_{code}_Name;", "image_url": f"{job.PICTURES}{self.address(code)}", "image_cmdr": who}
                for at, (code, who) in enumerate(self.listed.items())}).encode())
            for code in self.listed:
                canonn.answers.setdefault(f"/pictures/{self.address(code)}", (200, {}, good))

        def round(self, new_night: bool = False) -> set[str]:
            """One round as deploy/codex_pictures.py goes about it. What was asked for."""
            canonn.asked.clear()
            if new_night:
                (self.folder / job.TURN).unlink(missing_ok=True)
            for name in ("in", "out"):
                (self.folder / name).mkdir(parents=True, exist_ok=True)
                for path in (self.folder / name).iterdir():
                    path.unlink()
            job.fetch(self.connection, self.folder)
            for path in (self.folder / "in").iterdir():
                try:
                    maker.draw(path, self.folder / "out" / path.name)
                except Exception:  # noqa: BLE001  (as in the maker: there is no copy)
                    assert path.name in self.bad
            job.keep(self.connection, self.folder)
            return {path.removeprefix("/pictures/").removesuffix(".png") for path in canonn.asked if path != "/list"}

        bad: set[str] = set()

        def there(self) -> set[str]:
            return {code for (code,) in self.connection.execute(
                "SELECT code FROM v3_state.codex_picture WHERE digest IS NOT NULL").fetchall()}

        def later(self, days: int) -> None:
            self.connection.execute("UPDATE v3_state.codex_picture SET tried_at = tried_at - make_interval(days => %s), "
                                    "listed_at = listed_at - make_interval(days => %s)", (days, days))

    # The database is the same for the whole file.
    site.execute("TRUNCATE v3_state.codex_picture")
    ours = Pictures()
    ours.list_says()
    yield ours
    site.execute("TRUNCATE v3_state.codex_picture")
    # The listener's rows are never changed, so the lock on that is taken off for the clearing.
    site.execute("ALTER TABLE v3_observe.codex_sighting DISABLE TRIGGER USER")
    site.execute("TRUNCATE v3_observe.codex_sighting")
    site.execute("ALTER TABLE v3_observe.codex_sighting ENABLE TRIGGER USER")


def test_members_finds_are_fetched_first_and_nobody_is_named(pictures, monkeypatch, capsys):
    connection = pictures.connection
    send(connection, {j.FIRST: [j.sampled("Frutexa Acus", j.WU_F_A2, DAY(1))]})
    for region in (1, 2, 3):
        connection.execute(
            "INSERT INTO v3_observe.codex_sighting (system_id64, body_id, origin, species_code, region, source_record_ts, observed_at) "
            "VALUES (%s, 1, 'codex', 'Wide_01_K', %s, %s, %s)", (region, region, *[datetime(2026, 12, 20, tzinfo=timezone.utc)] * 2))
    monkeypatch.setattr(job, "A_ROUND", 1)
    assert [pictures.round() for _ in range(3)] == [{f"{FOUND}_k"}, {"wide_01_k"}, {"narrow_01_k"}]
    assert pictures.there() == {f"{FOUND}_k", "wide_01_k", "narrow_01_k"}
    said = capsys.readouterr().out
    assert said.splitlines()[-1] == "Pictures for the codex: 1 more. 3 of 30 are here."
    assert not any(word in said for word in (*CODES, "Test", "member", str(upload.MINE), "127.0.0.1"))
    # All that the database is asked of the members, and all that it says.
    asked = connection.execute(job.FOUND_SQL)
    assert [one.name for one in asked.description] == ["name"]
    assert set(asked.fetchall()) == {("$Codex_Ent_Shrubs_02_Name;",), ("$Codex_Ent_Shrubs_02_F_Name;",)}


def test_members_lines_are_looked_up_by_their_kind(many_members):  # noqa: F811
    """At the size of the Pi's table, which must never be read as a whole."""
    plan = many_members.execute("EXPLAIN (FORMAT JSON) " + job.FOUND_SQL).fetchone()[0][0]["Plan"]
    nodes = list(plan_nodes(plan))
    assert not [node for node in nodes if node["Node Type"] == "Seq Scan" and node["Relation Name"] == "journal_event"]
    looks = [node["Index Cond"] for node in nodes if node.get("Index Name", "").startswith("journal_event")]
    assert looks and all("owner_account_id" in look and "event_type" in look for look in looks), looks


def test_a_night_has_its_measure_and_the_next_one_carries_on(pictures, monkeypatch, canonn):  # noqa: F811
    monkeypatch.setattr(job, "A_ROUND", 5)
    monkeypatch.setattr(job, "A_NIGHT", 12)
    assert [len(pictures.round()) for _ in range(4)] == [5, 5, 2, 0]
    # The second run of the same day has nothing left to do either.
    assert pictures.round(new_night=True) == set() and "/list" not in canonn.asked
    first = pictures.there()
    pictures.later(1)
    second = pictures.round(new_night=True) | pictures.round() | pictures.round()
    assert len(second) == 12 and not second & first and "/list" not in canonn.asked
    pictures.later(1)
    pictures.round(new_night=True), pictures.round()
    assert pictures.there() == set(CODES)
    # All there: nothing is fetched any more, and the list only once a week.
    pictures.later(3)
    assert pictures.round(new_night=True) == set() and canonn.asked == []
    pictures.later(4)
    assert pictures.round(new_night=True) == set() and canonn.asked == ["/list"]


def test_one_that_cannot_be_used_is_tried_again_after_a_week(pictures, canonn, capsys):  # noqa: F811
    pictures.listed = dict.fromkeys(CODES[:6], "Test Commander One")
    gone, words, broken, *good = pictures.listed
    pictures.bad = {broken}
    canonn.answers[f"/pictures/{gone}.png"] = (404, {}, b"")
    canonn.answers[f"/pictures/{words}.png"] = (200, {}, b"<html>")
    canonn.answers[f"/pictures/{broken}.png"] = (200, {}, picture_file()[:500])
    pictures.list_says()
    assert pictures.round() == set(pictures.listed) and pictures.there() == set(good)
    assert capsys.readouterr().out.splitlines() == [
        "Pictures for the codex: 2 could not be fetched. They are tried again in a week.",
        "Pictures for the codex: 3 more, and 1 could not be used. 3 of 6 are here."]
    pictures.later(2)
    assert pictures.round(new_night=True) == set()
    for one in (gone, words, broken):
        canonn.answers[f"/pictures/{one}.png"] = (200, {}, picture_file())
    pictures.later(6)
    assert pictures.round(new_night=True) == {gone, words, broken} and pictures.there() == set(pictures.listed)


def test_the_table_follows_canonns_list(pictures, canonn, capsys):  # noqa: F811
    connection = pictures.connection
    pictures.listed = dict.fromkeys(CODES[:8], "Test Commander One")
    pictures.list_says()
    pictures.round()
    a, b, c, *_ = pictures.listed
    held = dict(connection.execute("SELECT code, digest FROM v3_state.codex_picture").fetchall())
    # One is taken off it, one is by somebody else now, and one is another picture.
    pictures.listed = {code: "Two" if code == b else who for code, who in pictures.listed.items() if code != a}
    pictures.address = lambda code: "another.png" if code == c else f"{code}.png"
    canonn.answers["/pictures/another.png"] = (200, {}, picture_file(size=(500, 100), colour=(9, 200, 9)))
    pictures.list_says()
    pictures.later(8)
    assert pictures.round(new_night=True) == {"another"}
    now = {code: rest for code, *rest in connection.execute("SELECT code, credit, digest FROM v3_state.codex_picture").fetchall()}
    assert set(now) == set(pictures.listed) and now[b] == ["Two", held[b]]
    assert now[c][1] not in (None, held[c])
    # Something else in its place, or a list cut short, takes nothing away.
    for answer in ((503, {}, b""), (200, {}, b"<html>"), (200, {}, b"{}"), (302, {"Location": "/elsewhere"}, b"")):
        canonn.answers["/list"] = answer
        pictures.later(8)
        capsys.readouterr()
        pictures.round(new_night=True)
        assert "Canonn's list could not be read again" in capsys.readouterr().out
        assert pictures.there() == set(pictures.listed)


def test_what_the_api_reads_is_what_was_kept(pictures):
    pictures.listed = dict.fromkeys(CODES[:6], "<b>Two</b>")
    pictures.list_says()
    pictures.round()

    async def work(pool):
        async with pool.acquire() as connection:
            every = await kept.listed(connection)
            assert (await codex.read(connection, None, upload.MINE)).pictures == every
            one = every[CODES[1]]
            return every, one, [await kept.copy(connection, one.code, digest, which)
                                for digest in (one.digest, "0" * 16) for which in ("picture", "thumb")]
    every, one, copies = on_a_pool(pictures.connection, work)
    assert set(every) == set(CODES[:6]) and one.photographer == "<b>Two</b>"
    assert job.small_copy(copies[0], maker.PICTURE) and job.small_copy(copies[1], maker.THUMB) and copies[2:] == [None, None]


def test_before_the_migration_there_are_none_and_nothing_goes_wrong(pictures, tmp_path, capsys):
    pictures.connection.execute("DROP TABLE v3_state.codex_picture")
    (tmp_path / "in").mkdir()
    assert job.fetch(pictures.connection, tmp_path) == 0
    assert "the table for them is not there yet (migration 064)" in capsys.readouterr().out

    async def work(pool):
        async with pool.acquire() as connection:
            assert (await codex.read(connection, None, upload.MINE)).pictures == {}
            return await kept.listed(connection), await kept.copy(connection, "a", "0" * 16, "thumb")
    assert on_a_pool(pictures.connection, work) == ({}, None)
    # And it may go on twice.
    text = (Path(__file__).resolve().parents[1] / "sql/v3/migrations/064_v3_codex_picture.sql").read_text(encoding="utf-8")
    for _ in range(2):
        pictures.connection.execute(text)


@pytest.mark.parametrize("change", [
    {"code": "Stratum"}, {"code": "../a"}, {"credit": ""}, {"credit": "x" * 65}, {"credit": "a\nb"}, {"address": "x" * 601},
    {"picture": b"x"}, {"digest": "0" * 16, "picture": b"x"}, {"digest": "zz", "picture": b"x", "thumb": b"x"},
    {"digest": "0" * 16, "picture": b"x" * 200_001, "thumb": b"x"}, {"digest": "0" * 16, "picture": b"x", "thumb": b"x" * 40_001}])
def test_the_table_takes_nothing_else(pictures, change):
    row = {"code": "a_01", "address": "x", "credit": "Two", "listed_at": datetime(2026, 12, 25, tzinfo=timezone.utc)}

    def put(values):
        pictures.connection.execute("INSERT INTO v3_state.codex_picture (%s) VALUES (%s)" % (
            ", ".join(values), ", ".join(["%s"] * len(values))), list(values.values()))
    put(row)
    with pytest.raises(psycopg.errors.CheckViolation):
        put({**row, "code": "a_02", **change})


def test_what_the_job_on_the_machine_asks_at_its_end_is_answered(pictures):
    """deploy/codex_pictures.py ends every run with how many are here and how many days
    ago Canonn's list was last read; two weeks without a reading is a failed run. The
    question goes through psql there; here PostgreSQL is asked the same words."""
    ask = pictures.connection.execute
    assert ask(launcher.STATUS_SQL).fetchone() == (0, 0, "", 0, "")
    pictures.round()
    listed, there, read, size, days = ask(launcher.STATUS_SQL).fetchone()
    assert (listed, days) == (len(CODES), "0") and 0 < there <= listed and size > 0
    assert len(read) == 10 and read[4] == read[7] == "-" and read.replace("-", "").isdigit()
    pictures.later(13)
    assert ask(launcher.STATUS_SQL).fetchone()[4] == "13" == str(launcher.LIST_STOPPED_DAYS - 1)
    pictures.later(1)
    assert ask(launcher.STATUS_SQL).fetchone()[4] == str(launcher.LIST_STOPPED_DAYS)
