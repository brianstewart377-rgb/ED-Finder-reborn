"""Builds that are only planned, in the tracker window of the EDMC plugin
(edfinder_api/haul/planned.py).

What must hold: the window counts the same planned steps as the Haul page, at the
same tonnes, and adds them to the real builds in the same way. The page works
that out in the browser, so one file of cases holds both to it: this file and
apps/web/src/lib/features/haul/planned.test.ts read
apps/web/src/lib/features/haul/__fixtures__/planned-steps.json. And: only a step
that is ticked, of the member's own plan, and no real site of theirs yet.

The plan is made up, for a real system; what the real sites need is EDDI's two
published samples, and what each facility takes is the site's own file. The
database test needs RATINGS_V4_VALIDATION_DATABASE_URL; CI sets
EDF_DB_TESTS_REQUIRED=1 so it cannot be skipped there.
"""
from __future__ import annotations

import asyncio
import json
import os
from dataclasses import replace
from pathlib import Path
import uuid

from fastapi import FastAPI
import httpx
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://haul-planned-test.invalid")

from edfinder_api import changes  # noqa: E402
from edfinder_api.config import limiter  # noqa: E402
from edfinder_api.cpe import cargo  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.haul import builds, keys, planned  # noqa: E402
from edfinder_api.haul import tracker as sums  # noqa: E402
from edfinder_api.haul.builds import KnownSite  # noqa: E402
from edfinder_api.routers import plugin_tracker as route  # noqa: E402
from tests.test_plugin_events import (  # noqa: E402,F401
    MINE, MY_FID, THEIRS, depot_lists, events_database, the_apis_own_pool)
from tests.test_plugin_tracker import (  # noqa: E402,F401
    MEMBER, NOW, WOMACK, hauler, plugin, screen, site, the_haul, tracker)

over_game = plugin.over_game

CASES = Path(__file__).resolve().parents[1] / "apps/web/src/lib/features/haul/__fixtures__/planned-steps.json"
HOLD = 784
LP_634_1, SOL = 6131166483162, 10477373803


def step(number: int, facility: str, status: str = "planned", name: str = "") -> dict:
    return {"site_id": f"step-{number}", "facility_id": facility, "body_ref": None,
            "slot_kind": "surface" if facility.startswith(("surface", "refinery")) else "orbital",
            "status": status, "name": name}


STEPS = [
    step(1, "coriolis_station"), step(2, "refinery"), step(3, "orbital_installation_satellite", "building"),
    step(4, "surface_settlement_extraction_t1_m", name="Ore Camp"), step(5, "surface_planetary_port_outpost_civilian"),
    step(6, "refinery", "demolished", "Judson Depot"), step(7, "coriolis_station"), step(8, "refinery", "complete")]
ALL = [one["site_id"] for one in STEPS]
# What each case is about, the real sites of the member's (market, system and name), which step they
# have said such a site is, and what is ticked.
WHICH = (
    ("nothing is built yet", (), {}, ALL),
    ("only two are ticked", (), {}, ["step-2", "step-7"]),
    ("none is ticked", (), {}, []),
    ("one that is ticked is not in the plan any more", (), {}, ["step-2", "step-99"]),
    ("a real site has the name of one", ((1, LP_634_1, "ORE  camp "),), {}, ALL),
    ("a site of that name is in another system", ((1, SOL, "Ore Camp"),), {}, ALL),
    ("the member said which step a site is", ((1, LP_634_1, "Womack Landing"),), {"1": "step-2"}, ALL),
    ("they said so of the first port", ((1, LP_634_1, None),), {"1": "step-1"}, ALL),
    ("what they said goes before the name", ((1, LP_634_1, "Ore Camp"),), {"1": "step-7"}, ALL),
    ("the step they said is demolished, so it goes by the name", ((1, LP_634_1, "Ore Camp"),), {"1": "step-6"}, ALL),
    ("a site has the name of a demolished one", ((1, LP_634_1, "Judson Depot"),), {}, ALL),
)
# The real site beside them (which of EDDI's two, or none), what is on the carriers, and what is ticked.
SUMS = (
    ("before a claim, with nothing known of a carrier", None, None, ["step-1"]),
    ("before a claim, with two carriers", None,
     {"3700000007": {"steel": 1200, "polymers": 515, "tritium": 90}, "3700000008": {"steel": 300}}, ["step-1", "step-2"]),
    ("beside a real site", 0, {"3700000007": {"steel": 5000, "cmmcomposite": 900}}, ["step-2"]),
    ("a real site alone", 1, {"3700000007": {}}, []),
)


