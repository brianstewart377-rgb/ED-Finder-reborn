"""Each system's Find row from the galaxy tables alone (spansh_delta.find_rows):
the query, the nightly work that writes the rows, and the read-only check that
compares such rows with the rows stored. "Ratings rebuild — design", "Step 8,
the last part".

The galaxy is the twelve real fixture systems with the scores, colony types
and Find rows the frozen build code made for them (tests/test_galaxy_scores.py),
and with each body's class filled in as the copy to the Pi filled it: from the
body's score row. That is the Pi as it was before the nightly work changed.

For every one of the twelve, the new way gives the Find row stored, in every
column but Ratings V4's own two numbers. The nightly work writes a waiting
system's row afresh that way and takes it off the waiting list, writes no
Ratings V4 table, and leaves every other system alone; a system the galaxy does
not hold, or one with a body whose class is not in its row, or one whose row
the database refuses, stays on the list with the reason, and does not stop
the others. Where reach is kept, tests/test_reach.py tests what the nightly
work does with it.

The check, on a copy that keeps reach as the Pi does, finds every row the same
and writes nothing; it leaves out the systems on the waiting list, names a row
that differs and the column it differs in, and counts a system in reach with no
row stored.

Runs on PostgreSQL 18 with every migration applied; needs
RATINGS_V4_VALIDATION_DATABASE_URL, like the other database tests.
"""
from __future__ import annotations

from collections import Counter
from copy import deepcopy
from datetime import timedelta
import os
from pathlib import Path
import sys

import psycopg
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://find-rows-test.invalid")

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "importer" / "src"))

from spansh_delta import apply as galaxy_update  # noqa: E402
from spansh_delta import find_rows  # noqa: E402
from spansh_delta import scores  # noqa: E402
from tests.helpers import finder_seed  # noqa: E402
from tests.test_galaxy_scores import ANNOUNCE, SCORE_TABLES, template  # noqa: E402,F401  (the shared fixture)
from tests.test_galaxy_update import (  # noqa: E402
    HD_38179, SEPTEMBER, SMOJOO, SOL, THAILE, Galaxy, _environment, as_new_system, carrier_from, queue, run,
)
from tests.test_reach import MAIA, WITHIN_500_OF_SOL, copy_of, inhabit, work_out  # noqa: E402

COLUMN = {name: index for index, name in enumerate(find_rows.FIND_COLUMNS)}
KINDS = ("elw_count", "ww_count", "ammonia_count", "terraformable_count", "gas_giant_count",
         "hmc_count", "metal_rich_count", "rocky_count", "rocky_ice_count", "icy_count",
         "black_hole_count", "neutron_count", "white_dwarf_count", "other_star_count")
# A system found for the first time: a real one under a new identity.
NEWCOMER = 99158872029
# The four Ratings V4 tables, which the nightly work no longer writes.
RATINGS_V4 = SCORE_TABLES[:4]
# A planet class, and the count it goes into.
CLASS_COUNTS = {"Rocky body": "rocky_count", "High metal content world": "hmc_count",
                "Icy body": "icy_count", "Rocky ice body": "rocky_ice_count",
                "Metal rich body": "metal_rich_count"}


def differing(galaxy: Galaxy, system_ids) -> dict[int, list[str]]:
    """For each system, the columns compared in which the row built the new way
    differs from the row stored; a system with no row either way is named
    with what is missing. Ids and column names only, so a failure shows no
    system's name."""
    stored = find_rows.stored(galaxy.connection, galaxy.generation, system_ids)
    built = find_rows.build(galaxy.connection, galaxy.schema, galaxy.generation, system_ids)
    found: dict[int, list[str]] = {}
    for system_id in system_ids:
        if system_id not in stored or system_id not in built:
            found[system_id] = ["no row " + ("stored" if system_id not in stored else "built")]
            continue
        columns = [column for column in find_rows.COMPARED
                   if stored[system_id][COLUMN[column]] != built[system_id][COLUMN[column]]]
        if columns:
            found[system_id] = columns
    return found


def nightly(galaxy: Galaxy, **options) -> find_rows.ApplyReport:
    """The nightly work after the galaxy update."""
    return find_rows.apply_waiting(galaxy.connection, progress=False, **options)


