"""What a member's builds still need: the Haul page ("Haul — design", step 4).

A build is a construction site the member has docked at. Its list is the
member's newest reading of the site: the game's own figures, so what is left
of a good is simply needed minus delivered (the first rule of Haul; deliveries
are never added up). A build whose newest reading says it is complete or
failed is no longer listed. Nor is one whose port has been seen standing since
(haul/standing.py): it is given apart, so that a member who knows better can
have it back.

Beside each good, what is already on the member's own carriers, and so what
is still to buy. Those figures are counted toward each build on its own, and
once in "all builds together", where every build's needs are added up first.
Until a carrier is known (step 7) its column is empty and nothing is taken
off. A carrier is known from the game's own list of what is on it, or from
what the member typed, never from the journal's transfers alone
(haul/carrier.py).

What is in the ship's hold is not counted. The ship table has columns for it
(migration 034), and for one day in December 2026 the page had a column for
it; the owner had it taken out, as nobody reads Haul between filling a ship
and emptying it. Anything in those columns is left alone and not read.

Trips are the tonnes still to deliver divided by the hold size of the
member's newest ship with a cargo hold, rounded up: every tonne left has to
be carried to the site in a ship's hold, from wherever it is bought or
stored. Each commander of the account that has a hold size of their own
(migration 040) is listed with it, so the page can count trips at each.

A build another member shares with this one (haul/sharing.py, migration 050) is
listed apart, and is in the sum only when the member has ticked it.

All SQL is parameterised. Nothing is worked out ahead: the lists are a few
hundred rows per member.
"""
from __future__ import annotations

import json
import math
import re
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable, Collection, Mapping, Optional, Sequence, Union

from edfinder_api.haul import keys
from edfinder_api.haul.becomes import becomes_port, still_on


@dataclass(frozen=True)
class Good:
    symbol: str
    name: Optional[str]
    required: int
    provided: int
    left: int
    carrier: Optional[int]
    to_buy: int
    # What each carrier Haul counts holds of this good, by carrier number.
    # Empty until the carriers' figures are known.
    by_carrier: Mapping[int, int] = field(default_factory=dict)


@dataclass
class Table:
    goods: list[Good] = field(default_factory=list)
    left_t: int = 0
    to_buy_t: int = 0
    trips: Optional[int] = None
    # Goods the site has all of: shown struck through, never counted.
    delivered: list[Good] = field(default_factory=list)


@dataclass
class CarrierShare:
    """One of the member's carriers that Haul counts (it has a starting figure
    from the game's own list or typed by the member)."""
    carrier_id: int
    callsign: Optional[str]
    # The commander it belongs to, once known (migration 039 and a status line
    # or list since); None before.
    journal_fid: Optional[str]
    # What Haul counts aboard, in tonnes, of every good.
    counted_t: int
    # How much it can hold, when known.
    capacity_t: Optional[int]
    # What is on it in all, as far as is known: never less than what Haul counts.
    aboard_t: int
    # The same, good by good: the page takes it off builds that are only
    # planned, which ask for goods no real build here may need.
    goods: Mapping[str, int] = field(default_factory=dict)
    # When that was so: the oldest of its figures, or when it was seen empty.
    read_at: Optional[datetime] = None


@dataclass
class Build:
    market_id: int
    read_at: datetime
    system_id64: Optional[int]
    system_name: Optional[str]
    site_name: Optional[str]
    site_type: Optional[str]
    progress: float
    table: Table
    # The commander it is listed under (claims.whose); None when not known.
    journal_fid: Optional[str] = None
    # When its port was seen standing (haul/standing.py), for one the game's
    # own list has not called finished.
    standing_at: Optional[datetime] = None
    # What there is to say of a build that is shared, the member's own or
    # another's (haul/sharing.py); None for one that is not.
    told: Optional[Any] = None
    # Whether it will be a port, by its goods (haul/becomes.py); None when they do not say.
    becomes_port: Optional[bool] = None
    # Whether it counts however old its list is (``becomes.still_on``).
    still_on: bool = False
    # Whether it is a first port whose claim must have run out since (``first_port.claim_over``).
    claim_over: bool = False


