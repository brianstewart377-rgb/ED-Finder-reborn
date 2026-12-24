"""What the member's own journals say of a planet: how it stood when they came,
and what they did there themself.

What everybody's scans say of a planet (the galaxy's records and sightings.py)
says nothing of who it was, and the member's own scans are among them. So a
planet where they took one species would be "walked on" for the one they left,
and one that only they have counted life on would be one that "someone has been
close" to. By their own lines the two can be told apart:

  * their first ``Scan`` says whether anybody had walked there, and whether
    anybody had mapped it, before them. One made after they had been down, or
    had mapped it, says nothing: that may have been them (as journal/firsts.py);
  * a walk that is first seen when they had been down is taken as theirs, unless
    somebody sampled a species there that they never touched;
  * so is a count of life from the day of their own or later, a map where nobody
    had made one before theirs, and a report of a body from the day of their own
    scan of it or later.

A walk by somebody else after theirs is not known then. All of their commanders
are one here, as in what they have sampled. Read for the systems of one list
only, by ``journal_event_system_idx``, and of nobody else.
"""
from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final
import uuid

import asyncpg

from edfinder_api.exobiology.my_samples import species_code
from edfinder_api.exobiology.rules import Neighbour

_EVENTS: Final = ("Scan", "FSSBodySignals", "SAASignalsFound", "SAAScanComplete", "ScanOrganic", "Touchdown",
                  "Disembark")


def _first_word(field: str) -> str:
    """Of a planet's scans, the first that says true or false of ``field``."""
    says = f"e.event_type = 'Scan' AND e.event_payload->>'{field}' IN ('true', 'false')"
    return f"""(array_agg(e.event_payload->>'{field}' = 'true' ORDER BY e.event_timestamp)
            FILTER (WHERE {says}))[1] AS {{name}},
       min(e.event_timestamp) FILTER (WHERE {says}) AS {{name}}_at"""


OWN_SQL = f"""
SELECT e.event_key->>'SystemAddress' AS system_id64, e.event_key->>'BodyID' AS body_id,
       {_first_word("WasFootfalled").format(name="was_walked")},
       {_first_word("WasMapped").format(name="was_mapped")},
       min(e.event_timestamp) AS first_at,
       min(e.event_timestamp) FILTER (WHERE e.event_type IN ('ScanOrganic', 'Touchdown')
                                         OR e.event_type = 'Disembark' AND e.event_payload->>'OnPlanet' = 'true'
                                      ) AS been_down_at,
       min(e.event_timestamp) FILTER (WHERE e.event_type IN ('SAAScanComplete', 'SAASignalsFound')) AS mapped_at,
       min(e.event_timestamp) FILTER (WHERE e.event_type IN ('FSSBodySignals', 'SAASignalsFound')) AS counted_at,
       array_agg(DISTINCT e.event_key->>'Species') FILTER (WHERE e.event_type = 'ScanOrganic') AS species,
       bool_or(e.event_type = 'Scan' AND e.event_payload->>'Landable' = 'true') AS landable
  FROM v3_private.journal_event e
 WHERE e.owner_account_id = $1
   AND e.event_type = ANY($2::text[])
   AND e.event_key->>'SystemAddress' = ANY($3::text[])
   AND e.event_key->>'BodyID' IS NOT NULL
 GROUP BY 1, 2
"""


@dataclass(frozen=True)
class Own:
    """The member's own visits to one planet."""

    # Whether somebody had walked there, or mapped it, when they first scanned
    # it, and when that was. None where no line says so of a time before theirs.
    was_walked: bool | None = None
    was_walked_at: datetime | None = None
    was_mapped: bool | None = None
    # When their journals first have it.
    first_at: datetime | None = None
    # When they first landed, stepped out or took a sample; mapped it; counted
    # its life.
    been_down_at: datetime | None = None
    mapped_at: datetime | None = None
    counted_at: datetime | None = None
    # What they sampled there, whole or not ("stratum_07").
    species: frozenset[str] = frozenset()
    # Their own scan said that it can be landed on, or they were down there.
    can_be_landed_on: bool = False

    def sampled(self, species: str) -> bool:
        """``species`` as the feed has it, colour and all ("Stratum_07_K")."""
        name = species.casefold()
        return any(name == one or name.startswith(f"{one}_") for one in self.species)

    def may_have_walked(self, first_seen: datetime | None, sampled_there: Collection[str]) -> bool:
        """Whether a planet that is "walked on" may be so because of them."""
        return (self.been_down_at is not None and first_seen is not None and first_seen >= self.been_down_at
                and all(map(self.sampled, sampled_there)))

    @property
    def mapped_first(self) -> bool:
        return self.mapped_at is not None and self.was_mapped is False


NOTHING: Final = Own()


def _before(said: bool | None, at: datetime | None, theirs: datetime | None) -> bool | None:
    """What the scan at ``at`` says of the time before them."""
    return None if said and theirs is not None and at is not None and theirs < at else said


def own_from(rows: Sequence[Mapping[str, Any]]) -> dict[tuple[int, int], Own]:
    """The planets, by the game's own numbers."""
    found = {}
    for row in rows:
        system, body = row["system_id64"], row["body_id"]
        if not (system.isascii() and system.isdigit() and body.isascii() and body.isdigit()):
            continue
        walked = _before(row["was_walked"], row["was_walked_at"], row["been_down_at"])
        found[int(system), int(body)] = Own(
            walked, None if walked is None else row["was_walked_at"],
            _before(row["was_mapped"], row["was_mapped_at"], row["mapped_at"]), row["first_at"],
            row["been_down_at"], row["mapped_at"], row["counted_at"],
            frozenset(code for one in row["species"] or () if (code := species_code(one))),
            bool(row["landable"]) or row["been_down_at"] is not None)
    return found


def reported_by_them(system: int, bodies: Mapping[int, Neighbour],
                     own: Mapping[tuple[int, int], Own]) -> frozenset[int]:
    """Of the bodies of a system, those whose last report may be the member's:
    that says nothing of somebody else's visit."""
    return frozenset(
        pk for pk, one in bodies.items() if one.updated_at is not None and one.frontier_body_id is not None
        and (theirs := own.get((system, one.frontier_body_id))) is not None
        and theirs.first_at is not None and one.updated_at >= theirs.first_at)


async def read(connection: asyncpg.Connection, account_id: uuid.UUID,
               systems: Sequence[int]) -> dict[tuple[int, int], Own]:
    """The member's own visits to the planets of these systems."""
    return own_from(await connection.fetch(OWN_SQL, account_id, list(_EVENTS), [str(one) for one in systems]))
