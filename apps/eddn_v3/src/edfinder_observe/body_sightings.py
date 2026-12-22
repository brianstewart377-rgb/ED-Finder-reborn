"""What the feed says about planets: the records, when one is news, the writer.

Three kinds of record, one table each (migration 042):

* ``BodyFlags``     -- one scan: walked on, mapped, discovered;
* ``BodySignals``   -- how many life signals, and which genera;
* ``SpeciesSeen``   -- a species in the codex, or sampled on foot.

A flag that is ``None`` is not known. It is never read as "no".

Nothing here accepts, stores or logs who sent a message: no record has a
field for it.
"""
from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import datetime, timedelta

from .sightings import MAX_BATCH_ROWS, OBSERVER_ROLE

# "Still not walked on" is written again for a planet at most this often.
FREE_REFRESH = timedelta(days=7)

TABLES = ('body_flag_sighting', 'body_signal_sighting', 'codex_sighting', 'body_flags_current')


class TablesMissing(Exception):
    """Migration 042 has not been applied yet."""


@dataclass(frozen=True, slots=True)
class BodyFlags:
    system_id64: int
    body_id: int
    body_name: str | None
    walked: bool | None
    mapped: bool | None
    discovered: bool | None
    scan_type: str | None
    source_record_ts: datetime
    observed_at: datetime
    software_name: str | None = None
    software_version: str | None = None


@dataclass(frozen=True, slots=True)
class BodySignals:
    system_id64: int
    body_id: int
    body_name: str | None
    origin: str
    biological_count: int
    genera: tuple[str, ...] | None
    source_record_ts: datetime
    observed_at: datetime
    software_name: str | None = None
    software_version: str | None = None


@dataclass(frozen=True, slots=True)
class SpeciesSeen:
    system_id64: int
    body_id: int | None
    body_name: str | None
    origin: str
    species_code: str
    entry_id: int | None
    region: int | None
    latitude: float | None
    longitude: float | None
    source_record_ts: datetime
    observed_at: datetime
    software_name: str | None = None
    software_version: str | None = None


BodySighting = BodyFlags | BodySignals | SpeciesSeen


@dataclass(frozen=True, slots=True)
class KnownFlags:
    """What is stored about one planet: its row of ``body_flags_current``."""

    walked: bool | None = None
    first_seen_walked_at: datetime | None = None
    last_seen_free_at: datetime | None = None
    mapped: bool | None = None
    discovered: bool | None = None

    def with_report(self, report: BodyFlags) -> KnownFlags:
        """These flags once ``report`` is stored too, as the view would say."""
        first, free = self.first_seen_walked_at, self.last_seen_free_at
        if report.walked is True:
            first = min(first or report.source_record_ts, report.source_record_ts)
        elif report.walked is False:
            free = max(free or report.source_record_ts, report.source_record_ts)
        return KnownFlags(
            walked=_either(self.walked, report.walked),
            first_seen_walked_at=first,
            last_seen_free_at=free,
            mapped=_either(self.mapped, report.mapped),
            discovered=_either(self.discovered, report.discovered),
        )


def _either(one: bool | None, other: bool | None) -> bool | None:
    if one is None or other is None:
        return one if other is None else other
    return one or other


def contradicts_walked(known: KnownFlags | None, report: BodyFlags) -> bool:
    """A "not walked" for a planet already known to be walked on."""
    return known is not None and known.walked is True and report.walked is False


def what_to_write(known: KnownFlags | None, report: BodyFlags) -> BodyFlags | None:
    """The row this scan is worth, or ``None`` when it says nothing new.

    New is: the planet's first report; a flag seen true for the first time; a
    walked report from before the earliest one stored; and "still not walked"
    when the last such row is a week older. Walked is final: a "not walked"
    after it is never written, only counted by the caller.
    """
    if known is None:
        return report
    if contradicts_walked(known, report):
        report = replace(report, walked=None)
    when = report.source_record_ts
    walked_news = report.walked is True and (
        known.walked is not True
        or (known.first_seen_walked_at is not None and when < known.first_seen_walked_at))
    free_news = report.walked is False and (
        known.last_seen_free_at is None or when - known.last_seen_free_at >= FREE_REFRESH)
    mapped_news = report.mapped is True and known.mapped is not True
    discovered_news = report.discovered is True and known.discovered is not True
    return report if walked_news or free_news or mapped_news or discovered_news else None


@dataclass(frozen=True, slots=True)
class BodyWriteResult:
    flags_written: int = 0
    signals_written: int = 0
    species_written: int = 0
    repeated: int = 0
    walked_contradicted: int = 0


_CURRENT_SQL = """
    SELECT system_id64, body_id, walked, first_seen_walked_at, last_seen_free_at, mapped, discovered
    FROM v3_observe.body_flags_current
    WHERE system_id64 = ANY(%s::bigint[]) AND body_id = ANY(%s::smallint[])
"""

