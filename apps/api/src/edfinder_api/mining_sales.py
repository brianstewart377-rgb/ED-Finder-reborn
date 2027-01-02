"""What a member sold of what they mined, and the merits it gave: for a member who has ticked "Send my mining sales to
ED-Finder" in the EDMC plugin's settings (off to start with).

One row for each line of a market (``v3_private.mining_sale``, migration 071). Every statement here names the member whose
rows they are, so nobody can read another member's, and nothing is counted from several members' together.

**Once only.** A sale is known by the commander, the second, the good, and its number among the same good's in that second. So
one that comes twice, from two PCs with the same journals or again after days, is one row. Where the two differ, as each PC
knows only what it has seen, the row keeps what is known: where it was mined over "not known", and merits over none.

**A run** is what one commander sold in one docking. **How the system stood** is worked out here from what the game said on
arriving, by the same rule as in the plugin (edfinder_mining.py, ``Where.under_attack``) and on the page (sum.ts, ``standsOf``):
it is not kept as a word, so that a rule that changes changes the older runs as well.

**The member's own rates**, credits for one merit, are apart by that. Only sales count that are sure: all of it mined in one
system that is known, with merits, and sold where the players' rule says that it gives some. Of each kind the middle one of the
newest five runs, as in the plugin (``own_rate``); tests/test_mining_runs.py holds the two together.

Until migration 071 has been applied the table is missing; ``ready`` says so.
"""
from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import math
from typing import Any, Final, Literal, Optional
import uuid

import asyncpg
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from edfinder_api.haul import readings

TABLE: Final = "v3_private.mining_sale"
# Of each member the newest so many are kept; and so many come in one call.
KEPT_MOST: Final = 10_000
SALES_AT_ONCE: Final = 200
RUNS_MOST: Final = 50
READ_SECONDS: Final = 5

# The same figures as in the plugin, which says where they are from.
WEEK, TURN = timedelta(days=7), datetime(2026, 12, 31, 7, tzinfo=timezone.utc)
FIRST_DAY: Final = timedelta(days=1)
PRESSED_FROM, PRESSED_AT_LEAST, AHEAD_UNDER = 0.5, 10_000, 0.1
TELLS_FROM, RUNS_COUNTED, ALONE_WITHIN = 200_000, 5, 1.25
FREE_STATES: Final = ("Unoccupied", "Contested")

# How a system stood. "anothers": another power held it.
Stood = Literal["hard-pressed", "well-ahead", "not-known", "free", "anothers"]
PRESSED, AHEAD, NOT_KNOWN, FREE, ANOTHERS = "hard-pressed", "well-ahead", "not-known", "free", "anothers"
# What one member's sales gave where it was measured, and for a free system what follows from it.
USUAL: Final[Mapping[str, int]] = {PRESSED: 2_560, AHEAD: 4_100, FREE: 2_150}
MEASURED: Final = (PRESSED, AHEAD)

Text = Mapping[str, Any]


class Sale(BaseModel):
    """One sale, as the plugin sends it."""

    model_config = ConfigDict(extra="forbid", strict=True)

    at: str
    good: str = Field(pattern=r"^[a-z0-9_]{1,60}$")
    nth: int = Field(ge=1, le=100)
    tons: int = Field(ge=1, le=100_000)
    credits: int = Field(ge=1, le=10**12)
    system: int = Field(ge=1, le=readings.BIGINT_MAX)
    market: int = Field(ge=1, le=readings.BIGINT_MAX)
    station: str = Field(min_length=1, max_length=100)
    docked_at: str
    came_from: Literal["mined", "mixed", "carrier", "other-ship", "not-known"]
    mined_in: Optional[int] = Field(default=None, ge=1, le=readings.BIGINT_MAX)
    merits: Optional[int] = Field(default=None, ge=0, le=2**31 - 1)
    power: str = Field(min_length=1, max_length=60)
    rank: Optional[int] = Field(default=None, ge=0, le=1_000_000)
    holder: Optional[str] = Field(default=None, min_length=1, max_length=60)
    state: Optional[str] = Field(default=None, min_length=1, max_length=30)
    done_for: Optional[int] = Field(default=None, ge=0, le=readings.BIGINT_MAX)
    done_against: Optional[int] = Field(default=None, ge=0, le=readings.BIGINT_MAX)
    seen_at: Optional[str] = None

    @field_validator("station", "power", "holder", "state")
    @classmethod
    def _can_be_kept(cls, value: Optional[str]) -> Optional[str]:
        # PostgreSQL cannot hold this character.
        if value is not None and "\0" in value:
            raise ValueError("a character that cannot be kept")
        return value