def the_plan(links=None, sites=STEPS, name="LP 634-1") -> dict:
    return {"system_id64": LP_634_1, "system_name": name, "sites": sites, "links": links or {}}


def counted(sites, links, ticked) -> list[planned.Step]:
    return planned.steps_of(the_plan(links), [KnownSite(*one) for one in sites], ticked)


def tonnes(one: planned.Step) -> int:
    return sum(good["required"] for good in one.needs)


def a_haul(real, carriers) -> builds.Haul:
    """What ``builds.load`` gives with one real site, or none, and these carriers."""
    depot = () if real is None else (depot_lists()[real],)
    stock = {int(number): goods for number, goods in (carriers or {}).items()}
    found = the_haul(hold=HOLD, carriers=stock, listed=depot)
    return replace(found, carriers=[replace(one, goods=stock[one.carrier_id]) for one in found.carriers])


def recorded() -> dict:
    out = {"system_id64": str(LP_634_1), "system_name": "LP 634-1", "steps": STEPS, "which": [], "sums": []}
    for case, sites, links, ticked in WHICH:
        out["which"].append({
            "case": case, "links": links, "ticked": ticked,
            "sites": [{"market_id": market, "system_id64": str(system), "site_name": name}
                      for market, system, name in sites],
            "counted": [{"id": one.id, "name": one.name, "tonnes": tonnes(one)}
                        for one in counted(sites, links, ticked)]})
    for case, real, carriers, ticked in SUMS:
        found = a_haul(real, carriers)
        table = planned.added(found, found.together, counted((), {}, ticked))
        out["sums"].append({
            "case": case, "real": real, "carriers": carriers, "ticked": ticked,
            "left_t": table.left_t, "to_buy_t": table.to_buy_t, "trips": table.trips,
            "delivered": sorted(good.symbol for good in table.delivered),
            "goods": {good.symbol: {"left": good.left, "carrier": good.carrier, "to_buy": good.to_buy}
                      for good in table.goods}})
    return out


def test_the_page_and_the_window_count_the_same_planned_steps_and_add_them_up_alike():
    """To record the cases again:
    PYTHONPATH=apps/api/src:apps/importer/src:. python -m tests.test_haul_planned
    and then Prettier over the file, and the page's own tests."""
    assert json.loads(CASES.read_text(encoding="utf-8")) == recorded()


def test_what_a_step_takes_is_the_sheets_figure_and_the_first_port_takes_more():
    first, refinery, camp, outpost, later = counted((), {}, ALL)
    figures = {facility: cargo.facility_cargo(facility) for facility in ("coriolis_station", "refinery")}
    assert tonnes(first) == figures["coriolis_station"].as_first_port.tonnes > tonnes(later)
    assert tonnes(later) == figures["coriolis_station"].cargo.tonnes and tonnes(refinery) == figures["refinery"].cargo.tonnes
    assert [one.name for one in (first, refinery, camp, outpost)] == [
        "Step 1: Coriolis", "Step 2: Refinery hub", "Step 4: Ore Camp", "Step 5: Civilian outpost, on the ground"]


def test_every_facility_has_figures_and_a_name():
    names = planned._facility_names()
    assert set(names) == set(cargo._figures()) and len(set(names.values())) == len(names)
    # One that neither knows is left out, and stops nothing.
    odd = planned.steps_of(the_plan(sites=[step(1, "not_a_facility"), STEPS[1]]), (), ["step-1", "step-2"])
    assert [one.id for one in odd] == ["step-2"]


def test_a_plan_of_a_system_without_a_name_has_none():
    for name, shown in (("LP 634-1", "LP 634-1"), (f"System {LP_634_1}", None), (None, None), ("", None)):
        assert planned.steps_of(the_plan(name=name), (), ["step-2"])[0].system_name == shown


# -- in the window's answer ----------------------------------------------------------------


def ticks(**more) -> sums.Ticks:
    return sums.Ticks({}, frozenset(), NOW, **more)


