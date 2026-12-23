"""The stops a member has sent to EDMC (``v3_private.route``, migration 056).

An ordered list of stops with a kind, and how many of them are behind the
member. Only buying stops now, from Haul's "Where to buy"; Exobiology's targets
or a planned trip can be another kind with a stop of its own shape, and the
table needs nothing for it.

One a member, by the account and not the commander: Haul counts builds, carriers
and what is left to buy by the account, and the page that sends the stops does
not know which commander will fly them.

The page and the plugin both move on, and either may be behind the other. So a
move says where it was made from, and is taken only when that is still so;
otherwise the caller is given what is there now.

Until migration 056 has been applied the table is missing; ``ready`` says so.
"""
from __future__ import annotations

from datetime import datetime
import json
from typing import Annotated, Any, Literal, NamedTuple, Optional
import uuid

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, TypeAdapter, ValidationError

TABLE = "v3_private.route"
BUYING = "buying"
STOPS_MAX = 30
GOODS_MAX = 80

# A name as the galaxy's tables and the game have them: one line, no control characters.
Name = Annotated[str, StringConstraints(min_length=1, max_length=200, pattern=r"^[^\x00-\x1f\x7f]+$")]
SystemNumber = Annotated[str, StringConstraints(pattern=r"^[1-9][0-9]{0,18}$")]


class RouteGood(BaseModel):
    model_config = ConfigDict(extra="forbid")

    symbol: str = Field(pattern=r"^[a-z0-9_]{1,80}$")
    name: Name
    tonnes: int = Field(ge=1, le=10_000_000)


class RouteStop(BaseModel):
    """A station, and what to buy there."""

    model_config = ConfigDict(extra="forbid")

    system_id64: SystemNumber
    system: Name
    # The game's own number for the station: how the plugin knows it was docked at.
    market_id: int = Field(ge=1, le=2 ** 63 - 1)
    station: Name
    # From the arrival star, in light seconds; empty when not known.
    arrival_ls: Optional[int] = Field(default=None, ge=0, le=100_000_000)
    goods: list[RouteGood] = Field(min_length=1, max_length=GOODS_MAX)


Stops = Annotated[list[RouteStop], Field(min_length=1, max_length=STOPS_MAX)]
_STOPS: TypeAdapter[list[RouteStop]] = TypeAdapter(Stops)


class RouteToSend(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["buying"] = "buying"
    stops: Stops


class MyRoute(BaseModel):
    model_config = ConfigDict(extra="forbid")

    route_id: uuid.UUID
    kind: Literal["buying"]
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


class Moved(NamedTuple):
    moved: bool
    now: Optional[MyRoute]


async def ready(conn: Any) -> bool:
    """Whether migration 056 has made the table."""
    return bool(await conn.fetchval("SELECT to_regclass($1) IS NOT NULL", TABLE))


def _route(row: Any) -> Optional[MyRoute]:
    """The row as this build knows it; none for a kind that a later one made."""
    if row is None or row["kind"] != BUYING:
        return None
    stops = row["stops"]
    try:
        return MyRoute(route_id=row["route_id"], kind=BUYING, done=row["stops_done"], sent_at=row["sent_at"],
                       stops=_STOPS.validate_python(json.loads(stops) if isinstance(stops, str) else stops))
    except ValidationError:
        return None


async def load(conn: Any, account_id: uuid.UUID) -> Optional[MyRoute]:
    return _route(await conn.fetchrow(
        "SELECT route_id, kind, stops, stops_done, sent_at FROM v3_private.route WHERE owner_account_id = $1",
        account_id))


async def send(conn: Any, account_id: uuid.UUID, route: RouteToSend) -> Optional[MyRoute]:
    """Keep these stops, in the place of any sent before."""
    return _route(await conn.fetchrow(
        """
        INSERT INTO v3_private.route AS kept (owner_account_id, route_id, kind, stops)
        VALUES ($1, $2, $3, $4::jsonb)
        ON CONFLICT (owner_account_id) DO UPDATE
           SET route_id = excluded.route_id, kind = excluded.kind, stops = excluded.stops, stops_done = 0,
               sent_at = excluded.sent_at
        RETURNING route_id, kind, stops, stops_done, sent_at
        """,
        account_id, uuid.uuid4(), route.kind, [stop.model_dump() for stop in route.stops]))


async def move(conn: Any, account_id: uuid.UUID, asked: RouteMove) -> Moved:
    row = await conn.fetchrow(
        """
        UPDATE v3_private.route SET stops_done = $4::integer
         WHERE owner_account_id = $1 AND route_id = $2 AND stops_done = $3::integer
           AND $4::integer <= jsonb_array_length(stops)
        RETURNING route_id, kind, stops, stops_done, sent_at
        """,
        account_id, asked.route_id, asked.was, asked.done)
    return Moved(True, _route(row)) if row is not None else Moved(False, await load(conn, account_id))


async def take_off(conn: Any, account_id: uuid.UUID) -> None:
    await conn.execute("DELETE FROM v3_private.route WHERE owner_account_id = $1", account_id)