def rows_of(galaxy: Galaxy, tables, where: str = "true", *args) -> dict[str, list[str]]:
    """Each row of these v3_derived tables that ``where`` picks, with the
    version of it, to tell whether anything wrote it."""
    return {table: galaxy.all(f"SELECT xmin::text || ' ' || t::text FROM v3_derived.{table} t "
                              f"WHERE {where} ORDER BY 1", *args) for table in tables}


def find_row(galaxy: Galaxy, system_id64: int) -> dict[str, object] | None:
    row = galaxy.one(f"SELECT {', '.join(find_rows.FIND_COLUMNS)} FROM v3_derived.system_search "
                     "WHERE system_id64 = %s", system_id64)
    return None if row is None else dict(zip(find_rows.FIND_COLUMNS, row, strict=True))


def reclassed(galaxy: Galaxy, system_id64: int) -> tuple[dict, int, str, str]:
    """The system's record with the class of its first planet of a kind Find
    counts changed, as Spansh changes one now and then: the record, that
    planet's id, and its class before and after."""
    record = deepcopy(galaxy.records[system_id64])
    body = next(body for body in record["bodies"]
                if body.get("type") == "Planet" and body.get("subType") in CLASS_COUNTS)
    was = body["subType"]
    body["subType"] = now = "Rocky body" if was != "Rocky body" else "High metal content world"
    return record, body["id64"], was, now


def held_back(galaxy: Galaxy, system_id64: int) -> None:
    """The class gone from each body row of the system, as a galaxy update
    from before migration 027 left the rows it wrote."""
    galaxy.connection.execute(
        f"UPDATE {galaxy.schema}.bodies SET body_class = NULL WHERE system_id64 = %s", (system_id64,))


def on_the_list(galaxy: Galaxy, system_id64: int, tables: str = "{bodies}") -> None:
    """Put a system on the waiting list, as the galaxy update would."""
    galaxy.connection.execute(
        f"INSERT INTO {galaxy_update.QUEUE_TABLE} (system_id64, changed_tables, source_run_id) "
        "SELECT %s, %s, source_run_id FROM v3_source.source_run "
        "WHERE acquisition_kind = 'DELTA' LIMIT 1", (system_id64, tables))


@pytest.fixture
def galaxy(template):  # noqa: F811  (the fixture imported above)
    """A copy of the scored galaxy, with each body's class as the Pi has it
    (tests/test_reach.py, copy_of)."""
    with copy_of(template) as found:
        # The copy left no body of the twelve without a class.
        assert found.one("SELECT count(*) FROM {s}.bodies WHERE body_class IS NULL") == (0,)
        yield found


@pytest.fixture
def without_reach(galaxy):
    """The same, where reach is not kept (a database without migration 028):
    the nightly work takes every system on the waiting list. Most systems
    here are further than 500 ly from Sol, so the nightly work on them is
    tested this way; tests/test_reach.py tests it with reach."""
    galaxy.connection.execute("DROP TABLE v3_state.system_reach, v3_state.reach_anchor, v3_state.reach_log")
    yield galaxy


@pytest.fixture
def pi(galaxy):
    """The same, with Sol inhabited and reach worked out from it, as the Pi
    keeps it: eight of the twelve systems are within 500 ly."""
    inhabit(galaxy, SOL, 0, 0, 0)
    work_out(galaxy)
    yield galaxy


# -- the query -----------------------------------------------------------------------


def test_two_columns_are_not_compared():
    # tests/test_galaxy_scores.py holds the columns to the frozen builder's.
    assert set(find_rows.FIND_COLUMNS) - set(find_rows.COMPARED) == {"completeness", "confidence"}


def test_the_query_reads_no_ratings_v4_table():
    for name in ("v3_derived", "system_rating_vector", "body_mechanics", "economy_opportunity",
                 "system_archetype", "derived_generation_id"):
        assert name not in find_rows.QUERY, name


@pytest.mark.db
def test_every_real_system_gets_the_row_stored_from_the_galaxy_tables_alone(galaxy):
    real = sorted(galaxy.records)
    assert differing(galaxy, real) == {}
    built = find_rows.build(galaxy.connection, galaxy.schema, galaxy.generation, real)
    assert {(row[COLUMN["completeness"]], row[COLUMN["confidence"]]) for row in built.values()} == {(0.0, 0.0)}
    # The rows hold something to compare: main stars, and bodies of many kinds.
    assert all(row[COLUMN["main_star_class"]] for row in built.values())
    kinds = {kind for kind in KINDS if any(row[COLUMN[kind]] for row in built.values())}
    assert len(kinds) >= 8, sorted(kinds)
    # A system the galaxy does not hold gets no row; nothing asked, nothing built.
    assert find_rows.build(galaxy.connection, galaxy.schema, galaxy.generation, [NEWCOMER]) == {}
    assert find_rows.build(galaxy.connection, galaxy.schema, galaxy.generation, []) == {}


