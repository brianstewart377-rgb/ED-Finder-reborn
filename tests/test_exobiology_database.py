"""What the Exobiology page's list reads from PostgreSQL
(edfinder_api/exobiology/targets.py), and how.

The galaxy is the twelve real fixture systems with the 33 real systems around
Eta Carinae (tests/fixtures/exobiology/README.md) added by the nightly galaxy
update's own code. What is read must be what the same records give without a
database (tests/helpers/exobiology_systems.py), which is what
tests/test_exobiology.py checks the rules on.

The last part looks only at how PostgreSQL goes about the statements at the
Pi's sizes. Its rows are made up, and no answer is checked on them.

Runs on PostgreSQL 18 with every migration applied; needs
RATINGS_V4_VALIDATION_DATABASE_URL, like the other database tests.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
import os
import uuid

import asyncpg
import psycopg
from psycopg import sql
from psycopg.conninfo import make_conninfo
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://exobiology-test.invalid")

from edfinder_api.exobiology import rules, targets  # noqa: E402
from tests.helpers import exobiology_systems as real  # noqa: E402
from tests.helpers.finder_seed import _prepared, plan_nodes  # noqa: E402
from tests.test_galaxy_update import Galaxy, migrated_galaxy, run  # noqa: E402
from tests.test_map_star_queries import on_the_database  # noqa: E402

pytestmark = pytest.mark.db

STRATUM = rules.SPECIES["stratum-tectonicas"]
MINE, THEIRS = uuid.UUID(int=71), uuid.UUID(int=72)
# Real systems of the fixture: four planets with Stratum on their maps, and
# the one where Stratum Tectonicas itself was logged.
MAPPED, LOGGED = 1745467937962, 286915545683


@pytest.fixture(scope="module")
def galaxy(tmp_path_factory):
    directory = tmp_path_factory.mktemp("exobiology")
    with migrated_galaxy(directory) as (database, schema, records):
        conninfo = make_conninfo(os.environ["RATINGS_V4_VALIDATION_DATABASE_URL"], dbname=database)
        with psycopg.connect(conninfo, autocommit=True) as connection:
            found = Galaxy(connection, schema, records, conninfo)
            run(found, directory, list(real.records().values()), made_at=real.RECORDED)
            for account in (MINE, THEIRS):
                connection.execute("INSERT INTO v3_identity.account (account_id) VALUES (%s)", (account,))
            yield found


def read(galaxy: Galaxy, radius_ly: float = 60, account: uuid.UUID = MINE) -> targets.Found:
    async def work(connection):
        start = await targets.start_system(connection, galaxy.schema, real.ETA_CARINAE)
        return await targets.read(connection, galaxy.schema, STRATUM, (start["x_ly"], start["y_ly"], start["z_ly"]),
                                  radius_ly, account)
    return on_the_database(galaxy, work)


@pytest.mark.parametrize("radius_ly, planets", [(25, 3), (60, 47)])
def test_what_is_read_is_what_the_records_hold(galaxy, radius_ly, planets):
    stored, expected = read(galaxy, radius_ly), real.found_near(STRATUM, radius_ly=radius_ly)
    assert list(stored.systems) == list(expected.systems)
    assert [one.name for one in stored.systems.values()] == [one.name for one in expected.systems.values()]
    for id64, system in expected.systems.items():
        assert stored.systems[id64].distance_ly == pytest.approx(system.distance_ly)
    assert len(expected.planets) == planets
    assert list(stored.planets) == list(expected.planets)
    assert stored.neighbours == expected.neighbours
    assert (stored.systems_looked_at, stored.searched_ly) == (len(expected.systems), radius_ly)


def names(found: targets.Found) -> set[str]:
    return {one.system.name for one in targets.ranked(STRATUM, found, 30, real.RECORDED)}


@pytest.mark.parametrize("population, stations", [(1000, 0), (0, 1)], ids=["inhabited", "a building site only"])
def test_a_system_people_live_or_build_in_is_left_out(galaxy, population, stations):
    before = names(read(galaxy))
    name = real.records()[MAPPED]["name"]
    assert name in before
    galaxy.connection.execute(
        """INSERT INTO v3_state.system_state (system_id64, name, x_ly, y_ly, z_ly, population, station_count,
                                             construction_site_count, system_updated_at, content_hash, source)
           VALUES (%s, %s, 0, 0, 0, %s, %s, %s, now(), 'test', 'test')""",
        (MAPPED, name, population, stations, stations))
    try:
        assert names(read(galaxy)) == before - {name}
    finally:
        galaxy.connection.execute("DELETE FROM v3_state.system_state WHERE system_id64 = %s", (MAPPED,))


def test_a_members_own_claim_is_left_out_for_them_alone(galaxy):
    name = real.records()[LOGGED]["name"]
    galaxy.connection.execute(
        "INSERT INTO v3_private.haul_system_claim (owner_account_id, system_id64, system_name, claimed_at) "
        "VALUES (%s, %s, %s, now())", (MINE, LOGGED, name))
    try:
        assert name not in names(read(galaxy, account=MINE))
        assert name in names(read(galaxy, account=THEIRS))
    finally:
        galaxy.connection.execute("DELETE FROM v3_private.haul_system_claim")


def test_the_nearest_systems_are_looked_at_first_and_the_answer_says_how_far(galaxy, monkeypatch):
    everything = list(real.found_near(STRATUM).systems.values())
    monkeypatch.setattr(targets, "SYSTEMS_MAX", 5)
    found = read(galaxy)
    assert list(found.systems) == [one.id64 for one in everything[:5]]
    assert found.systems_looked_at == 5
    assert found.searched_ly == pytest.approx(everything[5].distance_ly)


def test_the_nearest_planets_are_taken_first_and_the_answer_says_how_far(galaxy, monkeypatch):
    whole = real.found_near(STRATUM)
    monkeypatch.setattr(targets, "PLANETS_MAX", 4)
    found = read(galaxy)
    assert list(found.planets) == list(whole.planets[:4])
    assert found.searched_ly == pytest.approx(whole.systems[whole.planets[4].system_id64].distance_ly)


def test_a_statement_is_ended_after_its_time(galaxy, monkeypatch):
    monkeypatch.setattr(targets, "STATEMENT_TIMEOUT_MS", 200)
    monkeypatch.setattr(targets, "ATMOSPHERES_SQL", "SELECT pg_sleep(20)")
    with pytest.raises(asyncpg.exceptions.QueryCanceledError):
        read(galaxy)


# -- where the pilot was last seen ----------------------------------------------------


def last_seen(galaxy: Galaxy, account: uuid.UUID = MINE) -> targets.LastSeen | None:
    async def work(connection):
        return await targets.last_seen(connection, galaxy.schema, account)
    return on_the_database(galaxy, work)


def docked(galaxy: Galaxy, system_id64: int, at: datetime) -> None:
    galaxy.connection.execute(
        """INSERT INTO v3_private.haul_site_reading
               (owner_account_id, market_id, read_at, system_id64, progress, complete, failed, needs)
           VALUES (%s, 1, %s, %s, 0, false, false, '[]')""", (MINE, at, system_id64))


def jumped(galaxy: Galaxy, kind: str, system: str, at: datetime) -> None:
    """One line of an uploaded journal, without the upload it came in."""
    with galaxy.connection.transaction():
        galaxy.connection.execute("SET LOCAL session_replication_role = replica")
        galaxy.connection.execute(
            """INSERT INTO v3_private.journal_event
                   (journal_event_id, owner_account_id, private_import_id, journal_file_id, source_run_id,
                    event_type, event_key, event_payload, event_timestamp, source_record_hash)
               VALUES (%s, %s, %s, %s, %s, %s, %s::jsonb, '{}', %s, %s)""",
            (uuid.uuid4(), MINE, uuid.uuid4(), uuid.uuid4(), uuid.uuid4(), kind,
             json.dumps({"SystemAddress": system, "timestamp": at.isoformat()}), at, bytes(32)))


def test_the_newest_place_a_member_was_seen(galaxy):
    day = datetime(2026, 12, 1, tzinfo=timezone.utc)
    assert last_seen(galaxy) is None
    docked(galaxy, MAPPED, day)
    assert (last_seen(galaxy).id64, last_seen(galaxy).source) == (MAPPED, "construction_site")
    jumped(galaxy, "FSDJump", str(LOGGED), day + timedelta(days=1))
    seen = last_seen(galaxy)
    assert (seen.id64, seen.name, seen.source) == (LOGGED, real.records()[LOGGED]["name"], "journal")
    assert seen.seen_at == day + timedelta(days=1)
    # A later line that is no journey says nothing of where they are; a system
    # the galaxy does not have, or a number that is none, is passed over.
    jumped(galaxy, "Scan", str(MAPPED), day + timedelta(days=2))
    assert last_seen(galaxy).id64 == LOGGED
    jumped(galaxy, "FSDJump", "18446744073709551615", day + timedelta(days=3))
    assert last_seen(galaxy).id64 == MAPPED
    # Nobody else's.
    assert last_seen(galaxy, THEIRS) is None


# -- how it is read, at the Pi's sizes -------------------------------------------------

# The Pi's galaxy in November 2026 (routers/map.py, tests/helpers/finder_seed.py).
# The two tables of signals and genera have not been counted: the size given
# here only has to be one at which reading them whole would be a mistake.
PRODUCTION_ROWS = {"systems": 198_500_000, "bodies": 599_000_000,
                   "body_signal_current": 100_000_000, "body_genus_current": 50_000_000}
PI_PLANNER_SETTINGS = {"effective_cache_size": "10GB", "work_mem": "32MB", "random_page_cost": "1.1"}
SIZED = "v3_gen_sized"
MADE_UP_SYSTEMS = 20_000


@pytest.fixture(scope="module")
def pi_sized(galaxy):
    """Made-up rows in tables with the galaxy tables' own columns and indexes,
    with the statistics PostgreSQL would have at the Pi's sizes."""
    connection = galaxy.connection
    connection.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(SIZED)))
    for table in PRODUCTION_ROWS:
        connection.execute(sql.SQL("CREATE TABLE {0}.{1} (LIKE {2}.{1} INCLUDING ALL)").format(
            sql.Identifier(SIZED), sql.Identifier(table), sql.Identifier(galaxy.schema)))
        connection.execute(sql.SQL("ALTER TABLE {}.{} SET (autovacuum_enabled = false)").format(
            sql.Identifier(SIZED), sql.Identifier(table)))
    someone, when = uuid.UUID(int=1), real.RECORDED
    with connection.cursor() as cursor:
        with cursor.copy(f"COPY {SIZED}.systems (id64, name, x_ly, y_ly, z_ly, loaded_body_count, grid_x, grid_y, "
                         "grid_z, macro_grid_key, source_id, source_run_id, freshness_checked_at) FROM STDIN") as copy:
            for number in range(1, MADE_UP_SYSTEMS + 1):
                # No two in one cell: 241, 23 and 239 share no factor.
                cell = (number * 7919 % 241 - 120, number * 104729 % 23 - 11, number * 15485863 % 239 - 119)
                copy.write_row((number, f"Plan Probe {number}", *(float(part * 10 + 5) for part in cell), 5, *cell,
                                targets.grid_key(*cell), 40, someone, when))
    thin = connection.execute("SELECT atmosphere_classification_id FROM v3_vocab.atmosphere_classification "
                              "WHERE display_name = 'Thin Ammonia'").fetchone()[0]
    connection.execute(
        f"""INSERT INTO {SIZED}.bodies (body_pk, system_id64, name, body_type_id, body_class, is_landable,
                                        atmosphere_classification_id, surface_temperature_k, surface_gravity_g,
                                        source_id, source_run_id, freshness_checked_at, source_updated_at)
            SELECT s * 10 + b, s, 'Plan Probe', 2, CASE WHEN b = 1 THEN 'High metal content world' ELSE 'Icy body' END,
                   mod(s, 2) = 0, CASE WHEN mod(s, 7) = 0 THEN %s::smallint END, 100 + mod(s, 200), 0.2, 40, %s, %s, %s
              FROM generate_series(1, %s) s CROSS JOIN generate_series(1, 5) b""",
        (thin, someone, when, when, MADE_UP_SYSTEMS))
    for table, column, extra in (("body_signal_current", "signal_type_id", ", signal_count"),
                                 ("body_genus_current", "genus_id", "")):
        connection.execute(
            f"INSERT INTO {SIZED}.{table} (body_pk, {column}{extra}, source_run_id, observed_at) "
            f"SELECT body_pk, 1{', 2' if extra else ''}, source_run_id, freshness_checked_at FROM {SIZED}.bodies")
    for table, production in PRODUCTION_ROWS.items():
        name = f"{SIZED}.{table}"
        connection.execute(f"ANALYZE {name}")
        relations = connection.execute(
            """SELECT c.relname, c.reltuples, pg_relation_size(c.oid) / current_setting('block_size')::int
                 FROM pg_class c
                WHERE c.oid = %s::regclass
                   OR c.oid IN (SELECT indexrelid FROM pg_index WHERE indrelid = %s::regclass)""",
            (name, name)).fetchall()
        rows = next(tuples for relation, tuples, _ in relations if relation == table)
        assert rows > 0
        for relation, tuples, pages in relations:
            connection.execute(
                "SELECT pg_restore_relation_stats('schemaname', %s::text, 'relname', %s::text, "
                "'relpages', %s::integer, 'reltuples', %s::real)",
                (SIZED, relation, int(pages), float(round(production * float(tuples) / float(rows)))))
    return connection


