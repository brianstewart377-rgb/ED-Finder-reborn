"""Each system's Find row from the galaxy tables alone (spansh_delta.find_rows),
and the read-only check that compares such rows with the rows stored.
"Ratings rebuild — design", "Step 8, the last part".

The galaxy is the twelve real fixture systems with the scores, colony types
and Find rows the frozen build code made for them (tests/test_galaxy_scores.py),
and with each body's class filled in as the copy to the Pi filled it: from the
body's score row. For every one of them the new way gives the Find row stored,
in every column but Ratings V4's own two numbers. So it does after the galaxy
update has written some of them again and the nightly scoring has scored them
again from our own rows: a class Spansh changed, a body gone, a carrier gone
from one system to another, and a system found for the first time.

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
from psycopg import sql
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://find-rows-test.invalid")

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "importer" / "src"))

from spansh_delta import find_rows  # noqa: E402
from spansh_delta import scores  # noqa: E402
from tests.test_galaxy_scores import ANNOUNCE, template  # noqa: E402,F401  (the shared fixture)
from tests.test_galaxy_update import (  # noqa: E402
    HD_38179, SEPTEMBER, SMOJOO, SOL, THAILE, Galaxy, _environment, as_new_system, carrier_from, run,
)
from tests.test_reach import WITHIN_500_OF_SOL, copy_of, inhabit, work_out  # noqa: E402

COLUMN = {name: index for index, name in enumerate(find_rows.FIND_COLUMNS)}
KINDS = ("elw_count", "ww_count", "ammonia_count", "terraformable_count", "gas_giant_count",
         "hmc_count", "metal_rich_count", "rocky_count", "rocky_ice_count", "icy_count",
         "black_hole_count", "neutron_count", "white_dwarf_count", "other_star_count")
# A system found for the first time: a real one under a new identity.
NEWCOMER = 99158872029


def as_the_copy_left_them(galaxy: Galaxy) -> int:
    """Each body's class, filled in as the copy to the Pi filled it
    (scripts/pi/copy_to_pi.py, removed in #107): the body's own if it has one,
    else the one in its score row, else, for a barycentre or a belt cluster,
    its plain type. Returns how many rows it filled."""
    with galaxy.connection.transaction():
        galaxy.connection.execute(ANNOUNCE)
        return galaxy.connection.execute(sql.SQL(
            """UPDATE {}.bodies b SET body_class = coalesce(
                   (SELECT m.body_class FROM v3_derived.body_mechanics m
                     WHERE m.derived_generation_id = %s AND m.system_id64 = b.system_id64
                       AND m.body_pk = b.body_pk),
                   (SELECT t.public_code FROM v3_vocab.body_type t
                     WHERE t.body_type_id = b.body_type_id
                       AND t.public_code IN ('barycentre', 'belt_cluster')))
                WHERE b.body_class IS NULL""").format(sql.Identifier(galaxy.schema)),
            (galaxy.generation,)).rowcount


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


def scored(galaxy: Galaxy):
    return scores.apply_waiting(galaxy.connection, progress=False)


@pytest.fixture
def galaxy(template):  # noqa: F811  (the fixture imported above)
    """A copy of the scored galaxy, with each body's class as the Pi has it."""
    with copy_of(template) as found:
        assert as_the_copy_left_them(found) > 0
        yield found


@pytest.fixture
def pi(galaxy):
    """The same, with Sol inhabited and reach worked out from it, as the Pi
    keeps it: eight of the twelve systems are within 500 ly."""
    inhabit(galaxy, SOL, 0, 0, 0)
    work_out(galaxy)
    yield galaxy


# -- the query -----------------------------------------------------------------------


def test_the_columns_are_the_find_tables_and_two_are_not_compared():
    assert find_rows.FIND_COLUMNS == scores.FIND_COLUMNS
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


@pytest.mark.db
def test_and_after_the_nightly_update_and_scoring_have_been_over_some_of_them(galaxy, tmp_path):
    """Rows written by the galaxy update and scored from our own rows by the
    nightly scoring, whose Find rows the frozen query rebuilt. (On the old
    server's terms, which kept no reach: three of these systems are further
    than 500 ly from Sol, the one inhabited system here.)"""
    galaxy.connection.execute("DROP TABLE v3_state.system_reach, v3_state.reach_anchor, v3_state.reach_log")
    # Thaile's carriers as the galaxy update writes them, so that one can leave.
    run(galaxy, tmp_path, [galaxy.records[THAILE], galaxy.records[HD_38179]])
    assert scored(galaxy).still_waiting == 0
    changed = deepcopy(galaxy.records[HD_38179])
    body = next(body for body in changed["bodies"] if body.get("type") == "Planet" and body.get("subType"))
    body["subType"] = "Rocky body" if body["subType"] != "Rocky body" else "High metal content world"
    # A carrier leaves Thaile for HD 38179. Thaile is not in the file.
    changed["stations"] = [carrier_from(galaxy.records[THAILE])]
    without = deepcopy(galaxy.records[SMOJOO])
    ringed = next(body for body in without["bodies"] if body.get("rings"))
    without["bodies"].remove(ringed)
    newcomer = as_new_system(galaxy.records[HD_38179], NEWCOMER, "Test Sector AA-A a1")

    run(galaxy, tmp_path, [changed, without, newcomer], made_at=SEPTEMBER + timedelta(days=1))
    report = scored(galaxy)
    assert (report.added, report.changed, report.find_only, report.cannot_score,
            report.still_waiting) == (1, 2, 1, {}, 0)

    every = sorted({*galaxy.records, NEWCOMER})
    assert differing(galaxy, every) == {}
    built = find_rows.build(galaxy.connection, galaxy.schema, galaxy.generation, every)
    station = COLUMN["station_count"]
    assert (built[THAILE][station], built[HD_38179][station]) == (1, 1)
    assert built[SMOJOO][COLUMN["body_count"]] == len(without["bodies"])
    assert built[NEWCOMER][COLUMN["body_count"]] == len(newcomer["bodies"])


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