@dataclass
class Site:
    """One of the member's construction sites at its newest reading,
    finished or not: what Plan lists beside a system's plan."""
    market_id: int
    read_at: datetime
    system_id64: Optional[int]
    system_name: Optional[str]
    site_name: Optional[str]
    site_type: Optional[str]
    progress: float
    # "building", "complete" or "failed": by the game's own flags, and complete
    # as well once its port has been seen standing.
    state: str
    left_t: int
    # The commander it is listed under (claims.whose); None when not known.
    journal_fid: Optional[str] = None
    # For a complete one, when it was read or seen so.
    finished_at: Optional[datetime] = None
    # Whether it is or will be a port, by its goods (haul/becomes.py).
    becomes_port: Optional[bool] = None
    # Whether it counts however old its list is (``becomes.still_on``).
    still_on: bool = False
    # Whether it is a first port whose claim must have run out since (``first_port.claim_over``).
    claim_over: bool = False


@dataclass(frozen=True)
class KnownSite:
    """One of the member's construction sites, finished or not: enough to say
    which step of a plan it is (haul/planned.py)."""
    market_id: int
    system_id64: Optional[int]
    site_name: Optional[str]


@dataclass(frozen=True)
class CommanderHold:
    """One commander's own hold size, from their newest Loadout of a ship with
    a cargo hold (migration 040)."""
    journal_fid: str
    hold_size_t: int
    hold_size_at: datetime


@dataclass
class Haul:
    hold_size_t: Optional[int]
    hold_size_at: Optional[datetime]
    carrier_at: Optional[datetime]
    builds: list[Build]
    together: Table
    # The carrier's own total cargo from its newest status line, when that
    # was, and how much of it the journal accounts for, good by good: the
    # page says so when the second is less than the first.
    carrier_total_t: Optional[int] = None
    carrier_total_at: Optional[datetime] = None
    carrier_counted_t: Optional[int] = None
    # Whether any system the member has claimed is known. When it is, only the
    # builds in those systems are listed. When not, every build is listed and
    # the page says why.
    claims_known: bool = False
    # When the member's plugin last reached the site: the newest use of any of
    # their live keys (noted at most every few minutes), or None if never.
    plugin_seen_at: Optional[datetime] = None
    # The carriers Haul counts, one entry each, in a steady order.
    carriers: list[CarrierShare] = field(default_factory=list)
    # Each commander's own hold size, for the commanders that have one; empty
    # until migration 040 is applied and a Loadout has been seen.
    commanders: list[CommanderHold] = field(default_factory=list)
    # Every carrier the member has now (carrier.Mine), whether Haul counts what
    # is on it or not.
    my_carriers: list[Any] = field(default_factory=list)
    # The systems the member has claimed whose first port is not finished yet
    # as far as the site knows (haul/first_port.py), the newest claim first.
    first_ports: list[Any] = field(default_factory=list)
    # The builds whose port has been seen standing since the member last read
    # the site: no longer listed, and counted only when asked for by number.
    finished: list[Build] = field(default_factory=list)
    # Whether builds can be shared yet (migration 050), and the ones other
    # members share with this one.
    sharing_ready: bool = False
    shared: list[Build] = field(default_factory=list)
    # Every site of the member's own, the finished ones too.
    known_sites: list[KnownSite] = field(default_factory=list)


COLONISATION_SHIP = "$EXT_PANEL_ColonisationShip"
# What the game called every colonisation ship before it gave them names. The
# nightly file still has many of them so.
OLD_SHIP_NAME = "System Colonisation Ship"
CONSTRUCTION_SITE = re.compile(r"^\w+ Construction Site: +")
# The kind the page gives a system's colonisation ship, whatever StationType
# the journal reports for it (it reports a wrong one, such as SurfaceStation).
COLONISATION_SHIP_TYPE = "ColonisationShip"


