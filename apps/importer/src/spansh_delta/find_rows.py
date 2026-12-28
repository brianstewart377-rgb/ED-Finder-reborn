"""Each system's Find row, from the galaxy tables alone. Ratings rebuild, step 8.

    python -m spansh_delta.find_rows apply [--limit N]    the nightly work
    python -m spansh_delta.find_rows check [--limit N]    read only

Find by economy and the system-name search read one row per system from the
Find table (``v3_derived.system_search``): its name and place, its main star,
its body and station counts, and the counts Find's body filters use. Until
December 2026 the nightly scoring wrote that row with the frozen Ratings V4
builder's query (deleted since; git history has it), which took three things
from Ratings V4's own tables. ``find_rows_sql`` is the same query with each of
them taken from the galaxy tables instead ("Ratings rebuild — design",
"Step 8, the last part: freeing Find from Ratings V4"):

  * Which systems get a row: those asked for that the galaxy holds. The
    frozen query takes those with a row in ``system_rating_vector``.
  * The body count: the system row's own count (``systems.loaded_body_count``).
    Ratings V4's row holds a copy of that very column.
  * Each body's class, for the main star and the count of each kind of body:
    the body row's own (``bodies.body_class``, migration 027). The nightly
    scoring took the class it gave Ratings V4 from there, and the copy to
    the Pi filled that column from Ratings V4's rows. A row with no class
    counts as its plain type, as Ratings V4 counts a body Spansh gives no
    sub-type for. Whether a body can be terraformed, and its star class, are
    read from the body row, as Ratings V4 reads them. Only the bodies Ratings
    V4 keeps a row for are counted: not retired or missing, and not
    barycentres or belt clusters.
  * Ratings V4's own two numbers, completeness and confidence, which nothing
    reads any more, are 0.

Every other column is worked out exactly as the frozen query works it out.
On 6 December 2026, on the Pi, 100,000 systems taken at random got exactly
the rows stored this way.

``apply`` is the nightly work after the galaxy update (``scores apply`` runs
it, the name the galaxy update tool on the Pi knows it by):

  * Where the database keeps reach (migration 028, the Pi), reach is brought
    up to date first, and systems further than 500 ly are taken off the
    waiting list with no Find row written (``spansh_delta.reach``).
  * Each system on the waiting list (``v3_state.rescore_queue``) gets its Find
    row and Find's facts written again and leaves the list: a batch of them in
    one transaction, so that a stop leaves the whole batch waiting.
    One the galaxy does not hold, or one of whose bodies has no class in its
    row (written before migration 027 and not since; never so on the Pi), keeps
    its row and stays on the list, and the report says why.
  * Then every system within 500 ly that has no Find row gets one: systems that
    came within reach, mostly.
  * Find's other facts and its lists are kept up to date beside the rows
    (``economy_facts``, ``economy_top``), and Haul's list of goods from the
    file in the image (``commodities``).

No Ratings V4 table is read or written. The Find table refuses changes except
from a transaction that announces itself as the nightly update (migration
025); every write here does that.

``check`` writes nothing. It takes systems at random from those within 500 ly
(the speed trial's sample: ``speed_trial.sample``), leaves out the ones on the
waiting list (their stored rows are due to be written again), and for the
rest builds each row the new way and compares it with the row stored, column
by column, leaving out completeness and confidence. Each batch
is read in one snapshot of the database, so a row is never compared with one
written after it. The connection is read only.
"""

from __future__ import annotations

import argparse
from collections import Counter
from dataclasses import dataclass, field
import json
import os
import sys
import time
from typing import Any, Callable, Sequence

import psycopg
from psycopg import sql

from . import apply as galaxy
from . import claim_sellers, commodities, economy_facts, economy_top, reach
from .speed_trial import duration, sample

# The Find table's columns.
FIND_COLUMNS = (
    "derived_generation_id", "system_id64", "name", "x_ly", "y_ly", "z_ly", "position_ly",
    "galaxy_region_id", "region_name", "main_star_class", "body_count", "landable_count",
    "station_count", "has_rings", "has_biologicals", "has_geologicals",
    "has_terraformable", "source_observed_at", "completeness", "confidence",
    "elw_count", "ww_count", "ammonia_count", "terraformable_count", "gas_giant_count",
    "hmc_count", "metal_rich_count", "rocky_count", "rocky_ice_count", "icy_count",
    "black_hole_count", "neutron_count", "white_dwarf_count", "other_star_count",
    "ring_count", "walkable_count", "bio_signal_total", "geo_signal_total",
)
# Ratings V4's own two numbers: 0 in a row made here, and not compared.
NOT_COMPARED = ("completeness", "confidence")
COMPARED = tuple(column for column in FIND_COLUMNS if column not in NOT_COMPARED)