@pytest.mark.db
def test_a_body_with_no_class_counts_as_its_plain_type(galaxy):
    """As Ratings V4 counts a body Spansh gives no sub-type for. The row then
    differs from the stored one, which is what the check is there to show."""
    planet = galaxy.one(
        """SELECT b.body_pk, b.system_id64 FROM {s}.bodies b
             JOIN v3_vocab.body_type t USING (body_type_id)
            WHERE t.public_code = 'planet' AND b.lifecycle_state = 'ACTIVE'
              AND b.body_class IN ('Icy body', 'Rocky body', 'High metal content world')
            ORDER BY b.body_pk LIMIT 1""")
    assert planet is not None
    with galaxy.connection.transaction():
        galaxy.connection.execute(ANNOUNCE)
        galaxy.connection.execute(f"UPDATE {galaxy.schema}.bodies SET body_class = NULL WHERE body_pk = %s",
                                  (planet[0],))
    found = differing(galaxy, sorted(galaxy.records))
    assert list(found) == [planet[1]] and len(found[planet[1]]) == 1
    assert found[planet[1]][0] in ("icy_count", "rocky_count", "hmc_count")


# -- the nightly work ---------------------------------------------------------------
#
# Most of the twelve systems are further than 500 ly from Sol, so these run
# where reach is not kept, and the nightly work takes every waiting system.


@pytest.mark.db
def test_the_waiting_list_gets_its_find_rows_from_the_galaxy_tables_alone(without_reach, tmp_path):
    galaxy, real = without_reach, sorted(without_reach.records)
    run(galaxy, tmp_path, galaxy.records.values())
    assert len(queue(galaxy)) == 12
    ratings_v4 = rows_of(galaxy, RATINGS_V4)
    others = rows_of(galaxy, ["system_search"], "NOT (system_id64 = ANY(%s))", real)

    report = nightly(galaxy)

    assert (report.systems_read, report.written, report.not_written, report.still_waiting) == (12, 12, {}, 0)
    # One of them only gained signals in its rings, which Find does not count.
    assert (report.added, report.changed, report.same) == (0, 11, 1)
    assert queue(galaxy) == {}
    # Each row is the one the galaxy tables give, as they now are, with nothing
    # in Ratings V4's own two numbers.
    assert differing(galaxy, real) == {}
    assert galaxy.all("SELECT DISTINCT completeness, confidence FROM v3_derived.system_search "
                      "WHERE system_id64 = ANY(%s)", real) == [(0.0, 0.0)]
    # Maia's stations (45 fleet carriers among them) now count in Find.
    assert find_row(galaxy, MAIA)["station_count"] == galaxy.one(
        "SELECT count(*) FROM {s}.stations WHERE system_id64 = %s AND lifecycle_state = 'ACTIVE'", MAIA)[0] > 45
    # Not a row of Ratings V4 was written, and no other system's Find row.
    assert rows_of(galaxy, RATINGS_V4) == ratings_v4
    assert rows_of(galaxy, ["system_search"], "NOT (system_id64 = ANY(%s))", real) == others
    text = "\n".join(report.lines())
    assert "Systems taken from the waiting list:" in text and "Find rows written:" in text
    assert report.as_dict()["find_rows"] == 12

    # With nothing waiting, a second run writes nothing at all.
    before = rows_of(galaxy, ["system_search"])
    again = nightly(galaxy)
    assert (again.systems_read, again.written) == (0, 0) and rows_of(galaxy, ["system_search"]) == before
    # And outside the nightly work's own transactions the database's guards
    # close the Find table again.
    with pytest.raises(psycopg.errors.RaiseException):
        galaxy.connection.execute("DELETE FROM v3_derived.system_search WHERE system_id64 = %s", (SOL,))


