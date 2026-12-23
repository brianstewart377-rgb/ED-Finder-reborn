"""The database Find's tests share, and a pool the API's functions can use on it.

Moved here unchanged from tests/test_find_reach.py on 5 December 2026, when
the old Find's tests were deleted with its routes (ratings rebuild, step 8).
The systems are made-up rows that give the test database the Pi's sizes, to
check how PostgreSQL goes about a query; the answers Find's tests check come
from the real fixture systems.
"""
from __future__ import annotations

import os

import pytest

SYSTEMS = 40_000


@pytest.fixture(scope="module")
def reach_database():
    from tests.helpers import finder_seed
    from tests.ratings_v4_pg_fixture import canonical_database

    with canonical_database() as database:
        connection = database[0]
        finder_seed.build_finder_database(connection, systems=SYSTEMS)
        first, last = finder_seed.FIRST_SYSTEM_ID, finder_seed.FIRST_SYSTEM_ID + SYSTEMS - 1
        # Seeded so that Find's claim rule and reach rule are tested together,
        # as Find applies them: a fifth of the systems inhabited, a tenth
        # being claimed, a seventh out of reach and two sevenths in the outer
        # band only.
        connection.execute(
            """
            INSERT INTO v3_state.system_state
                (system_id64, name, x_ly, y_ly, z_ly, population, station_count,
                 system_updated_at, stations_updated_at, content_hash, source)
            SELECT n, 'State ' || n, 0, 0, 0,
                   CASE WHEN mod(n, 5) = 0 THEN 1000 ELSE 0 END, 1, now(),
                   CASE WHEN mod(n, 5) = 0 THEN now() - interval '200 days'
                        WHEN mod(n, 10) = 1 THEN now() - interval '29 days'
                        ELSE now() - interval '31 days' END,
                   'test', 'test'
              FROM generate_series(%s::bigint, %s::bigint) n
             WHERE mod(n, 5) = 0 OR mod(n, 10) IN (1, 6)
            """,
            (first, last),
        )
        connection.execute(
            """
            INSERT INTO v3_state.system_reach (system_id64, within_250)
            SELECT n, mod(n, 7) NOT IN (4, 5)
              FROM generate_series(%s::bigint, %s::bigint) n
             WHERE mod(n, 7) <> 3
            """,
            (first, last),
        )
        for table in ("system_state", "system_reach"):
            connection.execute(f"ALTER TABLE v3_state.{table} SET (autovacuum_enabled = false)")
            connection.execute(f"VACUUM (ANALYZE) v3_state.{table}")
        yield connection


async def _api_pool(connection, server_settings=None):
    import asyncpg
    from psycopg.conninfo import conninfo_to_dict

    settings = conninfo_to_dict(os.environ["RATINGS_V4_VALIDATION_DATABASE_URL"])
    return await asyncpg.create_pool(
        host=settings.get("host"),
        port=int(settings.get("port", 5432)),
        user=settings.get("user"),
        password=settings.get("password"),
        database=connection.info.dbname,
        min_size=1, max_size=2, statement_cache_size=0, server_settings=server_settings,
    )
