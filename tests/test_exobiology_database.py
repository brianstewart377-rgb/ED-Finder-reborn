"""What the Exobiology page's list reads from PostgreSQL
(edfinder_api/exobiology/targets.py), and how.

The galaxy is the twelve real fixture systems with the real systems of
tests/fixtures/exobiology/README.md added by the nightly galaxy update's own
code. What is read must be what the same records give without a
database (tests/helpers/exobiology_systems.py), which is what
tests/test_exobiology.py checks the rules on.

The last part looks only at how PostgreSQL goes about the statements at the
Pi's sizes. Its rows are made up, and no answer is checked on them.

Runs on PostgreSQL 18 with every migration applied; needs
RATINGS_V4_VALIDATION_DATABASE_URL, like the other database tests.
"""
from __future__ import annotations

from contextlib import contextmanager
from dataclasses import replace
from datetime import datetime, timedelta, timezone
import json
import os
import types
import uuid

import asyncpg
import psycopg
from psycopg import sql
from psycopg.conninfo import make_conninfo
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://exobiology-test.invalid")

from edfinder_api.exobiology import (  # noqa: E402
    along, codex, codex_marks, codex_places, flown_past, in_system, jump_range, known_by_name, on_map, own_carrier, own_visits, people, ranking, rules, sell_now, sightings, targets,
    to_sell, unreported)
from edfinder_api.routers import map as map_stars  # noqa: E402
from tests.helpers import exobiology_systems as real  # noqa: E402
from tests.helpers import my_flights as flights  # noqa: E402
from tests.helpers import my_journal as j  # noqa: E402
from edfinder_api.journal.event_contract import strip_payload  # noqa: E402
from edfinder_api.journal.identity import event_identity  # noqa: E402
from edfinder_api.journal.store import OBSERVATION_HISTORY_EVENTS  # noqa: E402
from tests import test_flown_past as flown  # noqa: E402
from tests import test_on_the_way as trip  # noqa: E402
from tests import test_own_visits as own  # noqa: E402
from tests.helpers.finder_seed import _prepared, plan_nodes  # noqa: E402
from tests.test_galaxy_update import Galaxy, migrated_galaxy, run  # noqa: E402
from tests.test_map_star_queries import on_the_database  # noqa: E402
from tests.test_my_samples import on_the_map  # noqa: E402
from tests.test_to_sell import CLAIMED, DOCKED, found_from  # noqa: E402

pytestmark = pytest.mark.db

STRATUM, EVERYTHING = (rules.CHOICES[choice].species for choice in ("stratum-tectonicas", "high-value"))
SPECIES_FILE = "spansh-species-sightings"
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
            run(found, directory, [*real.records().values(), *real.records(SPECIES_FILE).values(),
                                    *real.records("spansh-cucumisis").values(),
                                    *real.known_by_name().values(),
                                    *real.stations().values()], made_at=real.RECORDED)
            for account in (MINE, THEIRS):
                connection.execute("INSERT INTO v3_identity.account (account_id) VALUES (%s)", (account,))
            yield found


def read(galaxy: Galaxy, radius_ly: float = 60, account: uuid.UUID = MINE, species=STRATUM,
         start_at: int = real.ETA_CARINAE, asked: targets.Asked = targets.Asked()) -> targets.Found:
    async def work(connection):
        start = await targets.start_system(connection, galaxy.schema, start_at)
        return await targets.read(connection, galaxy.schema, species, (start["x_ly"], start["y_ly"], start["z_ly"]),
                                  radius_ly, account, asked)
    return on_the_database(galaxy, work)


@pytest.mark.parametrize("species, dumps, start, radius_ly, planets", [
    (STRATUM, "spansh-system-dumps", real.ETA_CARINAE, 25, 3), (STRATUM, "spansh-system-dumps", real.ETA_CARINAE, 60, 47),
    (EVERYTHING, "spansh-system-dumps", real.ETA_CARINAE, 60, 48),
    (EVERYTHING, SPECIES_FILE, real.STOCK_14, 50, 13),
    # Two planets with Stratum Cucumisis, 69 ly apart.
    (EVERYTHING, "spansh-cucumisis", real.OUTORST, 100, 2),
])
def test_what_is_read_is_what_the_records_hold(galaxy, species, dumps, start, radius_ly, planets):
    stored = read(galaxy, radius_ly, species=species, start_at=start)
    expected = real.found_near(species, start=start, radius_ly=radius_ly, name=dumps)
    assert list(stored.systems) == list(expected.systems)
    assert [one.name for one in stored.systems.values()] == [one.name for one in expected.systems.values()]
    for id64, system in expected.systems.items():
        assert stored.systems[id64].distance_ly == pytest.approx(system.distance_ly)
    assert len(expected.planets) == planets
    assert list(stored.planets) == list(expected.planets)
    assert stored.neighbours == expected.neighbours
    assert (stored.systems_looked_at, stored.searched_ly) == (len(expected.systems), radius_ly)
    # The listener's tables are there, and have nothing to say.
    assert (stored.walks_recorded, stored.walked) == (True, {})
    # Nobody has worked out where people live yet.
    assert stored.people_ly == {}


def test_planets_that_only_a_species_of_other_regions_lives_on_are_not_read(galaxy, monkeypatch):
    """A search reads only so many: they would take the room of the others'."""
    def names() -> set[str]:
        return {one.name for one in read(galaxy, 100, species=EVERYTHING, start_at=real.OUTORST).planets}

    # The first is of a kind that is read for Clypeus Speculumi as well.
    both, first = names(), "Outorst KW-E d11-18 1 d"
    assert len(both) == 2 and first in both
    monkeypatch.setattr(targets.regions, "within", lambda *_: frozenset({"Outer Orion Spur"}))
    assert names() == {first}


def test_a_planet_without_the_volcanism_a_species_needs_is_not_read(galaxy):
    """Fumerola Extremus was logged on this real planet, which has silicate
    geysers. It would not be there without them, or where nothing is said."""
    name = "Stock 14 Sector MS-T c3-0 1 d a"
    bodies = sql.Identifier(galaxy.schema, "bodies")

    def is_read() -> bool:
        found = read(galaxy, 5, species=EVERYTHING, start_at=real.STOCK_14)
        return name in {one.name for one in found.planets}

    assert is_read()
    before = galaxy.connection.execute(
        sql.SQL("SELECT volcanism_type_id FROM {} WHERE name = %s").format(bodies), (name,)).fetchone()[0]
    none = galaxy.connection.execute(
        "SELECT volcanism_type_id FROM v3_vocab.volcanism_type WHERE display_name = 'No volcanism'").fetchone()[0]
    change = sql.SQL("UPDATE {} SET volcanism_type_id = %s WHERE name = %s").format(bodies)
    try:
        for value in (none, None):
            galaxy.connection.execute(change, (value, name))
            assert not is_read()
    finally:
        galaxy.connection.execute(change, (before, name))


def names(found: targets.Found) -> set[str]:
    return {one.system.name for one in targets.ranked(STRATUM, found, 30, real.RECORDED)}


# -- what the listener has seen --------------------------------------------------------

LISTENERS = ("body_flag_sighting", "body_signal_sighting", "codex_sighting")


@contextmanager
def heard(galaxy, **tables):
    """Rows in the listener's tables, which let nothing be taken out again but
    by a session that says it is copying."""
    connection = galaxy.connection
    for table, rows in tables.items():
        for row in rows:
            connection.execute(sql.SQL("INSERT INTO v3_observe.{} ({}) VALUES ({})").format(
                sql.Identifier(table), sql.SQL(", ").join(map(sql.Identifier, row)),
                sql.SQL(", ").join(sql.Placeholder() * len(row))), list(row.values()))
    try:
        yield
    finally:
        with connection.transaction():
            connection.execute("SET LOCAL session_replication_role = replica")
            for table in LISTENERS:
                connection.execute(sql.SQL("DELETE FROM v3_observe.{}").format(sql.Identifier(table)))


def about(planet: rules.Planet, when: datetime, **row) -> dict:
    return {"system_id64": planet.system_id64, "body_id": planet.frontier_body_id, "source_record_ts": when,
            "observed_at": when, **row}


def test_what_the_listener_saw_is_read_with_the_planets(galaxy):
    """The view's answer for each flag; the newest count; the genera and the
    species by the game's own names."""
    plain = real.found_near(STRATUM)
    first, second, third, fourth = plain.planets[:4]
    day = real.RECORDED - timedelta(days=9)
    later = day + timedelta(days=2)
    with heard(
        galaxy,
        body_flag_sighting=[about(first, day, walked=False), about(first, later, walked=True),
                            about(second, day, walked=False), about(third, day, mapped=True)],
        body_signal_sighting=[
            about(second, day, biological_count=1, origin="system_scan"),
            about(second, later, biological_count=2, origin="surface_map", genera=["Bacterial", "Stratum"])],
        codex_sighting=[
            about(fourth, later, species_code="Stratum_07_K", origin="sampled"),
            {**about(third, day, species_code="Stratum_07_K", origin="codex", body_name=third.name),
             "body_id": None},
            # Of a planet that is not on the list.
            {**about(third, day, species_code="Stratum_07_K", origin="codex"), "body_id": 4000}],
    ):
        found = read(galaxy)
    assert found.walked == {
        first.body_pk: ranking.Walked("yes", later), second.body_pk: ranking.Walked("no", day, visited_since=True),
        third.body_pk: ranking.Walked(), fourth.body_pk: ranking.Walked("yes", later)}
    assert list(found.planets) == [
        replace(first, is_landable=True),
        replace(second, is_landable=True, signals={**second.signals, "Biological": 2}, signals_at=later,
                genera=frozenset({"Bacterial", "Stratum"})),
        replace(third, is_landable=True, seen={"Stratum_07_K": day}, mapped=True),
        replace(fourth, is_landable=True, seen={"Stratum_07_K": later}), *plain.planets[4:]]
    assert found.walks_recorded


def test_what_the_member_has_sampled_is_read_with_the_planets_for_them_alone(galaxy):
    """The key is the one the upload gives a real line of its kind."""
    first, second = read(galaxy).planets[:2]
    day = real.RECORDED - timedelta(days=9)

    def sampled(planet: rules.Planet, stage: str) -> None:
        with galaxy.connection.transaction():
            galaxy.connection.execute("SET LOCAL session_replication_role = replica")
            galaxy.connection.execute(
                """INSERT INTO v3_private.journal_event
                       (journal_event_id, owner_account_id, private_import_id, journal_file_id, source_run_id,
                        event_type, event_key, event_payload, event_timestamp, source_record_hash)
                   VALUES (%s, %s, %s, %s, %s, 'ScanOrganic', %s::jsonb, '{}', %s, %s)""",
                (uuid.uuid4(), MINE, uuid.uuid4(), uuid.uuid4(), uuid.uuid4(),
                 json.dumps({"SystemAddress": str(planet.system_id64), "BodyID": str(planet.frontier_body_id),
                             "Species": "$Codex_Ent_Stratum_07_Name;", "ScanType": stage}), day, bytes(32)))

    try:
        sampled(first, "Analyse")
        sampled(second, "Log")
        assert read(galaxy).sampled == {first.body_pk: {"stratum_07": day}}
        assert read(galaxy, account=THEIRS).sampled == {}
    finally:
        with galaxy.connection.transaction():
            galaxy.connection.execute("SET LOCAL session_replication_role = replica")
            galaxy.connection.execute("DELETE FROM v3_private.journal_event")