DEFAULT_SYSTEMS = 100_000
BATCH_SYSTEMS = 500
STATEMENT_TIMEOUT = "5min"
# How many differences the check lists one by one.
EXAMPLES = 10

# The old scoring's query, with its system list, body count and body classes
# taken from the galaxy tables.
# Only {schema} is an identifier; the systems and the generation are named
# parameters.
# ``landable_count`` is as the records have it, old ones too. What a member sees and
# filters on is counted by today's rules, in the facts row (economy_facts.py).
QUERY = """
WITH target AS MATERIALIZED (
    SELECT s.id64 AS system_id64, s.loaded_body_count
      FROM {schema}.systems s
     WHERE s.id64 = ANY(%(system_ids)s::bigint[])
),
kept AS MATERIALIZED (
    SELECT b.system_id64, b.body_pk, b.spectral_class, b.is_main_star,
           ts.public_code IN ('terraformable','terraformed','terraforming') AS terraformable,
           COALESCE(b.body_class, bt.public_code, 'Unknown') AS body_class
      FROM {schema}.bodies b
      JOIN target t ON t.system_id64=b.system_id64
 LEFT JOIN v3_vocab.body_type bt ON bt.body_type_id=b.body_type_id
 LEFT JOIN v3_vocab.terraforming_state ts ON ts.terraforming_state_id=b.terraforming_state_id
     WHERE b.lifecycle_state='ACTIVE'
       AND (bt.public_code IS NULL OR bt.public_code NOT IN ('barycentre','belt_cluster'))
),
body_summary AS (
    SELECT b.system_id64,
           (count(*) FILTER (
               WHERE b.lifecycle_state='ACTIVE' AND b.is_landable IS TRUE
           ))::integer AS landable_count,
           (count(*) FILTER (
               WHERE b.lifecycle_state='ACTIVE' AND b.is_landable IS TRUE
                 AND (b.atmosphere_classification_id IS NULL OR atmo.public_code='no_atmosphere')
           ))::integer AS walkable_count,
           bool_or(
               b.lifecycle_state='ACTIVE'
               AND ts.public_code IN ('terraformable','terraformed','terraforming')
           ) AS has_terraformable
      FROM {schema}.bodies b
      JOIN target t ON t.system_id64=b.system_id64
 LEFT JOIN v3_vocab.terraforming_state ts
        ON ts.terraforming_state_id=b.terraforming_state_id
 LEFT JOIN v3_vocab.atmosphere_classification atmo
        ON atmo.atmosphere_classification_id=b.atmosphere_classification_id
  GROUP BY b.system_id64
),
type_summary AS (
    SELECT k.system_id64,
           (count(*) FILTER (WHERE nk IN ('earth like world','earthlike world','elw')))::integer AS elw_count,
           (count(*) FILTER (WHERE nk IN ('water world','ww')))::integer AS ww_count,
           (count(*) FILTER (WHERE nk IN ('ammonia world','ammonia')))::integer AS ammonia_count,
           (count(*) FILTER (WHERE k.terraformable IS TRUE))::integer AS terraformable_count,
           (count(*) FILTER (WHERE nk LIKE '%%gas giant%%'))::integer AS gas_giant_count,
           (count(*) FILTER (WHERE nk IN ('high metal content world','high metal content body','high metal content','hmc')))::integer AS hmc_count,
           (count(*) FILTER (WHERE nk IN ('metal rich body','metal rich')))::integer AS metal_rich_count,
           (count(*) FILTER (WHERE nk IN ('rocky body','rocky')))::integer AS rocky_count,
           (count(*) FILTER (WHERE nk IN ('rocky ice body','rocky ice world','rocky ice')))::integer AS rocky_ice_count,
           (count(*) FILTER (WHERE nk IN ('icy body','icy')))::integer AS icy_count,
           (count(*) FILTER (WHERE nk LIKE '%%black hole%%' OR k.spectral_class IN ('H','SupermassiveBlackHole')))::integer AS black_hole_count,
           (count(*) FILTER (WHERE nk='neutron star' OR k.spectral_class='N'))::integer AS neutron_count,
           (count(*) FILTER (WHERE nk LIKE '%%white dwarf%%' OR k.spectral_class LIKE 'D%%'))::integer AS white_dwarf_count,
           (count(*) FILTER (
               WHERE k.spectral_class IS NOT NULL
                 AND NOT (COALESCE(nk LIKE '%%black hole%%', false) OR k.spectral_class IN ('H','SupermassiveBlackHole'))
                 AND NOT (COALESCE(nk='neutron star', false) OR k.spectral_class='N')
                 AND NOT (COALESCE(nk LIKE '%%white dwarf%%', false) OR k.spectral_class LIKE 'D%%')
           ))::integer AS other_star_count
      FROM (
          SELECT k.system_id64, k.terraformable, k.spectral_class,
                 lower(btrim(regexp_replace(regexp_replace(k.body_class,'[-]',' ','g'),'\\s+',' ','g'))) AS nk
            FROM kept k
      ) k
  GROUP BY k.system_id64
),
main_star AS (
    SELECT DISTINCT ON (k.system_id64) k.system_id64, k.body_class AS main_star_class
      FROM kept k
     WHERE k.is_main_star IS TRUE
  ORDER BY k.system_id64, k.body_pk
),
ring_summary AS (
    SELECT r.system_id64,
           (count(*) FILTER (WHERE r.lifecycle_state='ACTIVE' AND r.kind='RING'))::integer AS ring_count
      FROM {schema}.rings r
      JOIN target t ON t.system_id64=r.system_id64
  GROUP BY r.system_id64
),
station_summary AS (
    SELECT st.system_id64,
           (count(*) FILTER (WHERE st.lifecycle_state='ACTIVE'))::integer
               AS station_count
      FROM {schema}.stations st
      JOIN target t ON t.system_id64=st.system_id64
  GROUP BY st.system_id64
)
SELECT %(generation_id)s::uuid,t.system_id64,s.name,s.x_ly,s.y_ly,s.z_ly,
       cube(ARRAY[s.x_ly,s.y_ly,s.z_ly]),
       s.galaxy_region_id,gr.display_name,ms.main_star_class,
       t.loaded_body_count,COALESCE(bs.landable_count,0),
       COALESCE(ss.station_count,0),COALESCE(rs.ring_count,0)>0,
       COALESCE(sig.bio_signal_total,0)>0,
       COALESCE(sig.geo_signal_total,0)>0,
       COALESCE(bs.has_terraformable,false),
       s.source_updated_at,
       0::double precision,
       0::double precision,
       COALESCE(ty.elw_count,0),COALESCE(ty.ww_count,0),COALESCE(ty.ammonia_count,0),
       COALESCE(ty.terraformable_count,0),COALESCE(ty.gas_giant_count,0),
       COALESCE(ty.hmc_count,0),COALESCE(ty.metal_rich_count,0),COALESCE(ty.rocky_count,0),
       COALESCE(ty.rocky_ice_count,0),COALESCE(ty.icy_count,0),
       COALESCE(ty.black_hole_count,0),COALESCE(ty.neutron_count,0),
       COALESCE(ty.white_dwarf_count,0),COALESCE(ty.other_star_count,0),
       COALESCE(rs.ring_count,0),COALESCE(bs.walkable_count,0),
       COALESCE(sig.bio_signal_total,0),COALESCE(sig.geo_signal_total,0)
  FROM target t
  JOIN {schema}.systems s ON s.id64=t.system_id64
 LEFT JOIN v3_vocab.galaxy_region gr ON gr.galaxy_region_id=s.galaxy_region_id
 LEFT JOIN body_summary bs USING(system_id64)
 LEFT JOIN type_summary ty USING(system_id64)
 LEFT JOIN main_star ms USING(system_id64)
 LEFT JOIN ring_summary rs USING(system_id64)
 LEFT JOIN station_summary ss USING(system_id64)
 LEFT JOIN LATERAL (
    SELECT sum(bs.signal_count) FILTER (WHERE st.public_code='saa_signaltype_biological')::integer AS bio_signal_total,
           sum(bs.signal_count) FILTER (WHERE st.public_code='saa_signaltype_geological')::integer AS geo_signal_total
      FROM {schema}.bodies b
      JOIN {schema}.body_signal_current bs ON bs.body_pk=b.body_pk
      JOIN v3_vocab.signal_type st ON st.signal_type_id=bs.signal_type_id
     WHERE b.system_id64=t.system_id64 AND b.lifecycle_state='ACTIVE'
 ) sig ON true
ORDER BY t.system_id64
""".strip()

