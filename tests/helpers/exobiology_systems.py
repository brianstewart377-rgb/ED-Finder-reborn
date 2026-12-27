"""Real systems as the Exobiology search reads them, without a database.

The real Spansh records of tests/fixtures/exobiology go through the import's
own code (``SpanshAdapter``), so a planet has here exactly the columns, and
the wrongly scaled pressure, it has in the galaxy tables. ``found_near`` then
gives what ``exobiology.targets.read`` gives. tests/test_exobiology_database.py
holds the two together on PostgreSQL.
"""
from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence
from dataclasses import replace
from datetime import datetime, timezone
import json
import math
from pathlib import Path
from typing import Any
import uuid
import zipfile

from edfinder_api.exobiology import along, cells, in_system, regions, rules, targets
from v3_spansh.adapter import VOCABULARY, SpanshAdapter
from v3_spansh.contracts import COPY_COLUMNS

ROOT = Path(__file__).resolve().parents[2]
RECORDED = datetime(2026, 12, 22, 2, 0, tzinfo=timezone.utc)
ETA_CARINAE = 11304103
# Stock 14 Sector MS-T c3-0: Fumerola Extremus was logged there.
STOCK_14 = 94589916466
# Outorst KW-E d11-18: Stratum Cucumisis was logged there.
OUTORST = 628650674403


def records(name: str = "spansh-system-dumps") -> dict[int, dict[str, Any]]:
    """The systems of one of the three fixture files: "spansh-system-dumps",
    "spansh-species-sightings" or "spansh-cucumisis"."""
    with zipfile.ZipFile(ROOT / f"tests/fixtures/exobiology/{name}.zip") as dumps:
        found = [json.loads(dumps.read(name))["system"] for name in dumps.namelist()]
    return {record["id64"]: record for record in found}


def stations() -> dict[int, dict[str, Any]]:
    """The two nearest systems to Eta Carinae where samples or scans are
    bought (CUT, tests/fixtures/exobiology/README.md)."""
    found = json.loads((ROOT / "tests/fixtures/exobiology/spansh-stations.json").read_text(encoding="utf-8"))
    return {record["id64"]: record for record in found}


def known_by_name() -> dict[int, dict[str, Any]]:
    """Every system within 50 ly of a place far out (spansh-known-by-name.json), as Spansh's own file has
    one with nothing on record. Of those with stars and planets there is only the number of them here."""
    found = json.loads((ROOT / "tests/fixtures/exobiology/spansh-known-by-name.json").read_text(encoding="utf-8"))
    return {id64: {"id64": id64, "name": name, "coords": dict(zip("xyz", at, strict=True)), "date": "2024-02-16T21:57:43Z",
                   "bodies": [], "stations": [], **({"bodyCount": bodies} if bodies else {})}
            for id64, name, *at, bodies in found["systems"]}


def unmeasured(planet: rules.Planet, signals: Mapping[str, int]) -> rules.Planet:
    """The planet as if of a kind that Recepta was logged on and nobody has measured:
    rocky, under carbon dioxide with some sulphur dioxide in it."""
    return replace(planet, signals=signals, signals_at=RECORDED, genera=frozenset(), seen={}, body_class="Rocky body",
                   atmosphere="Thin Carbon dioxide", gravity_g=0.1, temperature_k=170.0, volcanism=None,
                   sulphur_dioxide_pct=1.1, stored_pressure=None)


def _names(domain: str, place: int) -> dict[int, str]:
    """The import's own word list: number to code (0 is the key) or name."""
    return {number: (token if place == 0 else name) for token, (number, name) in VOCABULARY[domain].items()}


def table_rows(record: dict[str, Any], table: str) -> list[dict[str, Any]]:
    """The rows the import writes for one system."""
    batch = SpanshAdapter(source_id=40, source_run_id=uuid.UUID(int=1), observed_at=RECORDED).adapt_system(record)
    return [dict(zip(COPY_COLUMNS[table], row, strict=True)) for row in batch.rows.get(table, ())]


def _in_a_window(row: dict[str, Any], windows: list[targets.Window], quiet: int) -> bool:
    """What PLANETS_SQL asks of a row."""
    volcanic = row["volcanism_type_id"] is not None and row["volcanism_type_id"] != quiet
    return row["surface_gravity_g"] is not None and row["surface_temperature_k"] is not None and any(
        (row["body_class"], row["atmosphere_classification_id"]) == (one.body_class, one.atmosphere_id)
        and one.min_gravity_g <= row["surface_gravity_g"] <= one.max_gravity_g
        and one.min_temperature_k <= row["surface_temperature_k"] <= one.max_temperature_k
        and (row["distance_from_arrival_ls"] or 0) >= one.min_distance_ls
        and one.volcanism in (0, 1 if volcanic else -1) for one in windows)


def found_near(species: Sequence[Mapping[str, Any]], start: int = ETA_CARINAE, radius_ly: float = 60,
               name: str = "spansh-system-dumps", only: Collection[tuple[int, int]] | None = None) -> targets.Found:
    """``only``: the planets asked for by their own numbers, a system's and the
    planet's in it (PLANETS_BY_NUMBER_SQL)."""
    everything = records(name)
    centre = [everything[start]["coords"][axis] for axis in "xyz"]
    near = sorted((math.dist(centre, [record["coords"][axis] for axis in "xyz"]), id64)
                  for id64, record in everything.items())
    systems = {id64: _system(everything[id64], distance) for distance, id64 in near if distance <= radius_ly}
    # A planet asked for by its own number is read wherever it is.
    possible = species if only is not None else cells.that_can_be_within(species, regions.within(centre, radius_ly))
    return _found_in(species, systems, possible, name, only, centre=tuple(centre), searched_ly=float(radius_ly))


