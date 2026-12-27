"""A member's own codex: what they have found, in which colour, in which of the
galaxy's 42 regions, and what other players have reported there. Life,
geology, stars, planets, Guardian and Thargoid things (``KINDS``).

A find is one of these, in the member's own lines and in nobody else's:

  * a sample of life (``ScanOrganic``, any of the three scans of it). It stays a
    find whatever became of the sample: a death takes what was on board;
  * a codex entry of any of the kinds (``CodexEntry``);
  * a scan of a star or a planet (``Scan``), where the catalogue says which entry
    it is for certain (its "scans"). The game writes the entry for the first of a
    kind in a region only, so a scan of the kind there means they have it. Where
    all their scans cannot be read in time, the codex entries stand alone and
    ``scans_read`` says so.

  * The species is the game's own name for it without its wrapping, small
    ("stratum_07"), as in my_samples.py. The colour is what comes after it in
    the name of the variant: the star it grew under ("k") or a metal of the
    ground ("tellurium"). Horizons' own kinds of life have a species for each
    colour, so they have none; neither has a line from before the game wrote one.
  * The region is the one that a codex entry of the system names. Else that of
    the system's box, which its number says (``region_of_box``), where the box is
    in one region; nearly all are. Else that of its place (regions.py), from the
    galaxy or from the member's own jumps. Where there is none of these it is not
    known, and the find is there all the same.
  * ``bodies`` is on, or of, how many different bodies.

**Reported** is of ``REPORTED_KINDS`` only: of stars and planets nothing is known
of others, which is not the same as nothing reported. It is two things in one:

  * ``codex_regions.json``: the regions in which Canonn's players had ever reported
    each species and colour (scripts/dev/codex_regions.py makes it anew);
  * what the listener has kept of the public feed since December 2026
    (``v3_observe.codex_sighting``), of life alone: each species, colour and region
    that some player's codex entry named. Samples in it do not say the region, and
    are not counted. The table only grows, and has no index for this. So it is read
    once from its start to its end in small pieces (``PIECE_PAGES``), as far as
    ``LOOK_SECONDS`` allow at a time, and after that only what has been added since.
    With it come the systems of the newest reports (``PLACES``), for
    codex_places.py.

It is nobody's own, so it is kept in the process and is one for all.

Every statement is ended after ``targets.STATEMENT_TIMEOUT_MS``.
"""
from __future__ import annotations

import asyncio
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
import json
from pathlib import Path
import re
import time
from typing import Any, Final, Literal
import uuid

import asyncpg

from edfinder_api.exobiology import codex_pictures, my_samples, regions, targets
from edfinder_api.exobiology.my_samples import species_code
from edfinder_api.journal.commanders import verified_commanders
from edfinder_api.journal.flight_log import SOL_ID64
from edfinder_api.journal.holes import position_of

# The colours that the page paints, by the game's words for them.
Hue = Literal["lime", "green", "emerald", "teal", "turquoise", "aquamarine", "cyan", "blue", "cobalt", "indigo", "amethyst",
              "mauve", "mulberry", "magenta", "rose", "red", "maroon", "peach", "orange", "gold", "ocher", "yellow", "sage",
              "white", "grey", "brown"]
KINDS: Final = ("life", "geology", "stars", "planets", "guardian", "thargoid")
# Far more planets with a species than one member has; past them it is refused.
LINES_MAX: Final = 100_000
# Kinds of star and planet in each system they scanned; past them the codex
# entries stand alone.
SCANNED_MAX: Final = 300_000
BIGGEST_ID: Final = (1 << 63) - 1

_REGION = re.compile(r"\$Codex_RegionName_(\d{1,2});")
# "stratum_07" and "k". Only life since Odyssey is named so.
_COLOURED = re.compile(r"([a-z]+_\d\d)_([^_]+)")


# -- the catalogue --------------------------------------------------------------------


def _catalogue(file: Mapping[str, Any]) -> dict[str, dict[str, Any]]:
    return {one["code"]: one for one in file["species"]}


