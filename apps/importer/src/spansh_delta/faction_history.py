"""How the factions of members' own systems change, kept each night.

``v3_state.system_faction`` holds only the newest picture, which the nightly
state refresh writes over. Straight after it, at the start of the run that
keeps Haul's markets (``haul_markets``), this copies the picture of the systems
that some member has as their own (``edfinder_api.factions``: claimed, planned
or starred, bookmarked), or that a faction some member follows is in, into
``v3_state.faction_reading``.

  1. Each member's list of such systems (``v3_private.faction_watch``) is
     brought up to date. A system new on it starts from the reading that is the
     newest one tonight: the member is never shown an older one.
  2. For each system with a reading newer than the last one kept, one row for
     each faction. A system nobody has visited since writes nothing.
  3. Readings over a year old are dropped, and so is all of a system that has
     been on nobody's list for a month.
  4. What players saw of these systems since the last night
     (``v3_observe.system_seen``, migration 062) is taken out where tonight's
     picture is as new, or the system is on nobody's list any more. It is never
     copied into the history: each reading there is one night's, whole, by
     Spansh's own time for it, so no day is in it twice.
  5. For a system that is new on a member's list tonight that is noted, for as
     long as anything seen before is there. They are not to be shown it, or they
     would know that somebody else has the system. It is not taken out for that:
     then those who have it would see its time go back, and know of the new one.

A few thousand rows at the very most, in small batches, each a transaction of
its own; run again, it finds nothing to do. Nothing is written when migration
048 has not been applied, or when no member has a system. What it prints is
numbers only, never a system or a member.
"""
from __future__ import annotations

from collections.abc import Iterator, Sequence
from dataclasses import dataclass
import time
from typing import Any

import psycopg
from psycopg.rows import dict_row

from edfinder_api import factions, member_marks

BATCH_SYSTEMS = 200
# The most rows one statement deletes.
DROP_ROWS = 5_000
SEEN_ROWS = 500
KEEP_DAYS = 365
KEEP_UNWATCHED_DAYS = 30
NOT_KEPT = "not kept in this database (migration 048 has not been applied)"

ACCOUNTS = "SELECT account_id FROM v3_identity.account ORDER BY account_id"
THERE = "SELECT to_regclass(%s) IS NOT NULL AND to_regclass(%s) IS NOT NULL"

NO_LONGER_THEIRS = f"""
    DELETE FROM {factions.WATCH}
     WHERE owner_account_id = %(owner)s AND system_id64 <> ALL(%(systems)s::bigint[])
    """
NEW_ON_THE_LIST = f"""
    INSERT INTO {factions.WATCH} (owner_account_id, system_id64, since)
    SELECT %(owner)s, state.system_id64, coalesce({factions.READ_AT}, now())
      FROM v3_state.system_state AS state
     WHERE state.system_id64 = ANY(%(systems)s::bigint[])
    ON CONFLICT (owner_account_id, system_id64) DO NOTHING
    RETURNING system_id64
    """
WATCHED = f"SELECT DISTINCT system_id64 FROM {factions.WATCH} ORDER BY system_id64"

# A reading older than what is kept is not written: it would only be dropped
# again, every night.
NEW_READINGS = f"""
    WITH newest AS (
        SELECT state.system_id64, {factions.READ_AT} AS read_at
          FROM v3_state.system_state AS state
         WHERE state.system_id64 = ANY(%(systems)s::bigint[])
    ), written AS (
        INSERT INTO {factions.READINGS} (system_id64, read_at, faction_name, influence, is_controlling)
        SELECT newest.system_id64, newest.read_at, faction.faction_name, faction.influence, faction.is_controlling
          FROM newest
          JOIN v3_state.system_faction AS faction ON faction.system_id64 = newest.system_id64
         WHERE newest.read_at >= now() - %(keep_days)s::int * interval '1 day'
           AND faction.influence IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM {factions.READINGS} AS kept
                            WHERE kept.system_id64 = newest.system_id64 AND kept.read_at >= newest.read_at)
        ON CONFLICT DO NOTHING
        RETURNING system_id64
    )
    SELECT count(DISTINCT system_id64), count(*) FROM written
    """

