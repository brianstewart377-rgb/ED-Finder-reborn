"""The Find rows the test galaxy starts with, and what Ratings V4 held for its
bodies: the ones the Pi had for the twelve real systems before migration 036
(``tests/fixtures/the_galaxy``).
"""
from __future__ import annotations

import json
from pathlib import Path

from tests.helpers import finder_seed

SAVED = Path(__file__).resolve().parents[1] / "fixtures" / "the_galaxy" / "before_036.json"
ANNOUNCE = "SET LOCAL edfinder.nightly_update = 'on'"
SEEDED = 200


def the_galaxy_of_the_pi(connection):
    """The generation, and what Ratings V4 held for each body of each system."""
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
