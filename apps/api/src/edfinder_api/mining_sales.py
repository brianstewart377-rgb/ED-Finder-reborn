"""What a member sold of what they mined, and the merits it gave: for a member who has ticked "Send my mining sales to
ED-Finder" in the EDMC plugin's settings (off to start with).

One row for each line of a market (``v3_private.mining_sale``, migration 071). Every statement here names the member whose
rows they are, so nobody can read another member's, and nothing is counted from several members' together.

**Once only.** A sale is known by the commander, the second, the good, and its number among the same good's in that second. So
one that comes twice, from two PCs with the same journals or again after days, is one row. Where the two differ, as each PC
knows only what it has seen, the row keeps what is known: where it was mined over "not known", and merits over none.

**A run** is what one commander sold in one docking.

**The member's own rates**, credits for one merit: one for each system they sold in, and one for all that are alike. Which those are
is worked out here from what the game said on arriving and the member's rank, by the same rule as in the plugin (edfinder_mining.py,
``kind_of``) and on the page (sum.ts). It is not kept as a word, so that a rule that changes changes the older runs as well: the first
one went by what was done for and against the system, and a member's sales disproved it within two days. Only sales count that are
sure: all of it mined in one system that is known, with merits, and sold where the players' rule says that it gives some. Of each kind
the middle one of the newest five runs, as in the plugin (``own_rate``); tests/test_mining_runs.py holds the two together.

Until migration 071 has been applied the table is missing; ``ready`` says so.
"""
from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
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
PAST_FROM, FAR_PAST_FROM, HIGH_RANK = 1.0, 3.0, 85
TELLS_FROM, RUNS_COUNTED, ALONE_WITHIN = 200_000, 5, 1.25
FREE_STATES: Final = ("Unoccupied", "Contested")

# Whose system it was: that of the power they were pledged to, nobody's, or another power's.
Stood = Literal["own", "free", "anothers"]
OWN, FREE, ANOTHERS = "own", "free", "anothers"
# What a run says of other systems. Of their own power's: one near its level, the same by a member of a high rank, and one far past it
# by such a member.
Alike = Literal["usual", "high-rank", "far-past", "free", "anothers"]
USUAL, HIGH, FAR = "usual", "high-rank", "far-past"
# What one member's sales gave, the fewest and the most: where there is nothing it was never measured.
SEEN: Final[Mapping[str, tuple[int, int]]] = {USUAL: (2_560, 2_560), HIGH: (2_560, 4_100), FAR: (4_100, 4_100), OWN: (2_560, 4_100)}
# Nobody's sale in a free system is known: by Frontier's percentages it takes no more than this. Only to choose between two of their own.
FREE_RATE: Final = 2_200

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
    # How far the system was from its level to the next: 1 is all of it, and below 0 it was short of its level.
    progress: Optional[float] = Field(default=None, ge=-1, le=100, allow_inf_nan=False)
    seen_at: Optional[str] = None

    @field_validator("station", "power", "holder", "state")
    @classmethod
    def _can_be_kept(cls, value: Optional[str]) -> Optional[str]:
        # PostgreSQL cannot hold this character.
        if value is not None and "\0" in value:
            raise ValueError("a character that cannot be kept")
        return value


COLUMNS: Final = ("sold_at", "good", "nth", "tons", "credits", "system_id64", "market_id", "station_name", "docked_at", "came_from",
                  "mined_in", "merits", "power", "power_rank", "holder", "power_state", "done_for", "done_against", "progress", "seen_at")
_TYPES: Final = ("timestamptz", "text", "smallint", "integer", "bigint", "bigint", "bigint", "text", "timestamptz", "text",
                 "bigint", "integer", "text", "integer", "text", "text", "bigint", "bigint", "double precision", "timestamptz")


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
            sale.mined_in, sale.merits, sale.power, sale.rank, sale.holder, sale.state, sale.done_for, sale.done_against, sale.progress, seen_at)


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


def stood(sale: Text) -> Stood:
    """Whose system it was when it was sold (of a run its first sale says), by what the game said on arriving."""
    if sale["holder"] is None or sale["power_state"] in FREE_STATES:
        return FREE
    return OWN if sale["holder"] == sale["power"] else ANOTHERS