@pytest.mark.db
def test_systems_that_are_not_waiting_are_left_exactly_as_they_are(without_reach, tmp_path):
    galaxy = without_reach
    run(galaxy, tmp_path, [galaxy.records[HD_38179]])
    others = rows_of(galaxy, SCORE_TABLES, "system_id64 <> %s", HD_38179)
    report = nightly(galaxy)
    assert (report.systems_read, report.written, report.still_waiting) == (1, 1, 0)
    assert rows_of(galaxy, SCORE_TABLES, "system_id64 <> %s", HD_38179) == others


@pytest.mark.db
def test_a_system_found_for_the_first_time_gets_a_find_row_and_no_scores(without_reach, tmp_path):
    galaxy = without_reach
    new = as_new_system(galaxy.records[HD_38179], NEWCOMER, "Test Sector AA-A a1")
    run(galaxy, tmp_path, [new, galaxy.records[HD_38179]])
    report = nightly(galaxy)
    assert (report.added, report.changed + report.same, report.still_waiting) == (1, 1, 0)
    row, original = find_row(galaxy, NEWCOMER), find_row(galaxy, HD_38179)
    assert (row["name"], row["body_count"]) == ("Test Sector AA-A a1", 14)
    # The same real system under another name and in another place: the same row
    # but for those.
    where = {"system_id64", "name", "x_ly", "y_ly", "z_ly", "position_ly", "galaxy_region_id", "region_name"}
    assert {column: value for column, value in row.items() if column not in where} \
        == {column: value for column, value in original.items() if column not in where}
    # No row in any Ratings V4 table: the nightly work keeps none.
    assert {table: galaxy.one(f"SELECT count(*) FROM v3_derived.{table} WHERE system_id64 = %s",
                              NEWCOMER)[0] for table in RATINGS_V4} == dict.fromkeys(RATINGS_V4, 0)


@pytest.mark.db
def test_a_class_spansh_changed_reaches_find_through_the_waiting_list(without_reach, tmp_path):
    """What happened to ten systems on 11 November: Spansh filled in a class,
    and nothing else about the system changed. The galaxy update sees it, and
    Find follows."""
    galaxy = without_reach
    record, body, was, now = reclassed(galaxy, HD_38179)
    before = find_row(galaxy, HD_38179)
    run(galaxy, tmp_path, [record])
    assert "bodies" in queue(galaxy)[HD_38179]
    assert galaxy.one("SELECT body_class FROM {s}.bodies WHERE body_pk = %s", body)[0] == now

    report = nightly(galaxy)

    assert (report.changed, report.not_written, report.still_waiting) == (1, {}, 0)
    after = find_row(galaxy, HD_38179)
    assert (after[CLASS_COUNTS[was]], after[CLASS_COUNTS[now]]) == (
        before[CLASS_COUNTS[was]] - 1, before[CLASS_COUNTS[now]] + 1)


@pytest.mark.db
def test_a_body_gone_from_a_system_is_left_out_of_its_find_row(without_reach, tmp_path):
    galaxy = without_reach
    run(galaxy, tmp_path, galaxy.records.values())
    nightly(galaxy)
    without = deepcopy(galaxy.records[SMOJOO])
    ringed = next(body for body in without["bodies"] if body.get("rings"))
    without["bodies"].remove(ringed)
    before = find_row(galaxy, SMOJOO)
    run(galaxy, tmp_path, [without], made_at=SEPTEMBER + timedelta(days=1))
    assert galaxy.one("SELECT lifecycle_state FROM {s}.bodies WHERE body_pk = %s", ringed["id64"])[0] == "RETIRED"

    report = nightly(galaxy)

    assert (report.changed, report.not_written, report.still_waiting) == (1, {}, 0)
    after = find_row(galaxy, SMOJOO)
    assert after["body_count"] == len(without["bodies"]) == before["body_count"] - 1
    assert after["ring_count"] == before["ring_count"] - len(ringed["rings"])


@pytest.mark.db
def test_a_system_a_carrier_left_gets_its_find_row_written_again(without_reach, tmp_path):
    galaxy = without_reach
    run(galaxy, tmp_path, [galaxy.records[THAILE], galaxy.records[HD_38179]])
    nightly(galaxy)

    def stations() -> tuple[int, int]:
        return find_row(galaxy, THAILE)["station_count"], find_row(galaxy, HD_38179)["station_count"]

    assert stations() == (2, 0)
    # A carrier jumps from Thaile to HD 38179. Only HD 38179 is in the file.
    arrived = deepcopy(galaxy.records[HD_38179])
    arrived["stations"] = [carrier_from(galaxy.records[THAILE])]
    run(galaxy, tmp_path, [arrived], made_at=SEPTEMBER + timedelta(days=1))
    listed = queue(galaxy)
    assert listed[THAILE] == ["stations"] and "stations" in listed[HD_38179]
    ratings_v4 = rows_of(galaxy, RATINGS_V4)

    report = nightly(galaxy)

    assert (report.changed, report.not_written, report.still_waiting) == (2, {}, 0)
    assert stations() == (1, 1)
    assert rows_of(galaxy, RATINGS_V4) == ratings_v4