_FILE: Final[dict[str, Any]] = json.loads(Path(__file__).with_name("codex_species.json").read_text(encoding="utf-8"))
# Each entry there is, by its code: what the game's codex can log.
SPECIES: Final[dict[str, dict[str, Any]]] = _catalogue(_FILE)
# A star gives every species of a genus the same colour. So this names one that
# is not listed with its species: {"Stratum": {"k": "Lime"}}.
COLOUR_BY_STAR: Final[dict[str, dict[str, str]]] = _FILE["colour_by_star"]
# The colours the page paints, and what each star or material is called.
HUES: Final = frozenset(colour["hue"] for one in SPECIES.values() for colour in one["colours"])
_BECAUSE: Final = {colour["code"]: colour["because"] for one in SPECIES.values() for colour in one["colours"]
                   if colour["because"]}


def told_apart(code: str) -> tuple[str, str | None]:
    """The species and the colour of a codex entry's code ("stratum_07_k"). What
    else a code ends in ("l_org_moll03_v3_def") is no colour."""
    if code in SPECIES:
        return code, None
    if found := _COLOURED.fullmatch(code):
        return found.group(1), found.group(2)
    parts = code.split("_")
    for end in range(len(parts) - 1, 0, -1):
        if (species := "_".join(parts[:end])) in SPECIES:
            colour = "_".join(parts[end:])
            return species, colour if any(one["code"] == colour for one in SPECIES[species]["colours"]) else None
    return code, None


# What the names of the game's own sub-categories say, for an entry that is not
# in the catalogue.
_SAYS_KIND: Final = (("organic", "life"), ("geology", "geology"), ("star", "stars"), ("gas_giant", "planets"),
                     ("terrestrial", "planets"), ("guardian", "guardian"), ("goid", "thargoid"))


def kind_of(code: str, sub_category: str | None) -> str | None:
    if code in SPECIES:
        return SPECIES[code]["kind"]
    said = (sub_category or "").casefold()
    return next((kind for word, kind in _SAYS_KIND if word in said), None)


# -- the regions ----------------------------------------------------------------------

# A system's number says which box of space it is in: from the corner, along z, y
# and x, the box within its sector and the sector.
_CORNER_X, _CORNER_Y, _CORNER_Z, _SECTOR_LY = -49_985, -40_985, -24_105, 1280


def region_number(name: str | None) -> int | None:
    """18 of "Inner Orion Spur"."""
    return regions.NAMES.index(name) if name else None


def box(id64: int) -> tuple[tuple[float, float, float], int]:
    """The middle of a system's box, and how long its sides are."""
    bits, rest = 7 - (id64 & 7), id64 >> 3
    edge = _SECTOR_LY >> bits
    z = rest & ((1 << (bits + 7)) - 1)
    # y has one bit less.
    y = (rest >> (bits + 7)) & ((1 << (bits + 6)) - 1)
    x = (rest >> (bits + 7 + bits + 6)) & ((1 << (bits + 7)) - 1)
    return (_CORNER_X + (x + 0.5) * edge, _CORNER_Y + (y + 0.5) * edge, _CORNER_Z + (z + 0.5) * edge), edge


def region_of_box(id64: int) -> int | None:
    """The region of a system's box, where all of the box is in one; None at a
    border, and outside them all."""
    middle, edge = box(id64)
    found = regions.within(middle, edge / 2)
    return region_number(next(iter(found))) if len(found) == 1 and regions.at(middle) else None


# -- the member's own -----------------------------------------------------------------

