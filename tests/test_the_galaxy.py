"""The test galaxy made from a file is the one the frozen build code makes.

Until 23 December 2026 the tests made their galaxy's Find rows with Ratings
V4's frozen code, which nothing else uses. This is the proof that it can go.

Needs RATINGS_V4_VALIDATION_DATABASE_URL, like the other database tests.
"""
from __future__ import annotations

import os
from pathlib import Path
import re
import sys

import psycopg
from psycopg import sql
from psycopg.conninfo import make_conninfo
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "importer" / "src"))

from spansh_delta import find_rows  # noqa: E402
from tests.helpers import the_galaxy  # noqa: E402
from tests.ratings_v4_pg_fixture import canonical_database  # noqa: E402
from tests.test_galaxy_scores import template  # noqa: E402,F401
from tests.test_galaxy_update import fill_parents  # noqa: E402


@pytest.fixture(scope="module")
def frozen(template):  # noqa: F811
    database, _, records, _, ratings_v4 = template
    dsn = make_conninfo(os.environ["RATINGS_V4_VALIDATION_DATABASE_URL"], dbname=database)
    with psycopg.connect(dsn, autocommit=True) as connection:
        yield connection, records, ratings_v4


def test_the_file_holds_what_the_frozen_code_makes(frozen):
    connection, records, ratings_v4 = frozen
    made = the_galaxy.as_text(the_galaxy.what_it_made(connection, ratings_v4, records))
    saved = the_galaxy.SAVED.read_text(encoding="utf-8") if the_galaxy.SAVED.exists() else ""
    if made != saved:
        import base64
        import zlib
        packed = base64.b64encode(zlib.compress(made.encode(), 9)).decode()
        print("\n".join("SAVED " + packed[at:at + 900] for at in range(0, len(packed), 900)))
    assert made == saved, "the file and the frozen code differ"


def test_the_file_has_every_column_of_a_find_row_and_every_system(frozen):
    connection, records, ratings_v4 = frozen
    made = the_galaxy.what_it_made(connection, ratings_v4, records)
    assert len(made["find_rows"]) == len(records) == 12
    assert all({*row, "derived_generation_id"} == set(find_rows.FIND_COLUMNS) for row in made["find_rows"])


# What is new in each database by nature: random ids, the time of day and the
# number of the transaction; also where a text has one of them in it.
NEW_EACH_TIME = ("uuid", "timestamptz")
IN_A_TEXT = re.compile(r"[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
                       r"|\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?(?:\+00:00|\+00|Z)?")


def everything_in(connection) -> dict[str, list[str]]:
    """Every row of every table, without what is new each time."""
    found = {}
    for schema, table in connection.execute(
            "SELECT schemaname, tablename FROM pg_tables WHERE schemaname LIKE 'v3%%' "
            "ORDER BY schemaname, tablename").fetchall():
        dropped = [column for column, in connection.execute(
            "SELECT a.attname FROM pg_attribute a JOIN pg_type t ON t.oid = a.atttypid "
            "WHERE a.attrelid = %s::regclass AND a.attnum > 0 "
            "AND (t.typname = ANY(%s) OR a.attname = 'transaction_id')",
            (f"{schema}.{table}", list(NEW_EACH_TIME))).fetchall()]
        found[f"{schema}.{table}"] = sorted(IN_A_TEXT.sub("*", row) for row, in connection.execute(
            sql.SQL("SELECT (to_jsonb(t) - %s::text[])::text FROM {} t").format(sql.Identifier(schema, table)),
            (dropped,)).fetchall())
    return found


def test_the_galaxy_made_from_the_file_is_the_same_in_every_table(frozen, tmp_path_factory):
    connection, records, ratings_v4 = frozen
    with canonical_database() as (other, _canonical, _metadata, _payloads):
        _, bodies = the_galaxy.made_from_the_file(other)
        fill_parents(other, records.values(), tmp_path_factory.mktemp("galaxy"))
        ours, theirs = everything_in(other), everything_in(connection)
    assert bodies == ratings_v4
    assert ours.keys() == theirs.keys() and len(ours) > 30
    differ = {table: (len(ours[table]), len(theirs[table]),
                      [row[:300] for row in ours[table] if row not in theirs[table]][:2],
                      [row[:300] for row in theirs[table] if row not in ours[table]][:2])
              for table in ours if ours[table] != theirs[table]}
    for table, what in differ.items():
        print("DIFFERS", table, what)
    assert not differ, sorted(differ)
