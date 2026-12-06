"""The galaxy the Pi started from, which other tests copy, and two things the
galaxy update does with body classes that this galaxy shows.

Runs on PostgreSQL 18 with every migration applied. The database holds the
twelve real fixture systems as production held them in August, with scores,
archetypes and Find rows made for them by the frozen build code through its
own paths (chunk 0), and with what bodies orbit filled in as the one-time job
of 16 November 2026 leaves them (no score reads it). No body row has a class
of its own: they were all written before migration 027.

Until 6 December 2026 this file also tested the nightly scoring, which worked
these scores out again from our own rows. Step 8 of the ratings rebuild
retired the scores; the nightly work now writes Find rows from the galaxy
tables alone, and tests/test_find_rows.py tests it.

Needs RATINGS_V4_VALIDATION_DATABASE_URL, like the other database tests.
"""
from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timedelta, timezone
import inspect
import os
from pathlib import Path
import sys
from uuid import uuid4

import psycopg
from psycopg import sql
from psycopg.conninfo import make_conninfo
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://galaxy-scores-test.invalid")

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "importer" / "src"))

from spansh_delta import apply as galaxy_update  # noqa: E402
from spansh_delta import find_rows  # noqa: E402
from tests.helpers import finder_seed  # noqa: E402
from tests.ratings_v4_pg_fixture import canonical_database  # noqa: E402
from tests.test_galaxy_update import (  # noqa: E402
    SEPTEMBER, SOL, Galaxy, fill_parents, queue, run, snapshot,
)

ANNOUNCE = "SET LOCAL edfinder.nightly_update = 'on'"
SCORE_TABLES = ("system_rating_vector", "body_mechanics", "economy_opportunity",
                "system_archetype", "system_search")


def _insert(connection, table: str, columns, rows) -> None:
    statement = sql.SQL("INSERT INTO v3_derived.{} ({}) VALUES ({})").format(
        sql.Identifier(table), sql.SQL(", ").join(map(sql.Identifier, columns)),
        sql.SQL(", ").join(sql.Placeholder() * len(columns)))
    with connection.cursor() as cursor:
        cursor.executemany(statement, rows)


@pytest.fixture(scope="module")
def template(tmp_path_factory):
    """Published scores for the twelve real systems, made by the frozen code's
    own chunk paths. Built once; each test gets its own copy."""
    from scripts import v3_system_archetype as archetype_build
    from scripts import v3_system_search as search_build
    from scripts.ratings_v4 import production_generation as build
    from shared_contracts import v3_system_archetype_model as model

    with canonical_database() as (connection, canonical, metadata, payloads):
        generation = finder_seed.build_finder_database(connection, systems=200)
        records = {payload["system"]["id64"]: payload["system"] for payload in payloads}
        encoded, _ = build.encode_chunk(generation, 0, canonical, metadata, list(records.values()))
        with connection.transaction():
            connection.execute(ANNOUNCE)
            _insert(connection, "system_rating_vector", build.VECTOR_COLUMNS, encoded["vectors"])
            _insert(connection, "body_mechanics", build.BODY_COLUMNS, encoded["bodies"])
            _insert(connection, "economy_opportunity", build.OPPORTUNITY_COLUMNS, encoded["opportunities"])
            # Find rows: the frozen query, for the whole of chunk 0.
            connection.execute(
                sql.SQL("INSERT INTO v3_derived.system_search ({}) ").format(
                    sql.SQL(", ").join(map(sql.Identifier, find_rows.FIND_COLUMNS)))
                + sql.SQL(search_build.projection_query_sql()).format(
                    schema=sql.Identifier(canonical["canonical_schema"])),
                {"generation_id": generation, "chunk_ordinal": 0})
            # Archetypes: the frozen builder's own read of chunk 0.
            raw = archetype_build._read_chunk_vectors(connection, generation, 0)
            now = datetime.now(timezone.utc)
            _insert(connection, "system_archetype", archetype_build.ALL_STORED_COLUMNS, [
                archetype_build._wide_tuple(generation, system_id, model.score_raw_system(*raw[system_id]), now)
                for system_id in sorted(records)])
        fill_parents(connection, records.values(), tmp_path_factory.mktemp("galaxy"))
        database = connection.info.dbname
        connection.close()
        yield database, canonical["canonical_schema"], records, generation


