"""What the solver is asked: a system, the plan as it stands, and the aim.

The plan part of a request is the Plan page's own evaluation request
(``PlanRequestV1`` in routers/plan.py), so whatever the page can evaluate, the
solver can read. Beside it go the bodies whose ground count is a prediction,
and the options.
"""

from __future__ import annotations

import math
from collections.abc import Mapping
from dataclasses import dataclass, field, replace
from typing import Any, Literal

from edfinder_api.cpe import Body, EconomyBody, EconomySystem, Site
from edfinder_api.cpe.catalogue import planner_facilities
from edfinder_api.cpe.stats import STATS

from .engine import MAX_SITES, economy_names

PortChoice = Literal["main", "orbital", "surface"]
# How far ahead an economy has to be: one weak link's worth, so that it is
# clearly ahead. A real port sells what its two strongest economies make, and
# by how much they lead does not come into it: with the second 5 points or
# less ahead of the third, 99.90% of those goods were on sale, and with it
# more than 50 ahead 99.91% (6,810 ports, docs/development/what-ports-sell.md).
CLEAR_LEAD = 0.05
# No plan comes near this, either way.
MOST_STAT = 100_000


class BadRequest(ValueError):
    """The request cannot be solved as it is given; the message says why."""


class NoPlan(RuntimeError):
    """No layout meets everything that was asked for."""


class Disagreement(RuntimeError):
    """The solver's sums and Plan's own evaluation came out differently. No
    plan is given: a plan Plan would not confirm is never passed on."""


@dataclass(frozen=True)
class Target:
    """The market wanted at one port: its first economy and, if named, its
    second.

    The port is named by ``site_id`` (a port already in the plan) or by
    ``body_ref`` and ``port``: the body's main port, or the port that leads
    in orbit or on the ground there. Where the body has no such port yet, the
    solver builds one. ``lead``: how far the first economy must stay ahead
    (None: the options' lead). ``second_will_do``: the first may be the
    second strongest instead, behind any one economy. The solver settles for
    that where no layout can make it the strongest (stops.py, bodies.py); a
    request cannot ask for it.
    """

    first: str
    second: str | None = None
    body_ref: str | None = None
    port: PortChoice = "main"
    site_id: str | None = None
    lead: float | None = None
    second_will_do: bool = False


@dataclass(frozen=True)
class Floor:
    """What one of the system's stats (cpe/stats.py) must come to, at least,
    with the whole plan built."""

    stat: str
    at_least: float


@dataclass(frozen=True)
class Options:
    """How to solve. Every field has the default the owner agreed.

    ``floors``: the least some of the system's stats must come to, with or
    without any target. ``weighted_stats``: count the stats with the
    weighting of the first port and of later builds, as the Summary does for
    a member who has that on; otherwise as plain sums.
    ``keep_planned``: keep the member's planned sites and build around them;
    otherwise only what is built or being built is kept, and the planned
    sites are set aside. ``use_predicted_slots``: build on ground slots whose
    count is a prediction, marking each such step as a guess (slots counted
    in the game are used first). ``big_ports``: may build Coriolis and larger. ``nested_ports``: may build a small port beside one
    that leads it (what such a port sends is not measured in the game: see
    the engine's notes). ``criminal``: may build pirate bases and criminal
    outposts. ``protect_other_ports``: a port that is not a target keeps its
    two strongest economies ahead, as they decide what it sells. ``lead``:
    how far a target's first economy must lead its second (or every other,
    where no second is named), and a protected one the rest; how far the
    second must lead the rest goes with it (``second_lead``). ``fill``: use as many free slots as
    can be used. ``may_demolish``: may take down what is built or being
    built, where that wins enough (demolish.py says which builds; never a
    port). ``budget``: the most cargo the new builds may take
    together, in tonnes (Plan's own figure for each facility: cpe/cargo.py).
    ``cost_weight``: how many hundredths of strength a tonne of cargo has to
    win to be worth hauling (None: 0.005, which is 200 tonnes a hundredth).
    ``forbid``: facilities not to build. ``keep_free``: by body and kind, how
    many free slots the member wants left empty (more than there are: all). ``only_body``: build on this body and
    no other (bodies.py; a request cannot ask for it). ``max_big_ports``: the most new big
    ports. ``time_limit``: seconds; a run that reaches it gives the best
    plan found so far. ``threads``: processor threads for HiGHS (None: its
    own choice).
    """

    targets: tuple[Target, ...] = ()
    floors: tuple[Floor, ...] = ()
    weighted_stats: bool = False
    keep_planned: bool = False
    use_predicted_slots: bool = True
    big_ports: bool = True
    nested_ports: bool = False
    criminal: bool = False
    protect_other_ports: bool = True
    lead: float = CLEAR_LEAD
    fill: bool = False
    may_demolish: bool = False
    budget: float | None = None
    cost_weight: float | None = None
    forbid: frozenset[str] = frozenset()
    keep_free: Mapping[tuple[str, str], int] = field(default_factory=dict)
    only_body: str | None = None
    max_big_ports: int = 6
    time_limit: float = 60.0
    threads: int | None = None