def shown_site(name: Optional[str], kind: Optional[str]) -> tuple[Optional[str], Optional[str]]:
    """A site's name and kind as the game shows them. The journal names a
    system's colonisation ship with a key first ("$EXT_PANEL_ColonisationShip;
    Judson Depot") and a wrong StationType; the name is what follows the key.
    Readings keep what the game wrote; this is only for showing."""
    if name is None:
        return None, kind
    text = name.strip()
    if text.startswith(COLONISATION_SHIP):
        kind = COLONISATION_SHIP_TYPE
    if text.startswith("$") and ";" in text:
        text = text.split(";", 1)[1].strip()
    # "Orbital Construction Site: Womack Landing": the kind says the first
    # part, so the name is what follows it.
    text = CONSTRUCTION_SITE.sub("", text, count=1).strip()
    return (text or None), kind


def trips(left_t: int, hold_size_t: Optional[int]) -> Optional[int]:
    """Trips at the hold size, or None when there is no hold size to count by."""
    if not hold_size_t or hold_size_t <= 0:
        return None
    return math.ceil(left_t / hold_size_t)


def table(needs: Sequence[Mapping[str, Any]], names: Mapping[str, str],
          carrier: Optional[Mapping[str, int]],
          hold_size_t: Optional[int],
          per_carrier: Optional[Mapping[int, Mapping[str, int]]] = None) -> Table:
    """The goods still needed, biggest first. ``needs`` holds each good's
    symbol, required and provided; ``carrier`` is None when not known, so its
    column stays empty and nothing is taken off. A good the
    site has all of goes in ``delivered`` instead, by name, and is not counted.
    ``per_carrier`` is each counted carrier's own stock (carrier number, then
    good); it only splits ``carrier`` up and changes no figure."""
    goods = []
    delivered = []
    for need in needs:
        required, provided = int(need["required"]), int(need["provided"])
        left = max(0, required - provided)
        if left == 0:
            if required > 0:
                delivered.append(Good(need["symbol"], names.get(need["symbol"]), required, provided, 0, None, 0))
            continue
        symbol = need["symbol"]
        on_carrier = None if carrier is None else int(carrier.get(symbol, 0))
        to_buy = max(0, left - (on_carrier or 0))
        split = {} if not per_carrier else {number: int(stock.get(symbol, 0)) for number, stock in per_carrier.items()}
        goods.append(Good(symbol, names.get(symbol), required, provided, left, on_carrier, to_buy, split))
    goods.sort(key=lambda good: (-good.left, good.name or good.symbol))
    delivered.sort(key=lambda good: good.name or good.symbol)
    left_t = sum(good.left for good in goods)
    return Table(goods, left_t, sum(good.to_buy for good in goods), trips(left_t, hold_size_t), delivered)


def added_up(lists: Sequence[Sequence[Mapping[str, Any]]]) -> list[dict]:
    """Every build's needs added up, good by good. A build never counts as
    having had more delivered than it needed, so what is left of a good is
    the sum of what is left at each build."""
    summed: dict[str, dict] = {}
    for needs in lists:
        for need in needs:
            entry = summed.setdefault(need["symbol"], {"symbol": need["symbol"], "required": 0, "provided": 0})
            required = int(need["required"])
            entry["required"] += required
            entry["provided"] += min(int(need["provided"]), required)
    return list(summed.values())


async def ready(conn: Any) -> bool:
    """Whether migration 034 has made the tables the page reads."""
    return bool(await conn.fetchval(
        "SELECT to_regclass('v3_private.haul_site_reading') IS NOT NULL "
        "AND to_regclass('v3_private.haul_ship') IS NOT NULL "
        "AND to_regclass('v3_private.haul_carrier_stock') IS NOT NULL "
        "AND to_regclass('v3_vocab.commodity') IS NOT NULL"))


def newest_readings_sql(with_commander: bool) -> str:
    """Each of the member's sites at its newest reading, with an empty
    commander before migration 044.

    Two looks into the table's own key (member, site, time) for each site: which
    site comes next, and its newest reading. Haul's page and the plugin's window
    ask for this all evening, and to pick the newest out of all readings is to read
    every one the member ever made: 30,000 of 300 sites took 50 ms where this takes 2
    (measured in CI, 27 December 2026), and there is one more with each delivery."""
    commander = "journal_fid" if with_commander else "NULL::text AS journal_fid"
    return f"""
    WITH RECURSIVE site AS (
        (SELECT market_id FROM v3_private.haul_site_reading
          WHERE owner_account_id = $1 ORDER BY market_id LIMIT 1)
        UNION ALL
        SELECT (SELECT another.market_id FROM v3_private.haul_site_reading another
                 WHERE another.owner_account_id = $1 AND another.market_id > site.market_id
                 ORDER BY another.market_id LIMIT 1)
          FROM site
         WHERE site.market_id IS NOT NULL
    )
    SELECT newest.*
      FROM site
     CROSS JOIN LATERAL (
        SELECT market_id, read_at, system_id64, site_name, site_type, progress, complete, failed, needs, {commander}
          FROM v3_private.haul_site_reading
         WHERE owner_account_id = $1 AND market_id = site.market_id
         ORDER BY read_at DESC
         LIMIT 1
     ) newest
     ORDER BY newest.market_id
"""


