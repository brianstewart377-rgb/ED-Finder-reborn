"""Each system's Find row, from the galaxy tables alone. Ratings rebuild, step 8.

    python -m spansh_delta.find_rows check [--limit N]    read only

Find by economy and the system-name search read one row per system from the
Find table (``v3_derived.system_search``): its name and place, its main star,
its body and station counts, and the counts Find's body filters use. The
nightly scoring writes that row with the frozen Ratings V4 builder's query
(``scripts/v3_system_search.py``, through ``scores.find_rows_sql``), which
takes three things from Ratings V4's own tables. ``find_rows_sql`` is the same
query with each of them taken from the galaxy tables instead ("Ratings
rebuild — design", "Step 8, the last part: freeing Find from Ratings V4"):

  * Which systems get a row: those asked for that the galaxy holds. The
    frozen query takes those with a row in ``system_rating_vector``.
  * The body count: the system row's own count (``systems.loaded_body_count``).
    Ratings V4's row holds a copy of that very column.
  * Each body's class, for the main star and the count of each kind of body:
    the body row's own (``bodies.body_class``, migration 027). The nightly
    scoring takes the class it gives Ratings V4 from there, and the copy to
    the Pi filled that column from Ratings V4's rows. A row with no class
    counts as its plain type, as Ratings V4 counts a body Spansh gives no
    sub-type for. Whether a body can be terraformed, and its star class, are
    read from the body row, as Ratings V4 reads them. Only the bodies Ratings
    V4 keeps a row for are counted: not retired or missing, and not
    barycentres or belt clusters.
  * Ratings V4's own two numbers, completeness and confidence, which nothing
    reads any more, are 0.

Every other column is worked out exactly as the frozen query works it out.

``check`` writes nothing. It takes systems at random from those within 500 ly
(the speed trial's sample: ``speed_trial.sample``), leaves out the ones on the
waiting list for new scores (their stored rows are due to be written again),
and for the rest builds each row the new way and compares it with the row
stored, column by column, leaving out completeness and confidence. Each batch
is read in one snapshot of the database, so a row is never compared with one
written after it. The connection is read only.
"""

from __future__ import annotations

import argparse
from collections import Counter
from dataclasses import dataclass, field
import sys
import time
from typing import Any, Callable, Sequence

import psycopg
from psycopg import sql

from . import apply as galaxy
from .speed_trial import duration, sample

# The Find table's columns, in the order of the frozen builder's insert
# (scores.FIND_COLUMNS; a test holds the two together).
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

# The frozen query (scripts/v3_system_search.py, projection_query_sql), with
# its system list, body count and body classes taken from the galaxy tables.
# Only {schema} is an identifier; the systems and the generation are named
# parameters.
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
CLASSLESS_SQL = """SELECT count(*) FROM {schema}.bodies b
  LEFT JOIN v3_vocab.body_type bt ON bt.body_type_id = b.body_type_id
 WHERE b.system_id64 = ANY(%s::bigint[]) AND b.lifecycle_state = 'ACTIVE'
   AND (bt.public_code IS NULL OR bt.public_code NOT IN ('barycentre', 'belt_cluster'))
   AND b.body_class IS NULL"""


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
            row("Left out, on the waiting list for new scores:", self.waiting),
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


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m spansh_delta.find_rows",
        description="Build Find rows from the galaxy tables alone and compare them with "
                    "the rows stored. Read only.")
    parser.add_argument("mode", choices=("check",))
    parser.add_argument("--limit", type=int, default=DEFAULT_SYSTEMS,
                        help=f"how many systems to take (default {DEFAULT_SYSTEMS:,})")
    args = parser.parse_args(argv)
    if args.limit < 1:
        galaxy.say("FAILED: --limit must be 1 or more")
        return 1
    connection = galaxy.connect()
    if connection is None:
        return galaxy.EXIT_NO_CONNECTION
    with connection:
        galaxy.say(f"Find rows built from the galaxy tables alone, compared with the rows stored, "
                   f"for {args.limit:,} systems at random within 500 ly. Read only.")
        try:
            report = check(connection, limit=args.limit)
        except galaxy.Refused as error:
            galaxy.say(f"REFUSED: {error}")
            return 2
        except psycopg.Error as error:
            galaxy.say(f"FAILED: {galaxy._reason(error)}")
            galaxy.say("Nothing was changed.")
            return 1
    for line in report.lines():
        galaxy.say(line)
    galaxy.say("DONE: nothing was changed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