@pytest.mark.db
def test_a_waiting_system_the_galaxy_does_not_hold_waits_and_does_not_stop_the_others(without_reach, tmp_path):
    galaxy = without_reach
    run(galaxy, tmp_path, [galaxy.records[HD_38179]])
    on_the_list(galaxy, 424242)
    report = nightly(galaxy)
    assert (report.not_written, report.written) == ({424242: find_rows.NOT_HELD}, 1)
    assert set(queue(galaxy)) == {424242} and report.still_waiting == 1
    assert find_row(galaxy, 424242) is None
    assert "1 x the galaxy does not hold it" in "\n".join(report.lines())


@pytest.mark.db
def test_a_system_with_a_body_of_no_known_class_waits_and_says_why(without_reach, tmp_path):
    galaxy = without_reach
    new = as_new_system(galaxy.records[HD_38179], NEWCOMER, "Test Sector AA-A a1")
    run(galaxy, tmp_path, [new, galaxy.records[SOL]])
    held_back(galaxy, NEWCOMER)

    report = nightly(galaxy)

    assert report.not_written == {NEWCOMER: find_rows.UNKNOWN_CLASS}
    assert (report.written, report.still_waiting) == (1, 1) and set(queue(galaxy)) == {NEWCOMER}
    assert find_row(galaxy, NEWCOMER) is None
    text = "\n".join(report.lines())
    assert "1 x the class of one of its bodies is not in the database" in text and "(still waiting)" in text
    assert "The next galaxy update that lists the system fills them in." in text

    # The next galaxy update that lists the system fills its classes in...
    again = run(galaxy, tmp_path, [new], made_at=SEPTEMBER + timedelta(days=1))
    assert (again.changed, dict(again.systems_by_table)) == (1, {"bodies": 1})
    # ...and then it gets its row like any other.
    report = nightly(galaxy)
    assert (report.added, report.not_written, report.still_waiting) == (1, {}, 0)


@pytest.mark.db
def test_a_system_that_waits_keeps_the_find_row_it_had(without_reach, tmp_path):
    galaxy = without_reach
    record, *_ = reclassed(galaxy, HD_38179)
    run(galaxy, tmp_path, [record])
    held_back(galaxy, HD_38179)
    before = rows_of(galaxy, ["system_search"], "system_id64 = %s", HD_38179)
    report = nightly(galaxy)
    assert report.not_written == {HD_38179: find_rows.UNKNOWN_CLASS} and report.still_waiting == 1
    assert rows_of(galaxy, ["system_search"], "system_id64 = %s", HD_38179) == before


@pytest.mark.db
def test_a_row_the_database_refuses_keeps_only_its_own_system_waiting(without_reach, tmp_path):
    galaxy = without_reach
    run(galaxy, tmp_path, [galaxy.records[SOL], galaxy.records[HD_38179], galaxy.records[THAILE]])
    assert set(queue(galaxy)) == {SOL, HD_38179, THAILE}
    # A rule that Sol's new row breaks, and nothing else does.
    galaxy.connection.execute(
        f"ALTER TABLE v3_derived.system_search ADD CONSTRAINT not_sol CHECK (system_id64 <> {SOL}) NOT VALID")
    sol = rows_of(galaxy, ["system_search"], "system_id64 = %s", SOL)

    report = nightly(galaxy)

    assert list(report.not_written) == [SOL] and report.not_written[SOL].startswith("not_sol: ")
    assert set(queue(galaxy)) == {SOL} and report.still_waiting == 1
    # The other two, in the same batch, were written: counted once each.
    assert (report.systems_read, report.written) == (3, 2)
    assert rows_of(galaxy, ["system_search"], "system_id64 = %s", SOL) == sol
    assert "1 x not_sol: " in "\n".join(report.lines())

    # Once the rule is gone, Sol's row is written on the next run.
    galaxy.connection.execute("ALTER TABLE v3_derived.system_search DROP CONSTRAINT not_sol")
    report = nightly(galaxy)
    assert (report.systems_read, report.written, report.not_written, report.still_waiting) == (1, 1, {}, 0)