GENERATION_SQL = """SELECT g.derived_generation_id::text
     FROM v3_meta.current_derived_generation c
     JOIN v3_meta.derived_generation g USING (derived_generation_id)
    WHERE g.lifecycle_state = 'PUBLISHED'"""
STORED_SQL = sql.SQL(
    "SELECT {} FROM v3_derived.system_search WHERE derived_generation_id = %s "
    "AND system_id64 = ANY(%s::bigint[])"
).format(sql.SQL(", ").join(map(sql.Identifier, FIND_COLUMNS)))
WAITING_SQL = sql.SQL("SELECT system_id64 FROM {} WHERE system_id64 = ANY(%s::bigint[])").format(
    sql.SQL(galaxy.QUEUE_TABLE))
# Bodies the counts use whose row holds no class of its own.
_CLASSLESS = """FROM {schema}.bodies b
  LEFT JOIN v3_vocab.body_type bt ON bt.body_type_id = b.body_type_id
 WHERE b.system_id64 = ANY(%s::bigint[]) AND b.lifecycle_state = 'ACTIVE'
   AND (bt.public_code IS NULL OR bt.public_code NOT IN ('barycentre', 'belt_cluster'))
   AND b.body_class IS NULL"""
CLASSLESS_SQL = "SELECT count(*) " + _CLASSLESS
CLASSLESS_SYSTEMS_SQL = "SELECT DISTINCT b.system_id64 " + _CLASSLESS
ANNOUNCE = "SET LOCAL edfinder.nightly_update = 'on'"
COPY_SQL = sql.SQL("COPY v3_derived.system_search ({}) FROM STDIN").format(
    sql.SQL(", ").join(map(sql.Identifier, FIND_COLUMNS)))