async def newest_readings(conn: Any, account_id: uuid.UUID,
                          galaxy_schema: Optional[str] = None) -> list[dict[str, Any]]:
    """Each of the member's sites at its newest reading, without the ones they
    removed from their list (haul/removed.py) and the ones in a system whose
    claim they have given up since. One whose port has been seen standing since
    counts as complete, and ``standing_at`` says when (haul/standing.py). For a
    build they share, the newest reading may be that of a member who helps
    there (haul/sharing.py)."""
    from . import claims, removed, sharing, standing  # these take their helpers from readings.py, or from here

    given_up = await claims.given_up(conn, account_id)
    rows = await sharing.with_helpers(conn, account_id, [row for row in removed.still_listed(
        await conn.fetch(newest_readings_sql(await claims.has_commander(conn)), account_id),
        await removed.removed(conn, account_id))
        if row["system_id64"] not in given_up or row["read_at"] > given_up[row["system_id64"]]])
    seen = await standing.finished(conn, galaxy_schema, rows)
    return [{**row, "standing_at": seen.get(row["market_id"]),
             "complete": row["complete"] or row["market_id"] in seen} for row in rows]


async def listed(conn: Any, account_id: uuid.UUID, galaxy_schema: Optional[str]) -> tuple[
        list[dict[str, Any]], list[dict[str, Any]], Optional[dict[int, Optional[str]]]]:
    """Every site of the member's at its newest reading; the unfinished ones
    that are in their list, newest first, those whose port has been seen
    standing among them (``standing_at``); and the systems they have claimed.

    Any commander can dock at any site, and a member who helps a friend build
    does not want the friend's sites in their own list. So once any of the
    member's claims is known, only the builds in systems they have claimed are
    listed: one in another system, or one whose system is not known, is left
    out of the answer altogether (the owner's decision, 14 December 2026). A
    site named later, by a docking there, comes into the list then."""
    from . import claims  # claims.py takes its helpers from readings.py

    readings = await newest_readings(conn, account_id, galaxy_schema)
    open_ones = [row for row in readings if not row["failed"] and (not row["complete"] or row["standing_at"])]
    open_ones.sort(key=lambda row: row["read_at"], reverse=True)
    claimed = await claims.claimed(conn, account_id)
    if claimed is not None:
        open_ones = [row for row in open_ones if row["system_id64"] in claimed]
    return readings, open_ones, claimed


async def _system_names(conn: Any, galaxy_schema: Optional[str], rows: Sequence[Mapping[str, Any]]) -> dict[int, str]:
    systems = sorted({row["system_id64"] for row in rows if row["system_id64"] is not None})
    if not galaxy_schema or not systems:
        return {}
    # The schema name is checked by v3_schema.current_generation_schema.
    return {row["id64"]: row["name"] for row in await conn.fetch(
        f"SELECT id64, name FROM {galaxy_schema}.systems WHERE id64 = ANY($1::bigint[])", systems)}


def state_of(complete: bool, failed: bool) -> str:
    """A site's state by the game's own flags; a failed build stays failed."""
    if failed:
        return "failed"
    return "complete" if complete else "building"