# One row for each species on each planet, sampled and seen apart, by
# journal_event_owner_type_idx.
FINDS_SQL = """
SELECT e.owner_commander_id AS commander_id,
       e.event_key->>'SystemAddress' AS system_id64, e.event_key->>'BodyID' AS body_id,
       e.event_payload->>'Species' AS species, e.event_payload->>'Variant' AS variant,
       e.event_payload->>'Name' AS name, e.event_payload->>'SubCategory' AS sub_category,
       e.event_payload->>'Region' AS region,
       max(coalesce(e.event_payload->>'Genus_Localised', e.event_payload->>'SubCategory_Localised')) AS genus_called,
       max(e.event_payload->>'System') AS system_called,
       max(e.event_payload->>'Species_Localised') AS species_called,
       max(coalesce(e.event_payload->>'Variant_Localised', e.event_payload->>'Name_Localised')) AS called,
       min(e.event_timestamp) AS first_at
  FROM v3_private.journal_event e
 WHERE e.owner_account_id = $1
   AND e.owner_commander_id = ANY($2::uuid[])
   AND e.event_type IN ('ScanOrganic', 'CodexEntry')
 GROUP BY 1, 2, 3, 4, 5, 6, 7, 8
 LIMIT $3
"""
# The kinds of star and planet they scanned in each system, by the same index.
# "V" is any star of the main sequence ("Vab", "VI"), and "I" any giant ("III").
# What a scan from a navigation beacon says is a scan too: the game gives the entry.
SCANNED_SQL = """
SELECT e.owner_commander_id AS commander_id, e.event_key->>'SystemAddress' AS system_id64,
       e.event_payload->>'StarType' AS star_type, e.event_payload->>'PlanetClass' AS planet_class,
       e.event_payload->>'TerraformState' IN ('Terraformable', 'Terraforming', 'Terraformed') AS terraformable,
       coalesce(e.event_payload->>'AtmosphereType', 'None') NOT IN ('None', '') AS air,
       left(e.event_payload->>'Luminosity', 1) AS luminosity,
       count(DISTINCT e.event_key->>'BodyID') AS bodies, min(e.event_timestamp) AS first_at,
       (array_agg(e.event_key->>'BodyID' ORDER BY e.event_timestamp))[1] AS body_id
  FROM v3_private.journal_event e
 WHERE e.owner_account_id = $1
   AND e.owner_commander_id = ANY($2::uuid[])
   AND e.event_type = 'Scan'
   AND (e.event_payload->>'StarType' = ANY($3::text[]) OR e.event_payload->>'PlanetClass' = ANY($4::text[]))
 GROUP BY 1, 2, 3, 4, 5, 6, 7
 LIMIT $5
"""
SYSTEMS_SQL = "SELECT id64, name, x_ly, y_ly, z_ly FROM {schema}.systems WHERE id64 = ANY($1::bigint[])"
# Where the member's own jumps say a system is, for one that is not in the
# galaxy: one look for each, by journal_event_system_idx.
STAR_POS_SQL = """
SELECT asked.id AS system_id64, been.star_pos, been.system_name
  FROM unnest($2::text[]) AS asked(id)
 CROSS JOIN LATERAL (
    SELECT e.event_payload->'StarPos' AS star_pos, e.event_payload->>'StarSystem' AS system_name
      FROM v3_private.journal_event e
     WHERE e.owner_account_id = $1
       AND e.event_type IN ('FSDJump', 'CarrierJump', 'Location')
       AND e.event_key->>'SystemAddress' = asked.id
       AND jsonb_typeof(e.event_payload->'StarPos') = 'array'
     LIMIT 1
 ) been
"""

Rows = Sequence[Mapping[str, Any]]


class TooManyFinds(RuntimeError):
    """More than one answer may read."""


@dataclass(frozen=True)
class System:
    name: str | None = None
    at: tuple[float, float, float] | None = None


@dataclass(frozen=True)
class Seen:
    """One entry on one body, by one of the member's commanders; of a scan, on
    ``bodies`` of the same system."""

    commander_id: uuid.UUID
    system_id64: str
    body_id: str | None
    kind: str
    species: str
    colour: str | None
    first_at: datetime
    bodies: int = 1
    by_scan: bool = False
    # What the game calls the genus, the species and the colour, where it says.
    genus_called: str | None = None
    species_called: str | None = None
    colour_called: str | None = None


@dataclass
class Find:
    """One entry in one colour in one region, by one commander."""

    # Where it was first: of the first line that has it.
    first: Seen
    region: int | None
    bodies: int = 0


def _colour_called(called: str | None) -> str | None:
    """"Lime" of "Stratum Tectonicas - Lime"."""
    return called.rpartition(" - ")[2].strip() or None if called and " - " in called else None


def _seen(row: Mapping[str, Any]) -> Seen | None:
    """What a row says was found; None for a codex entry of no kind that is told of."""
    if row["name"] is None:
        species, variant = species_code(row["species"]), species_code(row["variant"])
        colour = variant.removeprefix(f"{species}_") if variant != species and variant.startswith(f"{species}_") else None
        kind = kind_of(species, None) or "life"
        genus, called = row["genus_called"], row["species_called"]
    else:
        species, colour = told_apart(species_code(row["name"]))
        kind = kind_of(species, row["sub_category"])
        if kind is None:
            return None
        called = (row["called"] or "").rpartition(" - ")[0] or row["called"]
        genus = row["genus_called"] if kind != "life" else None
    if not species or not row["system_id64"]:
        return None
    # An entry of a star or a planet has the body the ship was at, and not the
    # one that it is about.
    body = None if kind in ("stars", "planets") else row["body_id"]
    return Seen(row["commander_id"], row["system_id64"], body, kind, species, colour, row["first_at"], 1, False,
                genus, called, _colour_called(row["called"]) if colour else None)