DELETE_SQL = ("DELETE FROM v3_derived.system_search WHERE derived_generation_id = %s "
              "AND system_id64 = ANY(%s::bigint[])")
# Why a system on the waiting list keeps its row and stays on the list.
NOT_HELD = "the galaxy does not hold it"
UNKNOWN_CLASS = "the class of one of its bodies is not in the database"


def find_rows_sql(schema: str) -> sql.Composable:
    """The Find-row query for the systems named, from the galaxy tables alone."""
    return sql.SQL(QUERY).format(schema=sql.Identifier(schema))


def build(connection: psycopg.Connection[Any], schema: str, generation_id: str,
          system_ids: Sequence[int]) -> dict[int, tuple]:
    """These systems' Find rows, worked out now from the galaxy tables. A
    system the galaxy does not hold gets none."""
    if not system_ids:
        return {}
    rows = connection.execute(find_rows_sql(schema), {
        "generation_id": generation_id, "system_ids": sorted({int(system_id) for system_id in system_ids})})
    return {int(row[1]): tuple(row) for row in rows}


def published_generation(connection: psycopg.Connection[Any]) -> str:
    """The published set of derived rows the Find table's rows belong to."""
    rows = connection.execute(GENERATION_SQL).fetchall()
    if len(rows) != 1:
        raise galaxy.Refused("there is not exactly one published set of Find rows")
    return rows[0][0]


def stored(connection: psycopg.Connection[Any], generation_id: str,
           system_ids: Sequence[int]) -> dict[int, tuple]:
    """The Find rows stored for these systems."""
    return {int(row[1]): tuple(row) for row in connection.execute(
        STORED_SQL, (generation_id, list(system_ids)))}


# -- the check ----------------------------------------------------------------


def _shown(value: Any) -> str:
    text = "nothing" if value is None else str(value)
    return text if len(text) <= 60 else text[:57] + "..."


@dataclass
class CheckReport:
    in_reach: int = 0
    sampled: int = 0
    # On the waiting list: left out.
    waiting: int = 0
    # No Find row stored, and of those, how many the new way builds a row for.
    not_stored: int = 0
    not_stored_built: int = 0
    compared: int = 0
    same: int = 0
    # A Find row stored, but the new way builds none: counted as different.
    not_built: int = 0
    different: int = 0
    by_column: Counter = field(default_factory=Counter)
    examples: list[str] = field(default_factory=list)
    # Bodies of the compared systems whose row holds no class of its own.
    classless: int = 0
    seconds: float = 0.0

    @property
    def agrees(self) -> bool:
        return self.compared > 0 and self.different == 0

    def lines(self) -> list[str]:
        def row(label: str, value: Any) -> str:
            return f"  {label:<52}{value:>12,}" if isinstance(value, int) else f"  {label:<52}{value:>12}"

        out = [
            row("Systems within 500 ly:", self.in_reach),
            row("Taken at random:", self.sampled),
            row("Left out, on the waiting list:", self.waiting),
            row("With no Find row stored:", self.not_stored),
        ]
        if self.not_stored:
            out.append(row("  of those, the new way builds a row for:", self.not_stored_built))
        out += [
            row("Compared:", self.compared),
            row("The same in every column compared:", self.same),
            row("Different:", self.different),
        ]
        if self.by_column:
            out.append("  Different, by column:")
            out += [f"    {column:<48}{count:>12,}" for column, count in sorted(
                self.by_column.items(), key=lambda item: (-item[1], item[0]))]
            out.append(f"  The first {len(self.examples)} differences (system, column: stored -> new):")
            out += [f"    {example}" for example in self.examples]
        out += [
            row("Bodies in them with no class of their own:", self.classless),
            row("Took:", duration(self.seconds)),
        ]
        if self.agrees:
            out.append("RESULT: every row compared is the same. The nightly work can be changed "
                       "to write Find rows this way.")
        elif self.compared == 0:
            out.append("RESULT: no row could be compared. Stop here: paste this to Claude.")
        else:
            out.append(f"RESULT: {self.different:,} of {self.compared:,} rows differ. Stop here: "
                       "paste this to Claude before anything else is changed.")
        return out


