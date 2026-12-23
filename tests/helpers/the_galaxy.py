"""The Find rows the test galaxy starts with, and what Ratings V4 held for its
bodies: the ones the Pi had for the twelve real systems before migration 036.

They were made by the frozen build code (``made_by_the_frozen_code``). They are
also kept as a file, ``tests/fixtures/the_galaxy/before_036.json``, so that the
frozen code can go: ``made_from_the_file`` gives the same database without it.
``tests/test_the_galaxy.py`` holds the two together.
"""
from __future__ import annotations

from datetime import datetime, timezone
import json
from pathlib import Path

from psycopg import sql

from tests.helpers import finder_seed

SAVED = Path(__file__).resolve().parents[1] / "fixtures" / "the_galaxy" / "before_036.json"
ANNOUNCE = "SET LOCAL edfinder.nightly_update = 'on'"
# What Ratings V4 held for each body, kept before migration 036 drops it.
KEPT = ("body_class", "subtype_present", "spectral_class", "volcanism", "terraformable",
        "tidally_locked", "reserve_level")
SEEDED = 200


def made_by_the_frozen_code(connection, canonical, metadata, records):
    """The generation, and what Ratings V4 held for each body of each system."""
    from scripts import v3_system_archetype as archetype_build
    from scripts import v3_system_search as search_build
    from scripts.ratings_v4 import production_generation as build
    from shared_contracts import v3_system_archetype_model as model
    from spansh_delta import find_rows

    ratings_v4: dict[int, dict[int, dict[str, object]]] = {}

    def insert(table: str, columns, rows) -> None:
        statement = sql.SQL("INSERT INTO v3_derived.{} ({}) VALUES ({})").format(
            sql.Identifier(table), sql.SQL(", ").join(map(sql.Identifier, columns)),
            sql.SQL(", ").join(sql.Placeholder() * len(columns)))
        with connection.cursor() as cursor:
            cursor.executemany(statement, rows)

    def made_before_036(generation: str) -> None:
        encoded, _ = build.encode_chunk(generation, 0, canonical, metadata, list(records.values()))
        with connection.transaction():
            connection.execute(ANNOUNCE)
            insert("system_rating_vector", build.VECTOR_COLUMNS, encoded["vectors"])
            insert("body_mechanics", build.BODY_COLUMNS, encoded["bodies"])
            insert("economy_opportunity", build.OPPORTUNITY_COLUMNS, encoded["opportunities"])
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
            insert("system_archetype", archetype_build.ALL_STORED_COLUMNS, [
                archetype_build._wide_tuple(generation, system_id, model.score_raw_system(*raw[system_id]), now)
                for system_id in sorted(records)])
        for system_id, body_pk, *kept in connection.execute(
                sql.SQL("SELECT system_id64, body_pk, {} FROM v3_derived.body_mechanics "
                        "WHERE derived_generation_id = %s").format(
                    sql.SQL(", ").join(map(sql.Identifier, KEPT))), (generation,)):
            ratings_v4.setdefault(system_id, {})[body_pk] = dict(zip(KEPT, kept, strict=True))

    generation = finder_seed.build_finder_database(connection, systems=SEEDED, before_036=made_before_036)
    return generation, ratings_v4


def what_it_made(connection, ratings_v4, systems) -> dict[str, object]:
    """The two things worth keeping, as the file holds them."""
    rows = connection.execute(
        "SELECT to_jsonb(s) - 'derived_generation_id' FROM v3_derived.system_search s "
        "WHERE system_id64 = ANY(%s) ORDER BY system_id64", (sorted(systems),)).fetchall()
    return {
        "find_rows": [row for row, in rows],
        "bodies": {str(system_id): {str(body_pk): ratings_v4[system_id][body_pk]
                                    for body_pk in sorted(ratings_v4[system_id])}
                   for system_id in sorted(ratings_v4)},
    }


def as_text(made: dict[str, object]) -> str:
    """One line for each Find row and each body, so a change can be read."""
    def one(value) -> str:
        return json.dumps(value, ensure_ascii=False, sort_keys=True)
    rows = ",\n".join("  " + one(row) for row in made["find_rows"])
    bodies = ",\n".join(
        f"  {one(system)}: {{\n" + ",\n".join(f"   {one(pk)}: {one(facts)}" for pk, facts in held.items()) + "\n  }"
        for system, held in made["bodies"].items())
    return f'{{\n "find_rows": [\n{rows}\n ],\n "bodies": {{\n{bodies}\n }}\n}}\n'


def made_from_the_file(connection):
    """As ``made_by_the_frozen_code``, without it."""
    saved = json.loads(SAVED.read_text(encoding="utf-8"))
    generation = finder_seed.build_finder_database(connection, systems=SEEDED)
    with connection.transaction():
        connection.execute(ANNOUNCE)
        for row in saved["find_rows"]:
            connection.execute(
                "INSERT INTO v3_derived.system_search "
                "SELECT * FROM jsonb_populate_record(NULL::v3_derived.system_search, %s::jsonb)",
                (json.dumps({**row, "derived_generation_id": generation}),))
    return generation, {int(system): {int(pk): facts for pk, facts in held.items()}
                        for system, held in saved["bodies"].items()}
