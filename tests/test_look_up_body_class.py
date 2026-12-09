"""Look up shows each body's class from the galaxy tables alone
(GET /api/v1/systems/{id}/bodies).

Since migration 027 the galaxy's own body rows hold the class, and the galaxy
update writes it with every row it writes. A row written before that has no
class of its own, and shows none. Until step 8 of the ratings rebuild its class
was read from Ratings V4's score row instead; migration 036 dropped those
tables, and the list reads none of them (pull request #211).

The galaxy is the twelve real fixture systems, with what Ratings V4 held for
each body kept from before 036. Their body rows start without a class of their
own, as rows from before migration 027 are; the nightly galaxy update, run
here on the same real records, writes it.

Runs on PostgreSQL 18 with every migration applied; needs
RATINGS_V4_VALIDATION_DATABASE_URL, like the other database tests.
"""
from __future__ import annotations

import asyncio
import os

from psycopg.conninfo import conninfo_to_dict

os.environ.setdefault("CORS_ORIGINS", "https://look-up-test.invalid")

from tests.test_galaxy_scores import galaxy, template  # noqa: E402,F401
from tests.test_galaxy_update import SOL, Galaxy, run  # noqa: E402


def look_up(galaxy: Galaxy, system_id64: int) -> dict[str, tuple[str | None, str | None, str | None]]:  # noqa: F811
    """The route's own function on a real asyncpg pool: each body's name with
    its plain type, its class and where the class was read from."""
    import asyncpg

    from edfinder_api.routers import v3

    settings = conninfo_to_dict(galaxy.conninfo)

    async def scenario():
        pool = await asyncpg.create_pool(
            host=settings.get("host"), port=int(settings.get("port", 5432)), user=settings.get("user"),
            password=settings.get("password"), database=settings.get("dbname"),
            min_size=1, max_size=2, statement_cache_size=0)
        try:
            return await v3.bodies(str(system_id64), pool)
        finally:
            await pool.close()

    bodies = asyncio.run(scenario())
    assert len({body.name for body in bodies}) == len(bodies)
    return {body.name: (body.body_type, body.body_class, body.body_class_source) for body in bodies}


def scored_classes(galaxy: Galaxy, system_id64: int) -> dict[str, str]:  # noqa: F811
    """Each scored body's name with the class its score row held, kept from
    before migration 036 dropped the score rows."""
    names = dict(galaxy.all("SELECT body_pk, name FROM {s}.bodies WHERE system_id64 = %s", system_id64))
    return {names[body_pk]: kept["body_class"]
            for body_pk, kept in galaxy.ratings_v4.get(system_id64, {}).items() if kept["subtype_present"]}


def test_a_row_from_before_the_class_column_shows_no_class(galaxy):  # noqa: F811
    assert galaxy.one("SELECT count(*) FROM {s}.bodies WHERE body_class IS NOT NULL") == (0,)
    # The score rows that said what each body was are gone.
    assert galaxy.one("SELECT to_regclass('v3_derived.body_mechanics')") == (None,)
    for system_id in sorted(galaxy.records):
        assert scored_classes(galaxy, system_id)
        found = look_up(galaxy, system_id)
        assert found and {(body_class, source) for _, body_class, source in found.values()} == {(None, None)}


def test_the_class_comes_from_the_galaxy_table_once_the_row_has_it(galaxy, tmp_path):  # noqa: F811
    scored = {system_id: scored_classes(galaxy, system_id) for system_id in galaxy.records}
    run(galaxy, tmp_path, galaxy.records.values())
    assert galaxy.one("SELECT count(*) FROM {s}.bodies WHERE body_class IS NULL") == (0,)
    # A barycentre's stored class is only its plain type: not a fact to show.
    assert galaxy.all("SELECT DISTINCT b.body_class FROM {s}.bodies b JOIN v3_vocab.body_type t "
                      "USING (body_type_id) WHERE t.public_code = 'barycentre'") == [("barycentre",)]
    for system_id, classes in scored.items():
        # The same classes as the score rows hold, from the galaxy tables' own
        # rows, with no source named: like every other fact of the body.
        for name, (plain, body_class, source) in look_up(galaxy, system_id).items():
            if name in classes:
                assert (body_class, source) == (classes[name], None)
            else:
                # Barycentres are never scored, so nothing says what they are
                # beyond their plain type.
                assert (plain, body_class, source) == ("barycentre", None, None)
    # 360 bodies have a class to show: every one that is not a barycentre.
    shown = [body_class for system_id in galaxy.records
             for _, body_class, _ in look_up(galaxy, system_id).values() if body_class is not None]
    assert len(shown) == 360


def test_the_rows_own_class_is_shown_and_a_plain_type_is_not(galaxy, tmp_path):  # noqa: F811
    run(galaxy, tmp_path, [galaxy.records[SOL]])
    assert scored_classes(galaxy, SOL)["Venus"] == "High metal content world"

    def set_class(name: str, body_class: str, keep_type: bool = True) -> None:
        changed = galaxy.connection.execute(
            "UPDATE " + galaxy.schema + ".bodies SET body_class = %s"
            + ("" if keep_type else ", body_type_id = NULL") + " WHERE system_id64 = %s AND name = %s",
            (body_class, SOL, name)).rowcount
        assert changed == 1

    set_class("Venus", "Water world")
    # Spansh's newest record gave no sub-type: the stored class is the plain
    # type, which is not shown.
    set_class("Mars", "planet")
    # A body of no known type and no sub-type is stored as "Unknown".
    set_class("Mercury", "Unknown", keep_type=False)
    found = look_up(galaxy, SOL)
    assert found["Venus"] == ("planet", "Water world", None)
    assert found["Mars"] == ("planet", None, None)
    assert found["Mercury"] == (None, None, None)
    assert found["Earth"] == ("planet", "Earth-like world", None)