def alike(sale: Text) -> Optional[Alike]:
    """Of which other systems it says what a sale gives. None: of that one alone."""
    whose, progress, high = stood(sale), sale["progress"], (sale["power_rank"] or 0) >= HIGH_RANK
    if whose != OWN:
        return whose
    if progress is not None and progress < PAST_FROM:
        return HIGH if high else USUAL
    return FAR if high and progress is not None and progress >= FAR_PAST_FROM else None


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
    alike: Optional[Alike]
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
    if credits_ < TELLS_FROM:
        return None
    return Taught(sales[0]["docked_at"], sales[0]["system_id64"], sales[0]["power"], how, alike(sales[0]), credits_, merits, len(clean))


def _apart(one: float, other: float) -> float:
    return max(one / other, other / one)


@dataclass(frozen=True)
class Rate:
    # Under which power it was learnt: what a power favours is its own.
    power: str
    stood: Stood | Alike
    credits_a_merit: int
    # Of the runs that were counted.
    least: int
    most: int
    runs: int
    newest_at: datetime


def rate_of(runs: Iterable[Taught], power: str, how: Stood | Alike) -> Optional[Rate]:
    """The middle one of the newest of these runs, all of one kind; of two in the middle the one nearer to the usual. A single sale with no
    other run beside it is not gone by where it is far from what was measured: another thing's merits can have come with it."""
    newest = sorted(runs, key=lambda one: one.at)[-RUNS_COUNTED:]
    if not newest:
        return None
    rates, (low, high) = sorted(one.rate for one in newest), SEEN.get(how, (FREE_RATE, FREE_RATE))
    if len(newest) == 1 and newest[0].sales < 2 and how in SEEN and max(low / rates[0], rates[0] / high) > ALONE_WITHIN:
        return None
    middle = min(rates[(len(rates) - 1) // 2:len(rates) // 2 + 1], key=lambda rate: _apart(rate, low))
    return Rate(power, how, middle, rates[0], rates[-1], len(rates), newest[-1].at)


def rates_of(runs: Iterable[Taught]) -> list[Rate]:
    """For all systems that are alike, by the power."""
    kinds: dict[tuple[str, Alike], list[Taught]] = {}
    for one in runs:
        if one.alike is not None:
            kinds.setdefault((one.power, one.alike), []).append(one)
    return [found for (power, how), these in sorted(kinds.items()) if (found := rate_of(these, power, how)) is not None]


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
SELECT journal_fid, market_id, docked_at, sold_at, system_id64, credits, merits, mined_in, power, holder, power_state, power_rank, progress
  FROM v3_private.mining_sale
 WHERE owner_account_id = $1 AND merits > 0 AND mined_in IS NOT NULL
 ORDER BY docked_at, journal_fid, market_id, sold_at
"""
RANKS_SQL: Final = """
SELECT DISTINCT ON (power, journal_fid) power, journal_fid, power_rank AS rank, sold_at AS at
  FROM v3_private.mining_sale WHERE owner_account_id = $1 AND power_rank IS NOT NULL
 ORDER BY power, journal_fid, sold_at DESC, power_rank DESC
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


@dataclass(frozen=True)
class Rates:
    rates: list[Rate]
    here: list[Here]
    # The newest rank that is known of each commander in each power.
    ranks: list[Text]


def here_of(runs: Iterable[Taught]) -> list[Here]:
    """For each system they sold in, the newest first."""
    places: dict[tuple[int, str, Stood], list[Taught]] = {}
    for one in runs:
        places.setdefault((one.system, one.power, one.stood), []).append(one)
    here = [Here(system, rate) for (system, power, whose), these in places.items() if (rate := rate_of(these, power, whose)) is not None]
    return sorted(here, key=lambda one: (one.rate.newest_at, one.system), reverse=True)


async def my_rates(conn: asyncpg.Connection, account_id: uuid.UUID) -> Rates:
    runs = [one for one in map(taught, in_runs(await conn.fetch(TAUGHT_SQL, account_id))) if one is not None]
    return Rates(rates_of(runs), here_of(runs), await conn.fetch(RANKS_SQL, account_id))
