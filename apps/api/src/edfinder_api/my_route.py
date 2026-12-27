"""The stops a member has sent to EDMC, a list for each of their commanders
(``v3_private.commander_route``, migration 060).

An ordered list of stops with a kind, and how many of them are behind the
commander. Two kinds: "buying", the stations of Haul's "Where to buy", and "trip",
the systems of a trip that was planned (edfinder_api/trips_ahead.py). Sending one
takes the place of the other: a commander has one next stop at a time. What was
there then waits where it can, and is back when the other ends (edfinder_api/trip_aside.py).

After the stations to buy at can come those that what was bought is for: a building
site or the member's own carrier, a stop with no goods.

Whose a list is: the commander's the page sent it to. A list can be nobody's in
particular, from a build that kept one for an account (``v3_private.route``,
migration 056), a page left open from before this one, or an account without a
commander. It becomes that of the first commander whose plugin asks, in the place
of an older one of theirs, and goes when the member sends new ones.

The page and the plugin both move on, and either may be behind the other. So a
move says where it was made from, and is taken only when that is still so;
otherwise the caller is given what is there now.

Until migration 060 has been applied there is one list for an account, in 056's
table; before that one there is none. ``kept`` says which.
"""
from __future__ import annotations

from collections.abc import Awaitable, Callable, Container, Mapping
from datetime import date, datetime
import json
from typing import Annotated, Any, Literal, NamedTuple, Optional
import uuid

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, TypeAdapter, ValidationError, model_validator

# One list for an account, before migration 060.
TABLE = "v3_private.route"
EACH_TABLE = "v3_private.commander_route"
# The lists that stand behind them (trip_aside.py), migration 066.
ASIDE_TABLE = "v3_private.route_aside"
# A list of which it is not said whose it is.
NOBODY = ""
BUYING, TRIP = "buying", "trip"
STOPS_MAX = 100
GOODS_MAX = 80

# A name as the galaxy's tables and the game have them: one line, no control characters.
Name = Annotated[str, StringConstraints(min_length=1, max_length=200, pattern=r"^[^\x00-\x1f\x7f]+$")]
Words = Annotated[str, StringConstraints(min_length=1, max_length=200, pattern=r"^[^\x00-\x1f\x7f]+$")]
# A commander, by the journal's FID.
Fid = Annotated[str, StringConstraints(pattern=r"^F[1-9][0-9]{0,19}$")]
SystemNumber = Annotated[str, StringConstraints(pattern=r"^[1-9][0-9]{0,18}$")]


class RouteGood(BaseModel):
    model_config = ConfigDict(extra="forbid")

    symbol: str = Field(pattern=r"^[a-z0-9_]{1,80}$")
    name: Name
    tonnes: int = Field(ge=1, le=10_000_000)


class RouteStop(BaseModel):
    """For buying: a station, and what to buy there, or nothing where it is brought to.
    For a trip: a system, and what to do in it."""

    model_config = ConfigDict(extra="forbid")

    system_id64: SystemNumber
    system: Name
    # The game's own number for the station: how the plugin knows it was docked at.
    market_id: Optional[int] = Field(default=None, ge=1, le=2 ** 63 - 1)
    station: Optional[Name] = None
    # From the arrival star, in light seconds; empty when not known.
    arrival_ls: Optional[int] = Field(default=None, ge=0, le=100_000_000)
    goods: list[RouteGood] = Field(default_factory=list, max_length=GOODS_MAX)
    # "Planet D 4 and D 6, worth about 174 M".
    words: Optional[Words] = None
    # Of a trip: the page has put it among the others, a claim or a place to sell, and it is no
    # stop of the trip itself. Said by whoever puts it in, so that nobody has to guess it.
    put_in: bool = False

    def is_for(self, kind: str) -> bool:
        if kind == BUYING:
            return self.market_id is not None and self.station is not None and self.words is None \
                and not self.put_in
        return self.market_id is None and self.station is None and self.arrival_ls is None and not self.goods


Stops = Annotated[list[RouteStop], Field(min_length=1, max_length=STOPS_MAX)]
_STOPS: TypeAdapter[list[RouteStop]] = TypeAdapter(Stops)


class TripStarted(BaseModel):
    """The planned trip that these stops are, to go into the flight log as one
    that is flown from this day on."""

    model_config = ConfigDict(extra="forbid")

    planned: uuid.UUID
    # Today, where the member is.
    first_day: date = Field(ge=date(2014, 1, 1), le=date(2200, 1, 1))


