"""Time the planner's economy rules on this machine's own galaxy. Read only.

    python -m spansh_delta.speed_trial run [--limit N]

The ratings rebuild ("Ratings rebuild — design", build step 1) works out, for
every body of a system, three facts from the planner's own rulebook code
(``edfinder_api.cpe``): what a colony port there would start with, what the
best facility of each of the seven economies would add to it, and what other
economies that port would have. Then, for each economy and each pair of
economies, the system's best body. Nothing of that is stored yet. Before it is
built, this times it here, in two parts:

  reading      each system's bodies, rings and signals from the galaxy tables
               alone: no Ratings V4 table. 500 systems at a time.
  working out  the facts and the best bodies, in Python, in one process.

It takes N systems (20,000 unless told otherwise) at random from those within
500 ly of an inhabited system (``v3_state.system_reach``, migration 028), the
same ones for the same N while reach stays the same, and says how long a
night's run and a run over every system within 500 ly would take. Both
figures are the most they would take: a night's systems are counted as if all
the reading were for them, and a run over everything would read in order,
which is quicker than this random sample.

Nothing is written. Every statement is a SELECT, and the connection is read
only.
"""

from __future__ import annotations

import argparse
from collections.abc import Callable, Iterator, Sequence
from dataclasses import dataclass
import random
import resource
import sys
import time
from typing import Any

import psycopg
from psycopg import sql

from edfinder_api.cpe.body_facts import (
    ECONOMIES,
    PAIRS,
    BodyFacts,
    best_for_pair,
    purest,
    strongest,
)
# The reading and the planner's inputs are the API's own (find_inputs.py):
# Find's search works a page's cards out again by the same code. The names are
# kept here for the nightly scoring and the tests that use them.
from edfinder_api.find_inputs import (  # noqa: F401
    BODIES_SQL,
    RINGS_SQL,
    SIGNALS_SQL,
    PlannerInputs,
    SystemRows,
    facts_for,
    gather,
    mechanics,
    planner_inputs,
)

from .apply import EXIT_NO_CONNECTION, Refused, _reason, connect, preflight, say

DEFAULT_SYSTEMS = 20_000
BATCH_SYSTEMS = 500
# The sample is the same for the same N, as long as reach is the same.
SEED = 22_112_026
# A night's run: what the nightly scoring has taken on the Pi so far is about
# 200,000 systems (207,644 on 14 November 2026). Shown at half and twice that.
NIGHTS = (100_000, 200_000, 400_000)
# The Pi has four cores.
PROCESSES = 4
STATEMENT_TIMEOUT = "5min"

REACH_SQL = "SELECT systems FROM v3_state.reach_log ORDER BY reach_id DESC LIMIT 1"
SAMPLE_SQL = (
    "SELECT system_id64 FROM v3_state.system_reach TABLESAMPLE BERNOULLI (%s) REPEATABLE (%s)"
)


# -- reading ------------------------------------------------------------------


def _rows(connection: psycopg.Connection[Any], statement: str, schema: str,
          system_ids: Sequence[int]) -> Iterator[dict[str, Any]]:
    cursor = connection.execute(
        sql.SQL(statement).format(schema=sql.Identifier(schema), ids=sql.Placeholder()),
        (list(system_ids),))
    names = [column.name for column in cursor.description]
    for row in cursor:
        yield dict(zip(names, row, strict=True))


def read(connection: psycopg.Connection[Any], schema: str,
         system_ids: Sequence[int]) -> dict[int, SystemRows]:
    """These systems' bodies, rings and signals, from the galaxy tables."""
    return gather(
        system_ids,
        list(_rows(connection, BODIES_SQL, schema, system_ids)),
        list(_rows(connection, RINGS_SQL, schema, system_ids)),
        list(_rows(connection, SIGNALS_SQL, schema, system_ids)))


# -- working out ---------------------------------------------------------------


