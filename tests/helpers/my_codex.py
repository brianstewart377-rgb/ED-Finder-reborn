"""A member's journals for the tests of "My codex", from real lines.

The names, species and variants are the game's own: two real codex entries of
life, one of a lava spout and one of a gas giant (tests/fixtures/eddn_bodies),
real samples, and the species of a real sale of 60. Few real lines follow on
from each other, so most are CHANGED to another planet and time
(tests/helpers/my_journal.py), and the two commanders are made up.

``read_from`` reads the lines as ``codex.read`` does, without a database: the
choosing that codex.py leaves to PostgreSQL a second time.
tests/test_codex_database.py holds the two together.
"""
from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Any
import uuid

from edfinder_api.exobiology import codex
from tests.helpers import my_flights as f, my_journal as j
from tests.helpers.eddn_bodies import LINES as BODY_LINES, written_at

FRUTEXA, LAVA, GAS_GIANT, MOLLUSC = (
    next(one for one in BODY_LINES if one["event"] == "CodexEntry" and one["EntryID"] == entry)
    for entry in (2440503, 1400306, 1200601, 2301801))
FRUTEXA_SAMPLE, RADICOIDA, BARK_MOUNDS, BRAIN_TREE = (
    next(one for one in BODY_LINES if one["event"] == "ScanOrganic" and one["Species_Localised"] == name)
    for name in ("Frutexa Fera", "Radicoida Unica", "Bark Mounds", "Ostrinum Brain Tree"))

# Real systems in other regions, by the site's own answers in the fixtures.
LP_634_1 = ("6131166483162", "LP 634-1", (-23.34375, -9.78125, 28.1875))
EOL_PROU = ("2825979220275", "Eol Prou BA-Q d5-82", (-9577.9375, -1013.34375, 19895.625))
# What the galaxy has of the systems in the story; it does not have all of them.
GALAXY = {**{str(id64): codex.System(one["name"], tuple(one["coords"][axis] for axis in "xyz"))
             for id64, one in f.SYSTEMS.items()},
          **{number: codex.System(name, where) for number, name, where in (LP_634_1, EOL_PROU)}}


def seen(line: dict[str, Any], at: str, **fields: Any) -> dict[str, Any]:
    """The real codex entry at another time."""
    return j.changed(line, at, **fields)


def there(system: tuple, body: int, name: str) -> tuple[str, int, str, str]:
    return system[0], body, system[1], name


STORY: dict[uuid.UUID, list[dict[str, Any]]] = {
    j.FIRST: [
        MOLLUSC, FRUTEXA_SAMPLE, FRUTEXA, LAVA, GAS_GIANT, BRAIN_TREE, BARK_MOUNDS, RADICOIDA,
        *(j.sampled("Stratum Tectonicas", j.YU_P_D4, f"2026-12-18T{clock}:00Z", stage, logged=False)
          for clock, stage in (("19:45", "Log"), ("19:55", "Sample"), ("20:05", "Analyse"))),
        j.scanned(j.YU_P_D4, "2026-12-18T19:02:00Z"),
        j.sampled("Frutexa Acus", j.WU_F_A2, "2026-12-19T19:30:00Z"),
        j.sampled("Concha Labiata", j.WU_F_A3, "2026-12-21T19:30:00Z", "Log"),
        j.scanned(there(LP_634_1, 1, "A"), "2026-12-22T09:55:00Z", j.STAR),
        j.scanned(there(LP_634_1, 3, "3"), "2026-12-22T10:00:00Z"),
        j.sampled("Bacterium Aurasus", there(LP_634_1, 3, "3"), "2026-12-22T10:20:00Z"),
        j.scanned(there(EOL_PROU, 41, "BCDE 6 a"), "2026-11-02T18:00:00Z"),
        j.sampled("Stratum Tectonicas", there(EOL_PROU, 41, "BCDE 6 a"), "2026-11-02T18:20:00Z"),
        j.sampled("Osseus Spiralis", there(EOL_PROU, 41, "BCDE 6 a"), "2026-11-02T18:50:00Z"),
    ],
    j.SECOND: [
        j.scanned(j.YR_U_3, "2026-11-30T12:00:00Z"),
        j.sampled("Osseus Spiralis", j.YR_U_3, "2026-11-30T12:30:00Z"),
        j.sampled("Stratum Tectonicas", j.YR_U_3, "2026-11-30T12:50:00Z", "Log"),
        j.sampled("Tussock Cultro", j.YR_U_3, "2026-11-30T13:10:00Z", "Log"),
    ],
}

