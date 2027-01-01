"""What of a list of planets would be new in the member's own codex (codex.py):
a species they have not found in the region the system is in, or a colour of it.

It is a mark and nothing more: no order goes by it, and no figure. It is told
for the account, all its commanders together, and for each where there are more.

  * **A new species** is one that no line of theirs has in that region.
  * **A new colour** is told where they have the species there and the colour can
    be told before anybody has been. A star gives it: the brightest that the
    planet goes round (rules.deciding_star). On 52,569 planets with logged life
    that was the colour for 96 %, for all under F, G and K stars and 4 % under a Y
    dwarf (Spansh, 25 December 2026). So where a Y dwarf is the brightest, nothing
    is said of the colour. Or a metal gives it: one that is in the planet's own
    ground, by its record (41,044 of 41,053). Half the planets have two that the
    species could take. So the mark is there only where every colour it could
    have is new, and it is named only where there is one.
  * Where the member has the species there by an old line without its colour,
    nothing is said of the colour.
  * Of a kind of life that could be one of several species, a planet has one. It
    is new where each of them would be.

The member's finds are read once for an answer (``codex.life_found``). Where that
takes longer than ``STATEMENT_TIMEOUT_MS`` the list comes without marks.
"""
from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, field
import json
from typing import Any, Final, Literal
import uuid

import asyncpg

from edfinder_api import failures
from edfinder_api.config import log
from edfinder_api.exobiology import codex, regions, rules, targets

STATEMENT_TIMEOUT_MS: Final = 2_000

SPECIES, COLOUR = "species", "colour"
What = Literal["species", "colour"]

METALS: Final = frozenset((
    "antimony", "polonium", "ruthenium", "technetium", "tellurium", "yttrium", "cadmium", "mercury", "molybdenum",
    "niobium", "tin", "tungsten"))
# How the codex calls a star that the galaxy's words call otherwise.
_STARS: Final = {"HERBIG": "ae", "AEBE": "ae", "WHITE": "d", "WOLF": "w"}
# The star says little about the colour under these.
_NOT_TOLD: Final = "y"

# What is in the ground of these planets, by the table's own key.
METALS_SQL = """
SELECT made_of.body_pk, made_of.materials
  FROM {schema}.body_composition made_of
 WHERE made_of.body_pk = ANY($1::bigint[])
   AND made_of.materials_complete
"""


@dataclass(frozen=True)
class New:
    """What is new, for one commander by their number in the journals, or for all
    of the member's together (None)."""

    commander: str | None
    what: What
    # The one colour it could have, as the catalogue has it. None where that is
    # not known; and of a new species it is told as well.
    colour: Mapping[str, Any] | None = None