def best_bodies(facts: Sequence[BodyFacts]) -> tuple[
        dict[str, tuple[str | None, str | None]], dict[str, str | None]]:
    """What Find will keep for one system: per economy, its strongest and its
    purest body; per pair, its best body (None: no body suits)."""
    def ref(found: BodyFacts | None) -> str | None:
        return found.body_ref if found else None

    singles = {name: (ref(strongest(facts, name)), ref(purest(facts, name))) for name in ECONOMIES}
    pairs = {f"{first}+{second}": ref(best_for_pair(facts, first, second)) for first, second in PAIRS}
    return singles, pairs


# -- the trial -------------------------------------------------------------------


@dataclass
class Trial:
    in_reach: int = 0
    sampled: int = 0
    with_bodies: int = 0
    bodies: int = 0
    most_bodies: int = 0
    picking_seconds: float = 0.0
    reading_seconds: float = 0.0
    working_seconds: float = 0.0
    working_seconds_with_bodies: float = 0.0
    slowest_seconds: float = 0.0
    slowest_bodies: int = 0
    failed: int = 0
    first_failure: str = ""
    memory_mb: float = 0.0

    def lines(self) -> list[str]:
        def per(seconds: float, count: int) -> float:
            """Per 1,000 systems."""
            return 1000 * seconds / count if count else 0.0

        share = 100 * self.with_bodies / self.sampled if self.sampled else 0.0
        out = [
            f"Systems within 500 ly: {self.in_reach:,}. Sample: {self.sampled:,}, "
            f"picked in {self.picking_seconds:.1f} s.",
            f"  With bodies known: {self.with_bodies:,} ({share:.0f}%), "
            f"{self.bodies:,} bodies in all, at most {self.most_bodies:,} in one system.",
            f"Reading (galaxy tables only, {BATCH_SYSTEMS} systems at a time): "
            f"{self.reading_seconds:.1f} s, {per(self.reading_seconds, self.sampled):.2f} s "
            "per 1,000 systems.",
            f"Working out (one process): {self.working_seconds:.1f} s, "
            f"{per(self.working_seconds, self.sampled):.2f} s per 1,000 systems, "
            f"{per(self.working_seconds_with_bodies, self.with_bodies):.2f} s per 1,000 with bodies.",
            f"  Slowest system: {self.slowest_seconds:.2f} s ({self.slowest_bodies:,} bodies).",
            f"  Could not be worked out: {self.failed:,}" + (
                f" (the first: {self.first_failure})" if self.failed else "") + ".",
            f"Most memory used: {self.memory_mb:,.0f} MB.",
            "",
        ]
        if not self.with_bodies:
            return [*out, "No sampled system has bodies, so there is nothing to estimate from."]
        night = (self.reading_seconds + self.working_seconds_with_bodies) / self.with_bodies
        out.append("A night's changed systems (they have bodies), at most, in one process:")
        out += [f"  {count:>9,} systems: {duration(count * night)}" for count in NIGHTS]
        every = (self.reading_seconds + self.working_seconds) / self.sampled * self.in_reach
        out.append(f"Every system within 500 ly ({self.in_reach:,}): at most {duration(every)} "
                   f"in one process, {duration(every / PROCESSES)} in {PROCESSES} at once if the "
                   "database keeps up.")
        return out


def duration(seconds: float) -> str:
    minutes = round(seconds / 60)
    if minutes < 1:
        return "under a minute"
    days, minutes = divmod(minutes, 24 * 60)
    hours, minutes = divmod(minutes, 60)
    parts = [f"{days} d"] if days else []
    if hours or days:
        parts.append(f"{hours} h")
    parts.append(f"{minutes} min")
    return " ".join(parts)


