"""Migration 035: the Find table stops requiring a Ratings V4 row beside each
of its rows. "Ratings rebuild — design", "Step 8, the last part".

The migration changes the shape of one table and nothing else: it removes one
rule, reads and writes no row, and can run again. Before it, the database
refuses a Find row for a system with no Ratings V4 row; after it, such a row
is taken. Every column, every other rule and every index of the Find table
are as they were, and so are the Ratings V4 tables.

The rows here are made up, as tests/helpers/finder_seed.py makes them: they
are there so that the rule has rows to hold, and no answer is checked on them.

The build that is live goes on writing a Ratings V4 row before each Find row.
That it still works with the rule gone is what the nightly work's own tests
show: every one of them runs on a database with this migration applied.

Runs on PostgreSQL 18; needs RATINGS_V4_VALIDATION_DATABASE_URL, like the
other database tests.
"""
from __future__ import annotations

import re
from pathlib import Path

import psycopg
import pytest

from tests.helpers import finder_seed

ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "sql" / "v3" / "migrations" / "035_v3_find_table_without_ratings_v4.sql"
SYSTEMS = 5
# A system with no Ratings V4 row: one past the seeded systems.
UNSCORED = finder_seed.FIRST_SYSTEM_ID + SYSTEMS
# How the nightly work says a transaction is its own (migration 025).
ANNOUNCE = "SET LOCAL edfinder.nightly_update = 'on'"

SHAPE = {
    "columns": """SELECT table_name, column_name, data_type, is_nullable, column_default
                    FROM information_schema.columns
                   WHERE table_schema = 'v3_derived' ORDER BY 1, ordinal_position""",
    "rules": """SELECT c.conrelid::regclass::text, c.conname, pg_get_constraintdef(c.oid)
                  FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
                 WHERE n.nspname = 'v3_derived' ORDER BY 1, 2""",
    "indexes": """SELECT tablename, indexname, indexdef FROM pg_indexes
                   WHERE schemaname = 'v3_derived' ORDER BY 1, 2""",
    "views": """SELECT viewname, definition FROM pg_views WHERE schemaname = 'v3_app' ORDER BY 1""",
}
ROWS = "SELECT count(*) FROM v3_derived.%s"
TABLES = ("system_search", "system_rating_vector", "system_archetype")


def code_of(text: str) -> str:
    """The SQL without its comments (no string in this file holds '--')."""
    return "\n".join(line.split("--", 1)[0] for line in text.splitlines())


def shape(connection) -> dict[str, list[tuple]]:
    return {name: connection.execute(query).fetchall() for name, query in SHAPE.items()}


def tie(found: dict[str, list[tuple]]) -> list[tuple]:
    """The Find table's rules that point at Ratings V4's main table."""
    return [rule for rule in found["rules"]
            if rule[0] == "v3_derived.system_search" and "FOREIGN KEY" in rule[2]
            and "system_rating_vector" in rule[2]]


def add_a_find_row(connection, generation: str) -> None:
    """A Find row for a system with no Ratings V4 row, written the way the
    nightly work writes: in a transaction that says it is the nightly update
    (migration 025). The rule is checked when the transaction ends."""
    columns = [row[0] for row in connection.execute(
        "SELECT column_name FROM information_schema.columns WHERE table_schema = 'v3_derived' "
        "AND table_name = 'system_search' ORDER BY ordinal_position").fetchall()]
    chosen = ", ".join("%s::bigint" if name == "system_id64" else name for name in columns)
    with connection.transaction():
        connection.execute(ANNOUNCE)
        connection.execute(
            f"INSERT INTO v3_derived.system_search ({', '.join(columns)}) SELECT {chosen} "
            "FROM v3_derived.system_search WHERE derived_generation_id = %s AND system_id64 = %s",
            (UNSCORED, generation, finder_seed.FIRST_SYSTEM_ID))


# -- the file -----------------------------------------------------------------------


def test_the_migration_removes_one_rule_and_touches_no_row():
    text = MIGRATION.read_text(encoding="utf-8")
    assert text.lstrip().startswith("--")
    assert "\nBEGIN;\n" in text and text.rstrip().endswith("COMMIT;")
    assert "SET LOCAL lock_timeout = '5s';" in text
    assert b"\r\n" not in MIGRATION.read_bytes()
    code = code_of(text)
    # The one thing it does to a table.
    assert re.findall(r"\bALTER TABLE\b[^;']*", code) == [
        "ALTER TABLE v3_derived.system_search DROP CONSTRAINT %I"]
    for word in ("INSERT", "UPDATE", "DELETE", "TRUNCATE", "COPY", "CREATE", "ADD", "REINDEX", "VACUUM"):
        assert not re.search(r"\b%s\b" % word, code), word
    # What it reads is PostgreSQL's own list of rules, and nothing else.
    assert re.findall(r"\bFROM\s+([\w.]+)", code) == ["pg_catalog.pg_constraint"]
    assert code.count("DROP") == 1


# -- in the database ------------------------------------------------------------------


@pytest.fixture(scope="module")
def before_035():
    """A database with every migration before 035, and five seeded systems."""
    from tests.ratings_v4_pg_fixture import canonical_database

    with canonical_database() as database:
        connection = database[0]
        generation = finder_seed.build_finder_database(connection, systems=SYSTEMS, through=34)
        yield connection, str(generation)


@pytest.mark.db
def test_only_the_tie_goes_and_a_find_row_no_longer_needs_a_ratings_row(before_035):
    connection, generation = before_035
    was = shape(connection)
    rows = {table: connection.execute(ROWS % table).fetchone()[0] for table in TABLES}
    assert len(tie(was)) == 1
    assert rows["system_search"] == rows["system_rating_vector"] == SYSTEMS

    # Before: the database refuses the row.
    with pytest.raises(psycopg.errors.ForeignKeyViolation):
        add_a_find_row(connection, generation)
    assert connection.execute(ROWS % "system_search").fetchone()[0] == SYSTEMS

    finder_seed.apply_migration(connection, 35)
    now = shape(connection)
    assert tie(now) == []
    # Nothing else is different: the one rule is the whole change.
    assert now["rules"] == [rule for rule in was["rules"] if rule not in tie(was)]
    for part in ("columns", "indexes", "views"):
        assert now[part] == was[part], part
    assert {table: connection.execute(ROWS % table).fetchone()[0] for table in TABLES} == rows

    # After: the row is taken, and no Ratings V4 row was made for it.
    add_a_find_row(connection, generation)
    assert connection.execute(ROWS % "system_search").fetchone()[0] == SYSTEMS + 1
    assert connection.execute(
        "SELECT count(*) FROM v3_derived.system_rating_vector WHERE system_id64 = %s",
        (UNSCORED,)).fetchone()[0] == 0

    # It can run again, and changes nothing more.
    finder_seed.apply_migration(connection, 35)
    assert shape(connection) == now
