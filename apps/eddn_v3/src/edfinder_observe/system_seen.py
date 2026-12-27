"""Who runs members' systems, as of the last player who came by (migration 062).

With every jump into a system people live in, the game says who runs it, how
large each faction's influence is, what state it is in, and how many live
there; so does starting the game there, and a carrier's jump. The site has this
from Spansh's file once a night. This keeps the newest of it for the few
systems that some member has as their own or follows a faction in: one row for
each, written over.

**Which systems those are** the nightly work writes down for each member
(``v3_private.faction_watch``). Whose they are is not told here:
``systems_wanted()`` gives the numbers alone, and is all that this role may ask.
They are kept in memory, and never logged or counted by name. A jump into any
other system is let go at once: about a hundred thousand a day.

**A message is taken whole or not at all.** It names all the factions of a
system, so a picture is always of one moment. One odd value, or shares that do
not come to the whole, leaves it out.

The words are Spansh's, as the site's are: the game writes "CivilWar" for its
"Civil War". (190 systems that both had from the same second on 23 December 2026
were the same: the shares, who runs it, the population, and the states but for
the spelling.)

Written after each batch of sightings, in a transaction of its own; whatever
goes wrong here is counted and left. Who came by is never read.
"""
from __future__ import annotations

import json
import logging
import math
import re
import time
from collections import OrderedDict
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta

from .eddn_docked import JOURNAL_SCHEMA, Filtered, allowlisted_header, is_live_game_version, message_times
from .metrics import Metrics
from .sightings import SightingRejected, StationSighting, _bounded_text, _positive_id

log = logging.getLogger('edfinder_observe.systems')

EVENTS = frozenset({'FSDJump', 'Location', 'CarrierJump'})
# The list of systems is asked for again after so many seconds.
LIST_SECONDS = 600.0
# "Still so" is written for a system at most this often. No longer than the list
# takes: a member whose system is new on it would find that somebody came by and
# it is not said, and know that it was there already.
REFRESH = timedelta(seconds=LIST_SECONDS)
MAX_WAITING = 2_000
# The game has at most a handful.
MAX_FACTIONS = 30
MAX_STATES = 20
MAX_POPULATION = 10 ** 15
# The shares of a system's factions are parts of one, and come to it.
OFF_BY = 0.02

_TWO_WORDS = re.compile(r'(?<=[a-z])(?=[A-Z])')
_SPANSH_STATES = {'Terrorism': 'Terrorist Attack'}


@dataclass(frozen=True, slots=True)
class SystemPicture:
    system_id64: int
    at: datetime
    population: int
    controlling: str | None
    # The factions as the table keeps them, the same one always written the same way.
    factions: str

    @property
    def news(self) -> tuple:
        """What is written at once when it changes."""
        return self.population, self.controlling, self.factions


def is_arrival(frame: Mapping[str, object]) -> bool:
    message = frame.get('message')
    return frame.get('$schemaRef') == JOURNAL_SCHEMA and isinstance(message, dict) and message.get('event') in EVENTS


def _refuse() -> SightingRejected:
    return SightingRejected('invalid_factions')


def _word(value: object) -> str | None:
    """A government or an allegiance: "PrisonColony" is "Prison Colony"."""
    text = _bounded_text(value, 'invalid_factions')
    return _TWO_WORDS.sub(' ', text) if text else None


def _states(listed: object) -> list[str]:
    if listed is None:
        return []
    if not isinstance(listed, list) or len(listed) > MAX_STATES:
        raise _refuse()
    names = []
    for one in listed:
        name = _bounded_text(one.get('State') if isinstance(one, dict) else None, 'invalid_factions', required=True)
        names.append(_SPANSH_STATES.get(name, _TWO_WORDS.sub(' ', name)))
    return sorted(names)


def _share(one: object) -> float:
    share = one.get('Influence') if isinstance(one, dict) else None
    if isinstance(share, bool) or not isinstance(share, (int, float)) or not math.isfinite(share) or not 0 <= share <= 1:
        raise _refuse()
    return round(float(share), 6)


def _faction(one: dict[str, object]) -> dict[str, object]:
    return {
        'name': _bounded_text(one.get('Name'), 'invalid_factions', required=True),
        'allegiance': _word(one.get('Allegiance')), 'government': _word(one.get('Government')),
        'influence': _share(one),
        'active': _states(one.get('ActiveStates')), 'coming': _states(one.get('PendingStates')),
        'ending': _states(one.get('RecoveringStates'))}


def normalise_arrival(frame: Mapping[str, object], *, received_at: datetime, max_event_age: timedelta,
                      max_clock_skew: timedelta) -> SystemPicture:
    """One decoded message, or raise Filtered/SightingRejected."""
    message = frame['message']
    if not isinstance(message, dict):
        raise SightingRejected('invalid_message')
    header = allowlisted_header(frame.get('header'))
    if not is_live_game_version(header.get('gameversion')):
        raise Filtered('legacy')
    if not message.get('Factions'):
        raise Filtered('nobody_there')
    at, _ = message_times(header, message, received_at=received_at, max_event_age=max_event_age,
                          max_clock_skew=max_clock_skew)
    listed, population, ruler = message['Factions'], message.get('Population'), message.get('SystemFaction')
    if not isinstance(listed, list) or len(listed) > MAX_FACTIONS:
        raise _refuse()
    if isinstance(population, bool) or not isinstance(population, int) or not 0 <= population <= MAX_POPULATION:
        raise _refuse()
    if ruler is not None and not isinstance(ruler, dict):
        raise _refuse()
    if abs(sum(map(_share, listed)) - 1) > OFF_BY:
        raise _refuse()
    factions = sorted((_faction(one) for one in listed), key=lambda one: str(one['name']))
    if len({one['name'] for one in factions}) != len(factions):
        raise _refuse()
    controlling = _bounded_text(ruler.get('Name'), 'invalid_factions') if ruler else None
    return SystemPicture(_positive_id(message.get('SystemAddress'), 'invalid_system_id64'), at, population,
                         controlling, json.dumps(factions, ensure_ascii=False, sort_keys=True, separators=(',', ':')))