async def sites(conn: Any, account_id: uuid.UUID, galaxy_schema: Optional[str],
                readings: Optional[Sequence[Mapping[str, Any]]] = None) -> list[Site]:
    """Every construction site the member has a reading of, finished ones
    too, each at its newest reading, newest first. A site the member removed
    from their list (haul/removed.py) is left out here too. ``readings`` are
    the newest ones, for a caller who has them already."""
    from . import claims, first_port  # these take their helpers from readings.py, or from here

    if readings is None:
        readings = await newest_readings(conn, account_id, galaxy_schema)
    claimed = await claims.claimed(conn, account_id)
    system_names = await _system_names(conn, galaxy_schema, readings)
    now = datetime.now(timezone.utc)
    last_read_at = max((row["read_at"] for row in readings), default=now)
    found = []
    for row in readings:
        left = 0 if row["standing_at"] else sum(
            max(0, int(need["required"]) - int(need["provided"])) for need in _json(row["needs"]))
        state = state_of(row["complete"], row["failed"])
        port = becomes_port(_json(row["needs"]))
        shown = shown_site(row["site_name"], row["site_type"])
        over = state == "building" and first_port.claim_over(*shown, row["read_at"], now)
        found.append(Site(row["market_id"], row["read_at"], row["system_id64"],
                          system_names.get(row["system_id64"]), *shown,
                          1.0 if row["standing_at"] else float(row["progress"]), state, left,
                          claims.whose(claimed, row["system_id64"], row["journal_fid"]),
                          (row["standing_at"] or row["read_at"]) if state == "complete" else None,
                          port, still_on(port, row["read_at"], last_read_at, over), over))
    found.sort(key=lambda site: site.read_at, reverse=True)
    return found


# Which builds are added up: these, by market id, or what a rule says of each.
Counted = Union[Collection[int], Callable[[Build], bool]]


def is_counted(build: Build, counted: Optional[Counted]) -> bool:
    """Whether a build is in the sum: one of those asked for, or, when nothing
    was asked, any of the member's own that is still being built and those
    shared ones they have ticked."""
    if callable(counted):
        return counted(build)
    if counted is not None:
        return build.market_id in counted
    if build.standing_at is not None:
        return False
    return build.told is None or build.told.mine or build.told.helping