def _compare(report: CheckReport, system_id: int, theirs: tuple, ours: tuple | None) -> None:
    report.compared += 1
    if ours is None:
        report.not_built += 1
        report.different += 1
        report.by_column["(no row the new way)"] += 1
        if len(report.examples) < EXAMPLES:
            report.examples.append(f"{system_id}  no row the new way: the galaxy does not hold it")
        return
    differing = [index for index, column in enumerate(FIND_COLUMNS)
                 if column in COMPARED and theirs[index] != ours[index]]
    if not differing:
        report.same += 1
        return
    report.different += 1
    for index in differing:
        report.by_column[FIND_COLUMNS[index]] += 1
    for index in differing:
        if len(report.examples) >= EXAMPLES:
            break
        report.examples.append(f"{system_id}  {FIND_COLUMNS[index]}: "
                               f"{_shown(theirs[index])} -> {_shown(ours[index])}")


def check_batch(connection: psycopg.Connection[Any], target: galaxy.Target, generation_id: str,
                system_ids: Sequence[int], report: CheckReport) -> None:
    """Compare one batch, read in one snapshot of the database."""
    with connection.transaction():
        connection.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        waiting = ({int(row[0]) for row in connection.execute(WAITING_SQL, (list(system_ids),))}
                   if target.has_queue else set())
        report.waiting += len(waiting)
        asked = [system_id for system_id in system_ids if system_id not in waiting]
        theirs = stored(connection, generation_id, asked)
        ours = build(connection, target.schema, generation_id, asked)
        compared = [system_id for system_id in asked if system_id in theirs]
        if compared:
            report.classless += connection.execute(
                sql.SQL(CLASSLESS_SQL).format(schema=sql.Identifier(target.schema)),
                (compared,)).fetchone()[0]
    for system_id in asked:
        if system_id in theirs:
            _compare(report, system_id, theirs[system_id], ours.get(system_id))
        else:
            report.not_stored += 1
            report.not_stored_built += system_id in ours


def check(connection: psycopg.Connection[Any], *, limit: int = DEFAULT_SYSTEMS,
          progress: Callable[[str], None] | None = galaxy.say) -> CheckReport:
    """Build Find rows the new way for ``limit`` systems at random within
    500 ly and compare them with the rows stored. Writes nothing."""
    if not connection.autocommit:
        raise ValueError("the connection must be in autocommit mode")
    connection.execute("SET default_transaction_read_only = on")
    connection.execute(sql.SQL("SET statement_timeout = {}").format(sql.Literal(STATEMENT_TIMEOUT)))
    target = galaxy.preflight(connection, need_queue=False)
    report = CheckReport()
    started = time.monotonic()
    generation_id = published_generation(connection)
    system_ids, report.in_reach = sample(connection, limit)
    report.sampled = len(system_ids)
    last_note = time.monotonic()
    for start in range(0, len(system_ids), BATCH_SYSTEMS):
        batch = system_ids[start:start + BATCH_SYSTEMS]
        check_batch(connection, target, generation_id, batch, report)
        if progress is not None and time.monotonic() - last_note >= 60:
            last_note = time.monotonic()
            progress(f"  {start + len(batch):,} of {report.sampled:,} systems ...")
    report.seconds = time.monotonic() - started
    return report


# -- the nightly work ------------------------------------------------------------