@dataclass(frozen=True)
class Marks:
    """What is needed to say it of any planet of one list."""

    # The member's commanders, by their number in the journals.
    commanders: Sequence[str] = ()
    # The colours they have of a species in a region, for each commander. None is
    # among them where a line did not say the colour.
    found: Mapping[tuple[str, int], Mapping[str, Collection[str | None]]] = field(default_factory=dict)
    # The region of a system, where a codex entry of theirs named it.
    said: Mapping[int, int] = field(default_factory=dict)
    # The metals in the ground of a planet that can give a colour.
    metals: Mapping[int, Collection[str]] = field(default_factory=dict)

    def _region(self, system: targets.System) -> int | None:
        return self.said.get(system.id64) or codex.region_number(regions.at(system.at))

    def _colours(self, species: str, planet: rules.Planet, bodies: Mapping[int, rules.Neighbour]) -> list[Mapping[str, Any]]:
        """The colours that the species could have there; none where that is not known."""
        entry = codex.SPECIES.get(species, {})
        listed = {one["code"]: one for one in entry.get("colours", ())}
        if listed.keys() & METALS:
            return [listed[one] for one in sorted(self.metals.get(planet.body_pk, ())) if one in listed]
        star = rules.deciding_star(planet.body_pk, bodies, ())
        codes = {star_code(one) for one in (star.star_class or "").split(" or ") if one}
        if not listed or not codes or _NOT_TOLD in codes:
            return []
        found = [listed.get(code) or codex.unlisted(entry["genus"], code, None) for code in sorted(codes)]
        # A star that no species of the genus is known under says nothing.
        return found if all(one["hue"] for one in found) else []

    def of(self, species: Sequence[Mapping[str, Any]], system: targets.System, planet: rules.Planet,
           bodies: Mapping[int, rules.Neighbour]) -> list[New]:
        """What is new where one of these species is on the planet, whichever it is."""
        region = self._region(system)
        if region is None or not self.commanders or not species:
            return []
        codes = [one["species_code"].casefold() for one in species]
        colours = self._colours(codes[0], planet, bodies) if len(codes) == 1 else []
        single = colours[0] if len(colours) == 1 else None
        found = []
        for whose in (None, *(self.commanders if len(self.commanders) > 1 else ())):
            have = [self._have((code, region), whose) for code in codes]
            if not any(have):
                found.append(New(whose, "species", single))
            elif colours and None not in have[0] and not have[0] & {one["code"] for one in colours}:
                found.append(New(whose, "colour", single))
        return found

    def _have(self, what: tuple[str, int], whose: str | None) -> frozenset[str | None]:
        theirs = self.found.get(what, {})
        return frozenset(theirs.get(whose, ())) if whose else frozenset(one for each in theirs.values() for one in each)


def star_code(letter: str) -> str:
    """"k" of "K", "d" of "DA", "w" of "WC", "ae" of "HERBIG", as a colour's code has it."""
    if known := _STARS.get(letter):
        return known
    return letter[0].casefold() if letter[0] in "DW" else letter.casefold()


def _metals(rows: Sequence[Mapping[str, Any]]) -> dict[int, frozenset[str]]:
    found = {}
    for row in rows:
        said = json.loads(row["materials"]) if isinstance(row["materials"], str) else row["materials"]
        found[row["body_pk"]] = frozenset(name.casefold() for name in said) & METALS
    return found


def _by_metal(species: Sequence[Mapping[str, Any]]) -> bool:
    return any({colour["code"] for colour in codex.SPECIES.get(one["species_code"].casefold(), {}).get("colours", ())}
               & METALS for one in species)


async def read(connection: asyncpg.Connection, schema: str, account_id: uuid.UUID,
               species: Sequence[Mapping[str, Any]], found: targets.Found | None) -> Marks:
    """The member's own finds and nobody else's, and the metals of the planets that
    were found. No marks where it took too long: the list is what was asked for."""
    planets = [one.body_pk for one in found.planets] if found else []
    if not planets:
        return Marks()
    try:
        async with connection.transaction(readonly=True):
            await connection.execute("SELECT set_config('statement_timeout', $1, true)", str(STATEMENT_TIMEOUT_MS))
            mine = await codex.life_found(connection, schema, account_id)
            if mine is None:
                return Marks()
            rows = await connection.fetch(METALS_SQL.format(schema=schema), planets) if _by_metal(species) else ()
    except (asyncpg.QueryCanceledError, codex.TooManyFinds) as error:
        log.warning("exobiology: a list goes without its codex marks: %s", failures.where(error))
        return Marks()
    return marks_from(*mine, _metals(rows))


def marks_from(commanders: Mapping[uuid.UUID, str], finds: Sequence[codex.Find], said: Mapping[str, int],
               metals: Mapping[int, Collection[str]]) -> Marks:
    have: dict[tuple[str, int], dict[str, set[str | None]]] = {}
    for one in finds:
        if one.region is not None:
            have.setdefault((one.first.species, one.region), {}).setdefault(
                commanders[one.first.commander_id], set()).add(one.first.colour)
    return Marks(list(commanders.values()), have, {int(system): region for system, region in said.items()
                                                   if system.isascii() and system.isdigit()}, metals)