def worth_writing(known: SystemPicture | None, said: SystemPicture) -> bool:
    if known is None:
        return True
    return said.at > known.at and (said.news != known.news or said.at - known.at >= REFRESH)


_READY_SQL = "SELECT to_regclass('v3_observe.system_seen') IS NOT NULL"
_WANTED_SQL = 'SELECT system_id64 FROM v3_observe.systems_wanted() AS wanted(system_id64)'
_KNOWN_SQL = """
    SELECT system_id64, seen_at, population, controlling_faction, factions
    FROM v3_observe.system_seen WHERE system_id64 = ANY(%s::bigint[])
"""
_WRITE_SQL = """
    INSERT INTO v3_observe.system_seen AS held (system_id64, seen_at, population, controlling_faction, factions)
    VALUES (%s, %s, %s, %s, %s::jsonb)
    ON CONFLICT (system_id64) DO UPDATE
       SET seen_at = EXCLUDED.seen_at, population = EXCLUDED.population,
           controlling_faction = EXCLUDED.controlling_faction, factions = EXCLUDED.factions
     WHERE held.seen_at < EXCLUDED.seen_at
"""


class SystemSeen:
    def __init__(self, metrics: Metrics, *, max_event_age: timedelta = timedelta(days=1),
                 max_clock_skew: timedelta = timedelta(minutes=5), clock: Callable[[], float] = time.monotonic):
        self._metrics = metrics
        self._window = {'max_event_age': max_event_age, 'max_clock_skew': max_clock_skew}
        self._clock = clock
        # The systems to keep. None until the table is there: no jump is read before.
        self._wanted: frozenset[int] | None = None
        self._list_at = 0.0
        self._waiting: OrderedDict[int, SystemPicture] = OrderedDict()

    def offer(self, frame: Mapping[str, object], received_at: datetime) -> None:
        """Take one decoded message, if it is an arrival in a system that is wanted. Never raises."""
        try:
            if not is_arrival(frame):
                return
            if self._wanted is None:
                self._metrics.arrival('not_yet')
                return
            if frame['message'].get('SystemAddress') not in self._wanted:
                self._metrics.arrival('elsewhere')
                return
            said = normalise_arrival(frame, received_at=received_at, **self._window)
        except Filtered as exc:
            self._metrics.arrival(exc.reason)
            return
        except Exception as exc:  # never let one message stop the loop
            log.debug('arrival rejected: %s', type(exc).__name__)
            self._metrics.arrival('rejected')
            return
        self._metrics.arrival('read')
        held = self._waiting.get(said.system_id64)
        if held is not None and held.at >= said.at:
            return
        self._waiting.pop(said.system_id64, None)
        self._waiting[said.system_id64] = said
        while len(self._waiting) > MAX_WAITING:
            self._waiting.popitem(last=False)

    def record(self, conn, batch: Sequence[StationSighting]) -> None:
        """Never raises: the sightings of this batch are saved already."""
        try:
            rows = self._write(conn, list(self._waiting.values()))
        except Exception as exc:
            log.warning("saving who runs members' systems failed (%s)", type(exc).__name__)
            # As in market_seen: a row the database refused is not tried for ever.
            refused = str(getattr(exc, 'sqlstate', None) or '')[:2] in ('22', '23')
            self._metrics.arrivals_failed(dropped=refused)
            if refused:
                self._waiting.clear()
            return
        self._metrics.arrivals_saved(rows)
        self._waiting.clear()

    def _write(self, conn, waiting: Sequence[SystemPicture]) -> int | None:
        """How many rows were written; None while the table is not there."""
        with conn.transaction():
            if self._wanted is None or self._clock() - self._list_at >= LIST_SECONDS:
                if not conn.execute(_READY_SQL).fetchone()[0]:
                    self._wanted = None
                    return None
                self._wanted = frozenset(row[0] for row in conn.execute(_WANTED_SQL).fetchall())
                self._list_at = self._clock()
            # One may have gone from the list while it waited.
            waiting = [one for one in waiting if one.system_id64 in self._wanted]
            if not waiting:
                return 0
            known = {row[0]: SystemPicture(row[0], row[1], row[2], row[3], _as_kept(row[4])) for row in conn.execute(
                _KNOWN_SQL, ([one.system_id64 for one in waiting],)).fetchall()}
            rows = [one for one in waiting if worth_writing(known.get(one.system_id64), one)]
            if rows:
                with conn.cursor() as cur:
                    cur.executemany(_WRITE_SQL, [
                        (one.system_id64, one.at, one.population, one.controlling, one.factions) for one in rows])
            return len(rows)


def _as_kept(factions: object) -> str:
    listed = json.loads(factions) if isinstance(factions, str) else factions
    return json.dumps(listed, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