# Each table has a rule for what counts as the same news twice; the second
# time adds nothing.
_FLAGS_SQL = """
    INSERT INTO v3_observe.body_flag_sighting (
        system_id64, body_id, body_name, walked, mapped, discovered, scan_type,
        source_record_ts, observed_at, software_name, software_version)
    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
    ON CONFLICT DO NOTHING
"""
_SIGNALS_SQL = """
    INSERT INTO v3_observe.body_signal_sighting (
        system_id64, body_id, body_name, origin, biological_count, genera,
        source_record_ts, observed_at, software_name, software_version)
    VALUES (%s, %s, %s, %s, %s, %s::text[], %s, %s, %s, %s)
    ON CONFLICT DO NOTHING
"""
_SPECIES_SQL = """
    INSERT INTO v3_observe.codex_sighting (
        system_id64, body_id, body_name, origin, species_code, entry_id, region,
        latitude, longitude, source_record_ts, observed_at, software_name, software_version)
    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
    ON CONFLICT DO NOTHING
"""


def _flags_row(s: BodyFlags) -> tuple:
    return (s.system_id64, s.body_id, s.body_name, s.walked, s.mapped, s.discovered, s.scan_type,
            s.source_record_ts, s.observed_at, s.software_name, s.software_version)


def _signals_row(s: BodySignals) -> tuple:
    return (s.system_id64, s.body_id, s.body_name, s.origin, s.biological_count,
            None if s.genera is None else list(s.genera),
            s.source_record_ts, s.observed_at, s.software_name, s.software_version)


def _species_row(s: SpeciesSeen) -> tuple:
    return (s.system_id64, s.body_id, s.body_name, s.origin, s.species_code, s.entry_id, s.region,
            s.latitude, s.longitude, s.source_record_ts, s.observed_at,
            s.software_name, s.software_version)


def tables_ready(conn) -> bool:
    """Whether migration 042 has been applied. Reads the catalogue only."""
    names = ['v3_observe.' + name for name in TABLES]
    row = conn.execute(
        'SELECT count(to_regclass(name)) FROM unnest(%s::text[]) AS name', (names,)).fetchone()
    return row[0] == len(names)


def record_body_sightings(conn, batch: Sequence[BodySighting]) -> BodyWriteResult:
    """Write what is new in one batch, in one transaction.

    The connection must be set up by ``configure_observer_session``, as for
    the station sightings (checked here). Raises ``TablesMissing``, having
    written nothing, until migration 042 has been applied. On any other error
    nothing of the batch is written and the error is passed on.
    """
    if len(batch) > MAX_BATCH_ROWS:
        raise ValueError(f'batch exceeds {MAX_BATCH_ROWS} rows')
    if not batch:
        return BodyWriteResult()
    in_order = sorted(batch, key=lambda s: s.source_record_ts)
    scans = [s for s in in_order if isinstance(s, BodyFlags)]
    signals = [_signals_row(s) for s in in_order if isinstance(s, BodySignals)]
    species = [_species_row(s) for s in in_order if isinstance(s, SpeciesSeen)]
    contradicted = 0
    with conn.transaction():
        if conn.execute('SELECT current_user').fetchone()[0] != OBSERVER_ROLE:
            raise PermissionError(f'writer session is not running as {OBSERVER_ROLE}')
        if not tables_ready(conn):
            raise TablesMissing
        with conn.cursor() as cur:
            # Species first: a sample taken on foot says the planet is walked
            # on, and the scans below are weighed against that.
            species_written = _insert(cur, _SPECIES_SQL, species)
            signals_written = _insert(cur, _SIGNALS_SQL, signals)
            flag_rows = []
            if scans:
                cur.execute(_CURRENT_SQL, (sorted({s.system_id64 for s in scans}),
                                           sorted({s.body_id for s in scans})))
                known = {(row[0], row[1]): KnownFlags(*row[2:]) for row in cur.fetchall()}
                for scan in scans:
                    key = (scan.system_id64, scan.body_id)
                    before = known.get(key)
                    contradicted += contradicts_walked(before, scan)
                    row = what_to_write(before, scan)
                    if row is not None:
                        flag_rows.append(_flags_row(row))
                        known[key] = (before or KnownFlags()).with_report(row)
            flags_written = _insert(cur, _FLAGS_SQL, flag_rows)
    written = flags_written + signals_written + species_written
    return BodyWriteResult(flags_written, signals_written, species_written,
                           repeated=len(batch) - written, walked_contradicted=contradicted)


def _insert(cur, statement: str, rows: Sequence[tuple]) -> int:
    if not rows:
        return 0
    cur.executemany(statement, rows)
    return cur.rowcount