COLUMNS: Final = ("sold_at", "good", "nth", "tons", "credits", "system_id64", "market_id", "station_name", "docked_at", "came_from",
                  "mined_in", "merits", "power", "power_rank", "holder", "power_state", "done_for", "done_against", "seen_at")
_TYPES: Final = ("timestamptz", "text", "smallint", "integer", "bigint", "bigint", "bigint", "text", "timestamptz", "text",
                 "bigint", "integer", "text", "integer", "text", "text", "bigint", "bigint", "timestamptz")


def row_of(said: Any) -> tuple[Any, ...]:
    """The row for one sale. ``ValueError`` with the reason where it cannot be kept."""
    try:
        sale = Sale.model_validate(said)
    except ValidationError as wrong:
        first = wrong.errors()[0]
        raise ValueError("%s: %s" % (".".join(map(str, first["loc"])) or "the sale", first["msg"])) from None
    if (sale.came_from == "mined") != (sale.mined_in is not None):
        raise ValueError("where it was mined does not go with where it came from")
    try:
        sold_at, docked_at = (readings.when({"timestamp": one}) for one in (sale.at, sale.docked_at))
        seen_at = None if sale.seen_at is None else readings.when({"timestamp": sale.seen_at})
    except readings.Refused as refused:
        raise ValueError(str(refused)) from None
    if docked_at > sold_at or sold_at.year < 2014 or docked_at.year < 2014:
        raise ValueError("its times cannot be right")
    return (sold_at, sale.good, sale.nth, sale.tons, sale.credits, sale.system, sale.market, sale.station, docked_at, sale.came_from,
            sale.mined_in, sale.merits, sale.power, sale.rank, sale.holder, sale.state, sale.done_for, sale.done_against, seen_at)


# Where one is there already: what is known stands over what is not, and merits over none. Nothing is written where nothing is new.
KEEP_SQL: Final = f"""
WITH said AS (
    SELECT * FROM unnest({", ".join(f"${number}::{kind}[]" for number, kind in enumerate(_TYPES, start=3))}) AS one({", ".join(COLUMNS)})
), kept AS (
    INSERT INTO v3_private.mining_sale AS held (owner_account_id, journal_fid, {", ".join(COLUMNS)})
    SELECT $1, $2, {", ".join(COLUMNS)} FROM said
    ON CONFLICT (owner_account_id, journal_fid, sold_at, good, nth) DO UPDATE
       SET came_from = CASE WHEN held.mined_in IS NULL AND excluded.mined_in IS NOT NULL THEN excluded.came_from ELSE held.came_from END,
           mined_in = coalesce(held.mined_in, excluded.mined_in),
           merits = CASE WHEN held.merits > 0 THEN held.merits ELSE coalesce(nullif(excluded.merits, 0), held.merits, excluded.merits) END,
           power_rank = coalesce(held.power_rank, excluded.power_rank)
     WHERE (held.mined_in IS NULL AND excluded.mined_in IS NOT NULL)
        OR (coalesce(held.merits, 0) = 0 AND (excluded.merits > 0 OR (held.merits IS NULL AND excluded.merits = 0)))
        OR (held.power_rank IS NULL AND excluded.power_rank IS NOT NULL)
    RETURNING (xmax = 0) AS new
)
SELECT count(*) FILTER (WHERE new) AS new, count(*) AS written FROM kept
"""
TRIM_SQL: Final = """
DELETE FROM v3_private.mining_sale one
 WHERE one.owner_account_id = $1 AND (one.journal_fid, one.sold_at, one.good, one.nth) IN (
       SELECT old.journal_fid, old.sold_at, old.good, old.nth FROM v3_private.mining_sale old
        WHERE old.owner_account_id = $1 ORDER BY old.sold_at DESC, old.journal_fid, old.good, old.nth OFFSET $2)
"""


async def ready(conn: Any) -> bool:
    """Whether migration 071 has made the table."""
    return bool(await conn.fetchval("SELECT to_regclass($1) IS NOT NULL", TABLE))


async def keep(conn: asyncpg.Connection, account_id: uuid.UUID, fid: str, rows: Sequence[tuple[Any, ...]]) -> tuple[int, int]:
    """Keep these sales of one commander's. How many were new, and how many rows were written. Inside a transaction."""
    # One statement cannot write a row twice.
    once = {(row[0], row[1], row[2]): row for row in rows}
    if not once:
        return 0, 0
    # Two PCs at the same moment, each with the same sales in another order.
    await conn.execute("SELECT pg_advisory_xact_lock(hashtext('mining ' || $1::text)::bigint)", str(account_id))
    found = await conn.fetchrow(KEEP_SQL, account_id, fid, *map(list, zip(*(once[key] for key in sorted(once)), strict=True)))
    if found["new"]:
        await conn.execute(TRIM_SQL, account_id, KEPT_MOST)
    return found["new"], found["written"]


