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
from tests.helpers import the_galaxy  # noqa: E402
from tests.ratings_v4_pg_fixture import canonical_database  # noqa: E402
from tests.test_galaxy_update import (  # noqa: E402
    Galaxy, fill_parents,
)



@pytest.fixture(scope="module")
def template(tmp_path_factory):
    """Published scores for the twelve real systems, made by the frozen code's
    own chunk paths, then Ratings V4's tables dropped by migration 036 as on
    the Pi. Built once; each test gets its own copy."""
    with canonical_database() as (connection, canonical, metadata, payloads):
        records = {payload["system"]["id64"]: payload["system"] for payload in payloads}
        generation, ratings_v4 = the_galaxy.made_by_the_frozen_code(connection, canonical, metadata, records)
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
