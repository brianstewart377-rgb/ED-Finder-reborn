"""A small system in the shape of Spansh's galaxy file, and its rows as the nightly importer's adapter
(v3_spansh.adapter.SpanshAdapter) writes them, for the tests of that adapter."""
from __future__ import annotations

from datetime import datetime, timezone
from uuid import UUID

from v3_spansh.contracts import COPY_COLUMNS

OBSERVED_AT = datetime(2026, 9, 20, tzinfo=timezone.utc)
SOURCE = {"source_id": 40, "source_run_id": UUID(int=40), "observed_at": OBSERVED_AT}


def star(identifier: int, **extra) -> dict:
    return {
        "id64": identifier,
        "bodyId": identifier,
        "name": f"Test {identifier}",
        "type": "Star",
        "subType": "G (White-Yellow) Star",
        **extra,
    }


def system(*bodies: dict) -> dict:
    return {
        "id64": 100,
        "name": "Test",
        "date": "2026-09-20T00:00:00Z",
        "coords": {"x": 1, "y": 2, "z": 3},
        "bodies": list(bodies),
    }


def body_rows(batch) -> list[dict]:
    return [dict(zip(COPY_COLUMNS["bodies"], row, strict=True)) for row in batch.rows["bodies"]]
