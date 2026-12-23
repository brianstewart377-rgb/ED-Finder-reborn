"""The systems that sell claims, kept each night for Find's "Only what I can
claim now" (v3_state.claim_seller, migration 054).

A claim is sold at a station with the "System Colonisation" service and
reaches ``claim_rule.CLAIM_REACH_LY`` from its system. Every inhabited system
(v3_state.system_state, which the nightly state refresh keeps) is looked up in
the galaxy's station rows, and the table is made to say the same: what sells no
more is taken out, and what is new is written BATCH systems at a time, a
transaction each. So this can be stopped at any point and carries on the next
night; a night after the first writes a few hundred rows.

The table is left as it was, and the report says why, when far fewer systems
sell than the time before: that means that the stations or the state are
damaged, not that a tenth of all colonies stopped selling in a day. But a
smaller number can be true (Spansh counts its stations another way, say), and
then it stays. So the number refused is noted down in a small file, and when
the two nights after count about the same, it is taken as true. A night that
counts as many as before, or some third number, starts that afresh. None at
all is never taken as true: that is a word Spansh or the database spells
another way.
"""
from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, datetime, timezone
import json
import os
from pathlib import Path
import time
from typing import Any

import psycopg
from psycopg import sql

from edfinder_api.can_claim import SELLERS, SERVICE
from edfinder_api.claim_rule import CLAIM_REACH_LY, not_claimed_sql
from edfinder_api.find_cells import cells_within

from . import apply as galaxy
from . import economy_facts
from . import reach

TABLE = SELLERS
# The systems that sell as the stations are now; gone with the connection.
NEXT = "claim_seller_next"
# Systems written in one transaction.
BATCH = 5_000
# Cells of the facts read in one statement for the systems in reach.
CELLS = 1_000
SHRINK_LIMIT = 0.9
# A far smaller number is taken as true on this night in a row to count about
# it: at most this share more or fewer than on the first.
NIGHTS = 3
ABOUT = 0.05
# The folder the nightly update lets this work write to (galaxy_update.py), and
# the file in it. No table is worth it: there is a note for three nights, once
# in a long while. Without the folder a far smaller number is refused each night.
NOTES_FOLDER = "EDFINDER_GALAXY_NOTES"
NOTE = "claim-sellers-refused.json"
NOT_KEPT = "not kept in this database (migration 054 has not been applied)"

_NOW_SQL = """
CREATE TEMP TABLE {next} AS
SELECT state.system_id64, {cube}.cube(ARRAY[state.x_ly, state.y_ly, state.z_ly]) AS position
  FROM v3_state.system_state state
 WHERE state.population > 0
   AND EXISTS (SELECT 1
                 FROM {stations} st
                 JOIN {services} offered ON offered.station_pk = st.station_pk
                WHERE st.system_id64 = state.system_id64
                  AND st.lifecycle_state = 'ACTIVE'
                  AND NOT st.is_fleet_carrier
                  AND offered.station_service_id = (
                      SELECT station_service_id FROM v3_vocab.station_service WHERE display_name = {service}))
"""


@dataclass
class SellersReport:
    """What the nightly work did to the systems that sell claims."""

    skipped: str | None = None
    failed: str | None = None
    # When the stations were read. None: this night they were not.
    worked_out_at: datetime | None = None
    sellers: int = 0
    added: int = 0
    removed: int = 0
    # How many there were before, when a far smaller number was taken as true.
    down_from: int | None = None
    seconds: float = 0.0

    def as_dict(self) -> dict[str, Any]:
        if self.skipped or self.failed:
            return {"skipped": self.skipped} if self.skipped else {"failed": self.failed}
        return {"sellers": self.sellers, "added": self.added, "removed": self.removed,
                "down_from": self.down_from, "seconds": round(self.seconds, 1)}

    def lines(self) -> list[str]:
        if self.skipped:
            return [f"Systems that sell claims: {self.skipped}"]
        if self.failed:
            return [f"Systems that sell claims could NOT be brought up to date: {self.failed}. "
                    "They are as they were; the next run tries again."]
        out = [f"Systems that sell claims: {self.sellers:,} ({self.added:,} new, {self.removed:,} gone), "
               f"{self.seconds:.0f} s."]
        if self.down_from is not None:
            out.append(f"  That is far fewer than the {self.down_from:,} before. {NIGHTS} nights in a row have "
                       "counted about the same, so it is taken as true now.")
        return out


