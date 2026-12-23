"""Builds that are only planned, for the EDMC plugin's tracker window: the steps
of the member's plans (colony_plans.py) that are ticked on the Haul page. Before
a claim, while a carrier is being filled, there is no real site to count.

The page works them out in the browser, which has the plan as it is being
changed (apps/web/src/lib/features/haul/planned.ts). The window has no browser,
so the site does it here, from the plan as the account has it. What must be the
same is held together: what a facility takes has one source, which the page asks
for (cpe/cargo.py), and one file of cases holds both to the same steps and the
same sums (``planned-steps.json`` beside the page's own tests).

It is an estimate: a real site asks a little more or less. A step is gone from
here as soon as one of the member's real sites is that step, by what the member
said or by its name, and the game's own list stands in its place.
"""
from __future__ import annotations

import json
import re
import uuid
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from functools import cache
from pathlib import Path
from typing import Any, Optional

from edfinder_api import colony_plans
from edfinder_api.cpe import cargo

from . import builds

# More plans than anyone fills a carrier for at once.
PLANS_MAX = 50
TIMEOUT_SECONDS = 5.0
# A plan of a system whose name was not known when it was made.
NO_NAME = re.compile(r"System [0-9]+")

# Of the member's plans, not their copies, the ones with a step that is ticked.
PLANS_SQL = """
SELECT system_id64, plan->>'system_name' AS system_name, plan->'sites' AS sites, plan->'links' AS links
  FROM v3_private.colony_plan
 WHERE owner_account_id = $1 AND copy_id = $2
   AND EXISTS (SELECT 1 FROM jsonb_array_elements(plan->'sites') AS step
                WHERE step->>'site_id' = ANY($3::text[]))
 ORDER BY changed_at DESC, system_id64
 LIMIT $4
"""


@dataclass(frozen=True)
class Step:
    """A step of a plan that has not been started."""

    id: str
    # "Step 3: Refinery hub", as the page has it.
    name: str
    system_name: Optional[str]
    # What it takes, as a site's own list with nothing delivered yet.
    needs: tuple[Mapping[str, Any], ...]


@cache
def _facility_names() -> Mapping[str, str]:
    """The page's own names; its tests hold this file to them."""
    return json.loads(Path(cargo.__file__).with_name("data").joinpath("facility_names.json").read_text(encoding="utf-8"))


def _plain(name: Optional[str]) -> str:
    """A name for comparing: case and extra spaces do not count."""
    return " ".join((name or "").split()).lower()


def _step_of(site: builds.KnownSite, steps: Sequence[Mapping[str, Any]], links: Mapping[str, str]) -> Optional[int]:
    """Which step of the plan a real site is: the one the member said, else the
    one of its name. A demolished step is no match."""
    standing = [place for place, step in enumerate(steps) if step["status"] != "demolished"]
    said, name = links.get(str(site.market_id)), _plain(site.site_name)
    by_word = (place for place in standing if said is not None and steps[place]["site_id"] == said)
    by_name = (place for place in standing if name and _plain(steps[place]["name"]) == name)
    return next(by_word, next(by_name, None))


def steps_of(plan: Mapping[str, Any], sites: Collection[builds.KnownSite], ticked: Collection[str]) -> list[Step]:
    """The steps of one plan that are ticked and not started: still "planned",
    and no real site of the member's. The first step of a plan is the system's
    first port, which takes more."""
    steps = builds._json(plan["sites"])
    links = builds._json(plan["links"])
    started = {_step_of(site, steps, links) for site in sites if site.system_id64 == plan["system_id64"]}
    system = plan["system_name"]
    found = []
    for place, step in enumerate(steps):
        if step["status"] != "planned" or place in started or step["site_id"] not in ticked:
            continue
        try:
            figure = cargo.facility_cargo(step["facility_id"])
        except KeyError:
            continue  # a kind the sheet has no figures for
        takes = (figure.as_first_port if place == 0 else None) or figure.cargo
        what = step["name"] or _facility_names().get(step["facility_id"], step["facility_id"])
        found.append(Step(
            step["site_id"], f"Step {place + 1}: {what}",
            None if not system or NO_NAME.fullmatch(system) else system,
            tuple({"symbol": symbol, "required": tonnes, "provided": 0} for symbol, tonnes in takes.goods.items())))
    return found


async def ticked(conn: Any, account_id: uuid.UUID, ticks: Collection[str],
                 sites: Collection[builds.KnownSite]) -> list[Step]:
    """The member's planned steps that are ticked. ``sites``: every real one of
    theirs, finished or not."""
    if not ticks or not await colony_plans.ready(conn):
        return []
    return [step for plan in await conn.fetch(
        PLANS_SQL, account_id, colony_plans.THE_PLAN, list(ticks), PLANS_MAX, timeout=TIMEOUT_SECONDS)
        for step in steps_of(plan, sites, ticks)]


def added(found: builds.Haul, real: builds.Table, steps: Sequence[Step]) -> builds.Table:
    """What the builds counted still need, with what the planned ones take. What
    is on the carriers is counted once."""
    stock = {one.carrier_id: one.goods for one in found.carriers}
    aboard: dict[str, int] = {}
    for goods in stock.values():
        for symbol, tonnes in goods.items():
            aboard[symbol] = aboard.get(symbol, 0) + tonnes
    listed = [*real.goods, *real.delivered]
    needs = [{"symbol": good.symbol, "required": good.required, "provided": good.provided} for good in listed]
    return builds.table(
        builds.added_up([needs, *(step.needs for step in steps)]),
        {**cargo.good_names(), **{good.symbol: good.name for good in listed if good.name}},
        aboard if stock else None, found.hold_size_t, stock)
