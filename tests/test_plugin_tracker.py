"""The tracker window beside the game (Haul, step 10): the plugin's side
(apps/edmc-plugin/EDFinder/tracker.py) and the site's
(routers/plugin_tracker.py, edfinder_api/haul/tracker.py).

What must hold: the figures are the Haul page's own, for the member whose key
asks and nobody else; nothing is asked while the window is closed, once a minute
while the game runs and nothing has changed, and at most every ten seconds; what is in the ship is never
sent; a good this market sells, and that is still to be bought, is marked; what
to load fits the ship; the member's choices are kept, and a window they closed
stays closed; and nothing that fails here is seen by EDMC.

The sites' lists are EDDI's published samples and the market a real one from
Spansh's record of a system (both in tests/fixtures), written as the game writes
Market.json. The names of the sites are made up. Tk is a stand-in here, so what
the window looks like is not tested. The database test at the end needs
RATINGS_V4_VALIDATION_DATABASE_URL; CI sets EDF_DB_TESTS_REQUIRED=1 so it cannot
be skipped there.
"""
from __future__ import annotations

import asyncio
import copy
import json
import os
import sys
import threading
import types
import uuid
import zipfile
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI
from slowapi.errors import RateLimitExceeded

os.environ.setdefault("CORS_ORIGINS", "https://plugin-tracker-test.invalid")

from edfinder_api import changes  # noqa: E402
from edfinder_api.config import limiter  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.haul import builds, keys, readings  # noqa: E402
from edfinder_api.haul import tracker as sums  # noqa: E402
from edfinder_api.rate_limits import rate_limit_exceeded_handler  # noqa: E402
from edfinder_api.routers import haul as haul_route  # noqa: E402
from edfinder_api.routers import plugin_events, plugin_tracker as route  # noqa: E402
from tests.test_edmc_plugin import Clock, FakeConfig, Whole, load_file, plugin  # noqa: E402
from tests.test_exobiology import NoDatabase  # noqa: E402
from tests.test_haul_page import database, haul, send  # noqa: E402,F401
from tests.test_plugin_events import (  # noqa: E402,F401
    MINE, MY_FID, SPANSH, THEIRS, depot_lists, events_database, loadouts, the_apis_own_pool)

tracker = plugin.tracker
ADDRESS = tracker.ADDRESS
OTHER_FID = "F1000099"
MEMBER, KEY = uuid.UUID(int=51), "edfp_live"
FIRST, SECOND = depot_lists()
WOMACK, ALCOCK = FIRST["MarketID"], SECOND["MarketID"]
NAMES = {readings.symbol_of(good["Name"]): good["Name_Localised"]
         for depot in (FIRST, SECOND) for good in depot["ResourcesRequired"]}
MY_CARRIER, PORT = 3700000007, 3200000001
# A made-up load on the carrier: all the polymers the first site needs, and some of the steel.
ON_CARRIER = {MY_CARRIER: {"steel": 1200, "polymers": 515}}
LEFT = {readings.symbol_of(good["Name"]): good["RequiredAmount"] - good["ProvidedAmount"]
        for good in FIRST["ResourcesRequired"] if good["RequiredAmount"] > good["ProvidedAmount"]}


def real_market() -> "dict[str, int]":
    """What a real outpost sells: all sorts of metal, and no CMM Composite."""
    with zipfile.ZipFile(SPANSH) as archive:
        system = json.loads(archive.read("5070611621289.json"))["system"]
    places = [*system["stations"], *(one for body in system["bodies"] for one in body.get("stations", []))]
    listed = [(one.get("market") or {}).get("commodities") or [] for one in places]
    return max(({good["symbol"].lower(): good["supply"] for good in goods if good["supply"] and good["buyPrice"]}
                for goods in listed), key=lambda sold: "steel" in sold)


SOLD = real_market()


def market_file(folder: Path, market=PORT, sold=None, **changes) -> None:
    """Market.json as the game writes it, with a good it only buys."""
    items = [{"id": 1, "Name": "$%s_name;" % symbol, "Name_Localised": symbol, "Category": "$MARKET_category_metals;",
              "BuyPrice": 900, "SellPrice": 880, "MeanPrice": 900, "StockBracket": 2, "DemandBracket": 0,
              "Stock": stock, "Demand": 1, "Consumer": False, "Producer": True, "Rare": False}
             for symbol, stock in (SOLD if sold is None else sold).items()]
    items.append({"id": 2, "Name": "$CMMComposite_name;", "BuyPrice": 0, "SellPrice": 9000, "Stock": 0, "Demand": 50})
    told = {"timestamp": "2026-12-22T10:00:00Z", "event": "Market", "MarketID": market, "StationName": "Test Port",
            "StarSystem": "LP 634-1", "Items": items, **changes}
    (folder / "Market.json").write_text(json.dumps(told), encoding="utf-8")


NOW = datetime(2026, 12, 22, 10, tzinfo=timezone.utc)


def the_haul(counted=None, hold=784, commanders=(), carriers=ON_CARRIER, listed=(FIRST, SECOND)) -> builds.Haul:
    """What ``builds.load`` gives for the two sites, by its own ``table``."""
    now = NOW
    needs = {depot["MarketID"]: readings.reading_of(depot).needs for depot in listed}
    total = {}
    for stock in carriers.values():
        for symbol, held in stock.items():
            total[symbol] = total.get(symbol, 0) + held

    def table(rows):
        return builds.table(rows, NAMES, total if carriers else None, hold, carriers)
    every = [builds.Build(depot["MarketID"], now, 5, "LP 634-1", name, "SpaceConstructionDepot",
                          depot["ConstructionProgress"], table(needs[depot["MarketID"]]))
             for depot, name in ((FIRST, "Womack Landing"), (SECOND, "Alcock Reach")) if depot in listed]
    return builds.Haul(
        hold, now, now, every,
        table(builds.added_up([needs[one.market_id] for one in every if builds.is_counted(one, counted)])),
        carriers=[builds.CarrierShare(number, "T3S-T01", None, sum(stock.values()), 25000, sum(stock.values()))
                  for number, stock in carriers.items()],
        commanders=[builds.CommanderHold(fid, tonnes, now) for fid, tonnes in commanders])