def _note() -> Path | None:
    folder = os.environ.get(NOTES_FOLDER)
    return Path(folder) / NOTE if folder else None


def nights_counted(found: int, today: date) -> int:
    """Note down that a far smaller number was counted, and say on how many
    nights in a row it was: 1 for the first. Two runs of one day are one night.
    0 when it cannot be noted down."""
    path = _note()
    if path is None:
        return 0
    try:
        note = json.loads(path.read_text(encoding="utf-8"))
        first, days = int(note["found"]), [str(day) for day in note["days"]]
    except (OSError, ValueError, KeyError, TypeError):
        first, days = found, []
    if abs(found - first) > ABOUT * first:
        first, days = found, []
    if today.isoformat() not in days:
        days.append(today.isoformat())
    part = path.with_name(path.name + ".part")
    try:
        part.write_text(json.dumps({"found": first, "days": days}) + "\n", encoding="utf-8")
        os.replace(part, path)
    except OSError:
        return 0
    return len(days)


def forget_the_note() -> None:
    path = _note()
    if path is not None:
        try:
            path.unlink(missing_ok=True)
        except OSError:
            pass


def why_refused(found: int, before: int, nights: int) -> str:
    """Why this number is not taken as true, and what happens next."""
    why = (f"only {found:,} systems sell claims by the stations as they are, against {before:,} before, so "
           "something is wrong with the stations or the system state")
    if not found:
        return why
    if not nights:
        return why + ". The number could not be noted down, so it is refused every night until that works"
    left = NIGHTS - nights
    return why + (f". If the next {left} nights count about the same, it is taken as true" if left > 1 else
                  ". The night before counted about the same; if the next one does too, it is taken as true")


def available(connection: psycopg.Connection[Any]) -> bool:
    """Whether this database keeps them, and the lists made from them
    (migration 054)."""
    return bool(connection.execute(
        "SELECT to_regclass(%s) IS NOT NULL AND EXISTS (SELECT 1 FROM pg_attribute "
        "WHERE attrelid = to_regclass('v3_state.economy_top_build') AND attname = 'claimable_at' "
        "AND NOT attisdropped)", (TABLE,)).fetchone()[0])