@pytest.mark.db
def test_before_migration_035_a_system_with_no_scores_waits_for_it(without_reach, tmp_path):
    """The build is safe to deploy before migration 035 is applied. Without
    it, the database refuses a Find row for a system with no Ratings V4 row: the
    system stays on the waiting list with the database's reason, and the others
    are written. The first night after 035, it gets its row."""
    galaxy = without_reach
    tie = "system_search_derived_generation_id_system_id64_fkey"
    # The rule as migration 004 made it, which 035 takes away.
    galaxy.connection.execute(
        f"ALTER TABLE v3_derived.system_search ADD CONSTRAINT {tie} "
        "FOREIGN KEY (derived_generation_id, system_id64) REFERENCES v3_derived.system_rating_vector "
        "DEFERRABLE INITIALLY DEFERRED NOT VALID")
    new = as_new_system(galaxy.records[HD_38179], NEWCOMER, "Test Sector AA-A a1")
    run(galaxy, tmp_path, [new, galaxy.records[SOL]])

    report = nightly(galaxy)

    assert list(report.not_written) == [NEWCOMER] and report.not_written[NEWCOMER].startswith(tie + ": ")
    assert (report.written, report.still_waiting) == (1, 1) and find_row(galaxy, NEWCOMER) is None

    finder_seed.apply_migration(galaxy.connection, 35)
    report = nightly(galaxy)
    assert (report.added, report.not_written, report.still_waiting) == (1, {}, 0)


@pytest.mark.db
def test_the_waiting_list_can_be_worked_through_a_part_at_a_time(without_reach, tmp_path):
    galaxy = without_reach
    run(galaxy, tmp_path, galaxy.records.values())
    first = nightly(galaxy, limit=5)
    assert (first.systems_read, first.written, first.stopped_early, first.still_waiting) == (5, 5, True, 7)
    assert "(stopped at the limit)" in "\n".join(first.lines())
    rest = nightly(galaxy)
    assert (rest.systems_read, rest.written, rest.stopped_early, rest.still_waiting) == (7, 7, False, 0)


@pytest.mark.db
def test_the_nightly_work_and_the_galaxy_update_never_run_at_the_same_time(without_reach, tmp_path):
    galaxy = without_reach
    run(galaxy, tmp_path, [galaxy.records[HD_38179]])
    with psycopg.connect(galaxy.conninfo, autocommit=True) as other:
        other.execute("SELECT pg_advisory_lock(%s)", (galaxy_update.LOCK_KEY,))
        with pytest.raises(galaxy_update.UpdateError, match="did not start"):
            nightly(galaxy)
    assert nightly(galaxy).systems_read == 1


@pytest.mark.db
def test_the_command_writes_the_waiting_list_and_prints_plain_results(without_reach, tmp_path, monkeypatch,
                                                                      capsys):
    galaxy = without_reach
    _environment(monkeypatch, galaxy.conninfo)
    run(galaxy, tmp_path, galaxy.records.values())
    # As the galaxy update tool on the Pi runs it, under the old name.
    assert scores.main(["apply", "--limit", "5"]) == 0
    out = capsys.readouterr().out
    assert "Writing Find rows for the systems on the waiting list" in out and "Find rows written:" in out
    assert out.rstrip().endswith("DONE") and len(queue(galaxy)) == 7
    # A launcher from before the scores were retired still names a file. It is not needed.
    monkeypatch.setenv("EDFINDER_GALAXY_JSON", "1")
    assert scores.main(["apply", str(tmp_path / "not-there.json.gz")]) == 0
    out = capsys.readouterr().out
    assert "Systems taken from the waiting list:" in out and '"find_rows": 7' in out and queue(galaxy) == {}
    # Under its own name.
    assert find_rows.main(["apply"]) == 0
    assert capsys.readouterr().out.rstrip().endswith("DONE")
    assert scores.main(["apply", "--limit", "0"]) == 1
    assert "FAILED: --limit must be 1 or more" in capsys.readouterr().out
    # The score check is retired, and says so.
    assert scores.main(["check", str(tmp_path / "galaxy_1day.json.gz")]) == 2
    assert "REFUSED: the score check is retired" in capsys.readouterr().out
    galaxy.connection.execute("DROP TABLE v3_state.rescore_queue")
    assert scores.main(["apply"]) == 2
    assert "REFUSED" in capsys.readouterr().out