def life_in(galaxy: Galaxy, id64: int, account: uuid.UUID = MINE) -> tuple[targets.Found, int | None]:
    async def work(connection):
        start = await targets.start_system(connection, galaxy.schema, id64)
        return await in_system.read(connection, galaxy.schema, account, start)
    return on_the_database(galaxy, work)


@pytest.mark.parametrize("id64, dumps", [(492855872155, SPECIES_FILE), (2568424002874, SPECIES_FILE),
                                         (LOGGED, "spansh-system-dumps"), (645889201314, "spansh-system-dumps")])
def test_the_life_of_one_system_is_read_with_all_its_planets(galaxy, id64, dumps):
    stored, population = life_in(galaxy, id64)
    expected = real.system_alone(id64, dumps)
    assert list(stored.planets) == list(expected.planets) and len(stored.planets) > 0
    assert stored.neighbours == expected.neighbours and population is None


def test_the_life_of_a_system_is_read_where_people_live_too_and_a_sample_is_its_members_alone(galaxy):
    planet = next(iter(life_in(galaxy, MAPPED)[0].planets))
    day = real.RECORDED - timedelta(days=9)
    galaxy.connection.execute(
        """INSERT INTO v3_state.system_state (system_id64, name, x_ly, y_ly, z_ly, population, station_count,
                                             construction_site_count, system_updated_at, content_hash, source)
           VALUES (%s, 'x', 0, 0, 0, 1000, 1, 0, now(), 'test', 'test')""", (MAPPED,))
    try:
        with galaxy.connection.transaction():
            galaxy.connection.execute("SET LOCAL session_replication_role = replica")
            galaxy.connection.execute(
                """INSERT INTO v3_private.journal_event
                       (journal_event_id, owner_account_id, private_import_id, journal_file_id, source_run_id,
                        event_type, event_key, event_payload, event_timestamp, source_record_hash)
                   VALUES (%s, %s, %s, %s, %s, 'ScanOrganic', %s::jsonb, '{}', %s, %s)""",
                (uuid.uuid4(), MINE, uuid.uuid4(), uuid.uuid4(), uuid.uuid4(),
                 json.dumps({"SystemAddress": str(MAPPED), "BodyID": str(planet.frontier_body_id),
                             "Species": "$Codex_Ent_Stratum_07_Name;", "ScanType": "Analyse"}), day, bytes(32)))
        mine, theirs = life_in(galaxy, MAPPED), life_in(galaxy, MAPPED, THEIRS)
        assert (mine[1], theirs[1]) == (1000, 1000)
        assert (mine[0].sampled, theirs[0].sampled) == ({planet.body_pk: {"stratum_07": day}}, {})
    finally:
        galaxy.connection.execute("DELETE FROM v3_state.system_state WHERE system_id64 = %s", (MAPPED,))
        with galaxy.connection.transaction():
            galaxy.connection.execute("SET LOCAL session_replication_role = replica")
            galaxy.connection.execute("DELETE FROM v3_private.journal_event")


def test_systems_known_by_name_only(galaxy):
    """Every one with nothing on record, and none of those with a star or a planet: neither where the
    galaxy has them, nor where only their number is known. One that the listener has seen since, or the
    member has been to, is gone; for another member that one is still there."""
    recorded = real.known_by_name()
    bare = {id64 for id64, record in recorded.items() if "bodyCount" not in record}
    start = next(record["coords"] for record in recorded.values() if record["name"] == "Hypou Aim LX-L d7-104")

    def known(account: uuid.UUID = MINE, at: dict = start, of: int = 0) -> known_by_name.KnownByName:
        async def work(connection):
            return await known_by_name.read(connection, galaxy.schema, of, (at["x"], at["y"], at["z"]), 50, account)
        found = on_the_database(galaxy, work)
        assert found is not None
        return found

    def ids(found: known_by_name.KnownByName) -> list[int]:
        return [one.id64 for one in found.systems]

    whole = known()
    assert 0 < len(bare) < len(recorded) and (whole.total, whole.more, whole.locked) == (len(bare), False, 0)
    assert len(ids(whole)) == known_by_name.LISTED and set(ids(whole)) < bare
    for one in whole.systems:
        at = recorded[one.id64]["coords"]
        assert one.name == recorded[one.id64]["name"] and one.at == pytest.approx((at["x"], at["y"], at["z"]))
    # Beside Eta Carinae each system here has planets.
    eta = real.records()[real.ETA_CARINAE]["coords"]
    assert known(at=eta).total == 0
    first, second, third = ids(whole)[:3]
    # From one of them all the others, and not itself.
    from_it = known(at=recorded[first]["coords"], of=first)
    assert first not in ids(from_it) and second in ids(from_it) and known(of=first).total == len(bare) - 1
    day = real.RECORDED
    try:
        jumped(galaxy, "FSDJump", str(first), day)
        # Where they only meant to go is no visit.
        jumped(galaxy, "FSDTarget", str(second), day)
        assert (known().total, ids(known())[:2], ids(known(THEIRS))[0]) == (len(bare) - 1, [second, third], first)
        with heard(galaxy, body_flag_sighting=[
                {"system_id64": second, "body_id": 1, "source_record_ts": day, "observed_at": day, "walked": False}]):
            assert (known().total, ids(known())[0], ids(known(THEIRS))[:2]) == (len(bare) - 2, third, [first, third])
    finally:
        galaxy.connection.execute("DELETE FROM v3_private.journal_event WHERE owner_account_id = %s", (MINE,))


def test_too_long_a_look_for_names_leaves_the_rest_of_the_page(galaxy, monkeypatch):
    """The connection is as good as before, with the numbers read before it."""
    monkeypatch.setattr(targets, "STATEMENT_TIMEOUT_MS", 200)
    monkeypatch.setattr(known_by_name, "SYSTEMS_SQL",
                        "SELECT pg_sleep(20) FROM {schema}.systems WHERE id64 = ANY($1::bigint[]) OR $2::float8 + $3::float8 + $4::float8 > 0 "
                        "OR $5::float8 > 0 OR $6::uuid IS NULL LIMIT $7")

    async def work(connection):
        known = await known_by_name.read(connection, galaxy.schema, 0, (0.0, 0.0, 0.0), 50, MINE)
        return known, await connection.fetchval("SELECT 1")
    assert on_the_database(galaxy, work) == (None, 1)


def test_systems_that_nobody_has_reported(galaxy):
    """The galaxy here has Bleia Eork ZM-U c19-0 and -3, and no other of that
    box: 1 and 2 are missing. One that the listener has seen since, or
    the member has been to, is gone; for another member that one is still there."""
    prefix = "Bleia Eork ZM-U c19-"
    at = next(record["coords"] for record in real.records().values() if record["name"] == f"{prefix}3")

    def numbers(account: uuid.UUID = MINE) -> list[int]:
        async def work(connection):
            return await unreported.read(connection, galaxy.schema, (at["x"], at["y"], at["z"]), 40, account)
        found = {name: id64 for one in on_the_database(galaxy, work) for id64, name in one.systems.items()}
        ids.update(found)
        return [int(name.removeprefix(prefix)) for name in found if name.startswith(prefix)]

    ids: dict[str, int] = {}
    day = real.RECORDED
    assert numbers() == [1, 2]
    planet = {"body_id": 1, "source_record_ts": day, "observed_at": day}
    try:
        jumped(galaxy, "FSDJump", str(ids[f"{prefix}1"]), day)
        # Where they only meant to go is no visit.
        jumped(galaxy, "FSDTarget", str(ids[f"{prefix}2"]), day)
        assert (numbers(), numbers(THEIRS)) == ([2], [1, 2])
        with heard(galaxy, body_signal_sighting=[
                {"system_id64": ids[f"{prefix}2"], **planet, "biological_count": 2, "origin": "system_scan"}]):
            assert (numbers(), numbers(THEIRS)) == ([], [1])
    finally:
        galaxy.connection.execute("DELETE FROM v3_private.journal_event WHERE owner_account_id = %s", (MINE,))


def test_before_migration_042_the_page_works_from_the_galaxy_alone(galaxy):
    """The API's build can go live first: with the listener's tables away,
    everything else is read as it was."""
    before = read(galaxy)
    names_ = (*(("TABLE", name) for name in LISTENERS), ("VIEW", "body_flags_current"))
    for kind, name in names_:
        galaxy.connection.execute(f"ALTER {kind} v3_observe.{name} RENAME TO {name}_away")
    try:
        found = read(galaxy)
    finally:
        for kind, name in names_:
            galaxy.connection.execute(f"ALTER {kind} v3_observe.{name}_away RENAME TO {name}")
    assert found == replace(before, walks_recorded=False)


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
        # Given up, it is nobody's again; claimed once more after that, it is theirs.
        galaxy.connection.execute("UPDATE v3_private.haul_system_claim SET released_at = claimed_at + interval '1 hour'")
        assert name in names(read(galaxy, account=MINE))
        galaxy.connection.execute("UPDATE v3_private.haul_system_claim SET claimed_at = released_at + interval '1 hour'")
        assert name not in names(read(galaxy, account=MINE))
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


def last_seen(galaxy: Galaxy, account: uuid.UUID = MINE,
              whose: targets.Whose | None = None) -> targets.LastSeen | None:
    async def work(connection):
        await as_the_sites_own(connection)
        return await targets.last_seen(connection, galaxy.schema, account, whose)
    return on_the_database(galaxy, work)


def docked(galaxy: Galaxy, system_id64: int, at: datetime, journal_fid: str | None = None) -> None:
    galaxy.connection.execute(
        """INSERT INTO v3_private.haul_site_reading
               (owner_account_id, market_id, read_at, system_id64, progress, complete, failed, needs, journal_fid)
           VALUES (%s, 1, %s, %s, 0, false, false, '[]', %s)""", (MINE, at, system_id64, journal_fid))


def jumped(galaxy: Galaxy, kind: str, system: str | None, at: datetime, payload: dict | None = None,
           commander: uuid.UUID | None = None, **key: str) -> None:
    """One line of an uploaded journal, without the upload it came in."""
    with galaxy.connection.transaction():
        galaxy.connection.execute("SET LOCAL session_replication_role = replica")
        galaxy.connection.execute(
            """INSERT INTO v3_private.journal_event
                   (journal_event_id, owner_account_id, private_import_id, journal_file_id, source_run_id,
                    event_type, event_key, event_payload, event_timestamp, source_record_hash, owner_commander_id)
               VALUES (%s, %s, %s, %s, %s, %s, %s::jsonb, %s::jsonb, %s, %s, %s)""",
            (uuid.uuid4(), MINE, uuid.uuid4(), uuid.uuid4(), uuid.uuid4(), kind,
             json.dumps({"SystemAddress": system, "timestamp": at.isoformat(), **key}), json.dumps(payload or {}), at,
             bytes(32), commander))