# MADE UP: who reported what where. The names are those of the real sale.
_SOLD = sorted({codex.species_code(one["Variant"]) for one in j.BIG_SALE["BioData"]})
REPORTED = frozenset((*codex.told_apart(code), region) for at, code in enumerate(_SOLD)
                     for region in ((18, 5) if at % 2 else (18,)))


def find_rows(story: Mapping[uuid.UUID, Iterable[dict[str, Any]]]) -> list[dict[str, Any]]:
    """The lines as ``codex.FINDS_SQL`` gives them."""
    found: dict[tuple, dict[str, Any]] = {}
    for commander, lines in story.items():
        for line in lines:
            if line["event"] not in ("ScanOrganic", "CodexEntry"):
                continue
            row = j.row(line, commander)
            says = row["payload"].get
            one = {"commander_id": commander, "system_id64": row["system_id64"], "body_id": row["body_id"],
                   "species": says("Species"), "variant": says("Variant"), "name": says("Name"),
                   "sub_category": says("SubCategory"), "region": says("Region")}
            kept = found.setdefault(tuple(one.values()), {
                **one, "genus_called": says("Genus_Localised") or says("SubCategory_Localised"),
                "system_called": says("System"), "species_called": says("Species_Localised"),
                "called": says("Variant_Localised") or says("Name_Localised"), "first_at": row["event_timestamp"]})
            kept["first_at"] = min(kept["first_at"], row["event_timestamp"])
    return list(found.values())


def scanned_rows(story: Mapping[uuid.UUID, Iterable[dict[str, Any]]]) -> list[dict[str, Any]]:
    """The lines as ``codex.SCANNED_SQL`` gives them."""
    stars, planets = codex._wanted()
    found: dict[tuple, dict[str, Any]] = {}
    bodies: dict[tuple, set[str]] = {}
    for commander, lines in story.items():
        for line in sorted((one for one in lines if one["event"] == "Scan"), key=written_at):
            row = j.row(line, commander)
            says = row["payload"].get
            if says("StarType") not in stars and says("PlanetClass") not in planets:
                continue
            state = says("TerraformState")
            one = {"commander_id": commander, "system_id64": row["system_id64"], "star_type": says("StarType"),
                   "planet_class": says("PlanetClass"),
                   "terraformable": None if state is None else state in ("Terraformable", "Terraforming", "Terraformed"),
                   "air": (says("AtmosphereType") or "None") != "None", "luminosity": (says("Luminosity") or "")[:1] or None}
            key = tuple(one.values())
            found.setdefault(key, {**one, "first_at": row["event_timestamp"], "body_id": row["body_id"]})
            bodies.setdefault(key, set()).add(row["body_id"])
    return [{**one, "bodies": len(bodies[key])} for key, one in found.items()]


def read_from(story: Mapping[uuid.UUID, list[dict[str, Any]]], here: int | None = None,
              reported: frozenset | None = REPORTED) -> codex.Codex:
    """What ``codex.read`` gives for these journals."""
    rows, scans = find_rows(story), scanned_rows(story)
    known = codex.by_number(rows, {row["system_id64"] for row in (*rows, *scans)})
    found = codex.finds(rows, scans, known, GALAXY)
    lines = [line for lines in story.values() for line in lines]
    names = {(str(line["SystemAddress"]), str(line["BodyID"])): line["BodyName"] for line in lines if line["event"] == "Scan"}
    return codex.Codex(
        [(one, j.FIDS[one], j.NAMES[one]) for one in story], max(map(written_at, lines), default=None), here, found,
        {**{row["system_id64"]: codex.System(row["system_called"]) for row in rows if row["system_called"]},
         **{one.first.system_id64: GALAXY[one.first.system_id64] for one in found if one.first.system_id64 in GALAXY}},
        names, True, reported)