def test_before_a_claim_the_planned_ones_stand_alone():
    steps = counted((), {}, ["step-1", "step-2"])
    found = a_haul(None, {"3700000007": {"steel": 1200}})
    told = route.shown(found, ticks(), MY_FID, steps)
    assert [(one.market_id, one.name, one.system, one.counted, one.planned, one.progress) for one in told.builds] == [
        (-1, "Step 1: Coriolis (planned)", "LP 634-1", True, True, 0.0),
        (-2, "Step 2: Refinery hub (planned)", "LP 634-1", True, True, 0.0)]
    whole = sum(tonnes(one) for one in steps)
    assert (told.left_t, told.progress, told.trips) == (whole, 0.0, -(-whole // HOLD))
    steel = next(good for good in told.goods if good.symbol == "steel")
    assert (steel.name, steel.carrier, steel.by_carrier) == ("Steel", 1200, {"3700000007": 1200})
    assert steel.to_buy == steel.left - 1200


def test_beside_real_ones_they_are_added_and_with_none_ticked_nothing_changes():
    found = the_haul(ticks())
    alone, both = route.shown(found, ticks(), None), route.shown(found, ticks(), None, counted((), {}, ["step-2"]))
    refinery = cargo.facility_cargo("refinery").cargo.tonnes
    assert both.left_t == alone.left_t + refinery and [one.planned for one in both.builds] == [False, False, True]
    assert 0 < both.progress < alone.progress
    # A real one that is unticked is no part of it, though it is the one docked at last.
    unticked = replace(ticks(), ticks={str(one.market_id): "off" for one in found.builds})
    only = route.shown(the_haul(unticked), unticked, None, counted((), {}, ["step-2"]))
    assert only.left_t == refinery and [one.counted for one in only.builds] == [False, False, True]
    assert WOMACK not in {one.market_id for one in only.builds if one.counted}


# -- in the window, and over the game --------------------------------------------------------


@pytest.fixture
def ticked(site, hauler):  # noqa: F811
    """The window with "The ones I ticked in Haul" chosen. ``ticked(steps, real)``: these planned
    steps are ticked and, unless told, none of the two real builds."""
    async def the_steps(_conn, account, _ticks, _sites):
        assert account == MEMBER
        return ticked.steps

    def ticked(steps, real=(), listed=2):
        ticked.steps = counted((), {}, steps)
        site.ticks = {str(one.market_id): "on" if one.market_id in real else "off" for one in the_haul().builds}
        site.haul = {"listed": depot_lists()[:listed]}
        changes.tell(MEMBER, changes.HAUL)
        hauler.tracker.choose(tracker.TICKED)
        hauler.later()
        return hauler.shows()
    site.patch.setattr(planned, "ticked", the_steps)
    return ticked


def test_before_a_claim_the_window_has_the_planned_one_and_says_so(ticked, hauler):  # noqa: F811
    refinery = cargo.facility_cargo("refinery").cargo
    view = ticked(["step-2"], listed=0)
    assert (view.title, view.planned, view.progress, view.note) == ("Step 2: Refinery hub", "Planned: the figures are an estimate", 0.0, "")
    assert view.summary == "{:,} t still to deliver · {} trips".format(refinery.tonnes, -(-refinery.tonnes // HOLD))
    assert {row.name: row.left for row in view.rows}["Steel"] == refinery.goods["steel"]
    # At a market what it sells is marked, as for any other build.
    hauler.dock()
    hauler.open_market()
    assert "Steel" in hauler.marked()
    # None at all: where they come from.
    assert ticked([], listed=0).note.endswith("Or tick a planned build in Haul.")


def test_beside_real_ones_it_says_which_are_planned(ticked):
    view = ticked(["step-2", "step-5"], real=[WOMACK])
    assert (view.title, view.planned) == (
        "3 builds", "Planned, so an estimate: Step 2: Refinery hub, Step 5: Civilian outpost, on the ground")
    assert ticked(ALL).planned == ("Planned, so an estimate: Step 1: Coriolis, Step 2: Refinery hub, Step 4: Ore Camp "
                                   "and 2 more builds")
    assert ticked([], real=[WOMACK]).planned == ""


def test_the_window_draws_it_and_offers_no_tick_for_it(ticked, screen):  # noqa: F811
    window, menu = screen.window, screen.window.menus[0][1]
    ticked(["step-2"], real=[WOMACK])
    window.draw()
    assert window.planned.shown and window.planned["text"] == "Planned, so an estimate: Step 2: Refinery hub"
    menu["postcommand"]()
    assert [one["label"] for one in menu.entries if "label" in one and "LP 634-1" in one["label"]] == [
        "Womack Landing, LP 634-1 · 24%", "Alcock Reach, LP 634-1 · 90%"]
    ticked([], real=[WOMACK])
    window.draw()
    assert not window.planned.shown


def test_it_is_there_over_the_game_too(ticked, hauler):  # noqa: F811
    def words(view):
        return [one[0] for one in over_game.lines_of(view, over_game.Place()).values()]
    lines = words(ticked(["step-2"], listed=0))
    assert lines[:2] == ["Step 2: Refinery hub 0%", "Planned: the figures are an estimate"] and lines[2].startswith("Next load: ")
    both = over_game.lines_of(ticked(["step-2", "step-5"], real=[WOMACK]), over_game.Place())
    assert all(len(text) <= over_game.LETTERS for text, *_ in both.values())
    # Each line on a line of its own.
    heights = [y for name, (_, _, x, y) in both.items() if x == over_game.EDGE]
    assert len(set(heights)) == len(heights)


def test_a_plugin_from_before_this_shows_them_by_name():
    """0.11.0 reads a build's number, name and share, and leaves the rest."""
    told = route.shown(a_haul(None, None), ticks(), MY_FID, counted((), {}, ["step-2"])).model_dump(mode="json")
    one, = told["builds"]
    assert isinstance(one["market_id"], int) and one["name"] == "Step 2: Refinery hub (planned)" and one["counted"]


# -- with the database -----------------------------------------------------------------------


@pytest.mark.db
def test_only_the_members_own_plans_and_ticks_and_never_a_copy(site, events_database):  # noqa: F811
    # The address itself, with nothing standing in for what is behind it.
    site.patch.undo()

    def keep(owner, system, copy, sites, links=None):
        events_database.execute(
            "INSERT INTO v3_private.colony_plan (owner_account_id, system_id64, copy_id, plan, version, changed_at) "
            "VALUES (%s, %s, %s, %s::jsonb, 1, now())",
            (owner, system, copy, json.dumps({"system_name": "LP 634-1", "sites": sites, "slots": {}, "links": links or {}})))

    def mark(owner, kind, thing, what):
        events_database.execute("INSERT INTO v3_private.member_mark VALUES (%s, %s, %s, %s, now())",
                                (owner, kind, thing, what))
    events_database.execute("DELETE FROM v3_private.colony_plan")
    events_database.execute("DELETE FROM v3_private.member_mark")
    no_copy = uuid.UUID(int=0)
    keep(MINE, LP_634_1, no_copy, STEPS, {"1": "step-7"})
    keep(MINE, LP_634_1, uuid.uuid4(), STEPS)
    keep(MINE, SOL, no_copy, [step(20, "refinery")])
    keep(THEIRS, LP_634_1, no_copy, STEPS)
    events_database.execute("INSERT INTO v3_private.colony_plan (owner_account_id, system_id64, copy_id, plan, favourite, "
                            "version, changed_at) VALUES (%s, 42, %s, NULL, true, 0, now())", (MINE, no_copy))
    for thing in ("step-2", "step-7"):
        mark(MINE, "planned", thing, "on")
    mark(THEIRS, "planned", "step-1", "on")

    async def ask(pool):
        app = FastAPI()
        app.state.limiter = limiter
        app.include_router(route.router)
        app.dependency_overrides[get_pool] = lambda: pool
        async with pool.acquire() as conn, conn.transaction():
            _, key = await keys.make_key(conn, MINE, "gaming PC")
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://haul.test") as client:
            answer = await client.post("/api/v1/plugin/tracker", json={"builds": "ticked"},
                                       headers={"Authorization": "Bearer %s" % key})
            assert answer.status_code == 200
            return answer.json()

    async def run():
        pool = await the_apis_own_pool(events_database)
        try:
            async with pool.acquire() as conn:
                out = []
                for account in (MINE, THEIRS, uuid.uuid4()):
                    which = await sums.ticks_of(conn, account)
                    out.append([one.id for one in await planned.ticked(
                        conn, account, which.planned, [KnownSite(1, LP_634_1, None)])])
            asks = [await ask(pool)]
            # They finish the build that they said is step 7, and nobody has opened the plan since.
            events_database.execute(
                "INSERT INTO v3_private.haul_site_reading (owner_account_id, market_id, read_at, system_id64, site_name, "
                "progress, complete, failed, needs) VALUES (%s, 1, now(), %s, 'Womack Landing', 1, true, false, '[]'::jsonb)",
                (MINE, LP_634_1))
            changes.tell(MINE, changes.HAUL)
            asks.append(await ask(pool))
            events_database.execute("DROP TABLE v3_private.colony_plan")
            changes.tell(MINE, changes.HAUL)
            asks.append(await ask(pool))
            return out, asks
        finally:
            await pool.close()

    ids, answers = asyncio.run(run())
    assert ids == [["step-2"], ["step-1"], []]
    figures = [cargo.facility_cargo(one).cargo.tonnes for one in ("refinery", "coriolis_station")]
    assert [(len(one["builds"]), one["left_t"]) for one in answers] == [(2, sum(figures)), (1, figures[0]), (0, 0)]


if __name__ == "__main__":
    CASES.write_text(json.dumps(recorded(), indent=2) + "\n", encoding="utf-8")
