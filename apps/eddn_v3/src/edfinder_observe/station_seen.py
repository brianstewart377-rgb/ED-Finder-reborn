"""When each station was last docked at, and where it stands (migration 055).

``sightings`` keeps a row for each change of a station and nothing for "still
so". This keeps one row for each station and moves it on: when somebody last
docked there, the planet it stands on, who runs it, and the game's word for one
that is damaged or being built.

**The planet** is the game's own word, from players coming near the station
(``eddn_approach``). What a docking says of it only stands until then. The same
settlement is approached thousands of times: once its planet is in the table,
nothing is asked or written for it again.

A station nobody has docked at since the table is there gets its row from the
approach, with the day of its last docking in ``station_sighting``, or, where
none is known, of the approach. An approach never moves that day on: it does not
say that the station is as it was.

The sightings come first. This is written after each batch of them, in a
transaction of its own, and whatever goes wrong here is counted and left: it
cannot fail the batch, and the next docking or approach makes it good.
"""
from __future__ import annotations

import logging
from collections import OrderedDict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import datetime, timedelta

from .eddn_approach import Approach, is_approach, normalise_approach
from .eddn_docked import Filtered
from .metrics import Metrics
from .sightings import SightingRejected, StationSighting

log = logging.getLogger('edfinder_observe.seen')

# "Still so" is written for a station at most this often.
REFRESH = timedelta(hours=6)
# Approaches kept until the next batch is saved, and stations whose planet is
# known to be in the table. The oldest go first; it is only asked again.
MAX_WAITING = 5_000
MAX_SETTLED = 100_000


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


def moved_on(known: Seen | None, said: Seen) -> Seen | None:
    """The station's row after this docking, or None when it is not worth a write.

    The planet comes from the sending app, which now and then still has the one
    flown past before. So it fills an empty place and changes nothing."""
    if known is None:
        return said
    if said.at <= known.at:
        return None
    moved = said.system_id64 != known.system_id64
    planet = said.planet if moved or known.planet is None else known.planet
    row = Seen(said.market_id, said.system_id64, said.at, planet, said.faction or known.faction, said.station_state)
    return row if row.news != known.news or row.at - known.at >= REFRESH else None


def placed(known: Seen | None, said: Approach, docked_at: datetime | None) -> Seen | None:
    """The station's row after this approach, or None when it says nothing new.
    ``docked_at`` is the last docking known of a station that has no row."""
    if known is None:
        return Seen(said.market_id, said.system_id64, docked_at or said.at, said.planet)
    if (known.system_id64, known.planet) == (said.system_id64, said.planet):
        return None
    if known.system_id64 == said.system_id64:
        return replace(known, planet=said.planet)
    return Seen(said.market_id, said.system_id64, said.at, said.planet) if said.at > known.at else None


_READY_SQL = "SELECT to_regclass('v3_observe.station_seen') IS NOT NULL"
_KNOWN_SQL = """
    SELECT market_id, system_id64, last_seen_at, planet, faction, station_state
    FROM v3_observe.station_seen WHERE market_id = ANY(%s::bigint[])
"""
# The last docking known of a station: one row by station_sighting_current_idx.
_DOCKED_SQL = """
    SELECT asked.market_id, (
        SELECT one.source_record_ts FROM v3_observe.station_sighting AS one
        WHERE one.source = 'eddn' AND one.market_id = asked.market_id
        ORDER BY one.source_record_ts DESC, one.sighting_id DESC LIMIT 1)
    FROM unnest(%s::bigint[]) AS asked(market_id)
"""
_WRITE_SQL = """
    INSERT INTO v3_observe.station_seen AS held
        (market_id, system_id64, last_seen_at, planet, faction, station_state)
    VALUES (%s, %s, %s, %s, %s, %s)
    ON CONFLICT (market_id) DO UPDATE
       SET system_id64 = EXCLUDED.system_id64, last_seen_at = EXCLUDED.last_seen_at, planet = EXCLUDED.planet,
           faction = EXCLUDED.faction, station_state = EXCLUDED.station_state
     WHERE held.last_seen_at <= EXCLUDED.last_seen_at
"""