async def load(conn: Any, account_id: uuid.UUID, galaxy_schema: Optional[str],
               counted: Optional[Counted] = None) -> Haul:
    """The member's builds, each with its newest reading, and the ones they
    count together. ``galaxy_schema`` is the published galaxy's schema, for the
    systems' names, or None.

    Every open build is listed. "Together" adds up only the builds in
    ``counted`` (by market id, or a rule), or all of them when it is None: a member's
    list keeps sites they docked at months ago, and the game says nothing when
    a site is finished unless they were docked there at the time. An id that is
    not one of the member's open builds is ignored.

    A build the member removed from their list is left out, until the game
    writes a newer list for it (haul/removed.py): the game says nothing when a
    site is demolished.

    A build whose port has been seen standing is in ``finished`` instead, and
    is added up only when ``counted`` names it: the member has it back."""
    # These take their helpers from readings.py, or from here.
    from . import carrier as carrier_rows, claims, first_port, sharing

    readings, open_ones, claimed = await listed(conn, account_id, galaxy_schema)
    with_me = await sharing.shared_with(conn, account_id, galaxy_schema)
    if claimed is None:
        # The list holds every site they have docked at. These are known to be
        # another member's, so they are listed as shared and not as their own.
        open_ones = [row for row in open_ones if row["market_id"] not in with_me]
    mine = {row["market_id"] for row in open_ones}
    others = sorted((one for market, one in with_me.items() if market not in mine),
                    key=lambda one: one.row["read_at"], reverse=True)

    ship = await conn.fetchrow(
        "SELECT hold_size_t, hold_size_at FROM v3_private.haul_ship WHERE owner_account_id = $1",
        account_id)
    hold_size_t = ship["hold_size_t"] if ship else None

    # Only the carriers the member has now, not one they had before.
    now = await carrier_rows.mine_now(conn, account_id)
    numbers = [one.carrier_id for one in now]
    stock = await conn.fetch(
        "SELECT symbol, sum(tonnes)::bigint AS tonnes, min(source_at) AS source_at "
        "  FROM v3_private.haul_carrier_stock WHERE owner_account_id = $1 "
        "   AND carrier_id = ANY($2::bigint[]) AND carrier_id IN (" + BASED + ") AND " + COUNTS + " GROUP BY symbol",
        account_id, numbers)
    carrier = {row["symbol"]: int(row["tonnes"]) for row in stock} if stock else None
    carrier_at = min(row["source_at"] for row in stock) if stock else None
    counted_t = sum(int(row["tonnes"]) for row in stock) if stock else None
    totals = [one for one in now if one.total_t is not None]
    total_t = sum(one.total_t for one in totals) if totals else None
    total_at = max((one.total_at for one in totals if one.total_at is not None), default=None)
    per_carrier, shares, empty_at = await _carriers(conn, account_id, now)
    if carrier is None and empty_at is not None:
        # No figure is kept for any good, but a carrier is known to be empty:
        # what is on the carrier is known, and it is nothing.
        carrier, carrier_at, counted_t = {}, empty_at, 0

    plugin_seen_at = await keys.last_heard(conn, account_id)

    every_one = [*open_ones, *(one.row for one in others)]
    needs_of = {row["market_id"]: _json(row["needs"]) for row in every_one}
    symbols = sorted({need["symbol"] for needs in needs_of.values() for need in needs})
    names = {row["symbol"]: row["display_name"] for row in await conn.fetch(
        "SELECT symbol, display_name FROM v3_vocab.commodity WHERE symbol = ANY($1::text[])", symbols)}

    system_names = await _system_names(conn, galaxy_schema, every_one)
    told = await sharing.tell(
        conn, account_id, [*(sharing.Shared(account_id, claims.whose(claimed, row["system_id64"], None), row)
                             for row in open_ones), *others], datetime.now(timezone.utc))

    moment = datetime.now(timezone.utc)
    last_read_at = max((row["read_at"] for row in readings), default=moment)

    def build_of(row: Mapping[str, Any], whose: Optional[str], mine: bool = True) -> Build:
        market = row["market_id"]
        port = becomes_port(needs_of[market])
        shown = shown_site(row["site_name"], row["site_type"])
        over = mine and row["standing_at"] is None and first_port.claim_over(*shown, row["read_at"], moment)
        return Build(market, row["read_at"], row["system_id64"], system_names.get(row["system_id64"]),
                     *shown, float(row["progress"]),
                     table(needs_of[market], names, carrier, hold_size_t, per_carrier), whose, row["standing_at"],
                     told.get(market), port, mine and still_on(port, row["read_at"], last_read_at, over),
                     over)

    builds = [build_of(row, claims.whose(claimed, row["system_id64"], row["journal_fid"])) for row in open_ones]
    # The Frontier number of another member's commander stays here.
    shared = [build_of(one.row, None, mine=False) for one in others]
    together = table(added_up([needs_of[build.market_id] for build in (*builds, *shared)
                               if is_counted(build, counted)]), names, carrier, hold_size_t, per_carrier)
    return Haul(hold_size_t, ship["hold_size_at"] if ship else None,
                carrier_at, [one for one in builds if one.standing_at is None], together, total_t, total_at,
                counted_t, claimed is not None, plugin_seen_at,
                carriers=shares, commanders=await _commander_holds(conn, account_id), my_carriers=now,
                first_ports=[one for one in await first_port.load(conn, account_id, readings)
                             if one.due_at is not None],
                finished=[one for one in builds if one.standing_at is not None],
                sharing_ready=await sharing.ready(conn), shared=shared,
                known_sites=[KnownSite(row["market_id"], row["system_id64"],
                                       shown_site(row["site_name"], row["site_type"])[0]) for row in readings])


async def _commander_holds(conn: Any, account_id: uuid.UUID) -> list[CommanderHold]:
    """Each commander's own hold size, in a steady order. None until migration
    040 has made the table for them."""
    from . import readings  # readings.py is the writer of these rows

    if not await readings.has_commander_ship(conn):
        return []
    return [CommanderHold(row["journal_fid"], int(row["hold_size_t"]), row["hold_size_at"])
            for row in await conn.fetch(
                "SELECT journal_fid, hold_size_t, hold_size_at FROM v3_private.haul_commander_ship "
                " WHERE owner_account_id = $1 ORDER BY journal_fid", account_id)]