@pytest.fixture
def galaxy(template):
    database, schema, records, generation = template
    dsn = os.environ["RATINGS_V4_VALIDATION_DATABASE_URL"]
    name = "galaxy_scores_" + uuid4().hex
    with psycopg.connect(dsn, autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE DATABASE {} TEMPLATE {}").format(
            sql.Identifier(name), sql.Identifier(database)))
        try:
            conninfo = make_conninfo(dsn, dbname=name)
            with psycopg.connect(conninfo, autocommit=True) as connection:
                # The old server's database, which does not keep reach (migration
                # 028 is for the Pi): there the scoring takes every waiting system.
                # The Pi's way is tested in test_reach.py.
                connection.execute("DROP TABLE v3_state.system_reach, v3_state.reach_anchor, "
                                   "v3_state.reach_log")
                found = Galaxy(connection, schema, deepcopy(records), conninfo)
                found.generation = generation
                yield found
        finally:
            admin.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(name)))


# -- the frozen code -----------------------------------------------------------


def test_find_columns_are_the_ones_the_frozen_builder_writes():
    from scripts import v3_system_search as search_build

    source = inspect.getsource(search_build._insert_chunk)
    listed = source.split("INSERT INTO v3_derived.system_search(")[1].split(")")[0]
    assert tuple(name.strip() for name in listed.split(",")) == find_rows.FIND_COLUMNS


# -- the galaxy update and body classes ------------------------------------------
#
# A body row from before migration 027 has no class of its own. Where a
# system's score row can vouch for the class, the galaxy update takes it from
# there (spansh_delta.apply), so that the row is not written again only for
# that. On the Pi every body row has its class (the copy filled them in), so
# none of this happens there, and it goes with the score rows.


def taken(galaxy: Galaxy) -> None:
    """The waiting list emptied, as a night's work leaves it. (The nightly
    work itself would keep the systems whose bodies have no class waiting:
    tests/test_find_rows.py.)"""
    galaxy.connection.execute(f"DELETE FROM {galaxy_update.QUEUE_TABLE}")


def test_an_old_row_is_not_rewritten_just_because_its_class_is_not_recorded(galaxy, tmp_path):
    """Every night Spansh lists thousands of systems in which nothing we store
    changed. Their body rows have no class of their own; the class in their
    score rows says they are unchanged, and they are left alone."""
    run(galaxy, tmp_path, galaxy.records.values())
    taken(galaxy)
    galaxy.connection.execute(f"UPDATE {galaxy.schema}.bodies SET body_class = NULL")
    before = snapshot(galaxy)

    report = run(galaxy, tmp_path, galaxy.records.values(), made_at=SEPTEMBER + timedelta(days=1))

    assert (report.changed, report.unchanged) == (0, 12)
    after = snapshot(galaxy)
    assert {name for name in after if after[name] != before[name]} <= {"runs", "files"}
    assert queue(galaxy) == {}


def test_a_station_coming_or_going_does_not_put_a_systems_classes_in_doubt(galaxy, tmp_path):
    """A system can be on the waiting list only because a station came or
    went. Nothing its scores are made from has changed, so its score rows
    still say what its bodies are, and it is not rewritten for its classes."""
    run(galaxy, tmp_path, galaxy.records.values())
    taken(galaxy)
    galaxy.connection.execute(f"UPDATE {galaxy.schema}.bodies SET body_class = NULL")
    galaxy.connection.execute(
        f"INSERT INTO {galaxy_update.QUEUE_TABLE} (system_id64, changed_tables, source_run_id) "
        "SELECT %s, '{stations}', source_run_id FROM v3_source.source_run "
        "WHERE acquisition_kind = 'DELTA' LIMIT 1", (SOL,))

    report = run(galaxy, tmp_path, [galaxy.records[SOL]], made_at=SEPTEMBER + timedelta(days=1))
    assert (report.changed, report.unchanged) == (0, 1)
    assert queue(galaxy) == {SOL: ["stations"]}

    # The same system waiting for new scores is another matter.
    galaxy.connection.execute(
        f"UPDATE {galaxy_update.QUEUE_TABLE} SET changed_tables = '{{rings,stations}}' WHERE system_id64 = %s",
        (SOL,))
    report = run(galaxy, tmp_path, [galaxy.records[SOL]], made_at=SEPTEMBER + timedelta(days=2))
    assert (report.changed, dict(report.systems_by_table)) == (1, {"bodies": 1})
    assert queue(galaxy) == {SOL: ["bodies", "rings", "stations"]}