class StationSeen:
    def __init__(self, metrics: Metrics, *, max_event_age: timedelta = timedelta(days=1),
                 max_clock_skew: timedelta = timedelta(minutes=5)):
        self._metrics = metrics
        self._window = {'max_event_age': max_event_age, 'max_clock_skew': max_clock_skew}
        self._waiting: OrderedDict[int, Approach] = OrderedDict()
        self._settled: OrderedDict[int, tuple[int, str]] = OrderedDict()

    def offer(self, frame: Mapping[str, object], received_at: datetime) -> None:
        """Take one decoded message, if it is an approach. Never raises."""
        try:
            if not is_approach(frame):
                return
            said = normalise_approach(frame, received_at=received_at, **self._window)
        except Filtered as exc:
            self._metrics.approach(exc.reason)
            return
        except SightingRejected:
            self._metrics.approach('rejected')
            return
        except Exception as exc:  # never let one message stop the loop
            log.debug('approach rejected: %s', type(exc).__name__)
            self._metrics.approach('rejected')
            return
        if self._settled.get(said.market_id) == (said.system_id64, said.planet):
            self._settled.move_to_end(said.market_id)
            self._metrics.approach('known')
            return
        self._metrics.approach('looked_up')
        self._waiting.pop(said.market_id, None)
        self._waiting[said.market_id] = said
        while len(self._waiting) > MAX_WAITING:
            self._waiting.popitem(last=False)

    def record(self, conn, batch: Sequence[StationSighting]) -> None:
        """Never raises: the sightings of this batch are saved already."""
        try:
            rows = self._write(conn, batch, list(self._waiting.values()))
        except Exception as exc:
            # The approaches wait for the next batch; the dockings do not.
            log.warning('saving when stations were last seen failed (%s)', type(exc).__name__)
            self._metrics.seen_failed(dropped=bool(batch))
            return
        self._metrics.seen_saved(rows)
        if rows is not None:
            for said in self._waiting.values():
                self._settled.pop(said.market_id, None)
                self._settled[said.market_id] = (said.system_id64, said.planet)
            while len(self._settled) > MAX_SETTLED:
                self._settled.popitem(last=False)
        self._waiting.clear()

    def _write(self, conn, batch: Sequence[StationSighting], approaches: Sequence[Approach]) -> int | None:
        """How many rows were written; None while the table is not there."""
        with conn.transaction():
            if not conn.execute(_READY_SQL).fetchone()[0]:
                return None
            markets = sorted({s.market_id for s in batch} | {a.market_id for a in approaches})
            known = {row[0]: Seen(*row) for row in conn.execute(_KNOWN_SQL, (markets,)).fetchall()}
            new = [a.market_id for a in approaches if a.market_id not in known]
            docked = dict(conn.execute(_DOCKED_SQL, (new,)).fetchall()) if new else {}
            rows = worth_writing(known, batch, approaches, docked)
            if rows:
                with conn.cursor() as cur:
                    cur.executemany(_WRITE_SQL, [
                        (r.market_id, r.system_id64, r.at, r.planet, r.faction, r.station_state) for r in rows])
            return len(rows)


def worth_writing(known: Mapping[int, Seen], batch: Sequence[StationSighting], approaches: Sequence[Approach] = (),
                  docked: Mapping[int, datetime | None] | None = None) -> list[Seen]:
    """One row at most for each station, after all that was said of it here."""
    held = dict(known)
    for one in sorted(batch, key=lambda s: s.source_record_ts):
        row = moved_on(held.get(one.market_id), Seen(
            one.market_id, one.system_id64, one.source_record_ts, one.planet, one.faction, one.station_state))
        if row is not None:
            held[one.market_id] = row
    # After the dockings: the game's own word for the planet has the last say.
    for said in approaches:
        row = placed(held.get(said.market_id), said, (docked or {}).get(said.market_id))
        if row is not None:
            held[said.market_id] = row
    return [row for market, row in sorted(held.items()) if row is not known.get(market)]