def system_alone(id64: int, name: str = "spansh-system-dumps") -> targets.Found:
    """What ``exobiology.in_system.read`` gives of one system: every planet with thin air."""
    species, atmospheres = in_system.SPECIES, _names("atmosphere_classification", 1)
    record = records(name)[id64]
    system = _system(record, 0.0)
    return _found_in(species, {id64: system}, species, name, centre=system.at, searched_ly=0.0, thin=[
        number for number, said in atmospheres.items() if cells.thin_gas(said)])


def with_people(found: targets.Found) -> targets.Found:
    """The same where people live in the two systems with stations, as people.py
    reads it."""
    homes = [[record["coords"][axis] for axis in "xyz"] for record in stations().values()]
    return replace(found, people_ly={planet.system_id64: min(math.dist(found.systems[planet.system_id64].at, home)
                                                             for home in homes) for planet in found.planets})


def found_along(species: Sequence[Mapping[str, Any]], piece: along.Piece,
                name: str = "spansh-system-dumps") -> tuple[targets.Found, dict[int, float]]:
    """What ``exobiology.along.read`` gives for a piece of a way where no limit
    is reached, less what is the member's own; and how far along each system is."""
    near = []
    for id64, record in records(name).items():
        at = [record["coords"][axis] for axis in "xyz"]
        off, there = min(_nearest_point(at, leg) for leg in piece.legs)
        if off <= along.REACH_LY and piece.from_ly <= there <= piece.to_ly:
            near.append((there, id64, _system(record, off)))
    near.sort(key=lambda one: one[:2])
    possible = cells.that_can_be_within(species, along.regions_along(piece))
    found = _found_in(species, {id64: system for _, id64, system in near}, possible, name,
                      centre=piece.legs[0].start, searched_ly=piece.to_ly)
    return found, {id64: there for there, id64, _ in near}


def _nearest_point(at: Sequence[float], leg: along.Leg) -> tuple[float, float]:
    """How far a place is from a line, and how far along the way that is."""
    ly = min(max(math.sumprod([here - start for here, start in zip(at, leg.start, strict=True)], leg.ahead), 0), leg.ly)
    point = [start + ahead * ly for start, ahead in zip(leg.start, leg.ahead, strict=True)]
    return math.dist(at, point), leg.begins_ly + ly


def _system(record: dict[str, Any], distance: float) -> targets.System:
    return targets.System(record["id64"], record["name"], distance,
                          tuple(record["coords"][axis] for axis in "xyz"))


def _found_in(species: Sequence[Mapping[str, Any]], systems: dict[int, targets.System],
              possible: Sequence[Mapping[str, Any]], name: str, only: Collection[tuple[int, int]] | None = None,
              thin: Collection[int] | None = None, **where: Any) -> targets.Found:
    """What is read of these systems. ``thin``: every planet with one of these atmospheres
    (in_system.PLANETS_SQL)."""
    everything = records(name)
    atmospheres = _names("atmosphere_classification", 1)
    signal_names, genus_names = _names("signal_type", 1), _names("genus", 1)
    volcanism = _names("volcanism_type", 1)
    quiet = next(number for number, text in volcanism.items() if text == "No volcanism")
    windows = targets.windows(possible, atmospheres)
    kinds = {number: "_".join(token.split()) for number, token in _names("body_type", 0).items()}
    planets, signals, genera, neighbours, made_of = [], [], [], [], []
    for id64 in systems:
        record = everything[id64]
        bodies = sorted(table_rows(record, "bodies"), key=lambda row: row["body_pk"])
        planets += [row for row in bodies
                    if _in_a_window(row, windows, quiet)
                    and (only is None or (row["system_id64"], row["frontier_body_id"]) in only)
                    and (row["is_landable"] or row["source_updated_at"] < rules.LANDABLE_TOLD_RIGHT)
                    ] if thin is None else sorted(
                        (row for row in bodies if row["body_class"] in in_system.CLASSES
                         and row["atmosphere_classification_id"] in thin),
                        key=lambda row: (row["distance_from_arrival_ls"] is None, row["distance_from_arrival_ls"]))
        neighbours += [{**row, "kind": kinds.get(row["body_type_id"])} for row in bodies]
        signals += [{**row, "signal": signal_names[row["signal_type_id"]]}
                    for row in table_rows(record, "body_signal_current")]
        genera += [{**row, "genus": genus_names[row["genus_id"]]}
                   for row in table_rows(record, "body_genus_current")]
        made_of += [{"body_pk": row["body_pk"], "sulphur_dioxide": air.get("Sulphur dioxide"), "water": air.get("Water")}
                    for row in table_rows(record, "body_composition")
                    for air in [json.loads(row["atmosphere"] or "{}")]]
    wanted = {row["body_pk"] for row in planets}
    homes = {row["system_id64"] for row in planets}
    return targets.Found(
        **where, systems_looked_at=len(systems), systems=systems,
        planets=targets.planets_from(planets, systems, atmospheres, volcanism,
                                     [row for row in signals if row["body_pk"] in wanted],
                                     [row for row in genera if row["body_pk"] in wanted],
                                     [row for row in made_of
                                      if row["body_pk"] in targets.whose_air_counts(species, planets)]),
        neighbours=targets.neighbours_from([row for row in neighbours if row["system_id64"] in homes]))