def _wanted() -> tuple[list[str], list[str]]:
    """The kinds of star and of planet that a scan tells an entry by."""
    scans = [says for one in SPECIES.values() for says in one.get("scans") or ()]
    return tuple(sorted({says[name] for says in scans if name in says})  # type: ignore[return-value]
                 for name in ("star_type", "planet_class"))


def scanned(rows: Rows) -> list[Seen]:
    """The entries that these scans are."""
    by_name: dict[tuple[str, str], list[tuple[str, Mapping[str, Any]]]] = {}
    for code, one in SPECIES.items():
        for says in one.get("scans") or ():
            name = "star_type" if "star_type" in says else "planet_class"
            by_name.setdefault((name, says[name]), []).append((code, says))
    return [Seen(row["commander_id"], row["system_id64"], row["body_id"], SPECIES[code]["kind"], code, None,
                 row["first_at"], row["bodies"], True)
            for row in rows if row["system_id64"] for name in ("star_type", "planet_class")
            for code, says in by_name.get((name, row[name]), ())
            if all(says[what] == bool(row[what]) for what in ("terraformable", "air") if what in says)
            and says.get("luminosity") in (None, row["luminosity"])]


def _said_regions(rows: Rows) -> dict[str, int]:
    """The region of each system, where a codex entry says it."""
    found = {}
    for row in rows:
        said = _REGION.fullmatch(row["region"] or "")
        if said and 0 < int(said.group(1)) < len(regions.NAMES):
            found[row["system_id64"]] = int(said.group(1))
    return found


def by_number(rows: Rows, ids: Iterable[str]) -> dict[str, int]:
    """The region of each of these systems, as far as a codex entry or the
    system's own number says it."""
    found = _said_regions(rows)
    for one in set(ids) - set(found):
        if one.isascii() and one.isdigit() and (region := region_of_box(int(one))):
            found[one] = region
    return found


def finds(rows: Rows, scans: Rows, known: Mapping[str, int], systems: Mapping[str, System]) -> list[Find]:
    """The member's finds, the newest first. ``known``: the regions of systems."""
    seen = [one for row in rows if (one := _seen(row))]
    # An old line without the colour, of a planet where another line has it.
    coloured = {(one.commander_id, one.system_id64, one.body_id, one.species) for one in seen if one.colour}
    found: dict[tuple, Find] = {}
    counted = set()
    by_scan = scanned(scans)
    of_scans = {(one.commander_id, one.system_id64, one.species) for one in by_scan}
    # The game writes the entry in the same second as the scan, which has the body.
    for one in sorted([*seen, *by_scan], key=lambda one: (one.first_at, not one.by_scan)):
        if one.colour is None and (one.commander_id, one.system_id64, one.body_id, one.species) in coloured:
            continue
        where = systems.get(one.system_id64, System())
        region = known.get(one.system_id64) or (region_number(regions.at(where.at)) if where.at else None)
        kept = found.setdefault((one.commander_id, one.species, one.colour, region), Find(one, region))
        # Sampled and in the codex is one body; and a scan has counted those of
        # its kind in the system already.
        body = (one.commander_id, one.system_id64, one.species, one.colour, one.body_id)
        if one.by_scan or body[:3] not in of_scans and body not in counted:
            counted.add(body)
            kept.bodies += one.bodies
    return sorted(found.values(), key=lambda one: one.first.first_at, reverse=True)


# -- what others have reported ----------------------------------------------------------

READY_SQL = "SELECT to_regclass('v3_observe.codex_sighting') IS NOT NULL"
PAGES_SQL = """
SELECT pg_relation_size('v3_observe.codex_sighting') / current_setting('block_size')::bigint
"""
# The rows between two places in the table itself ("(0,0)"): of each entry in each
# region the newest.
PIECE_SQL = """
SELECT species_code, region, system_id64, seen_at
  FROM (SELECT species_code, region, system_id64, extract(epoch FROM source_record_ts)::bigint AS seen_at,
               row_number() OVER (PARTITION BY species_code, region ORDER BY source_record_ts DESC) AS place
          FROM v3_observe.codex_sighting
         WHERE ctid >= $1::text::tid AND ctid < $2::text::tid
           AND region BETWEEN 1 AND 42) AS newest
 WHERE place <= $3
"""
# So many systems are kept of an entry in a region. An entry has 20 reports in a
# region only where it is common, and then any of them will do.
PLACES: Final = 20
PIECE_PAGES: Final = 2_000
LOOK_SECONDS: Final = 1.0
KEPT_SECONDS: Final = 600.0
# PostgreSQL may put a new row where an unfinished one left room. So the table is
# read from its start once more after a day.
AGAIN_SECONDS: Final = 86_400.0


