"""The bodies of a real system (one of Spansh's records) as the nightly importer turns them into rows, for the
tests that ask which body something is at (edfinder_api/haul/which_body.py)."""
from __future__ import annotations

import uuid

from v3_spansh.adapter import SpanshAdapter
from v3_spansh.contracts import COPY_COLUMNS


def rows_of(record: dict) -> list[dict]:
    """The system's bodies as BODIES_SQL reads them, by the importer's own code."""
    kinds = {body["name"]: (body.get("type") or "").lower() for body in record["bodies"]}
    batch = SpanshAdapter(source_id=1, source_run_id=uuid.UUID(int=1)).adapt_system(record)
    found = []
    for row in batch.rows["bodies"]:
        body = dict(zip(COPY_COLUMNS["bodies"], row, strict=True))
        found.append({"body_pk": body["body_pk"], "parent": body["direct_parent_body_pk"], "name": body["name"],
                      "is_main_star": body["is_main_star"], "is_landable": body["is_landable"],
                      "kind": kinds[body["name"]], "radius_km": body["radius_km"],
                      "axis_km": body["semi_major_axis_km"], "eccentricity": body["eccentricity"],
                      "ls": body["distance_from_arrival_ls"]})
    return found