class RouteToSend(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["buying", "trip"] = "buying"
    stops: Stops
    # How many are behind the member already: a trip that was changed on the way is sent again.
    done: int = Field(default=0, ge=0, le=STOPS_MAX)
    # Which of their commanders flies them. Not needed with one.
    commander: Optional[Fid] = None
    # Empty: nothing is written in the flight log.
    starts: Optional[TripStarted] = None

    @model_validator(mode="after")
    def _of_its_kind(self) -> RouteToSend:
        if not all(stop.is_for(self.kind) for stop in self.stops):
            raise ValueError("a stop is not one for " + self.kind)
        if self.kind == BUYING:
            to_buy = [bool(stop.goods) for stop in self.stops]
            if not to_buy[0] or to_buy != sorted(to_buy, reverse=True):
                raise ValueError("where it is brought to comes after what is bought")
        if self.done > len(self.stops):
            raise ValueError("more stops are done than there are")
        if self.starts is not None and self.kind != TRIP:
            raise ValueError("only a trip is started")
        return self


class MyRoute(BaseModel):
    model_config = ConfigDict(extra="forbid")

    route_id: uuid.UUID
    # Whose it is; none while that is not said.
    commander: Optional[str] = None
    kind: Literal["buying", "trip"]
    stops: list[RouteStop]
    # How many are behind the member: also the place in the list of the next one.
    done: int
    sent_at: datetime


class RouteMove(BaseModel):
    """Move on, or back: to ``done`` stops behind them, from ``was``."""

    model_config = ConfigDict(extra="forbid")

    route_id: uuid.UUID
    was: int = Field(ge=0, le=STOPS_MAX)
    done: int = Field(ge=0, le=STOPS_MAX)


class Kept(NamedTuple):
    """Where the lists of a member are."""

    # For each commander (060), or one for the account (056).
    each: bool
    # Whether 056's table is there too, with what an earlier build has written.
    one: bool
    # Whether a list can be kept whole behind them (066).
    aside: bool = False

    @property
    def table(self) -> str:
        return EACH_TABLE if self.each else TABLE


async def kept(conn: Any) -> Optional[Kept]:
    """None where the site has no place for them yet."""
    row = await conn.fetchrow("SELECT to_regclass($1) IS NOT NULL AS each, to_regclass($2) IS NOT NULL AS one, "
                              "to_regclass($3) IS NOT NULL AS aside", EACH_TABLE, TABLE, ASIDE_TABLE)
    return Kept(row["each"], row["one"], row["each"] and row["aside"]) if row["each"] or row["one"] else None


def of_row(row: Any) -> Optional[MyRoute]:
    """The row as this build knows it; none for a kind that a later one made."""
    if row is None or row["kind"] not in (BUYING, TRIP):
        return None
    stops = row["stops"]
    try:
        return MyRoute(route_id=row["route_id"], commander=row["journal_fid"] or None, kind=row["kind"],
                       done=row["stops_done"], sent_at=row["sent_at"],
                       stops=_STOPS.validate_python(json.loads(stops) if isinstance(stops, str) else stops))
    except ValidationError:
        return None


def brings(stop: RouteStop) -> bool:
    """Where what was bought is for: a station with nothing to buy."""
    return stop.market_id is not None and not stop.goods


def at_carriers(route: MyRoute, carriers: Mapping[int, Any]) -> MyRoute:
    """The list, with each stop where goods are brought to one of these carriers in the system it
    is in now: it may have jumped since the list was sent. ``carriers`` by their numbers, each with
    ``system_id64`` and ``system_name``; one of which either is not known stays where it was."""
    def now(stop: RouteStop) -> RouteStop:
        there = carriers.get(stop.market_id or 0) if brings(stop) else None
        if there is None or not there.system_id64 or not there.system_name:
            return stop
        return stop.model_copy(update={"system_id64": str(there.system_id64), "system": there.system_name})
    return route.model_copy(update={"stops": [now(stop) for stop in route.stops]})


async def _take_over(conn: Any, account_id: uuid.UUID) -> None:
    """What an earlier build has kept for the account."""
    await conn.execute(
        """
        WITH before AS (DELETE FROM v3_private.route WHERE owner_account_id = $1 RETURNING *)
        INSERT INTO v3_private.commander_route AS kept
               (owner_account_id, journal_fid, route_id, kind, stops, stops_done, sent_at)
        SELECT owner_account_id, $2, route_id, kind, stops, stops_done, sent_at FROM before
        ON CONFLICT (owner_account_id, journal_fid) DO UPDATE
           SET route_id = excluded.route_id, kind = excluded.kind, stops = excluded.stops,
               stops_done = excluded.stops_done, sent_at = excluded.sent_at
        """, account_id, NOBODY)


async def load(conn: Any, where: Kept, account_id: uuid.UUID) -> list[MyRoute]:
    """The member's lists, the one sent last first."""
    if where.each and where.one:
        await _take_over(conn, account_id)
    whose = "journal_fid" if where.each else "'' AS journal_fid"
    rows = await conn.fetch(
        f"SELECT {whose}, route_id, kind, stops, stops_done, sent_at FROM {where.table} "
        "WHERE owner_account_id = $1 ORDER BY sent_at DESC, route_id", account_id)
    return [route for row in rows if (route := of_row(row)) is not None]


async def of_commander(conn: Any, where: Kept, account_id: uuid.UUID, fid: Optional[str],
                       theirs: Callable[[], Awaitable[Container[str]]]) -> Optional[MyRoute]:
    """What a commander's plugin is to show. One that does not say who is flying
    (before 0.11.0) gets the list sent last. ``theirs`` gives the member's own
    commanders: only one of those takes a list that is nobody's yet. When that was
    sent after their own it takes its place, as it would have where it was sent."""
    lists = await load(conn, where, account_id)
    if fid is None or not where.each:
        return lists[0] if lists else None
    own = next((one for one in lists if one.commander == fid), None)
    free = next((one for one in lists if one.commander is None), None)
    if free is None or (own is not None and own.sent_at >= free.sent_at) or fid not in await theirs():
        return own
    async with conn.transaction():
        if own is not None:
            await conn.execute("DELETE FROM v3_private.commander_route WHERE owner_account_id = $1 AND route_id = $2",
                               account_id, own.route_id)
        return of_row(await conn.fetchrow(
            """
            UPDATE v3_private.commander_route SET journal_fid = $3
             WHERE owner_account_id = $1 AND journal_fid = $2
               AND NOT EXISTS (SELECT 1 FROM v3_private.commander_route own
                                WHERE own.owner_account_id = $1 AND own.journal_fid = $3)
            RETURNING journal_fid, route_id, kind, stops, stops_done, sent_at
            """, account_id, NOBODY, fid))


async def send(conn: Any, where: Kept, account_id: uuid.UUID, route: RouteToSend, fid: str = NOBODY,
               number: Optional[uuid.UUID] = None) -> None:
    """Keep these stops for this commander, in the place of any sent to them
    before, and of a list that is nobody's. ``number``: of a list that is there
    again, which keeps its own. Call it in a transaction."""
    told = (number or uuid.uuid4(), route.kind, [stop.model_dump(exclude_defaults=True) for stop in route.stops], route.done)
    if not where.each:
        await conn.execute(
            """
            INSERT INTO v3_private.route (owner_account_id, route_id, kind, stops, stops_done)
            VALUES ($1, $2, $3, $4::jsonb, $5)
            ON CONFLICT (owner_account_id) DO UPDATE
               SET route_id = excluded.route_id, kind = excluded.kind, stops = excluded.stops,
                   stops_done = excluded.stops_done, sent_at = excluded.sent_at
            """, account_id, *told)
        return
    if where.one:
        await conn.execute("DELETE FROM v3_private.route WHERE owner_account_id = $1", account_id)
    if fid != NOBODY:
        await conn.execute("DELETE FROM v3_private.commander_route WHERE owner_account_id = $1 AND journal_fid = $2",
                           account_id, NOBODY)
    await conn.execute(
        """
        INSERT INTO v3_private.commander_route (owner_account_id, journal_fid, route_id, kind, stops, stops_done)
        VALUES ($1, $2, $3, $4, $5::jsonb, $6)
        ON CONFLICT (owner_account_id, journal_fid) DO UPDATE
           SET route_id = excluded.route_id, kind = excluded.kind, stops = excluded.stops,
               stops_done = excluded.stops_done, sent_at = excluded.sent_at
        """, account_id, fid, *told)


async def move(conn: Any, where: Kept, account_id: uuid.UUID, asked: RouteMove) -> bool:
    if where.each and where.one:
        await _take_over(conn, account_id)
    return await conn.fetchval(
        f"""
        UPDATE {where.table} SET stops_done = $4::integer
         WHERE owner_account_id = $1 AND route_id = $2 AND stops_done = $3::integer
           AND $4::integer <= jsonb_array_length(stops)
        RETURNING true
        """, account_id, asked.route_id, asked.was, asked.done) is True


async def take_off(conn: Any, where: Kept, account_id: uuid.UUID, route_id: uuid.UUID) -> None:
    if where.each and where.one:
        await _take_over(conn, account_id)
    await conn.execute(f"DELETE FROM {where.table} WHERE owner_account_id = $1 AND route_id = $2", account_id, route_id)


async def seen(conn: Any, account_id: uuid.UUID) -> dict[str, datetime]:
    """When each of the member's commanders last flew, as far as the plugin has
    said: with each start of the game what the ship holds, and where they are."""
    return {row["journal_fid"]: row["at"] for row in await conn.fetch(
        """
        SELECT journal_fid, max(at) AS at
          FROM (SELECT journal_fid, hold_size_at AS at FROM v3_private.haul_commander_ship WHERE owner_account_id = $1
                UNION ALL
                SELECT journal_fid, seen_at FROM v3_private.commander_position WHERE owner_account_id = $1) said
         GROUP BY journal_fid
        """, account_id)}