def _from_canonn(file: Mapping[str, Any]) -> frozenset[tuple[str, str | None, int]]:
    """Each species, colour and region in the file. A colour's regions are one
    number, whose lowest bit is region 1."""
    return frozenset((species, colour or None, region) for species, colours in file["species"].items()
                     for colour, number in colours.items() for region in range(1, len(regions.NAMES))
                     if int(number, 16) >> region - 1 & 1)


_REGIONS_FILE: Final = json.loads(Path(__file__).with_name("codex_regions.json").read_text(encoding="utf-8"))
FROM_CANONN: Final = _from_canonn(_REGIONS_FILE)
REPORTED_KINDS: Final[tuple[str, ...]] = tuple(_REGIONS_FILE["kinds"])


class Reported:
    """What the listener's table has, as far as it has been read."""

    def __init__(self) -> None:
        # The systems of the newest reports of each, the newest first. Each is one
        # number, the time before the system: there may be some hundred thousand.
        self._found: dict[tuple[str, str | None, int], tuple[int, ...]] = {}
        self._next = 0
        self._begun_at = self._looked_at = float("-inf")
        self._one_at_a_time = asyncio.Lock()

    @property
    def read_through(self) -> bool:
        """Whether all the table has been read since the site was started."""
        return self._looked_at != float("-inf")

    def places(self, species: str, colour: str | None, region: int | None) -> list[tuple[int, int]]:
        """The systems it was reported in, there or anywhere, those of the newest
        reports first: the region of each, and its number."""
        kept = [(one, where) for where in ([region] if region else range(1, len(regions.NAMES)))
                for one in self._found.get((species, colour, where), ())]
        return [(where, one & BIGGEST_ID) for one, where in sorted(kept, reverse=True)]

    def _keep(self, rows: Rows) -> None:
        added: dict[tuple[str, str | None, int], list[int]] = {}
        for row in rows:
            added.setdefault((*told_apart(row["species_code"].casefold()), row["region"]), []).append(
                row["seen_at"] << 63 | row["system_id64"])
        for key, places in added.items():
            newest: dict[int, int] = {}
            for one in sorted((*places, *self._found.get(key, ())), reverse=True):
                newest.setdefault(one & BIGGEST_ID, one)
            self._found[key] = tuple(newest.values())[:PLACES]

    async def read(self, connection: asyncpg.Connection) -> frozenset[tuple[str, str | None, int]] | None:
        """Each species, colour and region that was reported. None where nothing
        could be read; what had been read before, where it took too long."""
        async with self._one_at_a_time:
            now = time.monotonic()
            if now - self._looked_at >= KEPT_SECONDS:
                try:
                    if not await connection.fetchval(READY_SQL):
                        return None
                    if await self._look(connection, now):
                        self._looked_at = now
                except (asyncpg.QueryCanceledError, asyncpg.LockNotAvailableError):
                    return frozenset(self._found) or None
            return frozenset(self._found)

    async def _look(self, connection: asyncpg.Connection, began: float) -> bool:
        """Reads on from where it stopped; whether it came to the end."""
        if began - self._begun_at >= AGAIN_SECONDS:
            self._begun_at, self._next = began, 0
        pages = await connection.fetchval(PAGES_SQL)
        while self._next < pages:
            if time.monotonic() - began > LOOK_SECONDS:
                return False
            end = self._next + PIECE_PAGES
            self._keep(await connection.fetch(PIECE_SQL, f"({self._next},0)", f"({end},0)", PLACES))
            # The last page may not be full yet.
            self._next = min(end, max(pages - 1, 0))
            if end >= pages:
                break
        return True


REPORTED: Final = Reported()


# -- the answer -----------------------------------------------------------------------