def test_the_newest_place_a_member_was_seen(galaxy):
    day = datetime(2026, 12, 1, tzinfo=timezone.utc)
    assert last_seen(galaxy) is None
    docked(galaxy, MAPPED, day)
    assert (last_seen(galaxy).id64, last_seen(galaxy).source) == (MAPPED, "construction_site")
    jumped(galaxy, "FSDJump", str(LOGGED), day + timedelta(days=1))
    seen = last_seen(galaxy)
    assert (seen.id64, seen.name, seen.source) == (LOGGED, real.records()[LOGGED]["name"], "journal")
    assert seen.seen_at == day + timedelta(days=1)
    # Nobody else's.
    assert last_seen(galaxy, THEIRS) is None
    # A number that is none: it is not known where they are now, and not said to be where they were days ago.
    jumped(galaxy, "FSDJump", "18446744073709551615", day + timedelta(days=3))
    assert last_seen(galaxy) is None


def test_a_samples_last_line_that_comes_in_the_next_system_moves_nobody_back(galaxy, pioneer):
    """The game writes it when the tool is next in the hand, and it names the system of the plant."""
    def then(minutes, system, scan):
        jumped(galaxy, "ScanOrganic", str(system), pioneer.now + timedelta(minutes=minutes), commander=pioneer.whose.commander_id, ScanType=scan)
        for whose in (None, pioneer.whose):
            yield (last_seen(galaxy, whose=whose).id64, last_seen(galaxy, whose=whose).seen_at - pioneer.now)
    came = (LOGGED, timedelta(minutes=-20))
    assert set(then(-15, MAPPED, "Analyse")) == {came}
    # Of the system they are in it says that they are there still.
    assert set(then(-10, LOGGED, "Analyse")) == {(LOGGED, timedelta(minutes=-10))}
    assert set(then(-5, LOGGED, "Log")) == {(LOGGED, timedelta(minutes=-5))}
    assert set(then(-4, MAPPED, "Analyse")) == {(LOGGED, timedelta(minutes=-5))}


# A real system that is not in this galaxy.
UNREPORTED, ITS_NAME, ITS_PLACE = 3238296097059, "Colonia", (-9530.5, -910.28125, 19808.125)
ITS_JUMP = {"StarSystem": ITS_NAME, "StarPos": list(ITS_PLACE)}


@pytest.fixture
def pioneer(galaxy):
    """They docked at a building site at home a week ago, and explore now, 20 minutes ago in a system
    that the galaxy has. ``then``: they have jumped on into one that nobody has reported."""
    def clear():
        for table in ("journal_event", "haul_site_reading", "commander_position"):
            galaxy.connection.execute(f"DELETE FROM v3_private.{table} WHERE owner_account_id = %s", (MINE,))
    clear()
    now, whose = datetime(2026, 12, 20, 15, tzinfo=timezone.utc), targets.Whose(j.FIRST, "F1")
    docked(galaxy, MAPPED, now - timedelta(days=8), whose.journal_fid)
    jumped(galaxy, "FSDJump", str(LOGGED), now - timedelta(minutes=20), commander=whose.commander_id)

    def then(minutes: int, line: bool) -> None:
        at = now + timedelta(minutes=minutes)
        galaxy.connection.execute(
            "INSERT INTO v3_private.commander_position (owner_account_id, journal_fid, system_id64, seen_at) VALUES (%s, 'F1', %s, %s) "
            "ON CONFLICT (owner_account_id, journal_fid) DO UPDATE SET system_id64 = excluded.system_id64, seen_at = excluded.seen_at",
            (MINE, UNREPORTED, at))
        if line:
            jumped(galaxy, "FSDJump", str(UNREPORTED), at, ITS_JUMP, whose.commander_id)
    yield types.SimpleNamespace(now=now, whose=whose, then=then)
    clear()


def test_the_first_in_a_system_is_there_and_not_where_they_docked_a_week_ago(galaxy, pioneer):
    for whose in (None, pioneer.whose):
        assert last_seen(galaxy, whose=whose).id64 == LOGGED
    # The plugin says the number at once. Until the line comes they are where they were 20 minutes ago.
    pioneer.then(0, line=False)
    for whose in (None, pioneer.whose):
        seen = last_seen(galaxy, whose=whose)
        assert (seen.id64, seen.seen_at) == (LOGGED, pioneer.now - timedelta(minutes=20))
    pioneer.then(1, line=True)
    for whose in (None, pioneer.whose):
        seen = last_seen(galaxy, whose=whose)
        assert (seen.id64, seen.name, seen.at) == (UNREPORTED, ITS_NAME, ITS_PLACE)
        assert seen.seen_at == pioneer.now + timedelta(minutes=1)


def test_where_no_line_says_which_system_it_is_nobody_is_said_to_be_home(galaxy, pioneer):
    # An hour after the last line, and a minute more.
    pioneer.then(40, line=False)
    assert last_seen(galaxy).id64 == LOGGED
    pioneer.then(41, line=False)
    assert last_seen(galaxy) is None and last_seen(galaxy, whose=pioneer.whose) is None
    # Home again, and docked.
    docked(galaxy, MAPPED, pioneer.now + timedelta(hours=5), pioneer.whose.journal_fid)
    assert last_seen(galaxy).id64 == MAPPED and last_seen(galaxy).at is not None


def test_a_search_begins_in_a_system_that_only_their_own_jump_names(galaxy, pioneer):
    async def start(connection, account):
        await as_the_sites_own(connection)
        return await targets.start_system(connection, galaxy.schema, UNREPORTED, account)
    pioneer.then(0, line=True)
    assert on_the_database(galaxy, lambda connection: start(connection, MINE)) == {
        "id64": UNREPORTED, "name": ITS_NAME, "x_ly": ITS_PLACE[0], "y_ly": ITS_PLACE[1], "z_ly": ITS_PLACE[2]}
    # Nobody else is told, nor where it is not asked for a member.
    assert on_the_database(galaxy, lambda connection: start(connection, THEIRS)) is None
    assert on_the_database(galaxy, lambda connection: start(connection, None)) is None


def test_where_the_samples_are_for_the_map_and_one_that_nobody_has_reported_for_its_finder_alone(galaxy, pioneer):
    """The galaxy's name, place and star of each system; else the member's own jump."""
    pioneer.then(0, line=True)
    samples = j.read_from(j.MAP_STORY, where_sold=True)
    samples = replace(samples, sold_in={**samples.sold_in, j.SECOND: [str(UNREPORTED), "18446744073709551615", "1"]})

    def places(account):
        async def work(connection):
            await as_the_sites_own(connection)
            return await on_map.read(connection, galaxy.schema, account, samples)
        return on_the_database(galaxy, work)
    expected = on_the_map(samples)
    assert len(expected.places) == 3 and {one.star_class[0] for one in expected.places.values()} <= set("OBAFGKM")
    found = places(MINE)
    assert found.sold == expected.sold and found.sold[j.SECOND][1] == 3
    # Of the number that is none, and of a system that nobody knows, nothing is said.
    assert found.places == {**expected.places, str(UNREPORTED): on_map.Place(ITS_NAME, ITS_PLACE)}
    assert places(THEIRS).places == expected.places


def test_half_an_hour_on_foot_is_half_an_hour_there(galaxy):
    galaxy.connection.execute("DELETE FROM v3_private.journal_event WHERE owner_account_id = %s", (MINE,))
    far_out = targets.Whose(j.FIRST, "F1")
    came = datetime(2026, 12, 23, 20, tzinfo=timezone.utc)

    def line(kind: str, system: int | None, minutes: int) -> None:
        jumped(galaxy, kind, None if system is None else str(system), came + timedelta(minutes=minutes),
               commander=far_out.commander_id)

    def places() -> set[tuple]:
        return {(one.id64, (one.seen_at - came) / timedelta(minutes=1), one.source)
                for one in (last_seen(galaxy), last_seen(galaxy, whose=far_out))}

    line("FSDJump", LOGGED, 0)
    # What is still said of the system they left, at the second they came.
    line("LeaveBody", MAPPED, 0)
    assert places() == {(LOGGED, 0, "journal")}
    for kind, minutes in (("Scan", 1), ("Touchdown", 9), ("Disembark", 10), ("ScanOrganic", 33)):
        line(kind, LOGGED, minutes)
        assert places() == {(LOGGED, minutes, "journal")}
    # A target is of where they mean to go, and names no system in its key.
    line("FSDTarget", None, 35)
    assert places() == {(LOGGED, 33, "journal")}
    # A hole in the journals: the jump is not there, and what they scanned next is.
    line("Scan", MAPPED, 90)
    assert places() == {(MAPPED, 90, "journal")}
    galaxy.connection.execute("DELETE FROM v3_private.journal_event WHERE owner_account_id = %s", (MINE,))


def test_who_explores_is_not_who_jumps(galaxy):
    galaxy.connection.execute("DELETE FROM v3_private.journal_event WHERE owner_account_id = %s", (MINE,))
    far_out, hauler = targets.Whose(j.FIRST, "F1"), targets.Whose(j.SECOND, "F2")
    now = datetime.now(timezone.utc).replace(microsecond=0)

    def explored(whose):
        async def work(connection):
            return await targets.explored(connection, MINE, whose)
        return on_the_database(galaxy, work)

    for hours, kind, whose in ((40, "SAAScanComplete", hauler), (3, "ScanOrganic", far_out), (2, "SAAScanComplete", far_out),
                               (1, "FSDJump", far_out), (1, "FSDJump", hauler), (1, "Scan", hauler)):
        jumped(galaxy, kind, str(LOGGED), now - timedelta(hours=hours), commander=whose.commander_id)
    assert explored(far_out) == now - timedelta(hours=2) and explored(hauler) is None
    galaxy.connection.execute("DELETE FROM v3_private.journal_event WHERE owner_account_id = %s", (MINE,))


def test_each_commander_was_last_seen_somewhere_of_their_own(galaxy):
    def clear():
        for table in ("journal_event", "haul_site_reading", "commander_position"):
            galaxy.connection.execute(f"DELETE FROM v3_private.{table} WHERE owner_account_id = %s", (MINE,))

    def told(whose, system, day):
        galaxy.connection.execute(
            "INSERT INTO v3_private.commander_position (owner_account_id, journal_fid, system_id64, seen_at) "
            "VALUES (%s, %s, %s, %s) ON CONFLICT (owner_account_id, journal_fid) DO UPDATE "
            "SET system_id64 = excluded.system_id64, seen_at = excluded.seen_at",
            (MINE, whose.journal_fid, system, day))

    clear()
    spring, today = datetime(2026, 4, 3, tzinfo=timezone.utc), datetime(2026, 12, 20, tzinfo=timezone.utc)
    far_out, hauler = targets.Whose(j.FIRST, "F1"), targets.Whose(j.SECOND, "F2")
    jumped(galaxy, "FSDJump", str(LOGGED), spring, commander=far_out.commander_id)
    docked(galaxy, MAPPED, today, hauler.journal_fid)
    # All of them together: whoever played last.
    assert last_seen(galaxy).id64 == last_seen(galaxy, whose=hauler).id64 == MAPPED
    assert (last_seen(galaxy, whose=far_out).id64, last_seen(galaxy, whose=far_out).seen_at) == (LOGGED, spring)
    # The plugin's word counts for the one it is of; and nobody else's rows.
    told(hauler, LOGGED, today + timedelta(hours=1))
    assert last_seen(galaxy, whose=hauler).source == "plugin"
    # A docking since then says where they are now, and one from before does not.
    docked(galaxy, MAPPED, today + timedelta(hours=2), hauler.journal_fid)
    assert (last_seen(galaxy, whose=hauler).id64, last_seen(galaxy, whose=hauler).source) == (MAPPED, "construction_site")
    told(hauler, LOGGED, today + timedelta(hours=3))
    assert (last_seen(galaxy, whose=hauler).id64, last_seen(galaxy, whose=hauler).source) == (LOGGED, "plugin")
    assert last_seen(galaxy, whose=far_out).seen_at == spring
    assert last_seen(galaxy, THEIRS, far_out) is None
    clear()