@dataclass
class ApplyReport:
    systems_read: int = 0
    # What happened to each system whose Find row was written.
    added: int = 0
    changed: int = 0
    same: int = 0
    # Systems that kept their row and stay on the waiting list, and why.
    not_written: dict[int, str] = field(default_factory=dict)
    not_written_reasons: Counter = field(default_factory=Counter)
    still_waiting: int = 0
    seconds: float = 0.0
    stopped_early: bool = False
    # Where the database keeps reach: how it was brought up to date, how many
    # waiting systems were further than 500 ly, and how many systems in reach
    # had no Find row.
    reach_report: reach.ReachReport | None = None
    outside_reach: int = 0
    without_find_row: int = 0
    # Find's facts for each system (economy_facts), where reach is kept, and
    # its ranked lists across the band (economy_top), written afresh from them.
    facts: economy_facts.FactsReport | None = None
    lists: economy_top.ListsReport | None = None
    # The systems that sell claims, which the lists of what can be claimed go by.
    sellers: claim_sellers.SellersReport | None = None
    # Haul's list of goods, brought up to date from the file in the image.
    commodities: commodities.CommoditiesReport | None = None

    @property
    def written(self) -> int:
        return self.added + self.changed + self.same

    def as_dict(self) -> dict[str, Any]:
        found = {
            "systems_read": self.systems_read, "find_rows": self.written, "added": self.added,
            "changed": self.changed, "same": self.same, "not_written": len(self.not_written),
            "still_waiting": self.still_waiting, "seconds": round(self.seconds, 1),
            "stopped_early": self.stopped_early,
        }
        if self.reach_report is not None:
            found.update(reach=self.reach_report.as_dict(), outside_reach=self.outside_reach,
                         without_find_row=self.without_find_row)
        if self.facts is not None:
            found["economy_facts"] = self.facts.as_dict()
        if self.sellers is not None:
            found["claim_sellers"] = self.sellers.as_dict()
        if self.lists is not None:
            found["economy_lists"] = self.lists.as_dict()
        if self.commodities is not None:
            found["commodities"] = self.commodities.as_dict()
        return found

    def failures(self) -> list[str]:
        """What went wrong, a line for each part. A part that fails does not
        stop the others, but the run counts as failed, and these are the last
        lines it prints: the email about it holds those (deploy/report_in.py).
        A few odd systems, which stay as they were, are no failure."""
        found = []
        if self.commodities is not None and self.commodities.failed:
            found.append(f"Haul's list of goods is not up to date: {self.commodities.failed}.")
        unwritten = len(self.not_written) - self.not_written_reasons[UNKNOWN_CLASS]
        if galaxy.too_many(unwritten, self.systems_read + self.without_find_row):
            found.append(f"Find's rows: {unwritten:,} systems could not be written, and wait for the next run.")
        if self.facts is not None:
            facts = self.facts
            if galaxy.too_many(len(facts.failed), len(facts.failed) + facts.changed + facts.came_within_reach
                               + facts.filled):
                found.append(f"Find's facts could not be worked out for {len(facts.failed):,} systems, "
                             f"the first because of {next(iter(facts.failed.values()))}.")
            if facts.tidy_failed:
                found.append(f"Find's facts are not in order on disk, so searches near a system are slow: "
                             f"{facts.tidy_failed}.")
        if self.sellers is not None and self.sellers.failed:
            found.append(f"The systems that sell claims are not up to date: {self.sellers.failed}.")
        if self.lists is not None and self.lists.failed:
            found.append(f"Find's lists across the band are not up to date: {self.lists.failed}.")
        if self.lists is not None and self.lists.claimable_failed:
            found.append(f"Find's lists of what can be claimed now were not made: {self.lists.claimable_failed}.")
        return found

    def lines(self) -> list[str]:
        def row(label: str, number: int, note: str = "") -> str:
            return f"{label:<48}{number:>10,}" + (f"   {note}" if note else "")

        out = list(self.reach_report.lines()) if self.reach_report is not None else []
        if self.reach_report is not None:
            out.append(row(f"Taken off the waiting list, further than {reach.REACH_LY} ly:",
                           self.outside_reach, "(no Find row written)"))
        out.append(row("Systems taken from the waiting list:", self.systems_read,
                       "(stopped at the limit)" if self.stopped_early else ""))
        if self.reach_report is not None:
            out.append(row(f"Systems within {reach.REACH_LY} ly that had no Find row:",
                           self.without_find_row))
        out += [row("Find rows written:", self.written),
                row("  for systems that had none:", self.added),
                row("  changed:", self.changed),
                row("  the same as before:", self.same),
                row("  could not be written:", len(self.not_written), "(still waiting)")]
        for reason, count in self.not_written_reasons.most_common(8):
            out.append(f"      {count:,} x {reason}")
        for system_id, reason in list(self.not_written.items())[:5]:
            out.append(f"      for example system {system_id}: {reason}")
        if UNKNOWN_CLASS in self.not_written_reasons:
            out.append("      (Its rows were last written before migration 027, when classes began to be "
                       "kept.\n       The next galaxy update that lists the system fills them in.)")
        out.append(row("Systems still waiting:", self.still_waiting))
        if self.facts is not None:
            out += self.facts.lines()
        if self.sellers is not None:
            out += self.sellers.lines()
        if self.lists is not None:
            out += self.lists.lines()
        if self.commodities is not None:
            out += self.commodities.lines()
        minutes, seconds = divmod(int(self.seconds), 60)
        out.append(f"Took {minutes} min {seconds} s.")
        return out