@dataclass(frozen=True)
class Codex:
    """Everything read for one member."""

    # Their commanders: the number here, the game's own (their FID), the name.
    commanders: Sequence[tuple[uuid.UUID, str, str]] = ()
    read_to: datetime | None = None
    # The region they were last seen in.
    here: int | None = None
    finds: Sequence[Find] = ()
    systems: Mapping[str, System] = field(default_factory=dict)
    # What the member's own journals call the planets, by system and body.
    bodies: Mapping[tuple[str, str | None], str] = field(default_factory=dict)
    # Whether all their scans could be read for stars and planets.
    scans_read: bool = True
    reported: frozenset[tuple[str, str | None, int]] = frozenset()
    # By the code of an entry, with its colour where the picture is of one.
    pictures: Mapping[str, codex_pictures.Picture] = field(default_factory=dict)


def _named(code: str) -> str:
    """A code to read, for what has no other name: "Tellurium", "K"."""
    return code.replace("_", " ").title()


def unlisted(genus: str, colour: str, called: str | None) -> dict[str, Any]:
    """A colour that the catalogue does not list with its species."""
    known = COLOUR_BY_STAR.get(genus, {}).get(colour)
    return {"code": colour, "name": called or known or _named(colour), "because": _BECAUSE.get(colour),
            "hue": next((hue for name in (known, called) if name and (hue := name.casefold()) in HUES), None)}


def catalogue(read: Codex) -> list[dict[str, Any]]:
    """Every entry there is with its colours, and those that were found or
    reported and are not in the catalogue, by the game's own name."""
    listed = {code: {**one, "colours": list(one["colours"])} for code, one in SPECIES.items()}

    def add(species: str, colour: str | None, by: Seen | None) -> None:
        one = listed.setdefault(species, {
            "code": species, "kind": by.kind if by else "life", "value_cr": None, "colours": [],
            "genus": (by and (by.genus_called or (by.species_called or "").split(" ")[0])) or _named(species),
            "name": (by and by.species_called) or _named(species)})
        if colour is not None and all(known["code"] != colour for known in one["colours"]):
            one["colours"].append(unlisted(one["genus"], colour, by and by.colour_called))
    for find in read.finds:
        add(find.first.species, find.first.colour, find.first)
    for species, colour in sorted({one[:2] for one in read.reported}, key=lambda one: (one[0], one[1] or "")):
        add(species, colour, None)
    return sorted(listed.values(), key=lambda one: (KINDS.index(one["kind"]), one["genus"], one["name"]))


def _numbers(ids: Iterable[str]) -> list[int]:
    return sorted({int(one) for one in ids if one.isascii() and one.isdigit() and int(one) <= BIGGEST_ID})


async def systems_known(connection: asyncpg.Connection, schema: str | None, account_id: uuid.UUID,
                   ids: Iterable[str]) -> dict[str, System]:
    """The names and places of these systems. One whose place is not known is kept
    in the galaxy as Sol's."""
    asked = _numbers(ids)
    rows = await connection.fetch(SYSTEMS_SQL.format(schema=schema), asked) if schema and asked else []
    found = {str(row["id64"]): System(row["name"], where if any(where) or row["id64"] == SOL_ID64 else None)
             for row in rows for where in [(row["x_ly"], row["y_ly"], row["z_ly"])]}
    if missing := [str(one) for one in asked if found.get(str(one), System()).at is None]:
        for row in await connection.fetch(STAR_POS_SQL, account_id, missing):
            known = found.get(row["system_id64"], System())
            found[row["system_id64"]] = System(known.name or row["system_name"], position_of(row["star_pos"]))
    return found