# Only a carrier with a starting figure counts: one from the game's own list or
# typed by the member. A carrier whose figures are only added-up transfers has
# none, and those sums wander (a line the journal never showed moves a good for
# good), so they are not taken off what is to buy. Within a counted carrier the
# same goes for a good: the game's list gives every good a starting figure (what
# it leaves out is set to nothing), but a typed figure starts its own good only,
# so a good with nothing but added-up transfers on a carrier with no list read is
# left out until a figure is typed for it or the list is read. Both take the
# account as $1.
BASED = ("SELECT carrier_id FROM v3_private.haul_carrier_stock "
         " WHERE owner_account_id = $1 AND source <> 'transfers' GROUP BY carrier_id")
COUNTS = ("(source <> 'transfers' OR carrier_id IN (SELECT carrier_id FROM v3_private.haul_carrier_stock "
          " WHERE owner_account_id = $1 AND source = 'frontier'))")


async def stock_of(conn: Any, account_id: uuid.UUID, numbers: Sequence[int]) -> dict[int, dict[str, int]]:
    """What counts as aboard each of these carriers, good by good; without the
    ones nothing counts for."""
    found: dict[int, dict[str, int]] = {}
    for row in await conn.fetch(
            "SELECT carrier_id, symbol, tonnes FROM v3_private.haul_carrier_stock "
            " WHERE owner_account_id = $1 AND carrier_id = ANY($2::bigint[]) "
            "   AND carrier_id IN (" + BASED + ") AND " + COUNTS, account_id, numbers):
        found.setdefault(int(row["carrier_id"]), {})[row["symbol"]] = int(row["tonnes"])
    return found


async def _carriers(conn: Any, account_id: uuid.UUID, now: Sequence[Any],
                    ) -> tuple[dict[int, dict[str, int]], list[CarrierShare], Optional[datetime]]:
    """Each counted carrier's own stock, a line about each, and when the newest
    carrier known to be empty was seen so (None when there is none). ``now``
    is the carriers the member has now (``carrier.mine_now``). The owner and the
    room come from columns that migration 039 adds: until it is applied they
    are None and the page labels a carrier by its call sign.

    A carrier with no figure kept for any good, whose own status line says it
    holds no cargo at all, is counted too, as holding nothing: without that a
    new or emptied-out carrier is not listed, and nothing can be planned for
    it. One with figures from added-up transfers alone is still left out, as
    before, since what is on it is not known."""
    numbers = [one.carrier_id for one in now]
    per_carrier = await stock_of(conn, account_id, numbers)
    some = {row["carrier_id"]: row["read_at"] for row in await conn.fetch(
        "SELECT carrier_id, min(source_at) FILTER (WHERE " + COUNTS + ") AS read_at "
        "  FROM v3_private.haul_carrier_stock "
        " WHERE owner_account_id = $1 AND carrier_id = ANY($2::bigint[]) GROUP BY carrier_id", account_id, numbers)}
    empty = [one for one in now if one.total_t == 0 and one.carrier_id not in some]
    for one in empty:
        per_carrier.setdefault(one.carrier_id, {})
    empty_at = max((one.total_at for one in empty if one.total_at is not None), default=None)
    shares = []
    for one in now:
        if one.carrier_id in per_carrier:
            counted_t = sum(per_carrier[one.carrier_id].values())
            shares.append(CarrierShare(one.carrier_id, one.callsign, one.journal_fid, counted_t, one.capacity_t,
                                       aboard(one, counted_t), per_carrier[one.carrier_id],
                                       some.get(one.carrier_id, one.total_at)))
    return per_carrier, shares, empty_at


def aboard(one: Any, counted_t: int) -> int:
    """What is on a carrier in all, as far as is known. Typed figures are of the
    goods typed and no other, so where the carrier's own total is more, the
    total is right. The game's list has every good: where it is the newer of
    the two, a larger total is an old one."""
    if one.total_t is None or (one.listed_at is not None and one.total_at is not None
                               and one.listed_at >= one.total_at):
        return counted_t
    return max(counted_t, one.total_t)


def _json(value: Any) -> Any:
    """asyncpg gives jsonb as text unless a codec is set."""
    if isinstance(value, str):
        return json.loads(value)
    return value
