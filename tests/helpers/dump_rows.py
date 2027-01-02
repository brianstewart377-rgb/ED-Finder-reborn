"""Whole real systems for the planner with no database: Spansh's own records in tests/fixtures, as the rows
``find_inputs.planner_inputs`` reads from the galaxy tables."""
from __future__ import annotations

from collections.abc import Iterator
from datetime import datetime
import itertools
import json
from pathlib import Path
from zipfile import ZipFile

from edfinder_api.find_inputs import SystemRows
from shared_contracts.landable import as_of_today

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures"


def records() -> Iterator[dict]:
    """The thirty systems with every body, ring and signal on record."""
    for folder in ("ratings_v4_sources", "claim_opens"):
        with ZipFile(FIXTURES / folder / "spansh-system-dumps.zip") as archive:
            for name in sorted(archive.namelist()):
                found = json.loads(archive.read(name))
                yield found.get("system", found)


def rows_of(record: dict) -> SystemRows:
    """One record as the planner's rows. The empty points that pairs circle are in no
    record as bodies of their own: only what a body goes round names them."""
    keys = {body["bodyId"]: body["id64"] for body in record["bodies"]}
    empty: dict[int, int | None] = {}
    for body in record["bodies"]:
        way = [next(iter(step.values())) for step in body.get("parents") or []]
        for number, above in itertools.pairwise([*way, None]):
            if number not in keys:
                empty[number] = above
    keys |= {number: -1 - number for number in empty}
    rows = SystemRows()
    for body in record["bodies"]:
        kind, key = body["type"].lower(), body["id64"]
        way = body.get("parents") or []
        rows.bodies.append(as_of_today({
            "system_id64": record["id64"], "body_pk": key, "name": body["name"],
            "direct_parent_body_pk": keys[next(iter(way[0].values()))] if way else None,
            "body_type": kind, "is_main_star": body.get("mainStar"), "is_landable": body.get("isLandable"),
            "radius_km": body.get("radius"), "surface_gravity_g": body.get("gravity"),
            "surface_temperature_k": body.get("surfaceTemperature"),
            "surface_pressure_atm": body.get("surfacePressure"),
            "atmosphere": body.get("atmosphereType") or ("No atmosphere" if kind == "planet" else None),
            "terraforming_state": body.get("terraformingState"), "volcanism": body.get("volcanismType"),
            "is_tidally_locked": body.get("rotationalPeriodTidallyLocked"), "body_class": body.get("subType") or kind,
            "spectral_class": body.get("spectralClass"), "signals_complete": bool(body.get("signals")),
            "lifecycle_state": "ACTIVE", "distance_from_arrival_ls": body.get("distanceToArrival"),
            "source_updated_at": datetime.fromisoformat(body["updateTime"]),
        }))
        for field, word in (("rings", "RING"), ("belts", "BELT")):
            rows.rings += [{"body_pk": key, "kind": word, "reserve": body.get("reserveLevel"), "lifecycle_state": "ACTIVE"}
                           for _ in body.get(field) or []]
        signals = (body.get("signals") or {}).get("signals") or {}
        if signals:
            rows.signals[key] = {"body_pk": key,
                                 "geological_signals": signals.get("$SAA_SignalType_Geological;", 0),
                                 "biological_signals": signals.get("$SAA_SignalType_Biological;", 0)}
    for number, above in empty.items():
        rows.bodies.append({
            **dict.fromkeys(rows.bodies[0]), "system_id64": record["id64"], "body_pk": keys[number], "name": "",
            "direct_parent_body_pk": None if above is None else keys[above], "body_type": "barycentre",
            "body_class": "barycentre", "lifecycle_state": "ACTIVE", "is_landable": False})
    rows.bodies.sort(key=lambda body: body["body_pk"])
    return rows
