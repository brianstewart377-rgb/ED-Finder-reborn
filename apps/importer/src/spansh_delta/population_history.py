"""How many people lived in members' own systems, kept each night.

``v3_state.system_state`` holds only the newest figure, which the nightly state
refresh writes over. Straight after the factions' history (``faction_history``),
which has just brought each member's list of systems up to date
(``v3_private.faction_watch``), this keeps the figure of each system on them in
``v3_state.population_reading`` (migration 065):

  1. One row for a system whose figure is another one than in its last row, or
     that has none yet, with the time a player's game read it. A system nobody
     has visited since, or where as many live as before, writes nothing.
  2. All of a system that is on nobody's list any more goes. Whoever has it
     again starts anew, as their list does.

Who is shown what, and from when, is in ``edfinder_api.factions``. A few rows a
night, in small batches; run again, it finds nothing to do. What it prints is
numbers only, never a system or a member.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import psycopg

from edfinder_api import factions

from . import faction_history

DROP_ROWS = 5_000
NOT_KEPT = "not kept in this database (migration 065 has not been applied)"

NEW_FIGURES = f"""
    INSERT INTO {factions.PEOPLE} (system_id64, read_at, population)
    SELECT newest.system_id64, newest.read_at, newest.population
      FROM (SELECT state.system_id64, state.population, {factions.READ_AT} AS read_at
              FROM v3_state.system_state AS state
             WHERE state.system_id64 = ANY(%(systems)s::bigint[]) AND state.population > 0) AS newest
      LEFT JOIN LATERAL (
           SELECT kept.read_at, kept.population FROM {factions.PEOPLE} AS kept
            WHERE kept.system_id64 = newest.system_id64
            ORDER BY kept.read_at DESC LIMIT 1) AS last ON true
     WHERE newest.read_at IS NOT NULL
       AND (last.read_at IS NULL OR newest.read_at > last.read_at AND newest.population <> last.population)
    ON CONFLICT DO NOTHING
    """
# The table is small, and this is the one time in a day that it is read as a whole.
NOBODYS = f"""
    DELETE FROM {factions.PEOPLE}
     WHERE ctid = ANY(ARRAY(SELECT kept.ctid FROM {factions.PEOPLE} AS kept
                             WHERE NOT EXISTS (SELECT 1 FROM {factions.WATCH} AS watch
                                                WHERE watch.system_id64 = kept.system_id64)
                             LIMIT %(rows)s))
    """


@dataclass
class PopulationReport:
    """What one run did."""

    skipped: str | None = None
    systems: int = 0
    written: int = 0
    dropped: int = 0

    def lines(self) -> list[str]:
        if self.skipped is not None:
            return ["Population history: " + self.skipped]
        return [f"Population history: {self.written:,} of {self.systems:,} systems had a new figure; "
                f"{self.dropped:,} old ones dropped."]


def keep(connection: psycopg.Connection[Any]) -> PopulationReport:
    """One night's work. ``connection`` must be autocommit."""
    if not connection.autocommit:
        raise ValueError("the connection must be in autocommit mode")
    there = connection.execute(faction_history.THERE, (factions.PEOPLE, factions.WATCH)).fetchone()
    if not (there and there[0]):
        return PopulationReport(skipped=NOT_KEPT)
    watched = [row[0] for row in connection.execute(faction_history.WATCHED).fetchall()]
    report = PopulationReport(systems=len(watched))
    for start in range(0, len(watched), faction_history.BATCH_SYSTEMS):
        batch = watched[start:start + faction_history.BATCH_SYSTEMS]
        report.written += connection.execute(NEW_FIGURES, {"systems": batch}).rowcount
    while gone := connection.execute(NOBODYS, {"rows": DROP_ROWS}).rowcount:
        report.dropped += gone
    return report
