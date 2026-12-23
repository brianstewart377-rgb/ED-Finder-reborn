"""The galaxy the Pi started from, which other tests copy.

Runs on PostgreSQL 18 with every migration applied. The database holds the
twelve real fixture systems as production held them in August 2026, with the
Find rows the old build code made for them (tests/fixtures/the_galaxy), and
with what bodies orbit filled in as the one-time job of 16 November 2026 left
them. No body row has a class of its own: they were all written before
migration 027.

What Ratings V4 held for each body, before migration 036 dropped its tables,
is in each copy's ``ratings_v4``, for the tests that compare with it.

Needs RATINGS_V4_VALIDATION_DATABASE_URL, like the other database tests.
"""
from __future__ import annotations

from copy import deepcopy
import json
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
from tests.helpers import the_galaxy  # noqa: E402
from tests.ratings_v4_pg_fixture import canonical_database  # noqa: E402
from tests.test_galaxy_update import (  # noqa: E402
    Galaxy, fill_parents,
)


@pytest.fixture(scope="module")
def template(tmp_path_factory):
    """Built once; each test gets its own copy."""
    with canonical_database() as (connection, canonical, _metadata, payloads):
        records = {payload["system"]["id64"]: payload["system"] for payload in payloads}
        generation, ratings_v4 = the_galaxy.the_galaxy_of_the_pi(connection)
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


def test_the_saved_find_rows_have_every_column_the_nightly_work_writes(galaxy):
    connection = galaxy.connection
    columns = tuple(name for name, in connection.execute(
        "SELECT attname FROM pg_attribute WHERE attrelid = 'v3_derived.system_search'::regclass "
        "AND attnum > 0 AND NOT attisdropped ORDER BY attnum"))
    assert set(find_rows.FIND_COLUMNS) == set(columns)
    saved = json.loads(the_galaxy.SAVED.read_text(encoding="utf-8"))["find_rows"]
    assert {row["system_id64"] for row in saved} == set(galaxy.records) and len(saved) == 12
    assert all({*row, "derived_generation_id"} == set(columns) for row in saved)
