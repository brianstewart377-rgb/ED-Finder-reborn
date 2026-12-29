"""The next exobiology target, for the EDMC plugin's window
(``POST /api/v1/plugin/targets``), and its Skip (``.../targets/skip``). Only for members who have ticked both "Tell
ED-Finder which system I'm in" and "Show my next exobiology target" in its
settings (both off to start with).

It is the Exobiology page's own search and its own order
(``edfinder_api.exobiology.targets``), for what the member looks for ("Look for" in
the plugin's settings, with the page's own two choices and its default), and it
answers the best few systems instead of the whole list. What the member
has sampled is left out, as on the page, and so is what they marked done or
skipped there (``edfinder_api.member_marks``), so the window and the page name
the same next target. Nothing that is asked is kept.

Skip in the window is Skip on the page: the plugin sends the system and the
game's numbers of the planets it named there, which are looked up and marked
for the member. One that is marked already stays as it is. The plugin also
sends the systems it has passed with each question, for a site that could not
keep it.

What is marked on the page while the window shows it goes with the answer about the
stops (``marked_lately``, routers/my_route.py), which the plugin gets every minute
or five: so it need not search again for that, nor say which target it shows.

The search is the heavy part, and this is asked by a program and not by a
person who is waiting. So one runs at a time: another is told to come back in a
minute. The plugin asks when it needs a new target, at most once a minute.

The plugin signs in with the member's key (routers/plugin_events.py).
"""
from __future__ import annotations

import asyncio
from collections.abc import Collection, Mapping, Sequence
from datetime import datetime, timedelta, timezone
import time
from typing import Annotated, Final, Literal, Optional
import uuid

import asyncpg
from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from edfinder_api import changes, member_marks
from edfinder_api.config import limiter, log
from edfinder_api.deps import get_pool, log_slow
from edfinder_api.exobiology import codex_marks, rules, targets
from edfinder_api.haul import keys
from edfinder_api.routers.plugin_events import key_from
from edfinder_api.v3_schema import current_generation_schema

router = APIRouter(prefix="/api/v1/plugin", tags=["plugin"])

# A plugin before 0.16.0 does not say what to look for: its words promise this, and its
# window would name each species that could be there.
UNSAID: Final = rules.STRATUM
STOPS_MAX: Final = 5
LEAVE_OUT_MAX: Final = 200
# Of what was marked, the plugin is told the last: it has heard of the others, or got
# its list after them. A week, for a PC that slept or a phone with no connection.
MARKED_WITHIN: Final = timedelta(days=7)
MARKED_MAX: Final = 100
NOT_READY = "ED-Finder cannot look for targets yet."
LATER = {"Retry-After": "60"}
_searching = asyncio.Lock()

SystemNumber = Annotated[int, Field(strict=True, ge=1, le=targets.BIGGEST_ID)]


class PluginTargetsAsked(BaseModel):
    # Nothing else is taken, so nothing else can be sent by mistake.
    model_config = ConfigDict(extra="forbid")

    # The system the commander is in, by its number.
    system: SystemNumber
    jump_range_ly: float = Field(ge=targets.JUMP_RANGE_MIN_LY, le=targets.JUMP_RANGE_MAX_LY, allow_inf_nan=False)
    radius_ly: int = Field(default=targets.RADIUS_DEFAULT_LY, ge=1, le=targets.RADIUS_MAX_LY)
    # One of the page's choices (rules.CHOICES).
    look_for: Literal["high-value", "stratum-tectonicas"] = UNSAID
    # Systems skipped, or been to already.
    leave_out: list[SystemNumber] = Field(default_factory=list, max_length=LEAVE_OUT_MAX)


class PluginTargetSkipped(BaseModel):
    model_config = ConfigDict(extra="forbid")

    system: SystemNumber
    # The planets the window named there, by the game's own numbers in the system.
    planets: list[Annotated[int, Field(strict=True, ge=0, le=100_000)]] = Field(min_length=1, max_length=100)
    # In whole minutes, when it could not be sent at once.
    minutes_ago: int = Field(default=0, ge=0, le=60 * 24 * 7)


