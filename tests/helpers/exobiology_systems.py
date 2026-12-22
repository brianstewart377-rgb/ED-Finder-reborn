"""Real systems as the Exobiology search reads them, without a database.

The real Spansh records of tests/fixtures/exobiology go through the import's
own code (``SpanshAdapter``), so a planet has here exactly the columns, and
the wrongly scaled pressure, it has in the galaxy tables. ``found_near`` then
gives what ``exobiology.targets.read`` gives. tests/test_exobiology_database.py
holds the two together on PostgreSQL.
"""
from __future__ import annotations

from datetime import datetime, timezone
import json
import math
from pathlib import Path
from typing import Any
import uuid
import zipfile

from edfinder_api.exobiology import rules, targets
from v3_spansh.adapter import VOCABULARY, SpanshAdapter
from v3_spansh.contracts import COPY_COLUMNS

ROOT = Path(__file__).resolve().parents[2]
RECORDED = datetime(2026, 12, 22, 2, 0, tzinfo=timezone.utc)
ETA_CARINAE = 11304103


def records() -> dict[int, dict[str, Any]]:
    with zipfile.ZipFile(ROOT / "tests/fixtures/exobiology/spansh-system-dumps.zip") as dumps:
        found = [json.loads(dumps.read(name))["system"] for name in dumps.namelist()]
    return {record["id64"]: record for record in found}


def _names(domain: str, place: int) -> dict[int, str]:
    """The import's own word list: number to code (0 is the key) or name."""
    return {number: (token if place == 0 else name) for token, (number, name) in VOCABULARY[domain].items()}


def table_rows(record: dict[str, Any], table: str) -> list[dict[str, Any]]:
    """The rows the import writes for one system."""
    batch = SpanshAdapter(source_id=40, source_run_id=uuid.UUID(int=1), observed_at=RECORDED).adapt_system(record)
    return [dict(zip(COPY_COLUMNS[table], row, strict=True)) for row in batch.rows.get(table, ())]


def found_near(species: dict[str, Any], start: int = ETA_CARINAE, radius_ly: float = 60,
               only: set[int] | None = None) -> targets.Found:
    everything = records()
    centre = [everything[start]["coords"][axis] for axis in "xyz"]
    near = sorted((math.dist(centre, [record["coords"][axis] for axis in "xyz"]), id64)
                  for id64, record in everything.items() if only is None or id64 in only)
    systems = {id64: targets.System(id64, everything[id64]["name"], distance)
               for distance, id64 in near if distance <= radius_ly}
    atmospheres = _names("atmosphere_classification", 1)
    signal_names, genus_names = _names("signal_type", 1), _names("genus", 1)
    kinds = {number: "_".join(token.split()) for number, token in _names("body_type", 0).items()}
    planets, signals, genera, neighbours = [], [], [], []
    for id64 in systems:
        record = everything[id64]
        bodies = sorted(table_rows(record, "bodies"), key=lambda row: row["body_pk"])
        planets += [row for row in bodies
                    if row["body_class"] in species["body_classes"]
                    and rules.is_thin(atmospheres.get(row["atmosphere_classification_id"]))
                    and row["surface_temperature_k"] is not None
                    and row["surface_temperature_k"] >= species["min_temperature_k"]
                    and (row["is_landable"] or row["source_updated_at"] < rules.ODYSSEY)]
        neighbours += [{**row, "kind": kinds.get(row["body_type_id"])} for row in bodies]
        signals += [{**row, "signal": signal_names[row["signal_type_id"]]}
                    for row in table_rows(record, "body_signal_current")]
        genera += [{**row, "genus": genus_names[row["genus_id"]]}
                   for row in table_rows(record, "body_genus_current")]
    wanted = {row["body_pk"] for row in planets}
    homes = {row["system_id64"] for row in planets}
    return targets.Found(
        systems_looked_at=len(systems), searched_ly=float(radius_ly), systems=systems,
        planets=targets.planets_from(planets, atmospheres,
                                     [row for row in signals if row["body_pk"] in wanted],
                                     [row for row in genera if row["body_pk"] in wanted]),
        neighbours=targets.neighbours_from([row for row in neighbours if row["system_id64"] in homes]))
