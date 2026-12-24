"""The tracker window of the EDMC plugin (``POST /api/v1/plugin/tracker``):
what the builds a member chose still need. Haul, step 10.

The figures are the Haul page's own (``edfinder_api.haul.builds``, and for the
planned builds ticked there ``edfinder_api.haul.planned``), cut down to
what a small window shows. What is in the ship is not here: the site does not
keep it, and the plugin has it from EDMC on the member's own PC, where it stays.

The plugin asks only while its window is open and something has changed (once a
minute for the builds ticked on the page, since a tick there is not told to it),
and at most every ten seconds; an answer is kept for a moment (haul/tracker.py). It
signs in with the member's key (routers/plugin_events.py). Nothing asked is kept.
"""
from __future__ import annotations

import time
from collections.abc import Sequence
from typing import Annotated, Literal, Optional, Union

import asyncpg
from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from edfinder_api.config import limiter
from edfinder_api.deps import get_pool, log_slow
from edfinder_api.haul import builds, keys, planned, tracker
from edfinder_api.routers.plugin_events import key_from
from edfinder_api.v3_schema import current_generation_schema

router = APIRouter(prefix="/api/v1/plugin", tags=["plugin"])

# How many builds may be asked for by number, and how many are listed.
ASKED_MAX = 100
LISTED_MAX = 60
NOT_READY = "Haul is not ready on this site yet."

MarketNumber = Annotated[int, Field(strict=True, ge=1, le=2 ** 63 - 1)]


class PluginTrackerAsked(BaseModel):
    # Nothing else is taken, so nothing else can be sent by mistake.
    model_config = ConfigDict(extra="forbid")

    # The commander who is flying, for the trips in their own ship.
    fid: Optional[str] = Field(default=None, max_length=24)
    # Which builds to add up: the one whose list the game wrote last, all of
    # them, the ones ticked on the Haul page (planned ones among them), or
    # these, by their market numbers.
    builds: Union[Literal["last", "all", "ticked"],
                  Annotated[list[MarketNumber], Field(min_length=1, max_length=ASKED_MAX)]] = tracker.LAST


class PluginTrackerBuild(BaseModel):
    """One of the member's builds, to choose from. Newest list first."""

    model_config = ConfigDict(extra="forbid")

    # Below nothing for one that is only planned: it has none, and cannot be
    # asked for by it.
    market_id: int
    name: Optional[str] = None
    system: Optional[str] = None
    # From 0 to 1.
    progress: float
    # Whether it is in the figures below.
    counted: bool
    # Only a step of a plan: what it takes is an estimate.
    planned: bool = False


class PluginTrackerGood(BaseModel):
    model_config = ConfigDict(extra="forbid")

    symbol: str
    name: Optional[str] = None
    # Tonnes the builds still need of it.
    left: int
    # Tonnes on the member's carriers; empty when that is not known.
    carrier: Optional[int] = None
    # What each carrier that has some holds, by the carrier's number.
    by_carrier: dict[str, int] = Field(default_factory=dict)
    # What is left to buy, once the carriers' share is taken off.
    to_buy: int


class PluginTracker(BaseModel):
    model_config = ConfigDict(extra="forbid")

    builds: list[PluginTrackerBuild]
    # What the builds counted still need, most needed first.
    goods: list[PluginTrackerGood]
    left_t: int
    to_buy_t: int
    # From 0 to 1, of the builds counted together.
    progress: float
    # Empty when the hold size is not known yet.
    hold_size_t: Optional[int] = None
    trips: Optional[int] = None
    # The numbers of the member's carriers whose goods are counted.
    carriers: list[str]


def shown(found: builds.Haul, asked: tracker.Asked, fid: Optional[str],
          steps: Sequence[planned.Step] = ()) -> PluginTracker:
    picked = tracker.chosen(found, asked, fid, steps)
    every = [*tracker.listed_in(found), *tracker.back_in(found, asked)]
    listed = [one for place, one in enumerate(every) if place < LISTED_MAX or one.market_id in picked.counted]
    return PluginTracker(
        builds=[PluginTrackerBuild(market_id=one.market_id, name=one.site_name, system=one.system_name,
                                   progress=one.progress, counted=one.market_id in picked.counted)
                for one in listed[:LISTED_MAX + ASKED_MAX]] + [
                    # The words are for a plugin from before 0.12.0, which knows only names.
                    PluginTrackerBuild(market_id=-place, name=f"{one.name} (planned)", system=one.system_name,
                                       progress=0.0, counted=True, planned=True)
                    for place, one in enumerate(picked.steps, start=1)],
        goods=[PluginTrackerGood(
            symbol=good.symbol, name=good.name, left=good.left, carrier=good.carrier, to_buy=good.to_buy,
            by_carrier={str(number): tonnes for number, tonnes in good.by_carrier.items() if tonnes})
            for good in picked.table.goods],
        left_t=picked.table.left_t, to_buy_t=picked.table.to_buy_t, progress=picked.progress,
        hold_size_t=picked.hold_size_t, trips=picked.trips,
        carriers=[str(one.carrier_id) for one in found.carriers])


@router.post("/tracker", response_model=PluginTracker, operation_id="askPluginTracker")
@limiter.limit("40/minute")
async def ask_plugin_tracker(
    request: Request, body: PluginTrackerAsked, authorization: Optional[str] = Header(default=None),
    pool: asyncpg.Pool = Depends(get_pool),
) -> PluginTracker:
    secret = key_from(authorization)
    if secret is None:
        raise HTTPException(401, "A plugin key is needed", headers={"WWW-Authenticate": "Bearer"})
    async with pool.acquire() as conn:
        if not (await keys.ready(conn) and await builds.ready(conn)):
            raise HTTPException(503, NOT_READY, headers={"Retry-After": "300"})
        account = await keys.account_for_key(conn, secret)
    if account is None:
        raise HTTPException(401, "This plugin key is not accepted", headers={"WWW-Authenticate": "Bearer"})
    asked = body.builds if isinstance(body.builds, str) else tuple(sorted(set(body.builds)))
    question = (asked, body.fid, tracker.counted(account))
    mine = tracker.kept.of(account)
    answer = tracker.kept.get(mine, question)
    if answer is not None:
        return answer
    started = time.monotonic()
    galaxy = await current_generation_schema(pool)
    async with pool.acquire() as conn:
        which: tracker.Asked = await tracker.ticks_of(conn, account) if asked == tracker.TICKED else asked
        found = await builds.load(conn, account, galaxy, None if isinstance(which, str) else which)
        steps = await planned.ticked(conn, account, which.planned, found.known_sites) if isinstance(
            which, tracker.Ticks) else []
    answer = shown(found, which, body.fid, steps)
    tracker.kept.put(mine, question, answer)
    log_slow("plugin_tracker", (time.monotonic() - started) * 1000)
    return answer