async def forget(conn: Any, account_id: uuid.UUID) -> int:
    """Delete all of the member's. How many rows went."""
    return int((await conn.execute("DELETE FROM v3_private.mining_sale WHERE owner_account_id = $1", account_id)).split()[-1])


# -- a run, and what it says of the rate ---------------------------------------------------------


def turn_before(at: datetime) -> datetime:
    """The Thursday at 7 in the morning, UTC, at which the week of ``at`` began."""
    return TURN + math.floor((at - TURN) / WEEK) * WEEK


def stood(sale: Text) -> Stood:
    """How the system stood when it was sold (of a run its first sale says), by what the game said on arriving."""
    holder, state = sale["holder"], sale["power_state"]
    if holder is None or state in FREE_STATES:
        return FREE
    if holder != sale["power"]:
        return ANOTHERS
    seen, gained, lost = sale["seen_at"], sale["done_for"], sale["done_against"]
    if seen is None or gained is None or lost is None:
        return NOT_KNOWN
    began = turn_before(seen)
    # Of the week before, or of this one's first day: then the two figures say nothing.
    if began != turn_before(sale["sold_at"]) or seen - began < FIRST_DAY:
        return NOT_KNOWN
    if lost == 0 or lost < gained * AHEAD_UNDER:
        return AHEAD
    return PRESSED if lost >= max(PRESSED_AT_LEAST, gained * PRESSED_FROM) else NOT_KNOWN


def sure(sale: Text, how: Stood) -> bool:
    """Whether its merits say what a sale gives: mined in one system that is known, and sold where such goods give some."""
    return bool(sale["merits"]) and sale["mined_in"] is not None and (sale["mined_in"] != sale["system_id64"]) == (how == FREE)


@dataclass(frozen=True)
class Taught:
    """What one run says of the rate."""
    at: datetime
    system: int
    power: str
    stood: Stood
    credits: int
    merits: int
    sales: int

    @property
    def rate(self) -> int:
        # Never 0: it is divided by.
        return max(1, round(self.credits / self.merits))


def taught(sales: Sequence[Text]) -> Optional[Taught]:
    """Of one run. None where it says nothing: no sale of it is sure, or so little was sold that whole merits round it away."""
    how = stood(sales[0])
    clean = [sale for sale in sales if sure(sale, how)]
    credits_, merits = sum(sale["credits"] for sale in clean), sum(sale["merits"] for sale in clean)
    if how == NOT_KNOWN or credits_ < TELLS_FROM:
        return None
    return Taught(sales[0]["docked_at"], sales[0]["system_id64"], sales[0]["power"], how, credits_, merits, len(clean))


def _apart(one: float, other: float) -> float:
    return max(one / other, other / one)


@dataclass(frozen=True)
class Rate:
    # Under which power it was learnt: what a power favours is its own.
    power: str
    stood: Stood
    credits_a_merit: int
    # Of the runs that were counted.
    least: int
    most: int
    runs: int
    newest_at: datetime


