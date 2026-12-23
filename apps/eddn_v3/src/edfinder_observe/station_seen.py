"""When each station was last docked at, and where it stands (migration 055).

``sightings`` keeps a row for each change of a station and nothing for "still
so". This keeps one row for each station and moves it on: when somebody last
docked there, the planet it stands on, who runs it, and the game's word for one
that is damaged or being built.

The sightings come first. This is written after each batch of them, in a
transaction of its own, and whatever goes wrong here is counted and left: it
cannot fail the batch, and the next docking makes it good.
"""
from __future__ import annotations

import logging
from collections import OrderedDict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta

from .metrics import Metrics
from .sightings import StationSighting

log = logging.getLogger('edfinder_observe.seen')

# "Still so" is written for a station at most this often.
REFRESH = timedelta(hours=6)
# Stations whose planet the last docking put elsewhere than the ones before.
MAX_DOUBTS = 10_000


@dataclass(frozen=True, slots=True)
class Seen:
    market_id: int
    system_id64: int
    at: datetime
    planet: str | None = None
    faction: str | None = None
    station_state: str | None = None

    @property
    def news(self) -> tuple:
        """What is written at once when it changes."""
        return self.system_id64, self.planet, self.faction, self.station_state


def moved_on(known: Seen | None, said: Seen, *, said_twice: bool) -> Seen | None:
    """The station's row after this docking, or None when it is not worth a write.

    The planet comes from the sending app, which now and then still has the one
    flown past before: about one station in sixty was given two. So the first
    one said stands until another is said twice running."""
    if known is None:
        return said
    if said.at <= known.at:
        return None
    moved = said.system_id64 != known.system_id64
    planet = said.planet if said.planet and (moved or known.planet is None or said_twice) else (
        None if moved else known.planet)
    row = Seen(said.market_id, said.system_id64, said.at, planet, said.faction or known.faction, said.station_state)
    return row if row.news != known.news or row.at - known.at >= REFRESH else None


_READY_SQL = "SELECT to_regclass('v3_observe.station_seen') IS NOT NULL"
_KNOWN_SQL = """
    SELECT market_id, system_id64, last_seen_at, planet, faction, station_state
    FROM v3_observe.station_seen WHERE market_id = ANY(%s::bigint[])
"""
_WRITE_SQL = """
    INSERT INTO v3_observe.station_seen AS held
        (market_id, system_id64, last_seen_at, planet, faction, station_state)
    VALUES (%s, %s, %s, %s, %s, %s)
    ON CONFLICT (market_id) DO UPDATE
       SET system_id64 = EXCLUDED.system_id64, last_seen_at = EXCLUDED.last_seen_at, planet = EXCLUDED.planet,
           faction = EXCLUDED.faction, station_state = EXCLUDED.station_state
     WHERE held.last_seen_at < EXCLUDED.last_seen_at
"""


class StationSeen:
    def __init__(self, metrics: Metrics):
        self._metrics = metrics
        self._doubts: OrderedDict[int, str] = OrderedDict()

    def record(self, conn, batch: Sequence[StationSighting]) -> None:
        """Never raises: the sightings of this batch are saved already."""
        try:
            rows = self._write(conn, batch)
        except Exception as exc:
            log.warning('saving when stations were last seen failed (%s)', type(exc).__name__)
            self._metrics.seen_failed()
        else:
            self._metrics.seen_saved(rows)

    def _write(self, conn, batch: Sequence[StationSighting]) -> int | None:
        """How many rows were written; None while the table is not there."""
        with conn.transaction():
            if not conn.execute(_READY_SQL).fetchone()[0]:
                return None
            markets = sorted({s.market_id for s in batch})
            known = {row[0]: Seen(*row) for row in conn.execute(_KNOWN_SQL, (markets,)).fetchall()}
            rows = self.worth_writing(known, batch)
            if rows:
                with conn.cursor() as cur:
                    cur.executemany(_WRITE_SQL, [
                        (r.market_id, r.system_id64, r.at, r.planet, r.faction, r.station_state) for r in rows])
            return len(rows)

    def worth_writing(self, known: dict[int, Seen], batch: Sequence[StationSighting]) -> list[Seen]:
        """One row at most for each station, after all of its dockings here."""
        held = dict(known)
        for one in sorted(batch, key=lambda s: s.source_record_ts):
            said = Seen(one.market_id, one.system_id64, one.source_record_ts, one.planet, one.faction, one.station_state)
            before = held.get(one.market_id)
            row = moved_on(before, said, said_twice=self._doubts.get(one.market_id) == said.planet)
            self._doubt(before, said)
            if row is not None:
                held[one.market_id] = row
        return [row for market, row in sorted(held.items()) if row is not known.get(market)]

    def _doubt(self, before: Seen | None, said: Seen) -> None:
        if said.planet is None:
            return
        self._doubts.pop(said.market_id, None)
        if before is not None and before.planet is not None and before.planet != said.planet:
            self._doubts[said.market_id] = said.planet
            while len(self._doubts) > MAX_DOUBTS:
                self._doubts.popitem(last=False)