def sample(connection: psycopg.Connection[Any], limit: int) -> tuple[list[int], int]:
    """``limit`` systems at random from those within 500 ly, and how many
    there are."""
    if connection.execute("SELECT to_regclass('v3_state.system_reach')").fetchone()[0] is None:
        raise Refused("this database does not keep reach (migration 028), so there are no "
                      "systems within 500 ly to take a sample of")
    found = connection.execute(REACH_SQL).fetchone()
    if found is None or not found[0]:
        raise Refused("reach has not been worked out yet: python3 galaxy_update.py reach")
    in_reach = int(found[0])
    # A little over what is needed; more if chance gave too few.
    percent = min(100.0, 100.0 * 1.5 * limit / in_reach)
    while True:
        ids = sorted(row[0] for row in connection.execute(SAMPLE_SQL, (percent, SEED)))
        if len(ids) >= limit or percent >= 100.0:
            break
        percent = min(100.0, percent * 2)
    chosen = random.Random(SEED).sample(ids, min(limit, len(ids)))
    return sorted(chosen), in_reach


def run(connection: psycopg.Connection[Any], *, limit: int = DEFAULT_SYSTEMS,
        progress: Callable[[str], None] | None = say) -> Trial:
    """Time the reading and the working out for ``limit`` systems."""
    connection.execute("SET default_transaction_read_only = on")
    connection.execute(sql.SQL("SET statement_timeout = {}").format(sql.Literal(STATEMENT_TIMEOUT)))
    target = preflight(connection, need_queue=False)
    trial = Trial()
    started = time.perf_counter()
    system_ids, trial.in_reach = sample(connection, limit)
    trial.picking_seconds = time.perf_counter() - started
    trial.sampled = len(system_ids)
    last_note = time.monotonic()
    for start in range(0, len(system_ids), BATCH_SYSTEMS):
        batch = system_ids[start:start + BATCH_SYSTEMS]
        began = time.perf_counter()
        found = read(connection, target.schema, batch)
        trial.reading_seconds += time.perf_counter() - began
        for system_id in batch:
            rows = found[system_id]
            began = time.perf_counter()
            try:
                best_bodies(facts_for(planner_inputs(rows)))
            except (ArithmeticError, LookupError, TypeError, ValueError) as error:
                trial.failed += 1
                trial.first_failure = trial.first_failure or f"system {system_id}: {type(error).__name__}"
            took = time.perf_counter() - began
            trial.working_seconds += took
            count = sum(1 for body in rows.bodies if body["lifecycle_state"] == "ACTIVE")
            if count:
                trial.with_bodies += 1
                trial.bodies += count
                trial.most_bodies = max(trial.most_bodies, count)
                trial.working_seconds_with_bodies += took
            if took > trial.slowest_seconds:
                trial.slowest_seconds, trial.slowest_bodies = took, count
        if progress is not None and time.monotonic() - last_note >= 60:
            last_note = time.monotonic()
            progress(f"  {start + len(batch):,} of {trial.sampled:,} systems ...")
    trial.memory_mb = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024
    return trial


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m spansh_delta.speed_trial",
        description="Time the planner's economy rules on this machine's galaxy. Read only.")
    parser.add_argument("mode", choices=("run",))
    parser.add_argument("--limit", type=int, default=DEFAULT_SYSTEMS,
                        help=f"how many systems to take (default {DEFAULT_SYSTEMS:,})")
    args = parser.parse_args(argv)
    if args.limit < 1:
        say("FAILED: --limit must be 1 or more")
        return 1
    connection = connect()
    if connection is None:
        return EXIT_NO_CONNECTION
    with connection:
        say(f"Speed trial of the planner's economy rules, on {args.limit:,} systems. Read only.")
        try:
            trial = run(connection, limit=args.limit)
        except Refused as error:
            say(f"REFUSED: {error}")
            return 2
        except psycopg.Error as error:
            say(f"FAILED: {_reason(error)}")
            say("Nothing was changed.")
            return 1
    for line in trial.lines():
        say(line)
    say("DONE: nothing was changed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
