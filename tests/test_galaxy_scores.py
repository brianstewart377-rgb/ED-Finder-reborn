"""The galaxy the Pi started from, which other tests copy.

Runs on PostgreSQL 18 with every migration applied. The database holds the
twelve real fixture systems as production held them in August, with scores,
archetypes and Find rows made for them by the frozen build code through its
own paths (chunk 0), and with what bodies orbit filled in as the one-time job
of 16 November 2026 leaves them (no score reads it). No body row has a class
of its own: they were all written before migration 027.

Then migration 036 drops Ratings V4's tables, as it does on the Pi, so the
Find rows stay and the scores and colony types go. What Ratings V4 held for
each body is kept first, in each copy's ``ratings_v4``, for the tests that
compare with it.

Until 6 December 2026 this file also tested the nightly scoring, which worked
these scores out again from our own rows. Step 8 of the ratings rebuild
retired the scores; the nightly work now writes Find rows from the galaxy
tables alone, and tests/test_find_rows.py tests it. Until migration 036 it
also tested the galaxy update taking a body's class from its score row; that
went with the score rows.

Needs RATINGS_V4_VALIDATION_DATABASE_URL, like the other database tests.
"""
from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timezone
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

from spansh_delta import find_rows  # noqa: E402
from tests.helpers import finder_seed  # noqa: E402
from tests.ratings_v4_pg_fixture import canonical_database  # noqa: E402
from tests.test_galaxy_update import (  # noqa: E402
    Galaxy, fill_parents,
)

ANNOUNCE = "SET LOCAL edfinder.nightly_update = 'on'"
# What Ratings V4 held for each body, kept before migration 036 drops it.
KEPT = ("body_class", "subtype_present", "spectral_class", "volcanism", "terraformable",
        "tidally_locked", "reserve_level")


def _insert(connection, table: str, columns, rows) -> None:
    statement = sql.SQL("INSERT INTO v3_derived.{} ({}) VALUES ({})").format(
        sql.Identifier(table), sql.SQL(", ").join(map(sql.Identifier, columns)),
        sql.SQL(", ").join(sql.Placeholder() * len(columns)))
    with connection.cursor() as cursor:
        cursor.executemany(statement, rows)


@pytest.fixture(scope="module")
def template(tmp_path_factory):
    """Published scores for the twelve real systems, made by the frozen code's
    own chunk paths, then Ratings V4's tables dropped by migration 036 as on
    the Pi. Built once; each test gets its own copy."""
    from scripts import v3_system_archetype as archetype_build
    from scripts import v3_system_search as search_build
    from scripts.ratings_v4 import production_generation as build
    from shared_contracts import v3_system_archetype_model as model

    with canonical_database() as (connection, canonical, metadata, payloads):
        records = {payload["system"]["id64"]: payload["system"] for payload in payloads}
        ratings_v4: dict[int, dict[int, dict[str, object]]] = {}

        def made_before_036(generation: str) -> None:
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
                    archetype_build._wide_tuple(generation, system_id, model.score_raw_system(*raw[system_id]),
                                                now)
                    for system_id in sorted(records)])
            for system_id, body_pk, *kept in connection.execute(
                    sql.SQL("SELECT system_id64, body_pk, {} FROM v3_derived.body_mechanics "
                            "WHERE derived_generation_id = %s").format(
                        sql.SQL(", ").join(map(sql.Identifier, KEPT))), (generation,)):
                ratings_v4.setdefault(system_id, {})[body_pk] = dict(zip(KEPT, kept, strict=True))

        generation = finder_seed.build_finder_database(connection, systems=200, before_036=made_before_036)
        assert connection.execute("SELECT to_regclass('v3_derived.body_mechanics')").fetchone() == (None,)
        fill_parents(connection, records.values(), tmp_path_factory.mktemp("galaxy"))
        database = connection.info.dbname
        connection.close()
        yield database, canonical["canonical_schema"], records, generation, ratings_v4


@pytest.fixture
def galaxy(template):
    database, schema, records, generation, ratings_v4 = template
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
                found.ratings_v4 = ratings_v4
                yield found
        finally:
            admin.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(name)))


# -- the frozen code -----------------------------------------------------------


def test_find_columns_are_the_ones_the_frozen_builder_writes():
    from scripts import v3_system_search as search_build

    source = inspect.getsource(search_build._insert_chunk)
    listed = source.split("INSERT INTO v3_derived.system_search(")[1].split(")")[0]
    assert tuple(name.strip() for name in listed.split(",")) == find_rows.FIND_COLUMNS