def test_the_longest_jump_lately_is_the_members_own_and_no_stars(galaxy):
    """A jump from where they scanned a neutron star or a white dwarf went
    further than their ship does."""
    galaxy.connection.execute("DELETE FROM v3_private.journal_event WHERE owner_account_id = %s", (MINE,))
    day = datetime(2026, 12, 20, 19, tzinfo=timezone.utc)
    story = [flights.jump(*between, "x") for between in (
        (flights.HOME, flights.ETA), (flights.ETA, flights.UU_F), (flights.UU_F, flights.JO_N))]
    # One ship: what a jump burns goes by its length.
    story = [{**line, "FuelUsed": round(1.9 * (line["JumpDist"] / 30) ** 2.45, 3)} for line in story]
    for minutes, line in enumerate(story):
        jumped(galaxy, "FSDJump", str(line["SystemAddress"]), day + timedelta(minutes=minutes), line)

    def longest(account=MINE):
        async def work(connection):
            return await jump_range.read(connection, account)
        found = on_the_database(galaxy, work)
        return found and (found.ly, found.at)

    first, second = (line["JumpDist"] for line in story[1:])
    best = max(first, second)
    assert longest() == (pytest.approx(best, abs=0.1), day + timedelta(minutes=1 if best == first else 2))
    assert longest(THEIRS) is None
    # A star like the Sun makes no difference; a neutron star or a white dwarf does.
    began = story[0 if best == first else 1]["SystemAddress"]
    jumped(galaxy, "Scan", str(began), day, {"StarType": "G"})
    assert longest()[0] == pytest.approx(best, abs=0.1)
    jumped(galaxy, "Scan", str(began), day + timedelta(hours=1), {"StarType": "DA"})
    assert longest()[0] == pytest.approx(min(first, second), abs=0.1)
    # One made twice as long with materials burnt no more than a whole jump: it does not count either.
    jumped(galaxy, "FSDJump", str(flights.jump(flights.JO_N, flights.YU_P, "x")["SystemAddress"]),
           day + timedelta(minutes=5), {**flights.jump(flights.JO_N, flights.YU_P, "x"), "JumpDist": round(2 * best, 3),
                                        "FuelUsed": max(line["FuelUsed"] for line in story)})
    assert longest()[0] == pytest.approx(min(first, second), abs=0.1)
    # Nor one that the game says was boosted, whatever its fuel says: here as much as an unboosted one of that length.
    far = {**flights.jump(flights.YU_P, flights.JO_N, "x"), "JumpDist": round(1.2 * best, 3),
           "FuelUsed": round(1.9 * (1.2 * best / 30) ** 2.45, 3)}
    jumped(galaxy, "FSDJump", str(far["SystemAddress"]), day + timedelta(minutes=6), {**far, "BoostUsed": 1})
    assert longest()[0] == pytest.approx(min(first, second), abs=0.1)
    jumped(galaxy, "FSDJump", str(far["SystemAddress"]), day + timedelta(minutes=7), far)
    assert longest()[0] == pytest.approx(1.2 * best, abs=0.1)
    galaxy.connection.execute("DELETE FROM v3_private.journal_event WHERE owner_account_id = %s", (MINE,))


def test_with_two_commanders_the_longest_jump_is_of_the_one_who_is_asked_about(galaxy):
    """One hauls today, the other explored in the spring."""
    galaxy.connection.execute("DELETE FROM v3_private.journal_event WHERE owner_account_id = %s", (MINE,))
    spring, today = datetime(2026, 4, 3, tzinfo=timezone.utc), datetime(2026, 12, 20, tzinfo=timezone.utc)
    for commander, day, ly in ((j.FIRST, spring, 71.52), (j.SECOND, today, 14.27)):
        for minutes, system in enumerate((LOGGED, MAPPED)):
            jumped(galaxy, "FSDJump", str(system), day + timedelta(minutes=minutes), {"JumpDist": ly}, commander)

    def longest(commander=None, account=MINE):
        async def work(connection):
            return await jump_range.read(connection, account, commander)
        found = on_the_database(galaxy, work)
        return found and found.ly

    assert (longest(j.FIRST), longest(j.SECOND)) == (71.5, 14.2)
    # Of nobody in particular: whoever jumped last. And never another member's.
    assert longest() == 14.2
    assert longest(uuid.uuid4()) is None and longest(j.FIRST, THEIRS) is None
    galaxy.connection.execute("DELETE FROM v3_private.journal_event WHERE owner_account_id = %s", (MINE,))


# -- life they flew past ---------------------------------------------------------------


def uploaded(galaxy: Galaxy, line: dict, account: uuid.UUID, commander: uuid.UUID) -> None:
    """One line of a commander's journal as the upload keeps it, without the
    upload it came in."""
    fields = {key: value for key, value in line.items() if key not in ("timestamp", "event")}
    key = event_identity(line["event"], fields, bytes(32), event_timestamp=line["timestamp"])
    if line["event"] in OBSERVATION_HISTORY_EVENTS:
        key["ObservedAt"] = line["timestamp"]
    with galaxy.connection.transaction():
        galaxy.connection.execute("SET LOCAL session_replication_role = replica")
        galaxy.connection.execute(
            """INSERT INTO v3_private.journal_event
                   (journal_event_id, owner_account_id, owner_commander_id, private_import_id, journal_file_id,
                    source_run_id, event_type, event_key, event_payload, event_timestamp, source_record_hash)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s::jsonb, %s, %s)""",
            (uuid.uuid4(), account, commander, uuid.uuid4(), uuid.uuid4(), uuid.uuid4(), line["event"],
             json.dumps(key), json.dumps(strip_payload(line["event"], fields)[0]), j.written_at(line), bytes(32)))


@pytest.fixture
def no_lines(galaxy):
    """Neither member has a journal, before and after."""
    def clear():
        galaxy.connection.execute("DELETE FROM v3_private.journal_event WHERE owner_account_id = ANY(%s)",
                                  ([MINE, THEIRS],))
    clear()
    yield galaxy
    clear()


def test_a_system_is_left_behind_once_the_commander_who_sampled_there_is_seen_elsewhere(no_lines):
    """During a visit every planet is offered; after it, only what a map or a sighting names (targets.after_a_visit)."""
    first = read(no_lines).planets[0]
    system, name = first.system_id64, read(no_lines).systems[first.system_id64].name
    place = (str(system), first.frontier_body_id, "", "")

    def been(**who) -> frozenset[int]:
        return read(no_lines, **who).been
    uploaded(no_lines, j.sampled("Stratum Tectonicas", place, "2026-12-01T12:00:00Z"), MINE, j.FIRST)
    # Their newest line has them there still. The plugin may say that they are elsewhere before a line does.
    assert been() == frozenset() == been(asked=targets.Asked(at=system))
    assert been(asked=targets.Asked(at=real.ETA_CARINAE)) == {system}
    uploaded(no_lines, flights.jump(name, flights.ETA, "2026-12-02T12:00:00Z"), MINE, j.FIRST)
    assert been() == {system} == been(asked=targets.Asked(whose=[j.FIRST]))
    # Nobody else has been there for it: not another member, and not the member's other commander.
    assert been(account=THEIRS) == frozenset() == been(asked=targets.Asked(whose=[j.SECOND]))
    # Back there, by the plugin's word.
    assert been(asked=targets.Asked(at=system)) == frozenset()
    # They die with it unsold: nothing of theirs is kept there, and the planet is there to sample again.
    assert read(no_lines).lost == frozenset()
    uploaded(no_lines, j.changed(j.DIED, "2026-12-03T12:00:00Z"), MINE, j.FIRST)

    async def after_the_death(connection):
        await as_the_sites_own(connection)
        start = await targets.start_system(connection, no_lines.schema, real.ETA_CARINAE)
        return await targets.read(connection, no_lines.schema, STRATUM, (start["x_ly"], start["y_ly"], start["z_ly"]), 60, MINE)
    found = on_the_database(no_lines, after_the_death)
    assert (found.been, found.lost, found.sampled) == (frozenset(), {first.body_pk}, {})


def test_their_own_map_of_a_planet_in_a_system_they_left_is_read_and_for_them_alone(no_lines):
    """They mapped two planets, sampled the Stratum of one and left. The other's is on their own map, so it is no
    chance and is offered again (targets._own_maps). While they are there their own map is not read."""
    d4, d6 = flown.D_4, flown.D_6

    def read_as_the_site(account: uuid.UUID = MINE) -> targets.Found:
        async def work(connection):
            await as_the_sites_own(connection)
            start = await targets.start_system(connection, no_lines.schema, real.ETA_CARINAE)
            return await targets.read(connection, no_lines.schema, STRATUM, (start["x_ly"], start["y_ly"], start["z_ly"]), 60, account)
        return on_the_database(no_lines, work)

    def the_other(found: targets.Found) -> tuple[frozenset[str], list[str]]:
        """What is said to be on the planet beside the one sampled, and whether it is on the list."""
        planet = next(one for one in found.planets if (one.system_id64, one.frontier_body_id) == d6)
        return planet.genera, [one.planet.name for stop in targets.ranked(STRATUM, found, 30, real.RECORDED)
                               for one in stop.targets if one.planet.body_pk == planet.body_pk]

    nobodys = the_other(read_as_the_site())
    assert nobodys[0] == frozenset() and len(nobodys[1]) == 1
    for line in (flown.line(d6, "2026-12-01T11:00:00Z", mapped=True),
                 j.sampled("Stratum Tectonicas", (str(d4[0]), d4[1], "", ""), "2026-12-01T12:00:00Z")):
        uploaded(no_lines, line, MINE, j.FIRST)
    # Still there: every planet is offered as ever, and their own map is not asked for.
    assert read_as_the_site().been == frozenset() and the_other(read_as_the_site()) == nobodys
    uploaded(no_lines, flights.jump(flights.YU_P, flights.ETA, "2026-12-02T12:00:00Z"), MINE, j.FIRST)
    left = read_as_the_site()
    assert left.been == {d4[0]}
    genera, offered = the_other(left)
    assert "Stratum" in genera and len(genera) == 2 and offered == nobodys[1]
    # Somebody else's map is nothing to another member: one who sampled there and left too is asked for their
    # own lines, finds no map among them, and is not offered the planet for what is only a chance.
    assert the_other(read_as_the_site(THEIRS)) == nobodys
    for line in (j.sampled("Stratum Tectonicas", (str(d4[0]), d4[1], "", ""), "2026-12-01T12:00:00Z"),
                 flights.jump(flights.YU_P, flights.ETA, "2026-12-02T12:00:00Z")):
        uploaded(no_lines, line, THEIRS, j.SECOND)
    theirs = read_as_the_site(THEIRS)
    assert theirs.been == {d4[0]} and the_other(theirs) == (frozenset(), [])