def rate_of(runs: Iterable[Taught], power: str, how: Stood) -> Optional[Rate]:
    """The middle one of the newest runs of that kind for that power; of two in the middle the one nearer to the usual. A single sale with no
    other run beside it is not gone by where it is far from what was measured: another thing's merits can have come with it."""
    newest = sorted((one for one in runs if (one.power, one.stood) == (power, how)), key=lambda one: one.at)[-RUNS_COUNTED:]
    if not newest or (len(newest) == 1 and newest[0].sales < 2 and how in MEASURED and _apart(newest[0].rate, USUAL[how]) > ALONE_WITHIN):
        return None
    rates = sorted(one.rate for one in newest)
    middle = min(rates[(len(rates) - 1) // 2:len(rates) // 2 + 1], key=lambda rate: _apart(rate, USUAL.get(how, USUAL[FREE])))
    return Rate(power, how, middle, rates[0], rates[-1], len(rates), newest[-1].at)


KINDS: Final[tuple[Stood, ...]] = (PRESSED, AHEAD, FREE, ANOTHERS)


def rates_of(runs: Sequence[Taught]) -> list[Rate]:
    return [found for power in sorted({one.power for one in runs}) for how in KINDS
            if (found := rate_of(runs, power, how)) is not None]


# -- what is asked -------------------------------------------------------------------------------

# The newest runs, and with them any of the same second as the last: two commanders can dock at once.
RUNS_SQL: Final = f"""
WITH runs AS (
    SELECT one.journal_fid, one.docked_at, one.market_id
      FROM v3_private.mining_sale one
     WHERE one.owner_account_id = $1 AND ($2::timestamptz IS NULL OR one.docked_at < $2)
     GROUP BY one.docked_at, one.journal_fid, one.market_id
     ORDER BY one.docked_at DESC
     FETCH FIRST ($3::integer) ROWS WITH TIES
)
SELECT sale.journal_fid, {", ".join("sale." + column for column in COLUMNS)}, good.display_name AS good_name,
       (SELECT commander.commander_name FROM v3_identity.commander_external_identity known
          JOIN v3_identity.commander commander USING (commander_id) WHERE known.subject = sale.journal_fid LIMIT 1) AS commander
  FROM runs
  JOIN v3_private.mining_sale sale ON sale.owner_account_id = $1 AND sale.docked_at = runs.docked_at
       AND sale.journal_fid = runs.journal_fid AND sale.market_id = runs.market_id
  LEFT JOIN v3_vocab.commodity good ON good.symbol = sale.good
 ORDER BY sale.docked_at DESC, sale.journal_fid, sale.market_id, sale.sold_at, sale.good, sale.nth
"""
OLDER_SQL: Final = "SELECT EXISTS (SELECT 1 FROM v3_private.mining_sale WHERE owner_account_id = $1 AND docked_at < $2)"
# What the rates need of every sale there is: at most KEPT_MOST rows.
TAUGHT_SQL: Final = """
SELECT journal_fid, market_id, docked_at, sold_at, system_id64, credits, merits, mined_in, power, holder, power_state, done_for, done_against, seen_at
  FROM v3_private.mining_sale
 WHERE owner_account_id = $1 AND merits > 0 AND mined_in IS NOT NULL
 ORDER BY docked_at, journal_fid, market_id, sold_at
"""
ALL_SQL: Final = """
SELECT count(*) AS sales, count(DISTINCT (docked_at, journal_fid, market_id)) AS runs, coalesce(sum(tons), 0)::bigint AS tons,
       coalesce(sum(credits), 0)::bigint AS credits, coalesce(sum(merits), 0)::bigint AS merits,
       count(*) FILTER (WHERE merits IS NULL) AS merits_not_known
  FROM v3_private.mining_sale WHERE owner_account_id = $1
"""
NAMES_SQL: Final = "SELECT id64, name FROM {schema}.systems WHERE id64 = ANY($1::bigint[])"


def in_runs(rows: Iterable[Text]) -> list[list[Text]]:
    found: dict[tuple[Any, ...], list[Text]] = {}
    for row in rows:
        found.setdefault((row["docked_at"], row["journal_fid"], row["market_id"]), []).append(row)
    return list(found.values())


@dataclass(frozen=True)
class Runs:
    runs: list[list[Text]]
    # There are older ones.
    more: bool
    all: Text
    names: Mapping[int, str]


async def my_runs(conn: asyncpg.Connection, schema: str, account_id: uuid.UUID, before: Optional[datetime], most: int) -> Runs:
    runs = in_runs(await conn.fetch(RUNS_SQL, account_id, before, most))
    # Those of one second are all here: the next question begins before it.
    more = bool(runs) and await conn.fetchval(OLDER_SQL, account_id, runs[-1][0]["docked_at"])
    systems = {number for run in runs for sale in run for number in (sale["system_id64"], sale["mined_in"]) if number is not None}
    names = {row["id64"]: row["name"] for row in await conn.fetch(NAMES_SQL.format(schema=schema), sorted(systems))} if systems else {}
    return Runs(runs, more, await conn.fetchrow(ALL_SQL, account_id), names)


@dataclass(frozen=True)
class Here:
    """Their rate in one system."""
    system: int
    rate: Rate


async def my_rates(conn: asyncpg.Connection, account_id: uuid.UUID) -> tuple[list[Rate], list[Here]]:
    """By the power and how the system stood, and the same for each system they sold in, the newest first."""
    runs = [one for one in map(taught, in_runs(await conn.fetch(TAUGHT_SQL, account_id))) if one is not None]
    here = [Here(system, rate) for system in {one.system for one in runs} for rate in rates_of([one for one in runs if one.system == system])]
    return rates_of(runs), sorted(here, key=lambda one: (one.rate.newest_at, one.system), reverse=True)


