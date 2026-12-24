"""Original V3 schema and retained cohort, in a newly created disposable database."""
import atexit
from contextlib import contextmanager
import os
from pathlib import Path
from uuid import uuid4

from tests.helpers import db_isolation

ROOT = Path(__file__).resolve().parents[1]
_first: list[str] = []


def _drop(dsn: str, database: str) -> None:
    import psycopg
    from psycopg import sql

    with psycopg.connect(dsn, autocommit=True) as admin:
        admin.execute(sql.SQL('DROP DATABASE IF EXISTS {} WITH (FORCE)').format(sql.Identifier(database)))


def _the_first(admin, dsn: str, canonical: dict, metadata: dict) -> str:
    """The database that every test's own is a copy of. Made once in each run of pytest,
    and dropped at its end; no test is given it."""
    import psycopg
    from psycopg import sql
    from psycopg.conninfo import make_conninfo
    # Shared with scripts/dev/seed_cypress_v3_generation.py so the test fixture and the
    # Cypress seed use ONE canonical-bootstrap path (plan D4).
    from scripts.dev.v3_canonical_bootstrap import bootstrap_published_canonical

    if not _first:
        database = 'v4_first_' + uuid4().hex
        atexit.register(_drop, dsn, database)
        admin.execute(sql.SQL('CREATE DATABASE {}').format(sql.Identifier(database)))
        with psycopg.connect(make_conninfo(dsn, dbname=database), autocommit=True) as connection:
            connection.execute((ROOT / 'sql/v3/migrations/001_v3_baseline.sql').read_text())
            bootstrap_published_canonical(connection, canonical, metadata)
        _first.append(database)
    return _first[0]


@contextmanager
def canonical_database():
    import psycopg
    from psycopg import sql
    from psycopg.conninfo import conninfo_to_dict, make_conninfo
    from tests.helpers.real_systems import load_source_fixture

    dsn = os.environ.get('RATINGS_V4_VALIDATION_DATABASE_URL')
    if not dsn:
        db_isolation.database_unavailable(
            'isolated PostgreSQL validation URL not set (RATINGS_V4_VALIDATION_DATABASE_URL)')
    settings = conninfo_to_dict(dsn)
    if (settings.get('host') not in {'127.0.0.1', 'localhost'} or
            settings.get('dbname') != 'ratings_v4_validation'):
        raise ValueError('canonical fixture requires the local ratings_v4_validation service')
    database = 'v4_test_' + uuid4().hex
    canonical, metadata, payloads = load_source_fixture(ROOT / 'tests/fixtures/ratings_v4_sources')
    with psycopg.connect(dsn, autocommit=True) as admin:
        import time as _t; _a=_t.monotonic()
        _name = _the_first(admin, dsn, canonical, metadata); _b=_t.monotonic()
        admin.execute(sql.SQL('CREATE DATABASE {} TEMPLATE {}').format(
            sql.Identifier(database), sql.Identifier(_name)))
        with open(os.environ['RUNNER_TEMP']+'/db.txt','a') as _f:
            _f.write('PROFILE-DB first %.2f copy %.2f\n' % (_b-_a,_t.monotonic()-_b))
        try:
            with psycopg.connect(make_conninfo(dsn, dbname=database), autocommit=True) as connection:
                yield connection, canonical, metadata, payloads
        finally:
            # Only the random database created by this context can be removed.
            admin.execute(sql.SQL('DROP DATABASE {} WITH (FORCE)').format(sql.Identifier(database)))