def update(connection: psycopg.Connection[Any], schema: str, today: date | None = None) -> SellersReport:
    """Make the table say which systems sell claims now. ``connection`` must
    be autocommit; ``schema`` is the galaxy's, as the preflight gave it."""
    report = SellersReport()
    if not available(connection):
        report.skipped = NOT_KEPT
        return report
    started = time.monotonic()
    next_ = sql.Identifier(NEXT)
    try:
        cube = sql.Identifier(reach._cube_schema(connection))
        connection.execute(sql.SQL("DROP TABLE IF EXISTS {}").format(next_))
        connection.execute(sql.SQL(_NOW_SQL).format(
            next=next_, cube=cube, service=sql.Literal(SERVICE),
            stations=sql.Identifier(schema, "stations"),
            services=sql.Identifier(schema, "station_service_current")))
        connection.execute(sql.SQL("ALTER TABLE {} ADD PRIMARY KEY (system_id64)").format(next_))
        connection.execute(sql.SQL("ANALYZE {}").format(next_))
        found, before = connection.execute(sql.SQL(
            "SELECT (SELECT count(*) FROM {}), (SELECT count(*) FROM {})").format(next_, sql.SQL(TABLE))).fetchone()
        if found < SHRINK_LIMIT * before or not found:
            nights = nights_counted(found, today or datetime.now(timezone.utc).date()) if found else 0
            if nights < NIGHTS:
                report.failed = why_refused(found, before, nights)
                return report
            report.down_from = before
        worked_out_at = connection.execute("SELECT now()").fetchone()[0]
        report.removed = connection.execute(sql.SQL(
            "DELETE FROM {table} kept WHERE NOT EXISTS (SELECT 1 FROM {next} n "
            "WHERE n.system_id64 = kept.system_id64 AND n.position OPERATOR({cube}.=) kept.position)").format(
                table=sql.SQL(TABLE), next=next_, cube=cube)).rowcount
        while True:
            written = connection.execute(sql.SQL(
                "INSERT INTO {table} (system_id64, position) SELECT n.system_id64, n.position FROM {next} n "
                "WHERE NOT EXISTS (SELECT 1 FROM {table} kept WHERE kept.system_id64 = n.system_id64) "
                "ORDER BY n.system_id64 LIMIT {batch}").format(
                    table=sql.SQL(TABLE), next=next_, batch=sql.Literal(BATCH))).rowcount
            report.added += written
            if written < BATCH:
                break
        if report.added or report.removed:
            connection.execute(sql.SQL("ANALYZE {}").format(sql.SQL(TABLE)))
        report.sellers, report.worked_out_at = found, worked_out_at
        forget_the_note()
    except (psycopg.Error, galaxy.Refused) as error:
        report.failed = galaxy._reason(error) if isinstance(error, psycopg.Error) else str(error)
    finally:
        try:
            connection.execute(sql.SQL("DROP TABLE IF EXISTS {}").format(next_))
        except psycopg.Error:
            pass
    report.seconds = time.monotonic() - started
    return report


def last_time(connection: psycopg.Connection[Any]) -> datetime | None:
    """When the systems the lists in use were made from were worked out: what
    a night that could not work them out again goes by."""
    if not available(connection):
        return None
    row = connection.execute("SELECT claimable_at FROM v3_state.economy_top_build WHERE is_current").fetchone()
    return row[0] if row else None


def cells_in_reach(places: Iterable[tuple[float, float, float]]) -> list[int]:
    """Every cell of the facts that a claim from any of the places can reach."""
    found: set[int] = set()
    for place in places:
        found.update(cells_within(*place, CLAIM_REACH_LY))
    return sorted(found)


def facts_in_reach(connection: psycopg.Connection[Any], into: str, columns: str) -> int:
    """Put the facts' rows of every system that can be claimed now in the
    temporary table ``into``, by the cells they stand in. How many there are."""
    cube = sql.Identifier(reach._cube_schema(connection))
    places = connection.execute(sql.SQL(
        "SELECT {c}.cube_ll_coord(position, 1), {c}.cube_ll_coord(position, 2), {c}.cube_ll_coord(position, 3) "
        "FROM {t}").format(c=cube, t=sql.SQL(TABLE))).fetchall()
    cells = cells_in_reach(places)
    source = f"SELECT {columns} FROM {economy_facts.TABLE} s"
    connection.execute(f"CREATE TEMP TABLE {into} ON COMMIT DROP AS {source} WHERE false")
    near = reach.within(reach._cube_schema(connection), sql.SQL(TABLE), CLAIM_REACH_LY).as_string(connection)
    rows = 0
    for at in range(0, len(cells), CELLS):
        rows += connection.execute(
            f"INSERT INTO {into} {source} WHERE s.cell = ANY(%s::bigint[]) AND {near} "
            f"AND {not_claimed_sql('s.system_id64')}", (cells[at:at + CELLS],)).rowcount
    connection.execute(f"ANALYZE {into}")
    return rows


__all__ = ["TABLE", "SellersReport", "available", "cells_in_reach", "facts_in_reach", "last_time", "update"]