async def as_the_sites_own(connection) -> None:
    """Read JSON columns as the running site's connections do (main.py)."""
    await connection.set_type_codec("jsonb", encoder=json.dumps, decoder=json.loads, schema="pg_catalog")


def test_the_life_they_flew_past_is_their_own_and_what_the_lines_say(no_lines):
    def read_for(account):
        async def work(connection):
            await as_the_sites_own(connection)
            here = (await targets.places(connection, no_lines.schema, [real.ETA_CARINAE]))[real.ETA_CARINAE]
            return await flown_past.read(connection, no_lines.schema, account, here)
        return on_the_database(no_lines, work)

    assert read_for(MINE) == flown_past.FlownPast()
    for line in flown.STORY:
        uploaded(no_lines, line, MINE, j.FIRST)
    # Somebody else sampled one of them, which is nothing to this member.
    uploaded(no_lines, flown.sampled(flown.D_6, "2026-12-18T20:00:00Z"), THEIRS, j.SECOND)
    stored, expected = read_for(MINE), flown.read(flown.STORY)
    assert (stored.read_to, stored.with_life, stored.complete) == (expected.read_to, expected.with_life, True)
    assert sorted(stored.found.planets, key=lambda one: one.body_pk) == sorted(
        expected.found.planets, key=lambda one: one.body_pk)
    assert flown.places(stored) == flown.places(expected)
    assert (stored.found.walked, stored.found.others) == (expected.found.walked, expected.found.others)
    assert all(stored.seen_at[place] == expected.seen_at[place] for place in flown.places(expected))
    assert {id64: one.name for id64, one in stored.found.systems.items()} == {
        id64: real.records()[id64]["name"] for id64 in stored.found.systems}
    assert read_for(THEIRS).with_life == 0
    # They die with a sample aboard: its planet is there to be sampled again.
    death = j.changed(j.DIED, "2026-12-21T10:00:00Z")
    uploaded(no_lines, death, MINE, j.FIRST)
    assert flown.places(read_for(MINE)) == flown.places(flown.read([*flown.STORY, death]))


def test_how_a_planet_stood_before_them_is_read_from_their_own_lines_alone(no_lines):
    """Their sample went over the feed, which does not say whose it is."""
    place = (int(own.PLACE[0]), own.PLACE[1])
    lines = [own.scan(own.CAME), own.count(own.CAME), own.surface_map(own.LANDED),
             j.sampled(own.OTHER, own.PLACE, own.LANDED, "Log"), j.sampled(own.OTHER, own.PLACE, own.LEFT),
             j.changed(j.real("Disembark", "2021"), own.LEFT, SystemAddress=place[0], BodyID=place[1]),
             own.scan(own.LEFT, walked=True, mapped=True)]
    for line in lines:
        uploaded(no_lines, line, MINE, j.FIRST)
    planet = next(one for one in read(no_lines).planets if (one.system_id64, one.frontier_body_id) == place)

    async def visits(connection, account=MINE):
        await as_the_sites_own(connection)
        return await own_visits.read(connection, account, [place[0], 11304103])

    assert on_the_database(no_lines, visits) == own_visits.own_from(own.own_rows(lines))
    assert on_the_database(no_lines, lambda connection: visits(connection, THEIRS)) == {}
    came, landed = own.when(own.CAME), own.when(own.LANDED)
    with heard(no_lines, body_flag_sighting=[about(planet, came, walked=False)],
               codex_sighting=[about(planet, landed, species_code="Bacterial_01_A", origin="sampled")]):
        assert read(no_lines).walked[planet.body_pk] == ranking.Walked("no", came)
        assert read(no_lines, account=THEIRS).walked[planet.body_pk] == ranking.Walked("yes", landed)


def test_a_planet_said_not_to_be_landable_is_read_where_something_shows_that_it_is(no_lines):
    """The galaxy's record, newer than the old game, says that nobody can land. It is
    believed until the feed, or this member's own journal, shows otherwise."""
    place = (int(own.PLACE[0]), own.PLACE[1])
    bodies = sql.Identifier(no_lines.schema, "bodies")
    where = sql.SQL("WHERE system_id64 = %s AND frontier_body_id = %s")
    before = no_lines.connection.execute(
        sql.SQL("SELECT is_landable, source_updated_at FROM {} ").format(bodies) + where, place).fetchone()

    def said(landable, when) -> None:
        no_lines.connection.execute(
            sql.SQL("UPDATE {} SET is_landable = %s, source_updated_at = %s ").format(bodies) + where,
            (landable, when, *place))

    def landable(account=MINE) -> bool | None:
        """None where it is not read at all."""
        return next((one.is_landable for one in read(no_lines, account=account).planets
                     if (one.system_id64, one.frontier_body_id) == place), None)

    parted = rules.LANDABLE_TOLD_RIGHT
    try:
        said(False, parted - timedelta(days=1))
        assert landable() is False
        said(False, parted)
        assert landable() is None
        planet = replace(real.found_near(STRATUM).planets[0], system_id64=place[0], frontier_body_id=place[1])
        with heard(no_lines, body_flag_sighting=[about(planet, own.when(own.CAME), mapped=False)]):
            assert landable() is True
        uploaded(no_lines, {**own.scan(own.CAME), "Landable": False}, MINE, j.FIRST)
        assert landable() is None
        uploaded(no_lines, {**own.scan(own.LEFT), "Landable": True}, MINE, j.FIRST)
        assert (landable(), landable(THEIRS)) == (True, None)
        no_lines.connection.execute("DELETE FROM v3_private.journal_event WHERE owner_account_id = %s", (MINE,))
        uploaded(no_lines, j.sampled(own.OTHER, own.PLACE, own.LANDED, "Log"), MINE, j.FIRST)
        assert (landable(), landable(THEIRS)) == (True, None)
        # Of the planets they flew past as well, which are looked up by their numbers.
        uploaded(no_lines, own.surface_map(own.CAME), MINE, j.FIRST)

        async def past(connection):
            await as_the_sites_own(connection)
            return await flown_past.read(connection, no_lines.schema, MINE, None)
        assert flown.places(on_the_database(no_lines, past)) == [place]
    finally:
        said(*before)


def test_only_so_many_of_their_lines_and_planets_are_read_and_it_says_so(no_lines, monkeypatch):
    for line in flown.STORY:
        uploaded(no_lines, line, MINE, j.FIRST)

    def read_now(at: int | None = None):
        async def work(connection):
            await as_the_sites_own(connection)
            here = at and (await targets.places(connection, no_lines.schema, [at]))[at]
            return await flown_past.read(connection, no_lines.schema, MINE, here)
        return on_the_database(no_lines, work)

    monkeypatch.setattr(flown_past, "PLANETS_MAX", 1)
    cut = read_now()
    # The one they saw last, of those where something well paid may live.
    assert (flown.places(cut), cut.complete, cut.with_life) == ([flown.A_5], False, 5)
    # From where they are known to be: the nearest, however long ago.
    for place in (flown.C19_2, flown.ZM_U):
        assert flown.places(read_now(place[0])) == [place]
    monkeypatch.setattr(flown_past, "PLANETS_MAX", 600)
    monkeypatch.setattr(flown_past, "LINES_MAX", 2)
    assert read_now().complete is False


# -- along a trip ----------------------------------------------------------------------


def read_along(galaxy: Galaxy, asked: along.Piece, account: uuid.UUID = MINE) -> along.Along:
    async def work(connection):
        await as_the_sites_own(connection)
        return await along.read(connection, galaxy.schema, EVERYTHING, asked, account)
    return on_the_database(galaxy, work)


@pytest.mark.parametrize("from_ly, systems", [(0, 14), (90, 7), (500, 0)])
def test_what_is_read_along_a_way_is_what_the_records_hold(no_lines, from_ly, systems):
    """In the order they are passed."""
    asked = along.piece(trip.WAY, from_ly)
    stored = read_along(no_lines, asked)
    expected, _ = real.found_along(EVERYTHING, asked)
    assert list(stored.found.systems) == list(expected.systems) and len(expected.systems) == systems
    for id64, system in expected.systems.items():
        assert stored.found.systems[id64].distance_ly == pytest.approx(system.distance_ly, abs=1e-6)
    assert list(stored.found.planets) == list(expected.planets)
    assert stored.found.neighbours == expected.neighbours
    assert (stored.to_ly, stored.complete, stored.passed_at) == (asked.to_ly, True, {})


def test_a_piece_that_is_cut_short_goes_on_in_the_next(no_lines, monkeypatch):
    """Whichever limit is reached, the pieces together have everything."""
    whole = read_along(no_lines, along.piece(trip.WAY, 0)).found
    for limit, most, pieces in (("SYSTEMS_MAX", 6, 3), ("PLANETS_MAX", 9, 4)):
        with monkeypatch.context() as patch:
            patch.setattr(targets, limit, most)
            read_, from_ly = [], 0.0
            while from_ly < 500:
                read_.append(read_along(no_lines, along.piece(trip.WAY, from_ly)))
                from_ly = read_[-1].to_ly
            assert all(one.complete for one in read_) and len(read_) == pieces, limit
            assert {one.body_pk for part in read_ for one in part.found.planets} == {
                one.body_pk for one in whole.planets}
            assert {id64 for part in read_ for id64 in part.found.systems} == set(whole.systems)


def test_where_too_much_is_in_one_place_it_goes_on_and_says_so(no_lines, monkeypatch):
    monkeypatch.setattr(targets, "SYSTEMS_MAX", 1)
    first = read_along(no_lines, along.piece(trip.WAY, 0))
    assert (len(first.found.systems), first.to_ly, first.complete) == (1, along.STEP_MIN_LY, False)


def test_along_a_way_too_the_members_own_are_theirs_alone(no_lines):
    """What they flew past, what they sampled, and what they claimed."""
    asked = along.piece(trip.WAY, 0)
    for line in flown.STORY:
        uploaded(no_lines, line, MINE, j.FIRST)
    mine, expected = read_along(no_lines, asked), trip.read()
    assert mine.passed_at == expected.passed_at and len(mine.passed_at) == 2
    assert list(mine.found.planets) == list(expected.found.planets)
    assert mine.found.sampled == expected.found.sampled
    assert (mine.found.walked, mine.found.others) == (expected.found.walked, expected.found.others)
    theirs = read_along(no_lines, asked, THEIRS)
    assert (theirs.passed_at, theirs.found.sampled, theirs.found.others) == ({}, {}, {})
    assert list(theirs.found.planets) == list(trip.read(lines=[]).found.planets)
    no_lines.connection.execute(
        "INSERT INTO v3_private.haul_system_claim (owner_account_id, system_id64, system_name, claimed_at) "
        "VALUES (%s, %s, 'Claimed', now())", (MINE, trip.CORNER))
    try:
        assert set(theirs.found.systems) - set(read_along(no_lines, asked).found.systems) == {trip.CORNER}
        assert trip.CORNER in read_along(no_lines, asked, THEIRS).found.systems
    finally:
        no_lines.connection.execute("DELETE FROM v3_private.haul_system_claim")