def nothing_meets_it(options: Options) -> NoPlan:
    """No layout meets the request, in words a member reads too."""
    budget = "" if options.budget is None else ", the budget"
    return NoPlan("No layout meets everything asked for. A body with no port needs one founded there, "
                  f"within the points{budget} and the free slots.")


def nothing_in_time() -> NoPlan:
    return NoPlan("No layout was found in the time there is. Asking for less at once may help.")


def second_lead(lead: int) -> int:
    """How far a target's second economy must lead the rest, in hundredths,
    where its first must lead the second by ``lead``: half of that, but never
    less than is clearly ahead, nor more than was asked of the first."""
    return max(1, min(lead, max(round(100 * CLEAR_LEAD), lead // 2)))


@dataclass(frozen=True)
class Problem:
    """One system and its plan, as Plan's engine takes them.

    ``predicted_surface``: the bodies whose ground-slot count is the Plan
    page's prediction, not a count read in the game. ``body_names``: only for
    showing a plan to a person.
    """

    system_id64: int
    bodies: tuple[Body, ...]
    economy_bodies: tuple[EconomyBody, ...]
    system: EconomySystem
    sites: tuple[Site, ...]
    predicted_surface: frozenset[str] = frozenset()
    body_names: Mapping[str, str] = field(default_factory=dict)


# -- reading a request ----------------------------------------------------------

_BODY_KEYS = {"body_ref", "orbital_slots", "surface_slots", "is_landable", "is_ringed", "is_belt", "economy"}
_ECONOMY_FLAGS = ("in_binary_pair", "tidally_locked", "volcanism", "terraformable", "has_rings")
_ECONOMY_KEYS = {"kind", "parent_ref", "geological_signals", "biological_signals", *_ECONOMY_FLAGS}
_SITE_KEYS = {"site_id", "facility_id", "body_ref", "slot_kind", "status", "name"}
_SYSTEM_KEYS = {"reserve", "has_black_hole", "has_white_dwarf", "has_neutron_star"}
_PLAN_KEYS = {"system_id64", "bodies", "sites", "system_economy"}
_REQUEST_KEYS = {"plan", "predicted_surface_slots", "body_names", "options"}
_TARGET_KEYS = {"first", "second", "body_ref", "port", "site_id", "lead"}
_FLOOR_KEYS = {"stat", "at_least"}
_KEEP_KEYS = {"body_ref", "orbital", "surface"}
_SWITCHES = ("weighted_stats", "keep_planned", "use_predicted_slots", "big_ports", "nested_ports", "criminal",
             "protect_other_ports", "fill", "may_demolish")


def _mapping(value: Any, where: str, allowed: set[str] | None = None) -> Mapping[str, Any]:
    if not isinstance(value, Mapping):
        raise BadRequest(f"{where} must be an object.")
    unknown = sorted(str(key) for key in value if allowed is not None and key not in allowed)
    if unknown:
        raise BadRequest(f"{where} has unknown field(s): {', '.join(unknown)}.")
    return value


def _list(value: Any, where: str) -> list:
    if not isinstance(value, list):
        raise BadRequest(f"{where} must be a list.")
    return value


def _text(value: Any, where: str, *, optional: bool = False) -> str | None:
    if value is None and optional:
        return None
    if not isinstance(value, str) or not value:
        raise BadRequest(f"{where} must be text.")
    return value


def _flag(value: Any, where: str, *, optional: bool = False) -> bool | None:
    if value is None and optional:
        return None
    if not isinstance(value, bool):
        raise BadRequest(f"{where} must be true or false.")
    return value


def _count(value: Any, where: str, *, least: int = 0, optional: bool = False) -> int | None:
    if value is None and optional:
        return None
    if isinstance(value, bool) or not isinstance(value, int) or value < least:
        raise BadRequest(f"{where} must be a whole number of {least} or more.")
    return value


def _number(value: Any, where: str, *, least: float = 0.0, optional: bool = False) -> float | None:
    if value is None and optional:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not value >= least:
        raise BadRequest(f"{where} must be a number of {least:g} or more.")
    return value


def _body(item: Any, where: str) -> tuple[Body, EconomyBody]:
    entry = _mapping(item, where, _BODY_KEYS)
    body_ref = _text(entry.get("body_ref"), f"{where}.body_ref")
    body = Body(
        body_ref,
        _count(entry.get("orbital_slots"), f"{where}.orbital_slots", optional=True),
        _count(entry.get("surface_slots"), f"{where}.surface_slots", optional=True),
        _flag(entry.get("is_landable"), f"{where}.is_landable", optional=True),
        _flag(entry.get("is_ringed"), f"{where}.is_ringed", optional=True),
        _flag(entry.get("is_belt", False), f"{where}.is_belt"))
    if entry.get("economy") is None:
        return body, EconomyBody(body_ref)
    facts = dict(_mapping(entry["economy"], f"{where}.economy", _ECONOMY_KEYS))
    for name in _ECONOMY_FLAGS:
        _flag(facts.get(name), f"{where}.economy.{name}", optional=True)
    for name in ("geological_signals", "biological_signals"):
        _count(facts.get(name), f"{where}.economy.{name}", optional=True)
    _text(facts.get("parent_ref"), f"{where}.economy.parent_ref", optional=True)
    _text(facts.get("kind"), f"{where}.economy.kind", optional=True)
    # A belt's parent is its star, where its builds count.
    return body, EconomyBody(body_ref, **facts, counts_at=facts.get("parent_ref") if body.is_belt else None)


def problem_from_json(data: Any) -> Problem:
    """The system and plan of a request. The plan part has the shape of the
    Plan page's evaluation request; Plan's engine checks its contents."""
    request = _mapping(data, "The request", _REQUEST_KEYS)
    plan = _mapping(request.get("plan"), "plan", _PLAN_KEYS)
    system_id = plan.get("system_id64")
    if isinstance(system_id, str) and system_id.isascii() and system_id.isdigit():
        system_id = int(system_id)
    if isinstance(system_id, bool) or not isinstance(system_id, int):
        raise BadRequest("plan.system_id64 must be the system's id64, in digits.")

    read = [_body(item, f"plan.bodies[{number}]")
            for number, item in enumerate(_list(plan.get("bodies", []), "plan.bodies"))]
    sites = []
    for number, item in enumerate(_list(plan.get("sites"), "plan.sites")):
        entry = _mapping(item, f"plan.sites[{number}]", _SITE_KEYS)
        sites.append(Site(
            entry.get("site_id"), entry.get("facility_id"), entry.get("body_ref"),
            entry.get("slot_kind"), entry.get("status"), entry.get("name")))

    system = plan.get("system_economy")
    if system is not None:
        system = dict(_mapping(system, "plan.system_economy", _SYSTEM_KEYS))
        for name in _SYSTEM_KEYS - {"reserve"}:
            _flag(system.get(name, False), f"plan.system_economy.{name}")
    refs = {body.body_ref for body, _ in read}
    predicted = _list(request.get("predicted_surface_slots", []), "predicted_surface_slots")
    for ref in predicted:
        if not isinstance(ref, str) or ref not in refs:
            raise BadRequest(f"predicted_surface_slots names a body that is not in the plan: {ref!r}.")
    names = _mapping(request.get("body_names", {}), "body_names")
    return Problem(
        system_id64=system_id,
        bodies=tuple(body for body, _ in read),
        economy_bodies=tuple(facts for _, facts in read),
        system=EconomySystem(**system) if system is not None else EconomySystem(),
        sites=tuple(sites),
        predicted_surface=frozenset(predicted),
        body_names={str(ref): str(name) for ref, name in names.items()},
    )


def _target(item: Any, where: str) -> Target:
    entry = _mapping(item, where, _TARGET_KEYS)
    port = entry.get("port", "main")
    if port not in ("main", "orbital", "surface"):
        raise BadRequest(f"{where}.port must be main, orbital or surface.")
    return Target(
        first=_text(entry.get("first"), f"{where}.first"),
        second=_text(entry.get("second"), f"{where}.second", optional=True),
        body_ref=_text(entry.get("body_ref"), f"{where}.body_ref", optional=True),
        port=port,
        site_id=_text(entry.get("site_id"), f"{where}.site_id", optional=True),
        lead=_number(entry.get("lead"), f"{where}.lead", optional=True),
    )


def _floor(item: Any, where: str) -> Floor:
    entry = _mapping(item, where, _FLOOR_KEYS)
    return Floor(
        stat=_text(entry.get("stat"), f"{where}.stat"),
        at_least=_number(entry.get("at_least"), f"{where}.at_least", least=-MOST_STAT))


def _keep_free(items: Any) -> dict[tuple[str, str], int]:
    kept: dict[tuple[str, str], int] = {}
    for number, item in enumerate(_list(items, "options.keep_free")):
        where = f"options.keep_free[{number}]"
        entry = _mapping(item, where, _KEEP_KEYS)
        ref = _text(entry.get("body_ref"), f"{where}.body_ref")
        for kind in ("orbital", "surface"):
            kept[ref, kind] = _count(entry.get(kind, 0), f"{where}.{kind}")
    return kept


def options_from_json(data: Any) -> Options:
    """The options of a request; anything left out keeps its default."""
    given = _mapping(data if data is not None else {}, "options", set(Options.__dataclass_fields__))
    values: dict[str, Any] = {}
    if "targets" in given:
        values["targets"] = tuple(
            _target(item, f"options.targets[{number}]")
            for number, item in enumerate(_list(given["targets"], "options.targets")))
    if "floors" in given:
        values["floors"] = tuple(
            _floor(item, f"options.floors[{number}]")
            for number, item in enumerate(_list(given["floors"], "options.floors")))
    if "keep_free" in given:
        values["keep_free"] = _keep_free(given["keep_free"])
    for name in _SWITCHES:
        if name in given:
            values[name] = _flag(given[name], f"options.{name}")
    if "lead" in given:
        values["lead"] = _number(given["lead"], "options.lead")
    if "time_limit" in given:
        values["time_limit"] = _number(given["time_limit"], "options.time_limit", least=0.1)
    for name in ("budget", "cost_weight"):
        if name in given:
            values[name] = _number(given[name], f"options.{name}", optional=True)
    if "max_big_ports" in given:
        values["max_big_ports"] = _count(given["max_big_ports"], "options.max_big_ports")
    if "threads" in given:
        values["threads"] = _count(given["threads"], "options.threads", least=1, optional=True)
    if "forbid" in given:
        values["forbid"] = frozenset(
            _text(item, "A facility id in options.forbid")
            for item in _list(given["forbid"], "options.forbid"))
    return replace(Options(), **values)


def check_options(options: Options) -> None:
    """Refuse options that make no sense, in plain words."""
    known = economy_names()
    for target in options.targets:
        for name in (target.first, target.second):
            if name is not None and name not in known:
                raise BadRequest(f"Unknown economy {name!r}. The economies are: {', '.join(known)}.")
        if target.first == target.second:
            raise BadRequest(f"A target's first and second economy must differ ({target.first}).")
        if (target.site_id is None) == (target.body_ref is None):
            raise BadRequest("A target names its port by site_id or by body_ref, one of the two.")
        if target.lead is not None and target.lead < 0:
            raise BadRequest("A target's lead cannot be below 0.")
    asked = [floor.stat for floor in options.floors]
    for floor in options.floors:
        if floor.stat not in STATS:
            raise BadRequest(f"Unknown stat {floor.stat!r}. The stats are: {', '.join(STATS)}.")
        if asked.count(floor.stat) > 1:
            raise BadRequest(f"The stat {floor.stat!r} is asked for twice.")
        if not math.isfinite(floor.at_least) or abs(floor.at_least) > MOST_STAT:
            raise BadRequest(f"The stat {floor.stat!r} must be a number no further than {MOST_STAT:,} from 0.")
    unknown = sorted(options.forbid - set(planner_facilities()))
    if unknown:
        raise BadRequest("Unknown facility in forbid: " + ", ".join(unknown) + ".")
    if not options.targets and not options.floors and not options.fill:
        raise BadRequest("Nothing was asked for: name at least one target or stat, or ask to fill every slot.")
    if options.lead < 0 or options.time_limit <= 0:
        raise BadRequest("The lead cannot be below 0, and the time limit must be above 0.")
    if not 0 <= options.max_big_ports <= MAX_SITES:
        raise BadRequest(f"max_big_ports must be from 0 to {MAX_SITES}.")
    for name in ("budget", "cost_weight"):
        value = getattr(options, name)
        if value is not None and value < 0:
            raise BadRequest(f"{name} cannot be below 0.")