@pytest.fixture(autouse=True)
def site(monkeypatch):
    """The address with the two sites behind it and one live key. ``site(body)``
    gives the answer; ``site.loaded`` is what was looked up."""
    limiter.reset()
    sums.kept.members.clear()

    async def ready(_):
        return True

    async def account_for_key(_, secret):
        return MEMBER if secret == KEY else None

    async def the_galaxy(_):
        return "v3_gen_test"

    async def load(_, account_id, galaxy, counted=None):
        assert (account_id, galaxy) == (MEMBER, "v3_gen_test")
        ask.loaded.append(counted)
        if ask.meanwhile:
            ask.meanwhile.pop()()
        return the_haul(counted, **ask.haul)

    async def ticks_of(_, account_id):
        assert account_id == MEMBER
        return sums.Ticks(ask.ticks, frozenset(), NOW)

    def ask(body, key=KEY, times=1, pool=None):
        app = FastAPI()
        app.state.limiter = limiter
        app.add_exception_handler(RateLimitExceeded, rate_limit_exceeded_handler)
        app.include_router(route.router)
        app.dependency_overrides[get_pool] = lambda: pool or NoDatabase()

        async def run():
            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(transport=transport, base_url="http://tracker.test") as client:
                return [await client.post(ADDRESS, json=body, headers={"Authorization": "Bearer %s" % key} if key else {})
                        for _ in range(times)]
        answers = asyncio.run(run())
        return answers[0] if times == 1 else answers
    ask.loaded, ask.meanwhile, ask.haul, ask.ticks = [], [], {}, {}
    ask.stand_in = [(keys, "ready", ready), (builds, "ready", ready), (keys, "account_for_key", account_for_key),
                    (route, "current_generation_schema", the_galaxy), (builds, "load", load), (sums, "ticks_of", ticks_of)]
    with monkeypatch.context() as patch:
        for where, name, stand_in in ask.stand_in:
            patch.setattr(where, name, stand_in)
        ask.patch = patch
        yield ask
    limiter.reset()
    sums.kept.members.clear()


# -- the site's side -----------------------------------------------------------------------