# -- where to sell ---------------------------------------------------------------------


def nearest(galaxy: Galaxy, start: int = real.ETA_CARINAE, own: tuple[int, ...] = ()) -> to_sell.Nearest:
    async def work(connection):
        here = (await targets.places(connection, galaxy.schema, [start]))[start]
        return await to_sell.nearest(connection, galaxy.schema, here, own)
    return on_the_database(galaxy, work)


@pytest.fixture
def lived_in(galaxy):
    """The two systems with stations are inhabited, as reach has them."""
    galaxy.connection.execute(sql.SQL(
        "INSERT INTO v3_state.reach_anchor (system_id64, position) "
        "SELECT id64, cube(array[x_ly, y_ly, z_ly]) FROM {} WHERE id64 = ANY(%s)").format(
            sql.Identifier(galaxy.schema, "systems")), (list(real.stations()),))
    for row in DOCKED:
        galaxy.connection.execute(
            "INSERT INTO v3_observe.station_seen (market_id, system_id64, last_seen_at, faction) "
            "VALUES (%(market_id)s, %(system_id64)s, %(last_seen_at)s, %(faction)s)", row)
    yield galaxy
    galaxy.connection.execute("DELETE FROM v3_observe.station_seen")
    galaxy.connection.execute("DELETE FROM v3_state.reach_anchor")


def test_the_nearest_places_to_sell_are_what_the_records_hold(lived_in):
    found, expected = nearest(lived_in), found_from()
    assert found.looked_to_ly == pytest.approx(expected.looked_to_ly)
    for stored, wanted in ((found.samples, expected.samples), (found.scans, expected.scans)):
        assert replace(stored.nearest, distance_ly=0) == replace(wanted.nearest, distance_ly=0)
        assert stored.nearest.distance_ly == pytest.approx(wanted.nearest.distance_ly)
        assert stored.large_pad is None


def test_the_nearest_of_the_members_own_ports_is_named_beside_it(lived_in):
    # One of theirs with no station, and one the galaxy does not have.
    mine = (CLAIMED, real.ETA_CARINAE, 42)
    found, expected = nearest(lived_in, own=mine), found_from(own=mine)
    for stored, wanted in ((found.samples, expected.samples), (found.scans, expected.scans)):
        assert replace(stored.own, distance_ly=0) == replace(wanted.own, distance_ly=0)
        assert stored.own.distance_ly == pytest.approx(wanted.own.distance_ly)
        assert stored.nearest.name == "The Pipework"
    # Where the nearest of all is theirs, it is both.
    both = nearest(lived_in, own=tuple(real.stations())).samples
    assert both.own == both.nearest
    # It needs no list of the inhabited systems.
    lived_in.connection.execute("DELETE FROM v3_state.reach_anchor")
    alone = nearest(lived_in, own=mine)
    assert (alone.samples.nearest, alone.samples.own.name, alone.looked_to_ly) == (None, "Zhuravleva Landing", None)


def test_a_station_that_moves_or_is_gone_is_not_named(lived_in):
    stations = sql.Identifier(lived_in.schema, "stations")
    change = sql.SQL("UPDATE {} SET is_fleet_carrier = %s, lifecycle_state = %s, retired_at = %s WHERE name = %s"
                     ).format(stations)
    try:
        for values in ((True, "ACTIVE", None), (False, "RETIRED", real.RECORDED)):
            lived_in.connection.execute(change, (*values, "The Pipework"))
            found = nearest(lived_in)
            # The next system out: the station there that is nearest its star.
            assert (found.samples.nearest.name, found.samples.nearest.system_name) == (
                "Zhuravleva Landing", "CPD-65 2513")
    finally:
        lived_in.connection.execute(change, (False, "ACTIVE", None, "The Pipework"))
    kind = sql.SQL("UPDATE {} SET station_type_id = (SELECT station_type_id FROM v3_vocab.station_type "
                   "WHERE display_name = %s) WHERE name = %s").format(stations)
    try:
        lived_in.connection.execute(kind, ("Megaship", "The Pipework"))
        assert nearest(lived_in).scans.nearest.name == "Zhuravleva Landing"
    finally:
        lived_in.connection.execute(kind, ("Dodec Starport", "The Pipework"))


def test_the_plugin_is_told_the_same_and_the_galaxy_is_asked_once_for_each_system(lived_in, monkeypatch):
    monkeypatch.setattr(sell_now, "_found", {})
    monkeypatch.setattr(sell_now, "_not_before", {})
    looked, nearest_of = [], to_sell.nearest

    async def counted(*asked, **more):
        looked.append(more.get("services"))
        return await nearest_of(*asked, **more)
    monkeypatch.setattr(to_sell, "nearest", counted)

    async def schema_of(_):
        return lived_in.schema
    monkeypatch.setattr(sell_now, "current_generation_schema", schema_of)
    whose = targets.Whose(j.FIRST, "F1")

    def told(account=MINE):
        async def work(connection):
            await as_the_sites_own(connection)
            return await sell_now.of(connection, account, whose)
        return on_the_database(lived_in, work)

    # Nobody has seen them anywhere yet.
    assert told() is None and looked == []
    put = ("INSERT INTO v3_private.commander_position (owner_account_id, journal_fid, system_id64, seen_at) VALUES (%s, 'F1', %s, %s) "
           "ON CONFLICT (owner_account_id, journal_fid) DO UPDATE SET system_id64 = excluded.system_id64, seen_at = excluded.seen_at")
    try:
        lived_in.connection.execute(put, (MINE, real.ETA_CARINAE, datetime(2026, 12, 20, tzinfo=timezone.utc)))
        page = nearest(lived_in).samples
        looked.clear()
        assert told() == told() == (page, real.ETA_CARINAE) and page.nearest.name == "The Pipework" and looked == [(to_sell.SAMPLES,)]
        assert told(THEIRS) is None
        # In the station's own system.
        lived_in.connection.execute(put, (MINE, page.nearest.system_id64, datetime(2026, 12, 21, tzinfo=timezone.utc)))
        assert told().places.nearest.distance_ly == 0 and len(looked) == 2
        # In one that nobody has reported, by their own jump: thousands of light years from the nearest.
        jumped(lived_in, "FSDJump", str(UNREPORTED), datetime(2026, 12, 22, tzinfo=timezone.utc), ITS_JUMP, j.FIRST)
        found = told()
        assert found.from_id64 == UNREPORTED and found.places.nearest.distance_ly > 10_000 and len(looked) == 3
        lived_in.connection.execute("DELETE FROM v3_private.journal_event WHERE owner_account_id = %s", (MINE,))
        # Too slow: nothing is said, and it is left alone for a while.
        monkeypatch.setattr(sell_now, "_found", {})
        monkeypatch.setattr(sell_now, "LONGEST_SECONDS", 0.0)
        assert told() is None
        monkeypatch.setattr(sell_now, "LONGEST_SECONDS", 2.0)
        assert told() is None
        monkeypatch.setattr(sell_now, "_not_before", {})
        assert told().places.nearest == nearest(lived_in, page.nearest.system_id64).samples.nearest
    finally:
        lived_in.connection.execute("DELETE FROM v3_private.commander_position WHERE owner_account_id = %s", (MINE,))


# Made up, as whose they are is.
CARRIER, SECOND_CARRIER = 3700000007, 3700000008
STANDS_IN = int(j.WU_F_A2[0])
SOLD_AT = datetime(2026, 12, 20, 21, tzinfo=timezone.utc)


@pytest.fixture
def carriers(no_lines):
    """Puts a carrier of a member's in a system; what it was asked to do goes with it."""
    def put(number=CARRIER, system=STANDS_IN, account=MINE, **more):
        row = {"owner_account_id": account, "carrier_id": number, "callsign": f"AAA-00{number % 10}",
               "system_id64": system, "system_name": "By Its Own Line", "system_seen_at": SOLD_AT, **more}
        no_lines.connection.execute(sql.SQL("INSERT INTO v3_private.haul_carrier ({}) VALUES ({})").format(
            sql.SQL(", ").join(map(sql.Identifier, row)), sql.SQL(", ").join([sql.Placeholder()] * len(row))),
            list(row.values()))
    yield put
    no_lines.connection.execute("DELETE FROM v3_private.haul_carrier WHERE owner_account_id = ANY(%s)", ([MINE, THEIRS],))


def sold_there(galaxy, number=CARRIER, at=SOLD_AT, account=MINE, commander=j.FIRST) -> None:
    line = j.changed(j.sale(["Frutexa Acus"], at.strftime("%Y-%m-%dT%H:%M:%SZ")),
                     at.strftime("%Y-%m-%dT%H:%M:%SZ"), MarketID=number)
    uploaded(galaxy, line, account, commander)


def own_carriers(galaxy, account=MINE, start=real.ETA_CARINAE,
                 now=SOLD_AT + timedelta(days=5)) -> own_carrier.OwnCarriers:
    async def work(connection):
        await as_the_sites_own(connection)
        here = (await targets.places(connection, galaxy.schema, [start]))[start]
        return await own_carrier.nearest(connection, galaxy.schema, account, here, now)
    return on_the_database(galaxy, work)


def test_a_carrier_is_a_place_to_sell_once_samples_were_sold_there(no_lines, carriers):
    nowhere = own_carrier.OwnCarriers()
    sold_there(no_lines)
    assert own_carriers(no_lines) == nowhere
    carriers()
    carriers(SECOND_CARRIER, real.ETA_CARINAE)
    found = own_carriers(no_lines)
    # The one beside them has bought nothing of theirs yet.
    assert found.scans is None and (found.samples.carrier_id, found.samples.callsign) == (CARRIER, "AAA-007")
    assert (found.samples.system_id64, found.samples.system_name) == (STANDS_IN, j.WU_F_A2[2])
    assert found.samples.distance_ly == pytest.approx(45.8, abs=0.1)
    assert (found.samples.seen_at, found.samples.sold_at, found.samples.jump) == (SOLD_AT, SOLD_AT, None)
    # Their scans went with the samples; and the nearer one buys now too.
    uploaded(no_lines, j.changed(j.SCANS_SOLD, "2026-12-20T21:04:00Z"), MINE, j.FIRST)
    assert own_carriers(no_lines).scans == replace(found.samples, sold_at=SOLD_AT + timedelta(minutes=4))
    sold_there(no_lines, SECOND_CARRIER, SOLD_AT + timedelta(days=1), commander=j.SECOND)
    both = own_carriers(no_lines)
    assert (both.samples.carrier_id, both.samples.distance_ly) == (SECOND_CARRIER, 0)
    assert both.scans.carrier_id == CARRIER
    # A sale proves it for a year.
    assert own_carriers(no_lines, now=SOLD_AT + timedelta(days=365, hours=1)).samples.carrier_id == SECOND_CARRIER
    assert own_carriers(no_lines, now=SOLD_AT + timedelta(days=367)) == nowhere