def _write(connection: psycopg.Connection[Any], schema: str, generation_id: str,
           system_ids: Sequence[int]) -> tuple[dict[int, str], dict[int, str]]:
    """One transaction: write these systems' Find rows afresh from the galaxy
    tables and take them off the waiting list. Returns what happened to each
    one written ("added", "changed" or "same") and why each other one was not."""
    with connection.transaction():
        connection.execute(ANNOUNCE)
        # As the frozen builder ran its version of the query: for a batch,
        # compiling it would take longer than running it.
        connection.execute("SET LOCAL jit = off")
        before = stored(connection, generation_id, system_ids)
        built = build(connection, schema, generation_id, system_ids)
        classless = {int(row[0]) for row in connection.execute(
            sql.SQL(CLASSLESS_SYSTEMS_SQL).format(schema=sql.Identifier(schema)), (list(system_ids),))}
        held_back = {system_id: NOT_HELD if system_id not in built else UNKNOWN_CLASS
                     for system_id in system_ids if system_id not in built or system_id in classless}
        written = [system_id for system_id in system_ids if system_id not in held_back]
        if written:
            connection.execute(DELETE_SQL, (generation_id, written))
            with connection.cursor() as cursor, cursor.copy(COPY_SQL) as copy:
                for system_id in written:
                    copy.write_row(built[system_id])
            connection.execute(sql.SQL("DELETE FROM {} WHERE system_id64 = ANY(%s::bigint[])").format(
                sql.SQL(galaxy.QUEUE_TABLE)), (written,))
    compared = [index for index, column in enumerate(FIND_COLUMNS) if column in COMPARED]
    outcome = {}
    for system_id in written:
        if system_id not in before:
            outcome[system_id] = "added"
        elif any(before[system_id][index] != built[system_id][index] for index in compared):
            outcome[system_id] = "changed"
        else:
            outcome[system_id] = "same"
    return outcome, held_back


def write_batch(connection: psycopg.Connection[Any], schema: str, generation_id: str,
                system_ids: Sequence[int], report: ApplyReport, *, from_the_list: bool = True) -> None:
    """Write these systems' Find rows and take them off the waiting list.

    One transaction; if the database refuses a row, one transaction per system
    instead, so that only the system at fault stays on the waiting list.
    ``from_the_list`` is False for systems in reach that have no Find row,
    which are not on it.
    """
    if from_the_list:
        report.systems_read += len(system_ids)
    try:
        outcome, held_back = _write(connection, schema, generation_id, system_ids)
    except galaxy.ROW_ERRORS:
        # The database refused a row. Go again one system at a time.
        outcome, held_back = {}, {}
        for system_id in system_ids:
            try:
                one, kept = _write(connection, schema, generation_id, [system_id])
            except galaxy.ROW_ERRORS as error:
                one, kept = {}, {system_id: galaxy._database_reason(error)}
            outcome.update(one)
            held_back.update(kept)
    for kind in outcome.values():
        setattr(report, kind, getattr(report, kind) + 1)
    for system_id, reason in held_back.items():
        report.not_written[system_id] = reason
        report.not_written_reasons[reason] += 1