# Every system that has readings, found by stepping through the primary key
# from one system to the next, not by reading the table.
HELD = f"""
    WITH RECURSIVE held(system_id64) AS (
        (SELECT system_id64 FROM {factions.READINGS} ORDER BY system_id64 LIMIT 1)
        UNION ALL
        SELECT (SELECT kept.system_id64 FROM {factions.READINGS} AS kept
                 WHERE kept.system_id64 > held.system_id64 ORDER BY kept.system_id64 LIMIT 1)
          FROM held WHERE held.system_id64 IS NOT NULL
    )
    SELECT held.system_id64,
           (SELECT min(read_at) FROM {factions.READINGS} AS kept WHERE kept.system_id64 = held.system_id64)
               < now() - %(keep_days)s::int * interval '1 day' AS too_old,
           (SELECT max(read_at) FROM {factions.READINGS} AS kept WHERE kept.system_id64 = held.system_id64)
               < now() - %(unwatched_days)s::int * interval '1 day'
               AND NOT EXISTS (SELECT 1 FROM {factions.WATCH} AS watch
                                WHERE watch.system_id64 = held.system_id64) AS nobodys
      FROM held WHERE held.system_id64 IS NOT NULL
    """
DROP = f"""
    DELETE FROM {factions.READINGS}
     WHERE ctid = ANY(ARRAY(SELECT kept.ctid FROM {factions.READINGS} AS kept
                             WHERE kept.system_id64 = ANY(%(systems)s::bigint[])
                               AND kept.read_at < now() - %(days)s::int * interval '1 day'
                             LIMIT %(rows)s))
    """


LISTED_TONIGHT = f"""
    INSERT INTO {factions.MARKS} AS kept (owner_account_id, kind, thing, mark, changed_at)
    SELECT %(owner)s, '{member_marks.LISTED}', new.system_id64::text, 'new', now()
      FROM unnest(%(new)s::bigint[]) AS new(system_id64)
    ON CONFLICT (owner_account_id, kind, thing) DO UPDATE SET changed_at = excluded.changed_at
    """
# The listener takes messages up to a day old, so for two days one from before
# may still come in.
LISTED_DONE = f"""
    DELETE FROM {factions.MARKS} AS listed
     WHERE listed.kind = '{member_marks.LISTED}'
       AND (NOT EXISTS (SELECT 1 FROM {factions.WATCH} AS watch
                         WHERE watch.owner_account_id = listed.owner_account_id
                           AND watch.system_id64::text = listed.thing)
            OR listed.changed_at < now() - interval '2 days'
               AND NOT EXISTS (SELECT 1 FROM {factions.SEEN} AS seen
                                WHERE seen.system_id64::text = listed.thing AND seen.seen_at <= listed.changed_at))
    """
# What players saw that the night's picture has now, or of a system nobody has any more.
SEEN_DONE = f"""
    DELETE FROM {factions.SEEN}
     WHERE system_id64 = ANY(ARRAY(
           SELECT seen.system_id64
             FROM {factions.SEEN} AS seen
             LEFT JOIN v3_state.system_state AS state ON state.system_id64 = seen.system_id64
            WHERE seen.seen_at <= {factions.READ_AT}
               OR NOT EXISTS (SELECT 1 FROM {factions.WATCH} AS watch WHERE watch.system_id64 = seen.system_id64)
            LIMIT %(rows)s))
    """


@dataclass
class HistoryReport:
    """What one run did."""

    skipped: str | None = None
    members: int = 0
    systems: int = 0
    systems_written: int = 0
    rows_written: int = 0
    rows_dropped: int = 0
    seen_cleared: int = 0
    seconds: float = 0.0

    def as_dict(self) -> dict[str, Any]:
        if self.skipped is not None:
            return {"skipped": self.skipped}
        return {"members": self.members, "systems": self.systems, "systems_written": self.systems_written,
                "rows_written": self.rows_written, "rows_dropped": self.rows_dropped, "seen_cleared": self.seen_cleared,
                "seconds": round(self.seconds, 1)}

    def lines(self) -> list[str]:
        if self.skipped is not None:
            return ["Faction history: " + self.skipped]
        return [f"Faction history: {self.systems:,} systems on the lists of {self.members:,} members; "
                f"{self.systems_written:,} had a new reading ({self.rows_written:,} rows written, "
                f"{self.rows_dropped:,} old ones dropped). Took {self.seconds:.1f} s."]