def test_only_the_members_own_carrier_and_their_own_sales_count(no_lines, carriers):
    carriers()
    sold_there(no_lines, account=THEIRS, commander=j.SECOND)
    assert own_carriers(no_lines) == own_carriers(no_lines, THEIRS) == own_carrier.OwnCarriers()
    # A carrier of a commander who is not on the account.
    carriers(SECOND_CARRIER, journal_fid="F1000009")
    sold_there(no_lines, SECOND_CARRIER)
    assert own_carriers(no_lines) == own_carrier.OwnCarriers()


def test_a_carrier_is_looked_for_where_it_was_to_jump_and_where_the_galaxy_knows_nothing(no_lines, carriers):
    now, far = SOLD_AT + timedelta(days=5), 42
    asked = {"jump_system_name": "Somewhere New", "jump_told_at": now - timedelta(minutes=20)}
    carriers(jump_system_id64=far, jump_leaves_at=now + timedelta(minutes=10), **asked)
    sold_there(no_lines)
    waits = own_carriers(no_lines, now=now).samples
    assert (waits.system_id64, waits.jump) == (STANDS_IN, own_carrier.Jump(far, "Somewhere New", now + timedelta(minutes=10)))
    # It should have left, for a system that nobody has reported: nobody can say how far that is.
    later = now + timedelta(minutes=11)
    assert own_carriers(no_lines, now=later).samples is None
    # The member has been there themselves.
    jumped = {**flights.jump(flights.HOME, flights.ETA, "2026-12-21T10:00:00Z"), "SystemAddress": far,
              "StarSystem": "Somewhere New"}
    uploaded(no_lines, jumped, MINE, j.FIRST)
    there = own_carriers(no_lines, now=later).samples
    assert (there.system_id64, there.system_name, there.distance_ly, there.seen_at) == (
        far, "Somewhere New", pytest.approx(0, abs=0.1), None)


def test_the_plugin_is_told_of_the_members_own_carrier_and_it_is_kept_for_nobody_else(lived_in, carriers, monkeypatch):
    monkeypatch.setattr(sell_now, "_found", {})
    monkeypatch.setattr(sell_now, "_not_before", {})

    async def schema_of(_):
        return lived_in.schema
    monkeypatch.setattr(sell_now, "current_generation_schema", schema_of)
    for account in (MINE, THEIRS):
        lived_in.connection.execute(
            "INSERT INTO v3_private.commander_position (owner_account_id, journal_fid, system_id64, seen_at) "
            "VALUES (%s, 'F1', %s, now())", (account, real.ETA_CARINAE))
    carriers()
    sold_there(lived_in, at=datetime.now(timezone.utc).replace(microsecond=0) - timedelta(days=1))
    whose = targets.Whose(j.FIRST, "F1")
    try:
        for _ in range(2):
            mine, theirs = (on_the_database(lived_in, lambda connection, who=who: sell_now.of(connection, who, whose))
                            for who in (MINE, THEIRS))
            assert mine.places.carrier.carrier_id == CARRIER and theirs.places.carrier is None
            assert mine.places.nearest == theirs.places.nearest and mine.places.nearest.name == "The Pipework"
    finally:
        lived_in.connection.execute("DELETE FROM v3_private.commander_position WHERE owner_account_id = ANY(%s)",
                                    ([MINE, THEIRS],))


def test_far_from_everything_no_station_is_made_up(lived_in, monkeypatch):
    # No list of inhabited systems yet, and one with no such station near.
    monkeypatch.setattr(to_sell, "SAMPLES", "Material Trader")
    monkeypatch.setattr(to_sell, "SYSTEMS_MAX", 1)
    found = nearest(lived_in)
    assert found.samples == to_sell.Places() and found.looked_to_ly == pytest.approx(3118.5, abs=0.1)
    assert found.scans.nearest.name == "The Pipework"
    lived_in.connection.execute("DELETE FROM v3_state.reach_anchor")
    assert nearest(lived_in) == to_sell.Nearest()


# -- how near people live --------------------------------------------------------------


def test_how_near_people_live_is_what_the_records_hold(lived_in, monkeypatch):
    for species, dumps, start in ((STRATUM, "spansh-system-dumps", real.ETA_CARINAE), (EVERYTHING, SPECIES_FILE, real.STOCK_14)):
        expected = real.with_people(real.found_near(species, start=start, radius_ly=50, name=dumps)).people_ly
        assert expected and read(lived_in, 50, species=species, start_at=start).people_ly == pytest.approx(expected)
    # Without it, all else is read all the same.
    whole = read(lived_in, 50)
    monkeypatch.setattr(people, "NEAREST_SQL", people.NEAREST_SQL.replace("home.ly\n", "home.ly, pg_sleep(30)\n"))
    monkeypatch.setattr(targets, "STATEMENT_TIMEOUT_MS", 2_000)
    late = read(lived_in, 50)
    assert late.people_ly == {} and list(late.planets) == list(whole.planets) and late.neighbours == whole.neighbours


# -- how it is read, at the Pi's sizes -------------------------------------------------

# The Pi's galaxy in November 2026 (routers/map.py, tests/helpers/finder_seed.py).
# The tables of signals, genera and composition have not been counted: the size given
# here only has to be one at which reading them whole would be a mistake.
PRODUCTION_ROWS = {"systems": 198_500_000, "bodies": 599_000_000,
                   "body_signal_current": 100_000_000, "body_genus_current": 50_000_000,
                   "body_composition": 400_000_000,
                   # Not counted either.
                   "stations": 1_000_000, "station_service_current": 20_000_000}
# The listener's tables have no rows on the Pi yet: a few years' worth.
OBSERVED_ROWS = {"body_flag_sighting": 60_000_000, "body_signal_sighting": 30_000_000, "codex_sighting": 5_000_000}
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
    connection.execute(
        f"""INSERT INTO {SIZED}.body_composition (body_pk, atmosphere, atmosphere_complete, source_run_id, observed_at)
            SELECT body_pk, '{{"Sulphur dioxide": 100}}', true, source_run_id, freshness_checked_at FROM {SIZED}.bodies""")
    connection.execute(
        f"""INSERT INTO {SIZED}.stations (station_pk, system_id64, name, source_id, source_run_id, freshness_checked_at)
            SELECT s * 10 + n, s, 'Plan Probe', 40, %s, %s FROM generate_series(1, %s) s CROSS JOIN generate_series(1, 3) n
        """, (someone, when, MADE_UP_SYSTEMS))
    connection.execute(
        f"""INSERT INTO {SIZED}.station_service_current (station_pk, station_service_id, source_run_id, observed_at)
            SELECT station_pk, service, source_run_id, freshness_checked_at
              FROM {SIZED}.stations CROSS JOIN generate_series(1, 20) service""")
    # Every one of them inhabited: about a third of those there are.
    connection.execute("DELETE FROM v3_state.reach_anchor")
    connection.execute(f"INSERT INTO v3_state.reach_anchor (system_id64, position) "
                       f"SELECT id64, cube(array[x_ly, y_ly, z_ly]) FROM {SIZED}.systems")
    connection.execute("ANALYZE v3_state.reach_anchor")
    # The listener's own tables, not copies: the view reads those.
    who = "system_id64, body_id, source_record_ts, observed_at"
    row = "mod(n, %s) + 1, mod(n, 5), %s, %s"
    for table, columns, values in (
            ("body_flag_sighting", "walked", "false"), ("body_signal_sighting", "biological_count, origin", "1, 'system_scan'"),
            ("codex_sighting", "species_code, origin", "'Stratum_07_K', 'sampled'")):
        connection.execute(f"ALTER TABLE v3_observe.{table} SET (autovacuum_enabled = false)")
        connection.execute(
            f"INSERT INTO v3_observe.{table} ({who}, {columns}) SELECT {row}, {values} "
            f"FROM generate_series(1, %s) n ON CONFLICT DO NOTHING", (MADE_UP_SYSTEMS, when, when, MADE_UP_SYSTEMS * 5))
    for schema, table, production in (*((SIZED, *one) for one in PRODUCTION_ROWS.items()),
                                      *(("v3_observe", *one) for one in OBSERVED_ROWS.items())):
        name = f"{schema}.{table}"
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
                (schema, relation, int(pages), float(round(production * float(tuples) / float(rows)))))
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
            WHERE i.indrelid = %s::regclass""", (table,)).fetchall())


def statements() -> list[tuple[str, tuple[str, ...], str, list]]:
    """Each statement on a big table: the tables, the column they are looked
    into by, and the values of the widest search, over as many systems and
    planets as it may read."""
    centre, reach = (3.0, -4.0, 8.0), float(targets.RADIUS_MAX_LY)
    systems = list(range(1, targets.SYSTEMS_MAX + 1))
    planets = [number * 10 + 1 for number in range(1, targets.PLANETS_MAX + 1)]
    homes = systems[:targets.PLANETS_MAX]
    # The longest piece of a way, slantwise and of as many lines as there can be.
    piece = along.piece([(14.0 * n, 14.0 * n, 15.0 * n) for n in range(30)], 0)
    kinds = {number: name for name, number in (("Thin Ammonia", 2), ("Thin Sulphur dioxide", 3), ("Thin Water", 4))}

    looked_in = (f"{SIZED}.bodies", "v3_observe.body_flag_sighting")

    def planets_of(species) -> list:
        return [systems, rules.LANDABLE_TOLD_RIGHT, targets.PLANETS_MAX + 1, 1,
                *map(list, zip(*targets.windows(species, kinds), strict=True)), MINE]

    listening = tuple(f"v3_observe.{name}" for name in LISTENERS)
    return [
        (targets.SYSTEMS_SQL, (f"{SIZED}.systems",), "macro_grid_key", [
            targets.grid_keys_within(centre, reach), *centre, reach ** 2, MINE, targets.SYSTEMS_MAX + 1]),
        (along.SYSTEMS_SQL, (f"{SIZED}.systems",), "macro_grid_key", along.values(piece, MINE)),
        (known_by_name.SYSTEMS_SQL, (f"{SIZED}.systems",), "macro_grid_key", [
            targets.grid_keys_within(centre, known_by_name.RADIUS_MAX_LY), *centre, known_by_name.RADIUS_MAX_LY ** 2.0, MINE,
            known_by_name.COUNTED_MAX + 1]),
        # The map's stars: the widest box, and the site's own.
        *((map_stars.close_up_stars_sql("{schema}"), (f"{SIZED}.systems",), "macro_grid_key", list(
            map_stars.close_up_values((9.0, 9.0 + side) * 3, map_stars.MAX_STARS + 1))) for side in (100.0, 32.0)),
        (targets.PLANETS_SQL, looked_in, "system_id64", planets_of(STRATUM)),
        (targets.PLANETS_SQL, looked_in, "system_id64", planets_of(EVERYTHING)),
        (targets.PLANETS_BY_NUMBER_SQL, looked_in, "system_id64", [*planets_of(EVERYTHING), [1] * len(systems)]),
        (flown_past.HOMES_SQL, (f"{SIZED}.systems",), "id64", [homes]),
        (targets.SIGNALS_SQL, (f"{SIZED}.body_signal_current",), "body_pk", [planets]),
        (targets.GENERA_SQL, (f"{SIZED}.body_genus_current",), "body_pk", [planets]),
        (targets.AIR_SQL, (f"{SIZED}.body_composition",), "body_pk", [planets]),
        (codex_marks.METALS_SQL, (f"{SIZED}.body_composition",), "body_pk", [planets]),
        (targets.NEIGHBOURS_SQL, (f"{SIZED}.bodies",), "system_id64", [homes]),
        (targets.START_SQL, (f"{SIZED}.systems",), "id64", [42]),
        (targets.PLACES_SQL, (f"{SIZED}.systems",), "id64", [[42, 43, 44, 45, 46, 47]]),
        (unreported.NAMES_SQL, (f"{SIZED}.systems",), "id64", [systems[:unreported.LOOKS_MAX]]),
        (codex.SYSTEMS_SQL, (f"{SIZED}.systems",), "id64", [systems]),
        (unreported.HEARD_SQL, listening, "system_id64", [homes[:unreported.BOXES_NAMED * unreported.NAMED]]),
        (sightings.FLAGS_SQL, ("v3_observe.body_flag_sighting", "v3_observe.codex_sighting"), "system_id64", [homes]),
        (sightings.LIFE_SQL, ("v3_observe.body_signal_sighting",), "system_id64", [homes]),
        (codex_places.REPORTS_SQL, ("v3_observe.codex_sighting",), "system_id64", [
            systems[:codex_places.LOOKED_AT], "stratum_07"]),
        (sightings.SEEN_SQL, ("v3_observe.codex_sighting",), "system_id64", [homes]),
    ]


@pytest.mark.parametrize("mode", ["force_generic_plan", "force_custom_plan"])
def test_at_the_pis_sizes_no_big_table_is_read_whole(pi_sized, mode):
    """Every look into a table of the galaxy, or of the listener, goes by an
    index on what is asked for, however much PostgreSQL expects to find."""
    for statement, tables, column, values in statements():
        found = list(plan_nodes(plan(pi_sized, statement.format(schema=SIZED), values, mode)))
        whole = [node["Relation Name"] for node in found if node["Node Type"] in ("Seq Scan", "Sample Scan")]
        assert not set(whole) & {*PRODUCTION_ROWS, *OBSERVED_ROWS}, (tables, whole)
        for table in tables:
            ordered_by = leading_columns(pi_sized, table)
            used = {node["Index Name"] for node in found if node.get("Index Name") in ordered_by}
            assert used, (table, [node["Node Type"] for node in found])
            assert {ordered_by[index] for index in used} == {column}, table


@pytest.mark.parametrize("mode", ["force_generic_plan", "force_custom_plan"])
def test_what_was_reported_is_read_a_piece_of_the_table_at_a_time(pi_sized, mode):
    """My codex goes through the listener's table once, by where the rows lie."""
    found = list(plan_nodes(plan(pi_sized, codex.PIECE_SQL, ["(4000,0)", "(6000,0)", codex.PLACES], mode)))
    assert [node["Node Type"] for node in found if node.get("Relation Name") == "codex_sighting"] == ["Tid Range Scan"]