def apply_waiting(connection: psycopg.Connection[Any], *, limit: int | None = None,
                  progress: bool = True,
                  fill_minutes: float = economy_facts.FILL_MINUTES) -> ApplyReport:
    """Write Find rows for the systems on the waiting list, from the galaxy
    tables alone. See the top of this module.

    ``connection`` must be autocommit. Systems are taken in batches, one
    transaction each, so this can be stopped and started again at any point.
    Where reach is kept, Find's facts for each system are kept up to date
    beside the rows (``economy_facts``); the first fill of them carries on for
    up to ``fill_minutes`` at the end. Once a fill has finished, Find's ranked
    lists across the band are written afresh from the facts (``economy_top``).
    The systems that sell claims are brought up to date just before
    (``claim_sellers``), for the lists of what can be claimed now.
    Haul's list of goods is brought up to date from the file in the image
    first (``commodities``).
    """
    if not connection.autocommit:
        raise ValueError("the connection must be in autocommit mode")
    report = ApplyReport()
    started = time.monotonic()
    connection.execute(sql.SQL("SET statement_timeout = {}").format(sql.Literal(galaxy.STATEMENT_TIMEOUT)))
    connection.execute("SET lock_timeout = '60s'")
    target = galaxy.preflight(connection, need_queue=True)
    if not connection.execute("SELECT pg_try_advisory_lock(%s)", (galaxy.LOCK_KEY,)).fetchone()[0]:
        raise galaxy.UpdateError("a galaxy update or another nightly run is going on; this one did not start")
    try:
        report.commodities = commodities.keep(connection)
        generation_id = published_generation(connection)
        if reach.available(connection):
            report.reach_report = reach.update(connection, target, progress=progress)
            report.outside_reach = reach.drop_outside(connection)
            report.facts = (economy_facts.FactsReport() if economy_facts.available(connection)
                            else economy_facts.FactsReport(skipped=economy_facts.NOT_KEPT))
        take = sql.SQL("SELECT system_id64, changed_tables FROM {} WHERE system_id64 > %s "
                       "ORDER BY system_id64 LIMIT %s").format(sql.SQL(galaxy.QUEUE_TABLE))
        last, after = started, -1
        while True:
            size = galaxy.BATCH_SYSTEMS if limit is None else min(galaxy.BATCH_SYSTEMS, limit - report.systems_read)
            if size <= 0:
                report.stopped_early = True
                break
            rows = connection.execute(take, (after, size)).fetchall()
            if not rows:
                break
            after = rows[-1][0]
            batch = {int(system_id): list(tables) for system_id, tables in rows}
            # The rows, the facts and the taking off the list are one step. Where the
            # facts came after it, a stop in between left them old for good.
            with connection.transaction():
                write_batch(connection, target.schema, generation_id, list(batch), report)
                if report.facts is not None:
                    # A station coming or going changes none of the facts.
                    economy_facts.changed(
                        connection, target.schema,
                        [system_id for system_id, tables in batch.items() if set(tables) & set(galaxy.SCORING_TABLES)],
                        report.facts)
            if progress and time.monotonic() - last >= galaxy.PROGRESS_SECONDS:
                last = time.monotonic()
                galaxy.say(f"  ... {report.systems_read:,} systems taken from the waiting list, "
                           f"{report.written:,} Find rows written, {int(last - started) // 60} min")
        if report.reach_report is not None and not report.stopped_early:
            # Systems in reach with no Find row: ones that came within reach.
            missing = reach.without_find_row(connection, generation_id)
            report.without_find_row = len(missing)
            position = 0
            while position < len(missing):
                # A limit counts these systems too.
                size = galaxy.BATCH_SYSTEMS if limit is None else min(
                    galaxy.BATCH_SYSTEMS, limit - report.systems_read - position)
                if size <= 0:
                    report.stopped_early = True
                    break
                batch = missing[position:position + size]
                write_batch(connection, target.schema, generation_id, batch, report, from_the_list=False)
                position += len(batch)
                if progress and time.monotonic() - last >= galaxy.PROGRESS_SECONDS:
                    last = time.monotonic()
                    galaxy.say(f"  ... {position:,} of {len(missing):,} systems in reach "
                               f"without a Find row done, {int(last - started) // 60} min")
        if report.facts is not None and not report.stopped_early:
            economy_facts.carry_on(connection, target.schema, report.facts, minutes=fill_minutes,
                                   progress=progress)
            if report.facts.skipped is None:
                report.sellers = claim_sellers.update(connection, target.schema)
                report.lists = economy_top.rebuild(connection, progress=progress,
                                                   sellers_at=(report.sellers.worked_out_at
                                                               or claim_sellers.last_time(connection)))
        report.still_waiting = connection.execute(
            sql.SQL("SELECT count(*) FROM {}").format(sql.SQL(galaxy.QUEUE_TABLE))).fetchone()[0]
    finally:
        try:
            connection.execute("SELECT pg_advisory_unlock(%s)", (galaxy.LOCK_KEY,))
        except psycopg.Error:
            pass
    report.seconds = time.monotonic() - started
    return report


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m spansh_delta.find_rows",
        description="apply: write Find rows for the systems on the waiting list, from the galaxy "
                    "tables alone. check: build Find rows that way and compare them with the rows "
                    "stored; read only.")
    parser.add_argument("mode", choices=("apply", "check"))
    parser.add_argument("--limit", type=int, default=None,
                        help=f"apply: stop after this many systems. check: how many systems to take "
                             f"(default {DEFAULT_SYSTEMS:,})")
    args = parser.parse_args(argv)
    if args.limit is not None and args.limit < 1:
        galaxy.say("FAILED: --limit must be 1 or more")
        return 1
    connection = galaxy.connect()
    if connection is None:
        return galaxy.EXIT_NO_CONNECTION
    with connection:
        try:
            if args.mode == "apply":
                galaxy.say("Writing Find rows for the systems on the waiting list")
                written = apply_waiting(connection, limit=args.limit)
                for line in written.lines():
                    galaxy.say(line)
                if os.environ.get("EDFINDER_GALAXY_JSON") == "1":
                    galaxy.say("JSON " + json.dumps(written.as_dict(), sort_keys=True))
                return galaxy.ended(written.failures())
            limit = DEFAULT_SYSTEMS if args.limit is None else args.limit
            galaxy.say(f"Find rows built from the galaxy tables alone, compared with the rows stored, "
                       f"for {limit:,} systems at random within 500 ly. Read only.")
            report = check(connection, limit=limit)
        except galaxy.Refused as error:
            galaxy.say(f"REFUSED: {error}")
            return 2
        except (galaxy.UpdateError, ValueError, OSError, psycopg.Error) as error:
            galaxy.say(f"FAILED: {galaxy._reason(error) if isinstance(error, psycopg.Error) else error}")
            if args.mode == "check":
                galaxy.say("Nothing was changed.")
            return 1
    for line in report.lines():
        galaxy.say(line)
    galaxy.say("DONE: nothing was changed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