def available(connection: psycopg.Connection[Any]) -> bool:
    return bool(connection.execute(THERE, (factions.READINGS, factions.WATCH)).fetchone()[0])


def _batches(systems: Sequence[int]) -> Iterator[list[int]]:
    for start in range(0, len(systems), BATCH_SYSTEMS):
        yield list(systems[start:start + BATCH_SYSTEMS])


def _lists(connection: psycopg.Connection[Any], report: HistoryReport, note_new: bool) -> None:
    """Bring each member's list up to date, one member at a time."""
    with connection.cursor(row_factory=dict_row) as cursor:
        there = cursor.execute(factions.THERE_SQL).fetchone()
        question = factions.own_systems_sql(there["tables"], there["with_commander"], "%(owner)s",
                                            with_release=there["with_release"])
        for account in cursor.execute(ACCOUNTS).fetchall():
            owner = account["account_id"]
            own = cursor.execute(question, {"owner": owner}).fetchall() if question else []
            asked = {"owner": owner, "systems": [one.system_id64 for one in factions.split(own)[0]]}
            with connection.transaction():
                cursor.execute(NO_LONGER_THEIRS, asked)
                new = [row["system_id64"] for row in cursor.execute(NEW_ON_THE_LIST, asked).fetchall()]
                if new and note_new:
                    cursor.execute(LISTED_TONIGHT, {"owner": owner, "new": new})
            report.members += bool(asked["systems"])


def _drop(connection: psycopg.Connection[Any], systems: Sequence[int], days: int) -> int:
    dropped = 0
    for batch in _batches(systems):
        while True:
            gone = connection.execute(DROP, {"systems": batch, "days": days, "rows": DROP_ROWS}).rowcount
            dropped += gone
            if gone < DROP_ROWS:
                break
    return dropped


def keep(connection: psycopg.Connection[Any]) -> HistoryReport:
    """One night's work. ``connection`` must be autocommit."""
    if not connection.autocommit:
        raise ValueError("the connection must be in autocommit mode")
    if not available(connection):
        return HistoryReport(skipped=NOT_KEPT)
    started = time.monotonic()
    report = HistoryReport()
    seen_kept = connection.execute(THERE, (factions.SEEN, factions.MARKS)).fetchone()[0]
    _lists(connection, report, seen_kept)
    watched = [row[0] for row in connection.execute(WATCHED).fetchall()]
    report.systems = len(watched)
    for batch in _batches(watched):
        systems, rows = connection.execute(NEW_READINGS, {"systems": batch, "keep_days": KEEP_DAYS}).fetchone()
        report.systems_written += systems
        report.rows_written += rows
    held = connection.execute(HELD, {"keep_days": KEEP_DAYS, "unwatched_days": KEEP_UNWATCHED_DAYS}).fetchall()
    report.rows_dropped += _drop(connection, [system for system, _, nobodys in held if nobodys], 0)
    report.rows_dropped += _drop(
        connection, [system for system, too_old, nobodys in held if too_old and not nobodys], KEEP_DAYS)
    if seen_kept:
        connection.execute(LISTED_DONE)
        # Broken on purpose: as it was in #507.
        report.seen_cleared += connection.execute(
            f"DELETE FROM {factions.SEEN} WHERE system_id64::text IN (SELECT thing FROM {factions.MARKS} "
            f"WHERE kind = '{member_marks.LISTED}' AND changed_at > now() - interval '1 minute')").rowcount
        while gone := connection.execute(SEEN_DONE, {"rows": SEEN_ROWS}).rowcount:
            report.seen_cleared += gone
    report.seconds = time.monotonic() - started
    return report