def test_what_is_new_for_the_members_codex_is_read_for_them_alone_or_not_at_all(no_lines, monkeypatch):
    """Their finds as the upload keeps them, and the metals of the planets that were found."""
    async def commanders(_, account):
        return [{"commander_id": j.FIRST, "journal_fid": j.FIDS[j.FIRST], "commander_name": "Test Pilot"}] if account == MINE else []
    monkeypatch.setattr(codex, "verified_commanders", commanders)
    found = read(no_lines, species=EVERYTHING)
    uploaded(no_lines, j.sampled("Stratum Tectonicas", j.YU_P_D4, "2026-12-18T19:45:00Z", "Log"), MINE, j.FIRST)

    def marks(account: uuid.UUID = MINE) -> codex_marks.Marks:
        async def work(connection):
            await as_the_sites_own(connection)
            return await codex_marks.read(connection, no_lines.schema, account, EVERYTHING, found)
        return on_the_database(no_lines, work)
    mine = marks()
    assert mine.commanders == [j.FIDS[j.FIRST]] and mine.found == {("stratum_07", 35): {j.FIDS[j.FIRST]: {"k"}}}
    # As the record of each planet has them.
    recorded = {(record["id64"], body["bodyId"]): {name.casefold() for name in body.get("materials") or {}} & codex_marks.METALS
                for record in real.records().values() for body in record["bodies"]}
    planets = {one.body_pk: (one.system_id64, one.frontier_body_id) for one in found.planets}
    assert len(mine.metals) > 10 and all(mine.metals[pk] == recorded[planets[pk]] for pk in mine.metals)
    assert {len(one) for one in mine.metals.values()} == {3}
    # Another member has no commander here, and nothing of this one's.
    assert marks(THEIRS) == codex_marks.Marks()
    monkeypatch.setattr(codex_marks, "STATEMENT_TIMEOUT_MS", 500)
    monkeypatch.setattr(codex, "FINDS_SQL", "SELECT pg_sleep(20), $1::uuid, $2::uuid[], $3::bigint")
    assert marks() == codex_marks.Marks()


def test_my_codex_takes_a_systems_name_and_place_from_the_galaxy(galaxy):
    async def work(connection):
        return await codex.systems_known(connection, galaxy.schema, MINE, {str(real.ETA_CARINAE), "not a number", "7"})
    found = on_the_database(galaxy, work)
    assert set(found) == {str(real.ETA_CARINAE)}
    at = real.records()[real.ETA_CARINAE]["coords"]
    assert found[str(real.ETA_CARINAE)] == codex.System("Eta Carinae", pytest.approx((at["x"], at["y"], at["z"])))


def test_where_a_codex_entry_was_reported_the_nearest_first(no_lines, monkeypatch):
    names = {system: real.records()[system]["name"] for system in (LOGGED, MAPPED, real.ETA_CARINAE)}
    day = datetime(2026, 12, 20, tzinfo=timezone.utc)

    def report(system: int, days: int, code: str = "Stratum_07_M", **more) -> dict:
        when = day + timedelta(days=days)
        return {"system_id64": system, "source_record_ts": when, "observed_at": when, "species_code": code,
                "origin": "codex", "region": 35, **more}

    def places(region: int | None = None, account: uuid.UUID = MINE) -> codex_places.Places:
        async def work(connection):
            return await codex_places.read(connection, no_lines.schema, account, "stratum_07", "m", region, None)
        return on_the_database(no_lines, work)

    monkeypatch.setattr(codex, "REPORTED", codex.Reported())
    assert places().places == []
    jumped(no_lines, "FSDJump", str(real.ETA_CARINAE), day)
    monkeypatch.setattr(codex, "REPORTED", codex.Reported())
    with heard(no_lines, codex_sighting=[
            report(LOGGED, 1, body_id=4, body_name=f"{names[LOGGED]} B 1"), report(MAPPED, 2),
            # Somebody took a sample there later, which names the planet and not the region.
            report(MAPPED, 3, body_id=3, body_name=f"{names[MAPPED]} A 1", origin="sampled", region=None,
                   latitude=-12.5, longitude=88.25),
            # Another colour, and a system that the galaxy does not have.
            report(real.ETA_CARINAE, 4, "Stratum_07_K"), report(1, 5)]):
        found = places(35)
        assert found.near == "Eta Carinae" and found == places(2)
        assert [(one.name, one.body_name, one.seen_at, one.region) for one in found.places] == [
            (names[MAPPED], f"{names[MAPPED]} A 1", day + timedelta(days=3), 35),
            (names[LOGGED], f"{names[LOGGED]} B 1", day + timedelta(days=1), 35)]
        assert [one.spot for one in found.places] == [(-12.5, 88.25), None]
        assert found.places[0].distance_ly < found.places[1].distance_ly < 50
        # Another member has the same systems, and nothing of where this one is.
        theirs = places(35, THEIRS)
        assert theirs.near is None and [(one.id64, one.distance_ly) for one in theirs.places] == [(MAPPED, None), (LOGGED, None)]


@pytest.mark.parametrize("mode", ["force_generic_plan", "force_custom_plan"])
def test_a_place_to_sell_is_looked_for_from_the_nearest_system_outwards(pi_sized, mode):
    """The inhabited systems come in order from the index on their positions,
    and only the stations of those are looked into."""
    centre = [3.0, -4.0, 8.0]
    for statement, values in ((to_sell.LOOKED_SQL, []), (to_sell.STATIONS_SQL, [to_sell.SAMPLES])):
        found = list(plan_nodes(plan(pi_sized, to_sell.statement(statement, SIZED), [*centre, *values], mode)))
        whole = {node["Relation Name"] for node in found if node["Node Type"] in ("Seq Scan", "Sample Scan")}
        assert not whole & {"reach_anchor", "stations", "station_service_current"}, whole
        (outwards,) = [node for node in found if node.get("Index Name") == "reach_anchor_position"]
        assert "<->" in outwards["Order By"]
    for table, column in (("stations", "system_id64"), ("station_service_current", "station_pk")):
        ordered_by = leading_columns(pi_sized, f"{SIZED}.{table}")
        assert {ordered_by[node["Index Name"]] for node in found if node.get("Index Name") in ordered_by} == {column}


@pytest.mark.parametrize("mode", ["force_generic_plan", "force_custom_plan"])
def test_the_nearest_people_are_one_step_into_the_index_for_each_system(pi_sized, mode):
    systems = list(range(1, targets.PLANETS_MAX + 1))
    values = [systems, *([float(one) for one in systems] for _ in "xyz")]
    found = list(plan_nodes(plan(pi_sized, people.NEAREST_SQL, values, mode)))
    (outwards,) = [node for node in found if node.get("Relation Name") == "reach_anchor"]
    assert outwards.get("Index Name") == "reach_anchor_position" and "<->" in outwards["Order By"]
    assert not {node["Node Type"] for node in found} & {"Sort", "Seq Scan", "Materialize"}


@pytest.mark.parametrize("mode", ["force_generic_plan", "force_custom_plan"])
def test_a_members_own_ports_are_looked_up_by_their_systems(pi_sized, mode):
    values = [3.0, -4.0, 8.0, to_sell.SAMPLES, list(range(1, 251))]
    found = list(plan_nodes(plan(pi_sized, to_sell.statement(to_sell.OWN_SQL, SIZED), values, mode)))
    whole = {node["Relation Name"] for node in found if node["Node Type"] in ("Seq Scan", "Sample Scan")}
    assert not whole & {"systems", "stations", "station_service_current"}, whole


@pytest.mark.usefixtures("pi_sized")
def test_the_statement_gives_the_nearest_first_and_stops(galaxy):
    """Forty stations, from the systems nearest by."""
    async def work(connection):
        return await connection.fetch(to_sell.statement(to_sell.STATIONS_SQL, SIZED), 3.0, -4.0, 8.0, "Contacts")
    rows = on_the_database(galaxy, work)
    distances = [row["distance"] for row in rows]
    assert len(rows) == to_sell.STATIONS_MAX and distances == sorted(distances)