def plan(connection, statement: str, values: list, mode: str) -> dict:
    with connection.transaction(force_rollback=True):
        for name, value in PI_PLANNER_SETTINGS.items():
            connection.execute("SELECT set_config(%s, %s, true)", (name, value))
        connection.execute("SET LOCAL jit = off")
        connection.execute("SELECT set_config('plan_cache_mode', %s, true)", (mode,))
        rows = _prepared(connection, statement, values, "EXPLAIN (FORMAT JSON) ")
    found = rows[0][0]
    return (json.loads(found) if isinstance(found, str) else found)[0]["Plan"]


def leading_columns(connection, table: str) -> dict[str, str]:
    """Each index of the table, and the column it is ordered by first."""
    return dict(connection.execute(
        """SELECT c.relname, a.attname
             FROM pg_index i
             JOIN pg_class c ON c.oid = i.indexrelid
             JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
            WHERE i.indrelid = %s::regclass""", (f"{SIZED}.{table}",)).fetchall())


def statements() -> dict[str, tuple[str, str, list]]:
    """Each statement on a big table: the table, and the values of the widest
    search, over as many systems and planets as it may read."""
    centre, reach = (3.0, -4.0, 8.0), float(targets.RADIUS_MAX_LY)
    systems = list(range(1, targets.SYSTEMS_MAX + 1))
    planets = [number * 10 + 1 for number in range(1, targets.PLANETS_MAX + 1)]
    return {
        targets.SYSTEMS_SQL: ("systems", "macro_grid_key", [
            targets.grid_keys_within(centre, reach), *centre, reach ** 2, MINE, targets.SYSTEMS_MAX + 1]),
        targets.PLANETS_SQL: ("bodies", "system_id64", [
            systems, STRATUM["body_classes"], [2, 3, 4], STRATUM["min_temperature_k"], rules.ODYSSEY,
            targets.PLANETS_MAX + 1]),
        targets.SIGNALS_SQL: ("body_signal_current", "body_pk", [planets]),
        targets.GENERA_SQL: ("body_genus_current", "body_pk", [planets]),
        targets.NEIGHBOURS_SQL: ("bodies", "system_id64", [systems[:targets.PLANETS_MAX]]),
        targets.START_SQL: ("systems", "id64", [42]),
    }


@pytest.mark.parametrize("mode", ["force_generic_plan", "force_custom_plan"])
def test_at_the_pis_sizes_no_big_table_is_read_whole(pi_sized, mode):
    """Every look into a table of the galaxy goes by an index on what is
    asked for, however much PostgreSQL expects to find."""
    for statement, (table, column, values) in statements().items():
        found = list(plan_nodes(plan(pi_sized, statement.format(schema=SIZED), values, mode)))
        whole = [node["Relation Name"] for node in found if node["Node Type"] in ("Seq Scan", "Sample Scan")]
        assert not set(whole) & set(PRODUCTION_ROWS), (table, whole)
        ordered_by = leading_columns(pi_sized, table)
        used = {node["Index Name"] for node in found if node.get("Index Name") in ordered_by}
        assert used, (table, [node["Node Type"] for node in found])
        assert {ordered_by[index] for index in used} == {column}, table