# -- the check -----------------------------------------------------------------------


def rows_and_versions(galaxy: Galaxy) -> dict[str, list[str]]:
    tables = {"find": "v3_derived.system_search", "queue": "v3_state.rescore_queue",
              "systems": f"{galaxy.schema}.systems", "bodies": f"{galaxy.schema}.bodies"}
    return {name: sorted(row[0] for row in galaxy.connection.execute(
        f"SELECT xmin::text || ' ' || t::text FROM {table} t")) for name, table in tables.items()}


def checked(galaxy: Galaxy, limit: int = 100) -> find_rows.CheckReport:
    """The check, on a connection of its own, as the command makes one."""
    with psycopg.connect(galaxy.conninfo, autocommit=True) as connection:
        report = find_rows.check(connection, limit=limit, progress=None)
        # What it left the connection as: nothing can be written through it.
        with pytest.raises(psycopg.errors.ReadOnlySqlTransaction):
            connection.execute("CREATE TEMPORARY TABLE written (one integer)")
    return report


@pytest.mark.db
def test_the_check_finds_every_row_the_same_and_writes_nothing(pi):
    before = rows_and_versions(pi)
    report = checked(pi)
    assert rows_and_versions(pi) == before
    assert (report.in_reach, report.sampled, report.waiting, report.not_stored, report.compared,
            report.same, report.different, report.classless) == (8, 8, 0, 0, 8, 8, 0, 0)
    assert report.agrees
    lines = "\n".join(report.lines())
    assert "RESULT: every row compared is the same." in lines
    # A smaller sample takes fewer.
    assert checked(pi, limit=3).compared == 3


@pytest.mark.db
def test_the_check_names_what_differs_and_leaves_out_the_waiting_list(pi):
    differs, waits, gone, *_ = sorted(WITHIN_500_OF_SOL)
    with pi.connection.transaction():
        pi.connection.execute(ANNOUNCE)
        pi.connection.execute("UPDATE v3_derived.system_search SET station_count = station_count + 1, "
                              "has_rings = NOT has_rings WHERE system_id64 = %s", (differs,))
        pi.connection.execute("DELETE FROM v3_derived.system_search WHERE system_id64 = %s", (gone,))
        # Waiting for new scores, and its stored row made wrong too: it is not compared.
        pi.connection.execute("UPDATE v3_derived.system_search SET station_count = station_count + 5 "
                              "WHERE system_id64 = %s", (waits,))
    pi.connection.execute(
        "INSERT INTO v3_state.rescore_queue (system_id64, changed_tables, source_run_id) "
        "SELECT %s, ARRAY['bodies'], source_run_id FROM v3_source.source_run LIMIT 1", (waits,))

    report = checked(pi)
    assert (report.sampled, report.waiting, report.not_stored, report.not_stored_built,
            report.compared, report.same, report.different) == (8, 1, 1, 1, 6, 5, 1)
    assert report.by_column == Counter({"station_count": 1, "has_rings": 1})
    assert not report.agrees
    lines = "\n".join(report.lines())
    assert f"    {differs}  station_count: " in lines and f"    {differs}  has_rings: " in lines
    assert str(waits) not in lines and str(gone) not in lines
    assert "RESULT: 1 of 6 rows differ. Stop here" in lines


@pytest.mark.db
def test_the_command_prints_what_it_found_and_that_nothing_was_changed(pi, monkeypatch, capsys):
    _environment(monkeypatch, pi.conninfo)
    assert find_rows.main(["check", "--limit", "100"]) == 0
    out = capsys.readouterr().out
    assert "for 100 systems at random within 500 ly. Read only." in out
    assert "RESULT: every row compared is the same." in out
    assert out.rstrip().endswith("DONE: nothing was changed.")
    assert find_rows.main(["check", "--limit", "0"]) == 1
    assert "FAILED: --limit must be 1 or more" in capsys.readouterr().out
    # Reach not worked out: nothing to take a sample of.
    pi.connection.execute("DELETE FROM v3_state.reach_log")
    assert find_rows.main(["check"]) == 2
    assert "REFUSED: reach has not been worked out yet" in capsys.readouterr().out