def test_the_one_docked_at_last_unless_told_which(site):
    answer = site({}).json()
    assert [(one["market_id"], one["name"], one["system"], one["counted"]) for one in answer["builds"]] == [
        (WOMACK, "Womack Landing", "LP 634-1", True), (ALCOCK, "Alcock Reach", "LP 634-1", False)]
    assert {good["symbol"]: good["left"] for good in answer["goods"]} == LEFT
    assert [good["left"] for good in answer["goods"]] == sorted(LEFT.values(), reverse=True)
    assert (answer["left_t"], answer["trips"]) == (sum(LEFT.values()), -(-sum(LEFT.values()) // 784))
    # The game's own share, and the carrier's goods taken off what is to buy, as on the page.
    assert answer["progress"] == FIRST["ConstructionProgress"]
    goods = {good["symbol"]: good for good in answer["goods"]}
    assert (goods["steel"]["carrier"], goods["steel"]["to_buy"]) == (1200, LEFT["steel"] - 1200)
    assert goods["steel"]["by_carrier"] == {str(MY_CARRIER): 1200} and goods["titanium"]["by_carrier"] == {}
    assert answer["carriers"] == [str(MY_CARRIER)]


def test_all_of_them_or_the_ones_asked_for_are_added_up_as_the_page_adds_them(site):
    both = the_haul().together
    for asked in ("all", [ALCOCK, WOMACK], [WOMACK, ALCOCK, 12345]):
        answer = site({"builds": asked}).json()
        assert answer["left_t"] == both.left_t and all(one["counted"] for one in answer["builds"])
        assert [(good["symbol"], good["left"]) for good in answer["goods"]] == [
            (good.symbol, good.left) for good in both.goods]
    required = sum(good["RequiredAmount"] for depot in (FIRST, SECOND) for good in depot["ResourcesRequired"])
    assert answer["progress"] == pytest.approx(1 - both.left_t / required)
    # What the game calls a site's progress is the same share.
    assert sums.progress_of(the_haul().builds[0].table) == pytest.approx(FIRST["ConstructionProgress"], abs=1e-5)
    second = site({"builds": [ALCOCK]}).json()
    assert [one["counted"] for one in second["builds"]] == [False, True]
    assert second["progress"] == SECOND["ConstructionProgress"]


def test_the_last_one_may_be_a_friends_when_the_member_docked_there(site, monkeypatch):
    """Own builds are listed before the ones shared with the member, whichever was read last."""
    def told(mine, read_by):
        return types.SimpleNamespace(mine=mine, read_by=read_by, helping=True, owner_name="A Friend")

    def the_last(womack_day, alcock, alcock_day):
        whole = the_haul()
        womack, other = whole.builds
        found = replace(whole, builds=[replace(womack, read_at=datetime(2026, 12, womack_day, tzinfo=timezone.utc))],
                        shared=[replace(other, read_at=datetime(2026, 12, alcock_day, tzinfo=timezone.utc), told=alcock)])
        (counted,) = sums.chosen(found, sums.LAST, None).counted
        return counted

    assert the_last(20, told(False, None), 21) == ALCOCK
    assert the_last(21, told(False, None), 20) == WOMACK
    # Read last, but by somebody else.
    assert the_last(20, told(False, "A Friend"), 21) == WOMACK
    whole = the_haul()
    only_theirs = replace(whole, builds=[], shared=[replace(whole.builds[1], told=told(False, "A Friend"))])
    assert sums.chosen(only_theirs, sums.LAST, None).counted == {ALCOCK}


def told(mine=False, helping=False):
    return types.SimpleNamespace(mine=mine, helping=helping, read_by=None)


def test_the_ones_ticked_in_haul_are_the_ones_the_page_counts():
    womack, alcock = the_haul().builds
    old = NOW - sums.COUNTS_FOR - timedelta(minutes=1)

    def counts(build, ticks=(), put_back=(), **changed):
        return sums.Ticks(dict(ticks), put_back, NOW)(replace(build, **changed))
    number = str(WOMACK)
    # A tick is a tick; without one a build counts for a fortnight after it was read.
    assert counts(womack) and not counts(womack, read_at=old)
    assert counts(womack, {number: "on"}, read_at=old) and not counts(womack, {number: "off"})
    assert counts(alcock, {number: "off"})
    # Finished: only when it was put back, and then like any other.
    assert not counts(womack, {number: "on"}, standing_at=NOW)
    assert counts(womack, put_back={number}, standing_at=NOW)
    assert not counts(womack, {number: "off"}, {number}, standing_at=NOW)
    # A friend's: the tick is the one that the sharing keeps, whatever the member's own list says.
    assert counts(womack, {number: "off"}, told=told(helping=True), read_at=old)
    assert not counts(womack, {number: "on"}, told=told())
    assert not counts(womack, {number: "off"}, told=told(mine=True, helping=True))


def test_the_page_and_the_window_count_the_same_builds():
    """The page's own test reads the same file (features/haul/haul.test.ts)."""
    cases = json.loads((Path(__file__).parents[1] / "apps/web/src/lib/features/haul/__fixtures__/which-builds-count.json")
                       .read_text(encoding="utf-8"))
    build = the_haul().builds[0]
    said = {case["build"]: sums.Ticks({str(WOMACK): case["tick"]} if case["tick"] else {}, (), NOW)(
        replace(build, read_at=NOW - timedelta(days=case["days"]), still_on=case["still_on"])) for case in cases}
    assert said == {case["build"]: case["counts"] for case in cases} and len(said) == len(cases) > 5


def test_the_window_adds_up_the_ones_ticked_in_haul(site):
    both = site({"builds": "ticked"}).json()
    assert [one["counted"] for one in both["builds"]] == [True, True]
    assert both["left_t"] == site({"builds": "all"}).json()["left_t"]
    # Another tick is seen as soon as the page has told the site of it.
    site.ticks[str(WOMACK)] = "off"
    assert site({"builds": "ticked"}).json() == both
    changes.tell(MEMBER, changes.HAUL)
    one = site({"builds": "ticked"}).json()
    assert [build["counted"] for build in one["builds"]] == [False, True]
    assert one["left_t"] == site({"builds": [ALCOCK]}).json()["left_t"]
    # With none ticked at all it is the one docked at last, as for the others.
    site.ticks[str(ALCOCK)] = "off"
    changes.tell(MEMBER, changes.HAUL)
    assert site({"builds": "ticked"}).json()["left_t"] == site({}).json()["left_t"]


def test_a_finished_build_that_was_put_back_is_there_and_another_is_not():
    found = the_haul(lambda _: True)
    womack, alcock = found.builds
    found = replace(found, builds=[alcock], finished=[replace(womack, standing_at=NOW)])
    back = sums.Ticks({}, {str(WOMACK)}, NOW)
    assert sums.chosen(found, back, None).counted == {WOMACK, ALCOCK}
    assert [one.market_id for one in route.shown(found, back, None).builds] == [ALCOCK, WOMACK]
    gone = sums.Ticks({}, (), NOW)
    assert sums.chosen(found, gone, None).counted == {ALCOCK}
    assert [one.market_id for one in route.shown(found, gone, None).builds] == [ALCOCK]


def test_with_none_of_those_asked_for_left_it_is_the_last_one(site):
    """A build that is finished is asked for once more by a plugin that has not heard."""
    assert site({"builds": [12345]}).json() == site({}).json()
    site.haul = {"listed": ()}
    changes.tell(MEMBER, changes.HAUL)
    nothing = site({"builds": "all"}).json()
    assert (nothing["builds"], nothing["goods"], nothing["progress"], nothing["left_t"]) == ([], [], 0.0, 0)


def test_trips_are_counted_at_the_hauler_of_the_commander_who_is_flying(site):
    site.haul = {"commanders": ((MY_FID, 1200), (OTHER_FID, 16))}
    trips = {fid: site({"fid": fid}).json()["trips"] for fid in (MY_FID, OTHER_FID, "F1")}
    total = sum(LEFT.values())
    # 16 t is no hauler: the member's own hold size is used, as on the page.
    assert trips == {MY_FID: -(-total // 1200), OTHER_FID: -(-total // 784), "F1": -(-total // 784)}


def test_an_answer_is_kept_until_the_plugin_sends_something_new(site, monkeypatch):
    clock = Clock(100.0)
    monkeypatch.setattr(sums.kept, "clock", clock)
    site({})
    site({})
    assert site.loaded == [None]
    # Another question, another commander: worked out on its own.
    site({"builds": "all"})
    site({"fid": MY_FID})
    assert len(site.loaded) == 3
    changes.tell(uuid.UUID(int=52), changes.HAUL)
    site({})
    assert len(site.loaded) == 3
    changes.tell(MEMBER, changes.HAUL)
    site({})
    assert len(site.loaded) == 4
    clock.now += sums.Kept.SECONDS
    site({})
    assert len(site.loaded) == 5


def test_an_answer_that_missed_a_change_is_not_kept(site):
    site.meanwhile = [lambda: changes.tell(MEMBER, changes.HAUL)]
    site({})
    site({})
    assert len(site.loaded) == 2


def test_only_with_a_live_key_and_forty_times_a_minute(site):
    assert site({}, key=None, pool=NoDatabase(may_be_used=False)).status_code == 401
    assert site({}, key="edfp_other").status_code == 401 and site.loaded == []
    limiter.reset()
    assert [one.status_code for one in site({}, times=41)] == [200] * 40 + [429]


@pytest.mark.parametrize("body", [
    {"builds": "some"}, {"builds": []}, {"builds": [0]}, {"builds": [2 ** 63]}, {"builds": ["5"]}, {"builds": [True]},
    {"builds": list(range(1, 102))}, {"fid": "F" * 25}, {"cargo": {"steel": 5}}], ids=str)
def test_anything_else_is_refused_before_the_database(site, body):
    assert site(body, pool=NoDatabase(may_be_used=False)).status_code == 422


def test_before_haul_is_set_up_it_says_when_to_come_back(site):
    async def not_ready(_):
        return False
    site.patch.setattr(builds, "ready", not_ready)
    answer = site({})
    assert (answer.status_code, answer.headers["Retry-After"]) == (503, "300")


def test_the_plugin_asks_the_address_the_site_has_within_its_limits():
    from edfinder_api.main import app

    assert ADDRESS in app.openapi()["paths"] and tracker.EVENTS_ADDRESS == plugin.ADDRESS
    assert (tracker.TICKED, tracker.LAST, tracker.ALL, tracker.TICKED_MAX) == (
        sums.TICKED, sums.LAST, sums.ALL, route.ASKED_MAX)
    assert 60 / tracker.ASK_EVERY_SECONDS * 3 < 40
    assert tracker.DEPOT == plugin.DEPOT and tracker.plugin_name == plugin.plugin_name


# -- the plugin's side ---------------------------------------------------------------------


class Hauler:
    """A member on one PC with the window open, whose plugin asks the site above.
    They have chosen "The site I docked at last", unless ``chose`` says otherwise."""

    def __init__(self, site, folder, is_open=True, chose=tracker.LAST):
        self.site, self.folder, self.clock = site, folder, Clock(1000.0)
        self.config = FakeConfig(**({tracker.OPEN_SETTING: tracker.YES} if is_open else {}),
                                 **({tracker.BUILDS_SETTING: chose} if chose else {}))
        self.playing = True
        self.asked, self.answers = [], []
        self.key, self.address = KEY, "https://ed-finder.test/"
        self.state = {"FID": MY_FID, "Cargo": {}, "CargoCapacity": 784}
        self.tracker = tracker.Tracker(self.post, lambda: (self.key, self.address), plugin.safe_address,
                                       lambda: self.folder, tracker.Choices(lambda: self.config), self.clock,
                                       lambda: "12:00", lambda: self.playing)
        if is_open:
            self.tracker.opened(True)

    def post(self, url, body, key):
        assert url == "https://ed-finder.test" + ADDRESS and not self.tracker.lock.locked()
        self.asked.append(json.loads(json.dumps(body)))
        answer = self.answers.pop(0) if self.answers else None
        if isinstance(answer, Exception):
            raise answer
        if answer is not None:
            return answer
        limiter.reset()
        given = self.site(self.asked[-1], key=key)
        return (200, given.json()) if given.status_code == 200 else given.status_code

    def line(self, kind, state=None, is_beta=False, **entry):
        self.state.update(state or {})
        self.tracker.entry({"timestamp": "2026-12-22T10:00:00Z", "event": kind, **entry}, self.state, is_beta)

    def later(self, seconds=20.0):
        self.clock.now += seconds
        return self.tracker.one_round()

    def dock(self, market=PORT, **entry):
        self.line("Docked", MarketID=market, StationType="Outpost", StationName="Test Port", **entry)

    def open_market(self, **changes):
        market_file(self.folder, **changes)
        self.line("Market", MarketID=PORT)
        self.tracker.one_round()

    def shows(self):
        return self.tracker.view()

    def marked(self):
        return [row.name for row in self.shows().rows if row.here]


@pytest.fixture
def hauler(site, tmp_path):
    one = Hauler(site, tmp_path)
    one.later()
    return one


def test_what_is_still_needed_what_is_aboard_and_what_to_load(hauler):
    assert hauler.asked == [{"builds": "last"}]
    view = hauler.shows()
    assert (view.title, view.summary, view.load) == (
        "Womack Landing", "16,201 t still to deliver · 21 trips", "Next load: CMM Composite 784 t")
    assert view.progress == FIRST["ConstructionProgress"] and view.note == "" and view.time == "12:00"
    assert [(row.name, row.left) for row in view.rows[:2]] == [("CMM Composite", 4368), ("Steel", 4302)]
    hauler.line("MarketBuy", {"Cargo": {"steel": 184, "drones": 16}}, Type="steel", Count=184)
    view = hauler.shows()
    steel = next(row for row in view.rows if row.name == "Steel")
    assert (steel.ship, steel.carrier, steel.covered, steel.here) == (184, 1200, False, False)
    # The limpets take room; and the carrier has all the polymers there are to bring.
    assert view.load == "Next load: CMM Composite 584 t"
    assert [row.name for row in view.rows if row.covered] == ["Polymers"]


def test_the_ship_is_never_told_to_the_site(hauler):
    hauler.line("Cargo", {"Cargo": {"steel": 184}, "Credits": 5})
    hauler.dock()
    hauler.open_market()
    hauler.later()
    assert len(hauler.asked) == 2
    assert all(set(body) <= {"builds", "fid"} for body in hauler.asked) and hauler.asked[-1]["fid"] == MY_FID


def test_at_a_market_what_it_sells_and_is_still_to_buy_is_marked(hauler):
    hauler.dock()
    assert hauler.marked() == [] and hauler.shows().load.startswith("Next load")
    hauler.open_market()
    sold_and_wanted = [NAMES[symbol] for symbol in sorted(LEFT, key=lambda one: -LEFT[one])
                       if symbol in SOLD and symbol != "polymers"]
    assert "Steel" in sold_and_wanted and "polymers" in SOLD and hauler.marked() == sold_and_wanted
    view = hauler.shows()
    assert (view.mark, view.load) == ("sold here", "Buy here: Steel 784 t")
    # No more than there is to buy, or than it has: then the next good fills the ship.
    hauler.open_market(sold={**SOLD, "steel": 300})
    assert hauler.shows().load == "Buy here: Steel 300 t, Titanium 484 t"
    hauler.line("MarketBuy", {"Cargo": {"steel": 300, "titanium": 484}})
    assert hauler.shows().load == "Ship full: 784 t to deliver"
    hauler.line("Undocked")
    assert hauler.marked() == [] and hauler.shows().mark == ""


def test_with_a_ship_that_is_full_or_at_the_site_it_is_the_load_after_this_one(hauler):
    hauler.line("Undocked", {"Cargo": {"cmmcomposite": 784}})
    assert hauler.shows().load == "Next load: CMM Composite 784 t"
    hauler.line("Docked", {"Cargo": {"cmmcomposite": 300}}, MarketID=WOMACK)
    assert hauler.shows().load == "Next load: CMM Composite 784 t"
    hauler.line("Undocked", {"Cargo": {"gold": 784}})
    assert hauler.shows().load == "No room: the ship is full of other things"
    # A fighter has no hold: the load is for the hauler the site knows of.
    hauler.line("Loadout", {"Cargo": {}, "CargoCapacity": 0})
    assert hauler.shows().load == "Next load: CMM Composite 784 t"


def test_at_the_members_own_carrier_it_is_what_the_carrier_has(hauler):
    hauler.dock(MY_CARRIER)
    assert hauler.marked() == ["Steel", "Polymers"]
    assert (hauler.shows().mark, hauler.shows().load) == ("load here", "Load here: Steel 784 t")
    hauler.line("CargoTransfer", {"Cargo": {"steel": 1200}, "CargoCapacity": 1232})
    assert hauler.shows().load == "Load here: Steel 32 t"


def test_only_what_this_market_sells(hauler):
    hauler.tracker.choose_only_here(True)
    everything = len(LEFT)
    # Between stations there is nothing to leave out, nor at the site itself.
    assert len(hauler.shows().rows) == everything and hauler.shows().note == ""
    hauler.dock(WOMACK)
    assert len(hauler.shows().rows) == everything and hauler.shows().note == ""
    hauler.dock()
    assert len(hauler.shows().rows) == everything
    assert hauler.shows().note == "Open the commodities market to see what is sold here"
    hauler.open_market()
    # Also what the carrier covers: the member asked what is sold.
    assert {row.name for row in hauler.shows().rows} == {NAMES[symbol] for symbol in LEFT if symbol in SOLD}
    assert hauler.config.get_str(tracker.ONLY_HERE_SETTING) == tracker.YES


def test_a_market_file_that_is_half_written_or_anothers_is_tried_again(hauler):
    hauler.dock()
    (hauler.folder / "Market.json").write_text('{"MarketID": 32000', encoding="utf-8")
    hauler.line("Market", MarketID=PORT)
    assert hauler.tracker.one_round() <= 1.0 and hauler.marked() == []
    market_file(hauler.folder, market=PORT + 1)
    hauler.tracker.one_round()
    assert hauler.marked() == []
    market_file(hauler.folder)
    hauler.tracker.one_round()
    assert "Steel" in hauler.marked()
    # Three tries, and then it is let be.
    (hauler.folder / "Market.json").unlink()
    hauler.line("Market", MarketID=PORT)
    for _ in range(tracker.MARKET_TRIES):
        assert hauler.tracker.to_read is not None
        hauler.tracker.one_round()
    assert hauler.tracker.to_read is None


def test_frontiers_list_does_until_the_market_is_opened(hauler):
    listed = [{"id": 1, "name": symbol.capitalize(), "buyPrice": 900, "stock": stock} for symbol, stock in SOLD.items()]
    data = {"lastStarport": {"id": PORT, "commodities": [*listed, {"name": "Water", "buyPrice": 0, "stock": 0}]}}
    hauler.dock()
    hauler.tracker.frontiers_list(data, True)
    assert hauler.marked() == []
    hauler.tracker.frontiers_list(data)
    assert "Steel" in hauler.marked()
    hauler.open_market(sold={"titanium": 5000})
    hauler.tracker.frontiers_list(data)
    assert hauler.marked() == ["Titanium"]
    for odd in ({}, {"lastStarport": None}, {"lastStarport": {"id": PORT, "commodities": {}}}, None, 5):
        hauler.tracker.frontiers_list(odd)


# -- when it asks --------------------------------------------------------------------------


def test_nothing_is_asked_while_the_window_is_closed(site, tmp_path):
    hauler = Hauler(site, tmp_path, is_open=False)
    hauler.dock(WOMACK)
    hauler.line(plugin.DEPOT, MarketID=WOMACK)
    hauler.tracker.settings_changed()
    assert [hauler.later(100) for _ in range(5)] == [None] * 5 and hauler.asked == []
    hauler.tracker.opened(True)
    hauler.later(0)
    assert hauler.asked == [{"builds": [WOMACK], "fid": MY_FID}]
    hauler.tracker.opened(False)
    hauler.dock(PORT)
    hauler.later(100)
    assert len(hauler.asked) == 1


def test_while_nothing_has_changed_it_is_asked_once_a_minute_and_not_without_the_game(hauler):
    for _ in range(60):
        hauler.line("ReceiveText", Message="o7")
        hauler.line("Music")
        hauler.later(10)
    # Once at the start, once more when EDMC said who is flying, and in ten minutes.
    assert 10 <= len(hauler.asked) <= 12
    hauler.playing = False
    hauler.later(tracker.AGAIN_EVERY_SECONDS)
    asked = len(hauler.asked)
    assert [hauler.later(600) for _ in range(5)] == [None] * 5 and len(hauler.asked) == asked


def test_the_figures_are_new_when_the_game_is_started_again(hauler):
    hauler.line("Undocked")
    hauler.playing = False
    hauler.later(tracker.AGAIN_EVERY_SECONDS)
    asked = len(hauler.asked)
    hauler.later(8 * 3600)
    hauler.playing = True
    hauler.line("LoadGame")
    assert hauler.later(0) == tracker.AGAIN_EVERY_SECONDS and len(hauler.asked) == asked + 1


def sent(hauler, status=200, **receipt):
    post = hauler.tracker.listening(lambda url, body, key: (status, receipt) if receipt else status)
    return post("https://ed-finder.test" + plugin.ADDRESS, {}, KEY)


def test_what_the_site_has_kept_is_asked_for_at_once_and_what_it_had_already_is_not(hauler):
    asked = len(hauler.asked)
    # The game writes the same list again every few seconds; the site keeps it once.
    assert sent(hauler, kept=0, refused=0) == (200, {"kept": 0, "refused": 0})
    assert sent(hauler, status=503) == 503
    hauler.later(tracker.AGAIN_EVERY_SECONDS - 1)
    assert len(hauler.asked) == asked
    assert sent(hauler, kept=1) == (200, {"kept": 1})
    hauler.later(0)
    assert len(hauler.asked) == asked + 1


def test_a_delivery_is_followed_until_the_site_has_it(hauler):
    hauler.line("ColonisationContribution", {"Cargo": {}}, MarketID=WOMACK)
    assert hauler.shows().time == "Updating…"
    # The site was not heard to keep it: it is asked in the end all the same.
    assert hauler.later(5) > 0
    hauler.later(20)
    assert hauler.shows().time == "12:00"


def test_however_much_happens_it_is_asked_at_most_every_ten_seconds(hauler):
    hauler.asked.clear()
    for second in range(120):
        hauler.dock(PORT + second)
        sent(hauler, kept=1)
        hauler.later(1.0)
    assert 11 <= len(hauler.asked) <= 13


def test_a_tick_is_answered_without_waiting_ten_seconds(hauler):
    hauler.tracker.choose(tracker.ALL)
    hauler.later(2.0)
    assert hauler.asked[-1]["builds"] == "all" and hauler.shows().title == "2 builds"
    hauler.answers = [OSError("no way")]
    hauler.tracker.tick(WOMACK, True)
    hauler.later(2.0)
    # But a site that does not answer is left alone, whatever is ticked.
    asked = len(hauler.asked)
    hauler.tracker.tick(ALCOCK, True)
    hauler.later(5.0)
    assert len(hauler.asked) == asked


@pytest.mark.parametrize("answer, wait, said", [
    (OSError("no way"), 30, "No answer from ED-Finder"), (503, 30, "No answer from ED-Finder"),
    ((503, 300), 300, "No answer from ED-Finder"), (429, 30, "No answer from ED-Finder"),
    (200, 30, "No answer from ED-Finder"), ((200, {"builds": "?"}), 30, "No answer from ED-Finder"),
    ((503, 10 ** 8), 3600, "No answer from ED-Finder"),
    (404, 3600, "This ED-Finder has no tracker yet")], ids=str)
def test_a_site_that_is_slow_old_or_away_is_left_alone_and_the_last_figures_stay(hauler, answer, wait, said):
    hauler.answers = [answer]
    sent(hauler, kept=1)
    assert hauler.later(20) == wait
    view = hauler.shows()
    assert (view.note, view.title, view.time) == (said, "Womack Landing", "12:00") and view.rows
    asked = len(hauler.asked)
    hauler.later(wait - 1)
    assert len(hauler.asked) == asked
    hauler.later(1)
    assert len(hauler.asked) == asked + 1 and hauler.shows().note == ""


def test_failing_again_and_again_waits_longer(hauler):
    hauler.answers = [OSError("no way")] * 4
    sent(hauler, kept=1)
    waits = [hauler.later(20)]
    for _ in range(3):
        waits.append(hauler.later(waits[-1]))
    assert waits == [30, 120, 120, 120]


def test_without_a_key_that_works_nothing_is_asked_until_it_is_put_right(site, tmp_path):
    hauler = Hauler(site, tmp_path)
    for key, address, said in (("", "https://ed-finder.test/", "Add your key in EDMC's Settings, ED-Finder tab"),
                               (KEY, "http://ed-finder.test/", "ED-Finder's address in Settings must start with https://")):
        hauler.key, hauler.address = key, address
        hauler.tracker.settings_changed()
        hauler.later()
        assert hauler.asked == [] and hauler.shows().note == said
    hauler.key, hauler.address = "edfp_wrong", "https://ed-finder.test/"
    hauler.tracker.settings_changed()
    for _ in range(5):
        hauler.later(4000)
    assert len(hauler.asked) == 1 and "did not accept the key" in hauler.shows().note
    hauler.key = KEY
    hauler.tracker.settings_changed()
    hauler.later()
    assert hauler.shows().title == "Womack Landing"


def test_nothing_of_the_beta_and_nothing_odd_is_followed(hauler):
    asked = len(hauler.asked)
    hauler.line("Docked", {"Cargo": {"steel": 5}}, is_beta=True, MarketID=PORT)
    assert hauler.tracker.dock is None and hauler.tracker.aboard == {}
    hauler.tracker.entry(None, None)
    hauler.tracker.entry({"event": "Docked", "MarketID": "?"}, {"Cargo": {"steel": "x", "gold": -3, 5: 2.5}, "FID": 7})
    hauler.tracker.entry({"event": "Market"}, None)
    hauler.later(tracker.AGAIN_EVERY_SECONDS - 1)
    assert len(hauler.asked) == asked and hauler.shows().title == "Womack Landing"


def test_edmc_started_with_the_game_running_says_where_the_ship_is(hauler):
    hauler.line("StartUp", {"IsDocked": True, "MarketID": str(MY_CARRIER), "Cargo": {"steel": 100}})
    assert hauler.shows().mark == "load here" and hauler.shows().load == "Load here: Steel 684 t"


# -- which builds --------------------------------------------------------------------------


def test_the_site_docked_at_last_is_followed_and_remembered(hauler):
    hauler.line(plugin.DEPOT, MarketID=ALCOCK)
    hauler.later()
    assert hauler.asked[-1]["builds"] == [ALCOCK] and hauler.shows().title == "Alcock Reach"
    again = Hauler(hauler.site, hauler.folder)
    again.config.saved = dict(hauler.config.saved)
    again.later()
    assert again.asked[-1]["builds"] == [ALCOCK]


def test_ticked_builds_stay_whatever_is_docked_at_until_they_are_finished(hauler, site):
    hauler.tracker.tick(ALCOCK, True)
    hauler.line(plugin.DEPOT, MarketID=WOMACK)
    hauler.later()
    assert hauler.asked[-1]["builds"] == [ALCOCK] and hauler.shows().title == "Alcock Reach"
    hauler.tracker.tick(WOMACK, True)
    hauler.later()
    assert hauler.shows().title == "2 builds" and hauler.tracker.ticked() == (WOMACK, ALCOCK)
    # Finished: it is not in the list, and is ticked no more.
    site.haul = {"listed": (SECOND,)}
    changes.tell(MEMBER, changes.HAUL)
    sent(hauler, kept=1)
    hauler.later()
    assert hauler.tracker.ticked() == (ALCOCK,) and hauler.shows().title == "Alcock Reach"
    hauler.tracker.tick(ALCOCK, False)
    assert hauler.tracker.choices.builds() == tracker.LAST


def test_somebody_who_never_chose_sees_the_ones_ticked_in_haul(site, tmp_path):
    hauler = Hauler(site, tmp_path, chose=None)
    hauler.later()
    assert hauler.asked == [{"builds": "ticked"}] and hauler.shows().title == "2 builds"
    # Docking at one of them changes nothing of that.
    hauler.line(tracker.DEPOT, MarketID=ALCOCK)
    hauler.later()
    assert hauler.asked[-1] == {"builds": "ticked", "fid": MY_FID} and hauler.shows().title == "2 builds"
    assert not hauler.shows().other


def test_a_tick_on_the_page_is_seen_within_a_minute_while_the_game_runs(site, tmp_path):
    hauler = Hauler(site, tmp_path, chose=None)
    assert hauler.later() == tracker.AGAIN_EVERY_SECONDS
    site.ticks[str(WOMACK)] = "off"
    changes.tell(MEMBER, changes.HAUL)
    hauler.later(tracker.AGAIN_EVERY_SECONDS - 1)
    assert len(hauler.asked) == 1
    hauler.later(1)
    assert len(hauler.asked) == 2 and hauler.shows().title == "Alcock Reach"
    # Something new is asked for at once all the same, and the minute starts again.
    sent(hauler, kept=1)
    assert hauler.later() == tracker.AGAIN_EVERY_SECONDS and len(hauler.asked) == 3
    # Without the game nobody is hauling.
    hauler.playing = False
    assert hauler.later(tracker.AGAIN_EVERY_SECONDS) is None and len(hauler.asked) == 4


@pytest.mark.parametrize("chosen", [tracker.LAST, tracker.ALL, (WOMACK,)])
def test_what_the_members_other_pc_delivers_is_seen_within_a_minute(site, tmp_path, chosen):
    """Two commanders on two PCs, one build. Nothing happens on this PC."""
    hauler = Hauler(site, tmp_path)
    hauler.tracker.choose(chosen)
    hauler.later()
    before = hauler.shows().summary
    less = copy.deepcopy(FIRST)
    good = next(one for one in less["ResourcesRequired"] if one["RequiredAmount"] - one["ProvidedAmount"] > 100)
    good["ProvidedAmount"] += 100
    site.haul = {"listed": (less, SECOND)}
    changes.tell(MEMBER, changes.HAUL)
    hauler.later(tracker.AGAIN_EVERY_SECONDS)
    assert hauler.shows().summary != before
    # Not while nobody plays here.
    hauler.playing = False
    hauler.later(tracker.AGAIN_EVERY_SECONDS)
    asked = len(hauler.asked)
    assert hauler.later(3600) is None and len(hauler.asked) == asked


def test_a_site_from_before_the_ticks_shows_the_one_docked_at_last(site, tmp_path):
    hauler = Hauler(site, tmp_path, chose=None)
    hauler.answers = [422]
    assert hauler.later() == tracker.ASK_BY_HAND_SECONDS
    hauler.later(tracker.ASK_BY_HAND_SECONDS)
    assert [one["builds"] for one in hauler.asked] == ["ticked", "last"]
    assert hauler.shows().title == "Womack Landing" and not hauler.shows().note
    assert hauler.tracker.choices.builds() == tracker.TICKED


def test_no_builds_and_everything_delivered_are_said_in_words(hauler, site):
    done = copy.deepcopy(FIRST)
    for good in done["ResourcesRequired"]:
        good["ProvidedAmount"] = good["RequiredAmount"]
    for told, title, summary in ((the_haul(listed=()), "No builds", ""),
                                 (the_haul(), "Womack Landing", "Everything is delivered")):
        if told.builds:
            told.builds[0].table = builds.table(readings.reading_of(done).needs, NAMES, None, 784)
        answer = json.loads(route.shown(told, "last", None).model_dump_json())
        hauler.answers = [(200, answer)]
        sent(hauler, kept=1)
        hauler.later()
        view = hauler.shows()
        assert (view.title, view.summary, view.load, view.rows) == (title, summary, "", [])


def test_a_long_list_says_what_is_left_out(hauler):
    many = {"builds": [{"market_id": 1, "progress": 0.5, "counted": True}], "left_t": 210, "to_buy_t": 210,
            "progress": 0.5, "carriers": [], "goods": [
                {"symbol": "good%d" % place, "left": 20 - place, "to_buy": 20 - place, "by_carrier": {}}
                for place in range(20)]}
    hauler.line("Music")
    hauler.answers = [(200, many)]
    sent(hauler, kept=1)
    hauler.later()
    view = hauler.shows()
    assert len(view.rows) == tracker.ROWS_MAX and view.more == "and 5 more kinds of goods, 15 t"
    assert view.title == "Site 1" and not view.has_carrier
    assert view.load == "Next load: good0 20 t, good1 19 t, good2 18 t and 17 more kinds of goods"


def test_what_is_kept_wrongly_counts_as_not_chosen():
    config = FakeConfig(**{tracker.BUILDS_SETTING: "x,,-4", tracker.SITE_SETTING: "?", tracker.SIZE_SETTING: "Huge",
                           tracker.SEE_THROUGH_SETTING: "0", tracker.SPOT_SETTING: "5", tracker.OPEN_SETTING: "1"})
    choices = tracker.Choices(lambda: config)
    assert (choices.open(), choices.builds(), choices.site(), choices.size(), choices.see_through(), choices.spot()) == (
        False, tracker.TICKED, None, "Medium", "Not at all", None)
    choices.set_spot(-1200, 40)
    assert choices.spot() == (-1200, 40)


# -- the window, with a stand-in for Tk --------------------------------------------------------


class Widget:
    """Stands in for any of Tk's widgets: keeps its options and whether it is shown."""
    fail = False

    def __init__(self, parent=None, **options):
        if Widget.fail:
            raise RuntimeError("no Tk today")
        self.parent, self.options, self.shown, self.bound, self.waiting = parent, dict(options), None, {}, []
        self.place, self.entries, self.gone, self.attributed = "300x200+0+0", [], False, {}

    def __setitem__(self, name, value):
        self.options[name] = value

    def __getitem__(self, name):
        return self.options.get(name, "")

    def configure(self, **options):
        self.options.update(options)

    def cget(self, name):
        return {"background": "grey4", "foreground": "#ff8000"}.get(name, "")

    def winfo_rgb(self, colour):
        return {"grey4": (2570, 2570, 2570), "#ff8000": (65535, 32896, 0)}.get(str(colour), (0, 0, 0))

    def grid(self, **_):
        self.shown = True

    def grid_remove(self):
        self.shown = False

    def after(self, _, call):
        self.waiting.append(call)
        return call

    def after_cancel(self, call):
        self.waiting = [one for one in self.waiting if one is not call]

    def bind(self, event, call):
        self.bound[event] = call

    def attributes(self, name, value):
        self.attributed[name] = value

    def geometry(self, place=None):
        if place is not None:
            self.place = "300x200" + place
        return self.place

    def destroy(self):
        self.gone = True

    def winfo_reqwidth(self):
        return 300

    winfo_width = winfo_height = winfo_reqwidth

    def winfo_screenwidth(self):
        return 1920

    winfo_screenheight = winfo_screenwidth

    def delete(self, *_):
        self.entries = []

    def _entry(self, **options):
        self.entries.append(options)

    add_radiobutton = add_checkbutton = add_command = _entry

    def nothing(self, *_, **__):
        return None

    columnconfigure = withdraw = deiconify = title = resizable = protocol = nothing
    update_idletasks = add_separator = create_rectangle = nothing


class Variable:
    def __init__(self, _, value):
        self.value = value

    def get(self):
        return self.value

    def set(self, value):
        self.value = value


class Font:
    def __init__(self, **_):
        self.size = 0

    def configure(self, size):
        self.size = size

    def measure(self, text):
        return len(text) * self.size

    def actual(self, _):
        return "Segoe UI"


@pytest.fixture
def screen(monkeypatch, hauler):
    """EDMC's main window with the plugin's button in it, and the tracker as it was left."""
    names = dict.fromkeys(("Toplevel", "Frame", "Label", "Canvas", "Menubutton", "Menu", "Button"), Widget)
    fake = types.SimpleNamespace(**names, StringVar=Variable, BooleanVar=Variable, NSEW="nsew", W="w", E="e", EW="ew",
                                 LEFT="left", GROOVE="groove", END="end", DISABLED="disabled")
    fake.font = types.SimpleNamespace(Font=Font, nametofont=lambda _: Font())
    monkeypatch.setitem(sys.modules, "tkinter", fake)
    monkeypatch.setitem(sys.modules, "tkinter.font", fake.font)
    monkeypatch.setattr(Widget, "fail", False)
    button = Widget()
    hauler.tracker.attach(button, Widget())
    button.waiting.pop()()
    return types.SimpleNamespace(button=button, window=hauler.tracker.window, hauler=hauler)


def chosen(menu, label):
    """Open a menu and choose what has this label."""
    menu["postcommand"]()
    entry = next(one for one in menu.entries if one["label"] == label)
    if "value" not in entry and "variable" in entry:
        entry["variable"].set(not entry["variable"].get())
    entry["command"]()


def test_the_window_shows_the_view_and_draws_again_only_when_something_changed(screen):
    window, hauler = screen.window, screen.hauler
    assert screen.button["text"] == tracker.HIDE
    top = window.top
    assert top.attributed["-topmost"] is True
    assert (window.title["text"], window.percent["text"]) == ("Womack Landing", "24%")
    words = [[label["text"] for label in line] for line in window.lines]
    assert words[0] == ["", "Left", "Ship", "Carrier", ""]
    assert words[2] == ["Steel", "4,302", "·", "1,200", ""] and len(words) == len(LEFT) + 1
    drawn = []
    window.draw, draw = lambda: drawn.append(1) or draw(), window.draw
    top.waiting.pop()()
    assert drawn == []
    hauler.dock()
    hauler.open_market()
    top.waiting.pop()()
    assert drawn == [1] and window.load["text"] == "Buy here: Steel 784 t"
    assert [label["text"] for label in window.lines[2]] == ["Steel", "4,302", "·", "1,200", "sold here"]
    # Fewer rows leave none behind.
    chosen(window.menus[1][1], "Only what this market sells")
    top.waiting.pop()()
    assert sum(1 for line in window.lines if line[0].shown) == 1 + sum(1 for symbol in LEFT if symbol in SOLD)


def test_beside_a_stop_it_does_not_name_another_load(screen):
    window, hauler, said = screen.window, screen.hauler, plugin.route.Said("Next stop 1 of 3: Dawes Hub", "Achenar", "Buy Titanium 304 t")
    window.draw()
    assert window.load["text"].startswith("Next load: ") and window.load.shown
    hauler.tracker.route = types.SimpleNamespace(seen=lambda: 1, said=lambda: said)
    window.draw()
    assert window.load["text"] == "" and not window.load.shown
    # Where it can be loaded it is what to do there.
    hauler.dock()
    hauler.open_market()
    window.draw()
    assert window.load["text"] == "Buy here: Steel 784 t" and window.load.shown


def test_closed_it_stays_closed_and_open_it_comes_back_where_it_was(screen):
    window, config = screen.window, screen.hauler.config
    top = window.top
    top.geometry("+-1200+77")
    top.bound["<Configure>"](types.SimpleNamespace(widget=top))
    top.waiting.pop()()
    assert config.get_str(tracker.SPOT_SETTING) == "-1200,77"
    # What is inside it moving about is not the window being moved.
    top.geometry("+5+5")
    waiting = len(top.waiting)
    top.bound["<Configure>"](types.SimpleNamespace(widget=window.body))
    assert len(top.waiting) == waiting
    screen.button["command"]()
    assert top.gone and window.top is None and screen.button["text"] == tracker.SHOW
    window.open_as_left()
    assert window.top is None and config.get_str(tracker.OPEN_SETTING) == ""
    screen.button["command"]()
    assert window.top.place == "300x200+5+5" and config.get_str(tracker.OPEN_SETTING) == tracker.YES
    # On a screen that is gone it comes back to this one.
    window.close()
    config.set(tracker.SPOT_SETTING, "-1200,77")
    window.open_or_close()
    assert window.top.place == "300x200+1580+120"
    # What was waiting for the window that is gone does nothing.
    for call in top.waiting:
        call()


def test_the_choices_in_the_menus_are_kept_and_done(screen):
    window, hauler = screen.window, screen.hauler
    builds_menu, options = (menu for _, menu in window.menus)
    chosen(builds_menu, "Alcock Reach, LP 634-1 · 90%")
    assert hauler.tracker.ticked() == (ALCOCK,)
    chosen(builds_menu, "Womack Landing, LP 634-1 · 24%")
    assert hauler.tracker.ticked() == (WOMACK, ALCOCK)
    chosen(builds_menu, "Womack Landing, LP 634-1 · 24%")
    assert hauler.tracker.ticked() == (ALCOCK,)
    chosen(builds_menu, "All of them")
    assert hauler.tracker.choices.builds() == tracker.ALL
    chosen(builds_menu, "The site I docked at last")
    assert hauler.tracker.choices.builds() == tracker.LAST
    chosen(builds_menu, "The ones I ticked in Haul")
    assert hauler.tracker.choices.builds() == tracker.TICKED
    chosen(options, "Large")
    assert window.plain.size == 12 and hauler.tracker.choices.size() == "Large"
    chosen(options, "Half")
    assert window.top.attributed["-alpha"] == 0.65 and hauler.tracker.choices.see_through() == "Half"
    # A new theme in EDMC's settings is taken over.
    drawn = window.drawn
    hauler.tracker.settings_changed()
    assert window.drawn != drawn


def test_a_window_that_cannot_be_made_troubles_nothing(screen, monkeypatch):
    screen.button["command"]()
    monkeypatch.setattr(Widget, "fail", True)
    screen.button["command"]()
    assert screen.window.top is None and screen.button["text"] == tracker.SHOW
    monkeypatch.setattr(Widget, "fail", False)
    screen.button["command"]()
    assert screen.window.top is not None


# -- in the plugin ---------------------------------------------------------------------------


def test_the_hooks_pass_things_on_and_a_failure_goes_no_further(monkeypatch):
    class Broken:
        def __getattr__(self, _):
            raise RuntimeError("broken")
    one = tracker.Tracker(None, None, None, None, Broken())
    monkeypatch.setattr(plugin, "_tracker", one)
    monkeypatch.setattr(plugin, "_watcher", plugin.Watcher())
    assert plugin.journal_entry("Test Pilot", False, None, None, {"event": plugin.DEPOT, "MarketID": 5}, {}) is None
    assert plugin.cmdr_data(5, False) is None
    monkeypatch.setattr(plugin, "_config", FakeConfig)
    plugin._save_settings()
    one.opened(True)
    one.attach(None, None)
    assert one.listening(lambda *_: (200, {"kept": 1}))(plugin.ADDRESS, {}, "k") == (200, {"kept": 1})
    assert not one.lock.locked()
    plugin.plugin_stop()
    assert one.stopping.is_set()


def test_the_plugin_works_without_the_files_that_stand_on_their_own(monkeypatch, tmp_path):
    for name in ("load", *plugin.NEEDED):
        (tmp_path / (name + ".py")).write_bytes(Path(plugin.__file__).with_name(name + ".py").read_bytes())
    alone = Whole(load_file(tmp_path / "load.py", "edfinder_alone"))
    assert alone.WHOLE and (alone.tracker, alone.over_game, alone.route) == (None, None, None)
    assert alone._tracker is None and alone._game_running() is True
    assert alone.cmdr_data({}, False) is None
    assert alone._own_file("tracker") is None


def test_it_stops_with_edmc(hauler):
    hauler.tracker.start()
    hauler.tracker.stop()
    hauler.tracker.thread.join(5)
    assert not hauler.tracker.thread.is_alive() and threading.main_thread().is_alive()


def test_the_guide_says_what_it_is_and_what_is_sent():
    guide = " ".join((Path(plugin.__file__).parent / "README.md").read_text(encoding="utf-8").split())
    for said in (tracker.SHOW, "Only what this market sells", "Text size", "See-through", "The site I docked at last",
                 "The ones I ticked in Haul", "Borderless", "What is in your ship is not sent"):
        assert said in guide, said


# -- with the database: the same figures as the page, for the member alone ---------------------------


def test_the_same_figures_as_the_page_and_nobody_elses(site, database):  # noqa: F811
    site.patch.undo()

    async def run():
        pool = await the_apis_own_pool(database)
        app = FastAPI()
        app.state.limiter = limiter
        for router in (plugin_events.router, haul_route.router, route.router):
            app.include_router(router)
        app.dependency_overrides[get_pool] = lambda: pool
        try:
            async with pool.acquire() as conn, conn.transaction():
                _, mine = await keys.make_key(conn, MINE, "gaming PC")
                _, theirs = await keys.make_key(conn, THEIRS, "gaming PC")
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://haul.test") as client:
                async def ask(body, key=mine):
                    answer = await client.post(ADDRESS, json=body, headers={"Authorization": "Bearer %s" % key})
                    assert answer.status_code == 200
                    return answer.json()
                nothing = await ask({})
                newer = {**SECOND, "timestamp": "2025-04-13T10:00:00Z"}
                await send(client, mine, [FIRST, newer, loadouts()[1]])
                last, every, page = await ask({"fid": MY_FID}), await ask({"builds": "all"}), (await haul(client)).json()
                # A delivery at the other site: seen at once, though the answer was kept.
                delivered = copy.deepcopy(newer)
                delivered["timestamp"] = "2025-04-13T10:05:00Z"
                for good in delivered["ResourcesRequired"]:
                    good["ProvidedAmount"] = good["RequiredAmount"]
                await send(client, mine, [delivered])
                return nothing, last, every, page, await ask({"fid": MY_FID}), await ask({"builds": "all"}, theirs)
        finally:
            await pool.close()

    nothing, last, every, page, after, theirs = asyncio.run(run())
    assert nothing["builds"] == [] and theirs["builds"] == [] and theirs["goods"] == []
    assert [one["market_id"] for one in last["builds"]] == [one["market_id"] for one in page["builds"]]
    for answer, table in ((last, page["builds"][0]["needs"]), (every, page["together"])):
        assert (answer["left_t"], answer["to_buy_t"], answer["trips"]) == (
            table["left_t"], table["to_buy_t"], table["trips"])
        assert [(good["symbol"], good["name"], good["left"]) for good in answer["goods"]] == [
            (good["symbol"], good["name"], good["left"]) for good in table["goods"]]
    assert last["trips"] is not None and last["left_t"] > 0 and after["left_t"] == 0