async def _own(connection: asyncpg.Connection, schema: str | None, account_id: uuid.UUID) -> Codex:
    async with connection.transaction(isolation="repeatable_read", readonly=True):
        await connection.execute("SELECT set_config('statement_timeout', $1, true)", str(targets.STATEMENT_TIMEOUT_MS))
        mine = [(row["commander_id"], row["journal_fid"], row["commander_name"])
                for row in await verified_commanders(connection, account_id)]
        numbers = [one[0] for one in mine]
        if not numbers:
            return Codex()
        rows = await connection.fetch(FINDS_SQL, account_id, numbers, LINES_MAX + 1)
        if len(rows) > LINES_MAX:
            raise TooManyFinds
        read_to = max((row["read_to"] for row in await connection.fetch(my_samples.READ_TO_SQL, account_id, numbers)),
                      default=None)
        scans = await _scans(connection, account_id, numbers)
        ids = {row["system_id64"] for row in (*rows, *(scans or ())) if row["system_id64"]}
        known = await asyncio.to_thread(by_number, rows, ids)
        # The place is asked only of those at a border, and then the names of the first.
        systems = await systems_known(connection, schema, account_id, ids - set(known))
        found = await asyncio.to_thread(finds, rows, scans or (), known, systems)
        systems |= await systems_known(connection, schema, account_id, {one.first.system_id64 for one in found} - set(systems))
        systems = {**{row["system_id64"]: System(row["system_called"]) for row in rows if row["system_called"]}, **systems}
        first = sorted({(one.first.system_id64, one.first.body_id) for one in found if one.first.body_id is not None})
        names = await connection.fetch(my_samples.NAMES_SQL, account_id, [one[0] for one in first], [one[1] for one in first])
    return Codex(mine, read_to, None, found, systems,
                 {(row["system_id64"], row["body_id"]): row["body_name"] for row in names if row["body_name"]},
                 scans is not None)


async def life_found(connection: asyncpg.Connection, schema: str | None, account_id: uuid.UUID,
                     ) -> tuple[dict[uuid.UUID, str], list[Find], dict[str, int]] | None:
    """The member's samples and codex entries as finds, for the marks on a list
    (codex_marks.py): their commanders' numbers in the journals, the finds, and
    the regions that their codex entries name. None for a member with none."""
    fids = {row["commander_id"]: row["journal_fid"] for row in await verified_commanders(connection, account_id)}
    if not fids:
        return None
    rows = await connection.fetch(FINDS_SQL, account_id, list(fids), LINES_MAX + 1)
    if len(rows) > LINES_MAX:
        raise TooManyFinds
    ids = {row["system_id64"] for row in rows if row["system_id64"]}
    known = by_number(rows, ids)
    return fids, finds(rows, (), known, await systems_known(connection, schema, account_id, ids - set(known))), _said_regions(rows)


async def _scans(connection: asyncpg.Connection, account_id: uuid.UUID, commanders: Sequence[uuid.UUID]) -> Rows | None:
    """None where there are too many or it took too long."""
    stars, planets = _wanted()
    if not stars and not planets:
        return ()
    try:
        async with connection.transaction():
            rows = await connection.fetch(SCANNED_SQL, account_id, commanders, stars, planets, SCANNED_MAX + 1)
    except asyncpg.QueryCanceledError:
        return None
    return rows if len(rows) <= SCANNED_MAX else None


async def _here(connection: asyncpg.Connection, schema: str | None, account_id: uuid.UUID) -> int | None:
    """None too where that took too long: the finds are what was asked for."""
    try:
        seen = await targets.last_seen(connection, schema, account_id) if schema else None
    except asyncpg.QueryCanceledError:
        return None
    if seen is None:
        return None
    where = (await targets.places(connection, schema or "", [seen.id64])).get(seen.id64)
    return region_number(regions.at(where)) if where and (any(where) or seen.id64 == SOL_ID64) else None


async def _reported(connection: asyncpg.Connection) -> frozenset[tuple[str, str | None, int]]:
    """All that others have reported, from wherever it is known. This is the one
    place that knows the sources: what Canonn's players had reported by a certain
    day, and what our own listener has heard since."""
    async with connection.transaction(readonly=True):
        await connection.execute("SELECT set_config('statement_timeout', $1, true)", str(targets.STATEMENT_TIMEOUT_MS))
        return FROM_CANONN | (await REPORTED.read(connection) or frozenset())


async def _pictures(connection: asyncpg.Connection) -> dict[str, codex_pictures.Picture]:
    """None where they cannot be read: the finds are what was asked for."""
    try:
        async with connection.transaction(readonly=True):
            await connection.execute("SELECT set_config('statement_timeout', $1, true)", str(targets.STATEMENT_TIMEOUT_MS))
            return await codex_pictures.listed(connection)
    except asyncpg.PostgresError:
        return {}


async def read(connection: asyncpg.Connection, schema: str | None, account_id: uuid.UUID) -> Codex:
    """The member's own rows and those of nobody else, and what is reported."""
    mine = await _own(connection, schema, account_id)
    return Codex(mine.commanders, mine.read_to, await _here(connection, schema, account_id), mine.finds, mine.systems,
                 mine.bodies, mine.scans_read, await _reported(connection), await _pictures(connection))