class PluginSkipKept(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # False where ED-Finder does not have those planets, or no place for marks yet.
    kept: bool


class PluginMarked(BaseModel):
    """Planets of a system that the member marked Done or Skip."""

    model_config = ConfigDict(extra="forbid")

    id64: str
    # By the game's own numbers in the system.
    planets: list[int]


class PluginTargetKind(BaseModel):
    """A kind of life that counts on a planet: one of it is there at most."""

    model_config = ConfigDict(extra="forbid")

    # The beginning of the game's own name for it, and the page's words: the species, or
    # "a Recepta" where it can be one of several.
    genus: str
    name: str
    # New in the member's own codex there, all their commanders together: the species, or its
    # colour. A plugin before 0.17.0 does not look at these.
    new: Optional[Literal["species", "colour"]] = None
    # The colour it probably has, where it can be told.
    colour: Optional[str] = None


class PluginTargetPlanet(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # "A 4", as the game's system map has it.
    name: str
    # The game's own number for it in its system, as journal lines give it.
    number: Optional[int] = None
    # What is likely there, and the beginning of the game's own name for each
    # kind ("Stratum"): a planet has one species of a kind.
    species: list[str]
    genera: list[str]
    # The same as a member reads it, the best first. A plugin before 0.16.0 goes by the two above.
    kinds: list[PluginTargetKind]
    # That the first of the kinds is there, from 0 to 1.
    chance: float
    # Whether players have logged it there.
    seen: bool
    # From the star they arrive at; none where nobody has said.
    distance_ls: Optional[float] = None


class PluginTargetStop(BaseModel):
    """A system, and the planets in it where the member has something to do."""

    model_config = ConfigDict(extra="forbid")

    # A system's number does not fit a JavaScript number, so it is text.
    id64: str
    name: str
    # So that the plugin can say how many jumps are left without asking again.
    x_ly: float
    y_ly: float
    z_ly: float
    # The pay to expect, all chances counted.
    pay_cr: int
    # The pay if it is on every one of the planets.
    pay_if_there_cr: int
    # What all the life on its planets pays without the first-time bonus, from and to, as the
    # page says it of each. With it that is five times as much: nobody lives where a target is.
    all_life_least_cr: Optional[int] = None
    all_life_most_cr: Optional[int] = None
    planets: list[PluginTargetPlanet]


class PluginTargets(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # False where ED-Finder does not have the system the commander is in.
    known: bool
    # The system they are in, when it is a target itself.
    here: Optional[PluginTargetStop] = None
    # The best others, best first.
    stops: list[PluginTargetStop]
    # Everything out to here was looked at: less than was asked for where there
    # is too much. None where nothing was looked for.
    searched_ly: Optional[float] = None


def left_to_do(stop: targets.Stop, marked: Collection[int]) -> Optional[targets.Stop]:
    """The stop with only the planets that are neither sampled nor marked, and
    what those are worth; None where there is none. The window says a chance of
    each, so one that has none is left to the page."""
    left = [one for one in stop.targets if one.sampled_at is None and one.planet.body_pk not in marked
            and one.evidence == targets.KNOWN]
    return targets.with_only(stop, left) if left else None


def chosen(stops: Sequence[targets.Stop], system: int, leave_out: Collection[int],
           marked: Collection[int] = ()) -> list[targets.Stop]:
    """The system they are in, where it is a target, and the best few others."""
    # In order again: one whose best planet is marked is not as good as it was.
    open_ones = targets.in_order([left for one in stops if (left := left_to_do(one, marked)) is not None])
    here = [one for one in open_ones if one.system.id64 == system]
    others = [one for one in open_ones if one.system.id64 != system and one.system.id64 not in leave_out]
    return here + others[:STOPS_MAX]


def _stop(one: targets.Stop, places: Mapping[int, tuple[float, float, float]], marks: codex_marks.Marks,
          around: Mapping[int, rules.Neighbour]) -> PluginTargetStop:
    name = one.system.name
    x, y, z = places[one.system.id64]
    pays = [target.pays for target in one.targets]
    return PluginTargetStop(
        id64=str(one.system.id64), name=name, x_ly=x, y_ly=y, z_ly=z, pay_cr=round(one.pay_cr),
        pay_if_there_cr=round(one.pay_if_there_cr), all_life_least_cr=sum(least for least, _ in pays),
        all_life_most_cr=sum(most for _, most in pays), planets=[
            _planet(target, one.system, marks, around) for target in one.targets])


def _kind(one: targets.Kind, system: targets.System, planet: rules.Planet, marks: codex_marks.Marks,
          around: Mapping[int, rules.Neighbour]) -> PluginTargetKind:
    new = next((new for new in marks.of(one.species, system, planet, around) if new.commander is None), None)
    return PluginTargetKind(genus=one.species[0]["genus_code"], name=one.name, new=new and new.what,
                            colour=new.colour["name"] if new and new.colour else None)


def _planet(target: targets.Target, home: targets.System, marks: codex_marks.Marks,
            around: Mapping[int, rules.Neighbour]) -> PluginTargetPlanet:
    counted = [find for find in target.finds if find.counted]
    kinds, name, system = target.kinds, target.planet.name, home.name
    return PluginTargetPlanet(
        name=name[len(system) + 1:] if name.startswith(system + " ") else name,
        number=target.planet.frontier_body_id,
        species=[find.species["name"] for find in counted],
        genera=sorted({find.species["genus_code"] for find in counted}),
        kinds=[_kind(one, home, target.planet, marks, around) for one in kinds],
        chance=kinds[0].chance, seen=counted[0].likely.basis == rules.BASIS_SEEN,
        distance_ls=target.planet.distance_from_arrival_ls)


@router.post("/targets", response_model=PluginTargets, operation_id="askPluginTargets")
@limiter.limit("10/minute")
async def ask_plugin_targets(
    request: Request, body: PluginTargetsAsked, authorization: Optional[str] = Header(default=None),
    pool: asyncpg.Pool = Depends(get_pool),
) -> PluginTargets:
    secret = key_from(authorization)
    if secret is None:
        raise HTTPException(401, "A plugin key is needed", headers={"WWW-Authenticate": "Bearer"})
    async with pool.acquire() as conn:
        if not await keys.ready(conn):
            raise HTTPException(503, NOT_READY, headers=LATER)
        account = await keys.account_for_key(conn, secret)
        marked = await member_marks.planets(conn, account) if account else frozenset()
    if account is None:
        raise HTTPException(401, "This plugin key is not accepted", headers={"WWW-Authenticate": "Bearer"})
    schema = await current_generation_schema(pool)
    if schema is None or _searching.locked():
        raise HTTPException(503, NOT_READY, headers=LATER)
    started, species = time.monotonic(), rules.CHOICES[body.look_for].species
    async with _searching:
        try:
            async with pool.acquire() as conn:
                start = await targets.start_system(conn, schema, body.system, account)
                if start is None:
                    return PluginTargets(known=False, stops=[])
                found = await targets.read(conn, schema, species, (start["x_ly"], start["y_ly"], start["z_ly"]),
                                           body.radius_ly, account, targets.Asked(at=body.system))
                best = chosen(targets.ranked(species, found, body.jump_range_ly, datetime.now(timezone.utc)),
                              body.system, frozenset(body.leave_out), marked)
                places = await targets.places(conn, schema, [one.system.id64 for one in best])
                marks = await codex_marks.read(conn, schema, account, species, found)
        except asyncpg.exceptions.QueryCanceledError as error:
            log.warning("exobiology: the plugin's search of %s ly was ended after %s ms",
                        body.radius_ly, targets.STATEMENT_TIMEOUT_MS)
            raise HTTPException(503, "That search took too long.", headers=LATER) from error
    log_slow("plugin_targets", (time.monotonic() - started) * 1000)
    stops = [_stop(one, places, marks, found.neighbours.get(one.system.id64, {})) for one in best if one.system.id64 in places]
    here = next((one for one in stops if one.id64 == str(body.system)), None)
    return PluginTargets(known=True, here=here, stops=[one for one in stops if one is not here],
                         searched_ly=round(found.searched_ly, 1))


# The unique index on these two columns finds each at once.
BODIES_SQL: Final = "SELECT body_pk FROM {schema}.bodies WHERE system_id64 = $1 AND frontier_body_id = ANY($2::bigint[])"

# And its other way, by the table's own key.
MARKED_SQL: Final = "SELECT system_id64, frontier_body_id FROM {schema}.bodies WHERE body_pk = ANY($1::bigint[])"


async def marked_lately(conn: asyncpg.Connection, account: uuid.UUID) -> list[PluginMarked]:
    """What the member has marked last, on any device, by the numbers the plugin knows."""
    marked = await member_marks.planets_lately(conn, account, MARKED_WITHIN, MARKED_MAX)
    schema = await current_generation_schema(conn) if marked else None  # type: ignore[arg-type]
    if schema is None:
        return []
    systems: dict[int, list[int]] = {}
    # The schema name is checked by v3_schema.current_generation_schema.
    for row in await conn.fetch(MARKED_SQL.format(schema=schema), marked):
        if row["frontier_body_id"] is not None:
            systems.setdefault(row["system_id64"], []).append(row["frontier_body_id"])
    return [PluginMarked(id64=str(system), planets=sorted(planets)) for system, planets in sorted(systems.items())]


@router.post("/targets/skip", response_model=PluginSkipKept, operation_id="skipPluginTarget")
@limiter.limit("60/minute")
async def skip_plugin_target(
    request: Request, body: PluginTargetSkipped, authorization: Optional[str] = Header(default=None),
    pool: asyncpg.Pool = Depends(get_pool),
) -> PluginSkipKept:
    secret = key_from(authorization)
    if secret is None:
        raise HTTPException(401, "A plugin key is needed", headers={"WWW-Authenticate": "Bearer"})
    schema = await current_generation_schema(pool)
    async with pool.acquire() as conn:
        if schema is None or not await keys.ready(conn):
            raise HTTPException(503, NOT_READY, headers=LATER)
        account = await keys.account_for_key(conn, secret)
        if account is None:
            raise HTTPException(401, "This plugin key is not accepted", headers={"WWW-Authenticate": "Bearer"})
        if not await member_marks.ready(conn):
            return PluginSkipKept(kept=False)
        # The schema name is checked by v3_schema.current_generation_schema.
        found = await conn.fetch(BODIES_SQL.format(schema=schema), body.system, sorted(set(body.planets)))
        if found:
            async with conn.transaction():
                # Only where the page says nothing of the planet: Done there stays Done.
                await member_marks.change(conn, account, [
                    member_marks.Change(member_marks.PLANET, str(row["body_pk"]), "skip", body.minutes_ago)
                    for row in found], from_before=True)
            changes.tell(account, changes.MARKS)
        return PluginSkipKept(kept=bool(found))
