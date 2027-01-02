"""The stops a member has sent from the Haul page, in the plugin
(apps/edmc-plugin/EDFinder/route.py), in EDMC's window, the tracker's and over
the game.

What must hold: with nothing sent nothing is shown; it moves on when the member
has docked at the stop and left, but not while they are fetching it load by load;
Next and Back do what they say at once, and the site is told; what is bought is
never sent; the site is asked at most once a minute, less with no game, and less
again when it does not answer; and nothing that fails here is seen by EDMC.

The site here is a stand-in with the real one's rule for a move (tests/
test_my_route.py holds the real one to it), Tk is another, and there is no game:
what the windows look like, and what the game really writes, is not tested.
"""
from __future__ import annotations

from datetime import datetime, timezone
import json
import sys
import uuid

import pytest

from tests.test_edmc_plugin import Clock, FakeConfig, plugin
from tests.test_my_route import MIGRATION, PLUGIN, STOPS
from tests.test_plugin_over_game import game, overlay  # noqa: F401 - fixtures
from tests.test_plugin_tracker import Widget, hauler, screen, site  # noqa: F401 - fixtures

route = plugin.route
FIRST, SECOND, THIRD = (stop["market_id"] for stop in STOPS)
ELSEWHERE = 3200000009


class Site:
    """ED-Finder's address, with the real one's rule: a move counts only from where the list is."""

    def __init__(self):
        self.now, self.asked, self.answers = None, [], []

        self.sold_out, self.name = [], None

    def send(self, stops=STOPS, done=0):
        self.now = {"route_id": str(uuid.uuid4()), "kind": "buying", "stops": stops, "done": done,
                    "sent_at": "2026-12-23T14:00:00Z"}

    def post(self, url, body, key):
        assert url == "https://ed-finder.test" + PLUGIN and key == "edfp_key"
        self.asked.append(json.loads(json.dumps(body)))
        answer = self.answers.pop(0) if self.answers else None
        if callable(answer):
            answer = answer()
        if isinstance(answer, Exception):
            raise answer
        if answer is not None:
            return answer
        move, moved = body.get("move"), False
        if move and self.now and (move["route_id"], move["was"]) == (self.now["route_id"], self.now["done"]):
            self.now, moved = {**self.now, "done": move["done"]}, True
        return 200, {"moved": moved, "route": json.loads(json.dumps(self.now)), "commander_name": self.name,
                     "sold_out": json.loads(json.dumps(self.sold_out))}


class Pilot:
    def __init__(self, config=None):
        self.site, self.clock, self.config, self.game = Site(), Clock(1000.0), config or FakeConfig(), True
        self.key = "edfp_key"
        # The PC's time of day, which goes with the clock.
        self.started = datetime(2026, 12, 23, 14, 30, tzinfo=timezone.utc).timestamp() - self.clock.now
        self.route = route.Route(self.site.post, lambda: (self.key, "https://ed-finder.test/"), plugin.safe_address,
                                 lambda: self.config, lambda: self.game, self.clock, lambda: self.started + self.clock.now)

    def later(self, seconds=61.0):
        self.clock.now += seconds
        wait = self.route.one_round()
        assert not self.route.lock.locked()
        return wait

    def line(self, kind, state=None, is_beta=False, **entry):
        self.route.entry({"event": kind, **entry}, state or {}, is_beta)

    def dock(self, market):
        self.line("Docked", MarketID=market, StationName="Test Port")

    def buy(self, good, tonnes=None, stop=0):
        good = STOPS[stop]["goods"][good]
        self.line("MarketBuy", MarketID=STOPS[stop]["market_id"], Type=good["symbol"], Count=tonnes or good["tonnes"])

    def lines(self):
        said = self.route.said()
        return said.lines() if said is not None else []

    def place(self):
        return self.route.route.done


@pytest.fixture
def pilot():
    one = Pilot()
    one.site.send()
    one.later(0)
    return one


def buys(stop) -> str:
    return "Buy " + ", ".join("%s %s t" % (good["name"], "{:,}".format(good["tonnes"])) for good in stop["goods"])


def test_the_next_stop_its_system_and_what_to_buy_there(pilot):
    assert pilot.site.asked == [{"playing": False}]
    assert pilot.lines() == ["Next stop, 1 of 3: ".replace(",", "") + STOPS[0]["station"], STOPS[0]["system"], buys(STOPS[0])]
    said = pilot.route.said()
    assert said.system == STOPS[0]["system"] and said.back is False


def test_a_long_flight_in_is_said_and_a_short_one_is_not():
    pilot = Pilot()
    pilot.site.send([{**STOPS[0], "arrival_ls": 124809}, {**STOPS[1], "arrival_ls": route.LONG_FLIGHT_LS}])
    pilot.later(0)
    assert pilot.lines()[1] == STOPS[0]["system"] + " · 124,809 ls from its star"
    pilot.route.next()
    assert pilot.lines()[1] == STOPS[1]["system"]


def gone(stop, *goods, at="2026-12-23T14:10:00Z"):
    """What the site says of these goods of a stop, by their place in the list."""
    return [{"market_id": stop["market_id"], "symbol": stop["goods"][good]["symbol"], "seen_at": at} for good in goods]


def test_what_has_sold_out_at_the_next_stop_is_said_in_the_words_of_the_page(pilot):
    one, two = (good["name"] for good in STOPS[0]["goods"][:2])
    before = pilot.lines()
    pilot.site.sold_out = gone(STOPS[0], 0) + gone(STOPS[1], 0)
    assert pilot.later(60) == 60
    assert pilot.lines() == [*before, "%s sold out 21 minutes ago" % one]
    pilot.site.sold_out = gone(STOPS[0], 0, 1)
    pilot.later(60)
    assert pilot.lines()[-1] == "%s and %s sold out 22 minutes ago" % (one, two)
    # What is bought already is nobody's worry, and least of all when they emptied the shelf.
    pilot.dock(FIRST)
    pilot.buy(0)
    assert pilot.lines()[-1] == "%s sold out 22 minutes ago" % two
    # The next stop's is asked for with the move.
    pilot.site.sold_out = gone(STOPS[1], 0, at="2026-12-23T14:32:30.5+00:00")
    pilot.route.next()
    assert "sold out" not in " ".join(pilot.lines())
    pilot.later(0)
    assert pilot.lines()[-1] == "%s sold out less than a minute ago" % STOPS[1]["goods"][0]["name"]
    # Back on the shelf.
    pilot.site.sold_out = []
    pilot.later()
    assert "sold out" not in " ".join(pilot.lines())


def test_with_many_sold_out_it_names_two_and_counts_the_rest():
    names = [{"symbol": "good%d" % one, "name": "Good %d" % one, "tonnes": 5} for one in range(5)]
    stop = {**STOPS[0], "goods": names}
    for count, said in ((3, "Good 0, Good 1 and Good 2"), (4, "Good 0, Good 1 and 2 more kinds of goods"), (5, "Good 0, Good 1 and 3 more kinds of goods")):
        pilot = Pilot()
        pilot.site.send([stop])
        pilot.site.sold_out = gone(stop, *range(count))
        pilot.later(0)
        assert pilot.lines()[-1] == said + " sold out 20 minutes ago"


@pytest.mark.parametrize("seconds,said", [
    (-90, "less than a minute ago"), (59, "less than a minute ago"), (60, "1 minute ago"), (59 * 60, "59 minutes ago"),
    (3600, "1 hour ago"), (47 * 3600, "47 hours ago"), (48 * 3600, "2 days ago")])
def test_how_long_ago_is_said_as_the_page_says_it(seconds, said):
    """apps/web/src/lib/features/haul/carrier-link.ts, ``ago``."""
    assert route.ago(seconds) == said


@pytest.mark.parametrize("told", [None, "all of it", [5], [{}], [{"market_id": 5, "symbol": "steel", "seen_at": "yesterday"}],
                                  [{"market_id": None, "symbol": "steel", "seen_at": None}]])
def test_what_it_cannot_read_of_that_leaves_the_stops_as_they_are(pilot, told):
    pilot.site.sold_out = told
    assert pilot.later() == 60 and pilot.lines()[2] == buys(STOPS[0]) and len(pilot.lines()) == 3


def test_with_nothing_sent_nothing_is_shown():
    pilot = Pilot()
    pilot.later(0)
    pilot.dock(FIRST)
    pilot.line("Undocked")
    pilot.route.next()
    pilot.route.back()
    assert pilot.lines() == [] and pilot.later() == 60 and pilot.site.asked == [{"playing": False}, {"playing": True}]


def test_it_moves_on_when_they_have_docked_there_bought_it_and_left(pilot):
    pilot.dock(ELSEWHERE)
    pilot.line("Undocked")
    assert pilot.place() == 0
    pilot.dock(FIRST)
    assert pilot.lines()[0].startswith("At stop 1 of 3") and pilot.place() == 0
    for good in range(len(STOPS[0]["goods"])):
        pilot.buy(good)
    assert pilot.lines()[2] == "All bought. The next stop comes when you leave"
    pilot.line("Undocked")
    assert pilot.lines()[0] == "Next stop 2 of 3: " + STOPS[1]["station"]
    # At once, not at the next minute; and nothing of what was bought is in it.
    pilot.later(0)
    assert pilot.site.asked[-1] == {
        "move": {"route_id": pilot.site.now["route_id"], "was": 0, "done": 1}, "playing": True}
    assert pilot.site.now["done"] == 1


def test_a_stop_fetched_load_by_load_stays_until_the_rest_is_bought(pilot):
    """A stop often has more than a ship carries: they come back for the rest."""
    whole = STOPS[0]["goods"][0]
    pilot.dock(FIRST)
    pilot.buy(0, tonnes=whole["tonnes"] - 10)
    pilot.line("Undocked")
    assert pilot.place() == 0
    assert pilot.lines()[0].startswith("Next stop 1 of 3") and "%s 10 t" % whole["name"] in pilot.lines()[2]
    # The rest, and more than was asked for of one of them.
    pilot.dock(FIRST)
    for good in range(len(STOPS[0]["goods"])):
        pilot.buy(good)
    pilot.line("Undocked")
    assert pilot.place() == 1 and pilot.lines()[2] == buys(STOPS[1])


def test_leaving_with_nothing_bought_moves_on(pilot):
    """The station had none left, or it was for something else."""
    pilot.dock(FIRST)
    pilot.buy(0, tonnes=1)
    pilot.line("Undocked")
    pilot.dock(FIRST)
    pilot.line("MarketBuy", MarketID=FIRST, Type="hydrogenfuel", Count=50)
    pilot.line("Undocked")
    assert pilot.place() == 1


def test_docking_at_a_later_stop_or_dying_moves_nothing(pilot):
    pilot.dock(THIRD)
    pilot.line("Undocked")
    pilot.dock(FIRST)
    pilot.line("Died")
    pilot.line("Undocked")
    assert pilot.place() == 0


def test_edmc_closed_at_the_stop_does_not_lose_the_place_or_what_was_bought(pilot):
    pilot.dock(FIRST)
    pilot.buy(0, tonnes=5)
    again = Pilot(pilot.config)
    again.site.now = pilot.site.now
    # The game is running and docked there: EDMC's own account says so before the list has come.
    again.line("StartUp", {"IsDocked": True, "MarketID": str(FIRST)})
    again.later(0)
    good = STOPS[0]["goods"][0]
    assert again.lines()[0].startswith("At stop 1") and "%s %s t" % (
        good["name"], "{:,}".format(good["tonnes"] - 5)) in again.lines()[2]
    again.buy(0)
    again.line("Undocked")
    assert again.place() == 0
    # Other stops, and what was bought for these is forgotten.
    again.site.send()
    again.later()
    assert again.lines()[2] == buys(STOPS[0])
    again.config.set(route.BOUGHT_SETTING, "[1")
    # What this plugin cannot read is as good as nothing.
    third = Pilot(again.config)
    third.site.now = again.site.now
    third.later(0)
    assert third.lines()[2] == buys(STOPS[0])


def the_next_day(pilot) -> Pilot:
    """EDMC and the game were closed, and are started again."""
    again = Pilot(pilot.config)
    again.site.now = pilot.site.now
    return again


@pytest.mark.parametrize("site_first", [True, False], ids=["the list first", "the ship first"])
def test_closed_for_the_night_at_a_stop_with_some_of_it_bought_it_stays_for_the_rest(pilot, site_first):
    pilot.dock(FIRST)
    pilot.buy(0, tonnes=5)
    pilot.line("Shutdown")
    again = the_next_day(pilot)
    if site_first:
        again.later(0)
    again.line("Location", Docked=True, MarketID=FIRST)
    again.later(0)
    assert again.lines()[0].startswith("At stop 1")
    # Nothing more was bought today: the ship was full already.
    again.line("Undocked", MarketID=FIRST)
    assert again.place() == 0 and again.lines()[0].startswith("Next stop 1")
    # Left with that load, EDMC started once more: coming back and buying nothing moves on, as always.
    third = the_next_day(again)
    third.later(0)
    third.dock(FIRST)
    third.line("Undocked")
    assert third.place() == 1


def test_all_of_it_bought_and_gone_while_edmc_was_closed_it_moves_on_at_the_next_jump(pilot):
    pilot.dock(FIRST)
    for good in range(len(STOPS[0]["goods"])):
        pilot.buy(good)
    again = the_next_day(pilot)
    again.later(0)
    assert again.place() == 0
    again.line("FSDJump", StarSystem="Sol")
    assert again.place() == 1
    again.line("FSDJump", StarSystem="Sol")
    assert again.place() == 1


def test_another_commander_of_theirs_moves_nothing(pilot):
    main, other = {"FID": "F1"}, {"FID": "F2"}
    pilot.line("Docked", main, MarketID=FIRST)
    pilot.line("Shutdown", main)
    pilot.line("LoadGame", FID="F2")
    pilot.line("Location", other, Docked=True, MarketID=ELSEWHERE)
    pilot.line("Undocked", other)
    assert pilot.place() == 0 and pilot.lines()[0].startswith("Next stop 1")
    pilot.line("LoadGame", FID="F1")
    pilot.line("Location", main, Docked=True, MarketID=FIRST)
    assert pilot.lines()[0].startswith("At stop 1")
    pilot.line("Undocked", main)
    assert pilot.place() == 1


@pytest.mark.parametrize("how", ["Taxi", "Multicrew"])
def test_only_their_own_ship_arrives_and_leaves(pilot, how):
    pilot.line("Docked", MarketID=FIRST, **{how: True})
    assert pilot.lines()[0].startswith("Next stop 1")
    pilot.dock(FIRST)
    pilot.line("Undocked", MarketID=FIRST, **{how: True})
    pilot.line("FSDJump", StarSystem="Sol", **{how: True})
    pilot.line("Docked", MarketID=ELSEWHERE, **{how: True})
    # Entering the game on foot, in the station's halls.
    pilot.line("Location", Docked=False, OnFoot=True)
    assert pilot.place() == 0 and pilot.lines()[0].startswith("At stop 1")
    pilot.line("Undocked", MarketID=FIRST, Taxi=False, Multicrew=False)
    assert pilot.place() == 1


def test_what_is_sold_back_or_lost_with_the_ship_is_to_buy_again(pilot):
    good = STOPS[0]["goods"][0]
    left = lambda tonnes: "%s %s t" % (good["name"], "{:,}".format(tonnes)) in pilot.lines()[2]  # noqa: E731
    pilot.dock(FIRST)
    for number in range(len(STOPS[0]["goods"])):
        pilot.buy(number)
    pilot.line("MarketSell", MarketID=FIRST, Type=good["symbol"], Count=30)
    assert left(30)
    pilot.line("Undocked")
    assert pilot.place() == 0
    # Delivered elsewhere, and sold there: that is not sold back.
    pilot.dock(ELSEWHERE)
    pilot.line("MarketSell", MarketID=ELSEWHERE, Type=good["symbol"], Count=100)
    pilot.line("Undocked")
    assert left(30)
    # Killed on foot, the ship and its load are where they were. With the ship, both are gone.
    pilot.line("Died", {"OnFoot": True, "Cargo": {good["symbol"]: 200}})
    assert left(30)
    pilot.line("Died", {"OnFoot": False, "Cargo": {good["symbol"]: 200, "gold": 5}})
    assert left(230) and pilot.place() == 0


def test_next_and_back_and_the_end(pilot):
    pilot.route.next()
    pilot.route.next()
    assert pilot.place() == 2 and pilot.route.said().back
    pilot.later(0)
    assert pilot.site.now["done"] == 2 and len(pilot.site.asked) == 2
    pilot.route.next()
    pilot.route.next()
    assert pilot.lines() == ["All 3 stops done"] and pilot.route.said().system == ""
    pilot.route.back()
    assert pilot.lines()[0].startswith("Next stop 3 of 3")
    pilot.route.next()
    pilot.later(0)
    # Said until they dock somewhere, and not when EDMC is started again.
    pilot.dock(ELSEWHERE)
    assert pilot.lines() == []
    again = Pilot()
    again.site.now = pilot.site.now
    again.later(0)
    assert again.lines() == []


def left_of(pilot, tonnes: int) -> bool:
    """Whether so much of the first stop's first good is still to buy."""
    good = STOPS[0]["goods"][0]
    return "%s %s t" % (good["name"], "{:,}".format(good["tonnes"] - tonnes)) in pilot.lines()[2]


def test_next_by_mistake_and_back_has_what_was_bought_as_it_was(pilot):
    pilot.dock(FIRST)
    pilot.buy(0, tonnes=5)
    pilot.route.next()
    assert pilot.lines()[2] == buys(STOPS[1])
    # A stop too far, and there and back again.
    pilot.route.next()
    pilot.route.back()
    pilot.route.back()
    assert pilot.lines()[0].startswith("At stop 1") and left_of(pilot, 5)
    # And it was on this visit: they are coming back for the rest.
    pilot.line("Undocked")
    assert pilot.place() == 0 and left_of(pilot, 5)
    # The page has a Next and a Back as well, and EDMC may be closed between the two.
    pilot.later()
    pilot.site.now["done"] = 1
    pilot.later()
    assert pilot.lines()[2] == buys(STOPS[1])
    again = the_next_day(pilot)
    again.later(0)
    again.site.now["done"] = 0
    again.later()
    assert again.place() == 0 and left_of(again, 5)
    # The next visit is another one: nothing bought on it, and it moves on.
    again.route.next()
    again.dock(ELSEWHERE)
    again.line("Undocked")
    again.route.back()
    again.dock(FIRST)
    again.line("Undocked")
    assert again.place() == 1


def test_gone_from_the_stop_before_back_there_is_another_visit(pilot):
    pilot.dock(FIRST)
    pilot.buy(0, tonnes=5)
    pilot.route.next()
    pilot.line("Undocked")
    pilot.route.back()
    assert left_of(pilot, 5)
    # Nothing is bought on this one, so it moves on, as always.
    pilot.dock(FIRST)
    pilot.line("Undocked")
    assert pilot.place() == 1


def test_what_was_bought_at_the_stop_before_is_forgotten_with_the_first_good_of_the_next(pilot):
    pilot.dock(FIRST)
    pilot.buy(0, tonnes=5)
    pilot.route.next()
    pilot.dock(STOPS[1]["market_id"])
    pilot.buy(0, stop=1, tonnes=1)
    pilot.route.back()
    assert pilot.lines()[2] == buys(STOPS[0])
    # And with another list, also the same stops sent again.
    pilot.dock(FIRST)
    pilot.buy(0, tonnes=5)
    pilot.route.next()
    pilot.site.send()
    pilot.later()
    assert pilot.place() == 0 and pilot.lines()[2] == buys(STOPS[0])


def test_what_is_lost_with_the_ship_was_not_bought_at_the_stop_before_either(pilot):
    pilot.dock(FIRST)
    pilot.buy(0, tonnes=50)
    pilot.route.next()
    pilot.line("Undocked")
    pilot.line("Died", {"OnFoot": False, "Cargo": {STOPS[0]["goods"][0]["symbol"]: 30}})
    pilot.route.back()
    assert left_of(pilot, 20)


def test_moved_on_the_page_it_follows_and_does_not_take_it_back(pilot):
    pilot.site.now["done"] = 2
    pilot.later()
    assert pilot.place() == 2 and pilot.lines()[0].startswith("Next stop 3 of 3")
    # Moved there and here in the same minute: the page's counts, and nothing goes round in circles.
    pilot.site.now["done"] = 0
    pilot.route.back()
    pilot.later(0)
    assert pilot.place() == 0
    asked = len(pilot.site.asked)
    pilot.later()
    assert pilot.site.asked[asked:] == [{"playing": False}]


def test_pressed_while_the_site_is_answering_it_goes_with_the_next_round(pilot):
    pilot.route.next()
    real = pilot.site.post

    def pressed():
        pilot.route.next()
    pilot.site.answers = [pressed]
    pilot.route.ask = real
    assert pilot.later(0) == 0.0 and pilot.place() == 2
    pilot.later(0)
    assert pilot.site.now["done"] == 2 and pilot.site.asked[-1]["move"]["was"] == 1


def test_taken_off_or_replaced_on_the_page(pilot):
    pilot.route.next()
    pilot.site.send(STOPS[1:])
    pilot.later(0)
    assert pilot.lines()[0] == "Next stop 1 of 2: " + STOPS[1]["station"]
    pilot.site.now = None
    pilot.later()
    assert pilot.lines() == []


def test_once_a_minute_with_the_game_and_every_five_without(pilot):
    asked = len(pilot.site.asked)
    for _ in range(600):
        pilot.later(1.0)
        pilot.line("Music")
    assert len(pilot.site.asked) - asked == 10
    pilot.game = False
    assert pilot.later() == 300


@pytest.mark.parametrize("answer, wait", [
    (OSError("no way"), 60), (503, 60), ((503, 3600), 3600), ((503, 10 ** 8), 3600), (429, 60), (404, 3600), (405, 3600),
    (200, 60), ((200, {"route": {"kind": "scouting"}}), 60)], ids=str)
def test_a_site_that_is_old_slow_or_away_is_left_alone_and_the_stop_stays(pilot, answer, wait):
    pilot.site.answers = [answer]
    assert pilot.later() == wait and pilot.lines()[0].startswith("Next stop 1")
    asked = len(pilot.site.asked)
    pilot.route.next()
    pilot.later(wait - 1)
    assert len(pilot.site.asked) == asked and pilot.lines()[0].startswith("Next stop 2")
    pilot.later(1)
    assert pilot.site.now["done"] == 1


def test_it_says_at_once_when_the_game_starts_and_ends(both):
    def told(seconds: float) -> list:
        before = len(both.site.asked)
        both.later(seconds)
        return [(one["fid"], one.get("playing")) for one in both.site.asked[before:]]

    both.line("Music", {"FID": ONE})
    assert told(1) == [] and told(60) == [(ONE, True)]
    for ends in ("Shutdown", "ShutDown"):
        both.line(ends, {"FID": ONE})
        both.game = False
        assert told(1) == [(ONE, False)]
        # EDMC says it as well, after the game itself.
        both.line("ShutDown", {"FID": ONE})
        assert told(299) == [] and told(1) == [(ONE, False)]
        both.game = True
        both.line("Fileheader")
        assert told(1) == []
        both.line("LoadGame", {"FID": ONE}, FID=ONE)
        assert told(1) == [(ONE, True)]
    # The other one, by way of the game's menu.
    both.line("Commander", {"FID": TWO}, FID=TWO)
    assert told(1) == [(TWO, True)]
    # And in a new game: never the one before, who is not in it.
    both.line("Shutdown", {"FID": TWO})
    told(1)
    both.line("Fileheader", {"FID": TWO})
    both.line("Commander", {"FID": ONE}, FID=ONE)
    both.line("LoadGame", {"FID": ONE}, FID=ONE)
    assert told(1) == [(ONE, True)]
    # In somebody else's ship they play as well.
    both.line("Shutdown")
    told(1)
    both.line("Location", {"FID": ONE}, Multicrew=True)
    assert told(1) == [(ONE, True)]


def test_where_edmc_does_not_see_the_game_it_does_not_say_that_it_runs(both):
    both.game = False
    both.line("Music", {"FID": ONE})
    both.later(300)
    assert both.site.asked[-1] == {"fid": ONE}


def test_a_site_that_does_not_know_the_word_is_asked_without_it(pilot):
    pilot.site.answers = [422]
    assert pilot.later() == 0
    pilot.later(0)
    pilot.later()
    assert [one.get("playing") for one in pilot.site.asked[1:]] == [False, None, None]


def test_with_the_question_goes_whether_the_box_for_exploration_is_ticked_and_nothing_else(pilot):
    pilot.route.explores = lambda: plugin.ExploreChoice(lambda: pilot.config).on()
    pilot.later()
    plugin.ExploreChoice(lambda: pilot.config).choose(True)
    pilot.route.settings_changed()
    pilot.later(0)
    assert pilot.site.asked[-2:] == [{"playing": False, "sends_exploration": False}, {"playing": False, "sends_exploration": True}]
    # A site that does not know this word is asked without it, and still told of the game.
    pilot.site.answers = [422]
    assert pilot.later() == 0
    pilot.later(0)
    assert pilot.site.asked[-1] == {"playing": False}


def test_what_is_unsold_and_what_another_pc_sends_are_asked_for_only_where_they_are_wanted(pilot):
    heard, others = [], []
    pilot.route.on_elsewhere = others.append
    pilot.route.on_unsold = lambda whose, told: heard.append((whose, told))
    pilot.line("Music", {"FID": ONE})
    pilot.later()
    assert not {"unsold", "sell", "elsewhere"} & set(pilot.site.asked[-1])
    pilot.route.wants_unsold = lambda: True
    pilot.later()
    assert pilot.site.asked[-1]["unsold"] is pilot.site.asked[-1]["sell"] is True and heard[-1][0] == ONE
    assert "elsewhere" not in pilot.site.asked[-1]
    pilot.route.wants_elsewhere = lambda: True
    pilot.later()
    assert pilot.site.asked[-1]["elsewhere"] is True and len(others) == 3
    # Told with no lock held: the window may be waiting for it.
    free = []
    pilot.route.on_elsewhere = lambda told: free.append(pilot.route.lock.acquire(blocking=False) and not pilot.route.lock.release())
    # And so is the window on the planets, of what was sampled on another PC: by the answer about what is unsold.
    pilot.route.on_sampled = lambda whose, told: free.append((whose, told == heard[-1][1], pilot.route.lock.acquire(blocking=False)
                                                                 and not pilot.route.lock.release()))
    pilot.later()
    assert free == [True, (ONE, True, True)]
    # An ED-Finder from before 0.21.0 refuses the newer two: it is asked again without them, for an hour.
    pilot.site.answers = [422]
    assert pilot.later() == 0
    pilot.later(0)
    assert pilot.site.asked[-1]["unsold"] is True and not {"sell", "elsewhere"} & set(pilot.site.asked[-1])
    pilot.later(plugin.route.MORE_AGAIN_SECONDS)
    assert {"sell", "elsewhere"} <= set(pilot.site.asked[-1])
    pilot.site.answers = [422]
    assert pilot.later() == 0
    # And one from before 0.19.0 the other too, and the stops come.
    pilot.site.answers = [422]
    assert pilot.later() == 0
    pilot.later(0)
    pilot.later()
    assert ["unsold" in one for one in pilot.site.asked[-2:]] == [False, False]


def test_soon_after_a_jump_it_is_asked_how_far_the_samples_have_to_go_now(pilot):
    soon, every = plugin.route.JUMPED_SECONDS, plugin.route.GAME_EVERY_SECONDS
    pilot.line("Music", {"FID": ONE})
    pilot.later(0)
    # Nothing on board is asked for: a jump changes nothing.
    pilot.line("FSDJump", {"FID": ONE}, SystemAddress=164098653)
    assert pilot.later(1) == every - 1
    pilot.route.wants_unsold = lambda: True
    pilot.later()
    asked = len(pilot.site.asked)
    pilot.line("FSDJump", {"FID": ONE}, SystemAddress=10477373803)
    assert pilot.later(1) == soon - 1 and len(pilot.site.asked) == asked
    # Said again of the same system: it is put off no further.
    pilot.line("Location", {"FID": ONE}, SystemAddress=10477373803)
    assert pilot.later(soon - 1) == every and len(pilot.site.asked) == asked + 1
    # They jump while it answers.
    def meanwhile():
        pilot.line("FSDJump", {"FID": ONE}, SystemAddress=164098653)
    pilot.site.answers = [meanwhile]
    assert pilot.later(every) == soon and pilot.later(soon) == every
    # An ED-Finder that does not answer is left alone as long as before.
    pilot.site.answers = [OSError("no way")]
    waits = pilot.later()
    pilot.line("FSDJump", {"FID": ONE}, SystemAddress=10477373803)
    assert pilot.later(1) == waits - 1


def test_while_the_site_has_them_a_jump_behind_it_is_asked_soon_again_a_few_times(pilot):
    """What they sampled before in a system comes for the one ED-Finder last saw them in, and the jump's own
    line may still be on its way there."""
    soon, every, here, before = plugin.route.JUMPED_SECONDS, plugin.route.GAME_EVERY_SECONDS, 10477373803, 164098653

    def seen_in(system):
        return lambda: (200, {"moved": False, "route": None, "unsold": {"worth_cr": 0, "samples": 0, "before_in": system}})
    pilot.route.wants_unsold = lambda: True
    pilot.line("Music", {"FID": ONE})
    pilot.line("FSDJump", {"FID": ONE}, SystemAddress=here)
    pilot.site.answers = [seen_in(str(before)), seen_in(str(here))]
    assert pilot.later() == soon and pilot.later(soon) == every
    # One that never catches up is asked so a few times and then every minute, as ever.
    pilot.site.answers = [seen_in(str(before))] * (plugin.route.BEHIND_TIMES + 2)
    assert [pilot.later(every)] + [pilot.later(soon) for _ in range(plugin.route.BEHIND_TIMES)] == \
        [soon] * plugin.route.BEHIND_TIMES + [every]
    assert pilot.later(every) == every and pilot.site.answers == []
    # One that does not say where it saw them, as before 0.25.2, is asked no sooner.
    pilot.site.answers = [seen_in(None)]
    assert pilot.later(every) == every


def test_failing_again_and_again_waits_longer_and_a_refused_key_waits_for_the_settings(pilot):
    pilot.site.answers = [OSError("no way")] * 4 + [401]
    waits = [pilot.later()]
    for _ in range(3):
        waits.append(pilot.later(waits[-1]))
    assert waits == [60, 120, 120, 120]
    pilot.later(120)
    asked = len(pilot.site.asked)
    pilot.later(10 ** 6)
    assert len(pilot.site.asked) == asked
    pilot.key = ""
    pilot.route.settings_changed()
    pilot.later(0)
    assert len(pilot.site.asked) == asked
    pilot.key = "edfp_key"
    pilot.route.settings_changed()
    pilot.later(0)
    assert len(pilot.site.asked) == asked + 1


def test_nothing_of_the_beta_and_nothing_odd_is_followed(pilot):
    pilot.line("Docked", is_beta=True, MarketID=FIRST)
    pilot.line("Undocked", is_beta=True)
    pilot.route.entry(None, None)
    pilot.line("Docked", MarketID="?")
    pilot.dock(FIRST)
    pilot.line("MarketBuy", Type=None, Count="x")
    pilot.line("MarketBuy", MarketID=ELSEWHERE, Type=STOPS[0]["goods"][0]["symbol"], Count=5)
    assert pilot.place() == 0 and pilot.lines()[2] == buys(STOPS[0])


def test_it_runs_and_stops_with_edmc(pilot):
    pilot.route.clock = __import__("time").monotonic
    pilot.route.not_before = 0.0
    pilot.route.start()
    pilot.route.stop()
    pilot.route.thread.join(5)
    assert not pilot.route.thread.is_alive()


# -- two commanders ----------------------------------------------------------------------------

ONE, TWO = "F1000061", "F1000062"


class EachTheirOwn(Site):
    """The site from 060 on: a list for each commander, and the last one for who does not say."""

    def __init__(self):
        super().__init__()
        self.lists = {}

    def post(self, url, body, key):
        fid = body.get("fid")
        whose = next((one for one, held in self.lists.items()
                      if body.get("move") and held["route_id"] == body["move"]["route_id"]), fid)
        self.now = self.lists.get(whose)
        status, answer = super().post(url, {name: value for name, value in body.items() if name != "fid"}, key)
        self.asked[-1] = body
        if whose in self.lists:
            self.lists[whose] = self.now
        shown = self.lists.get(fid) if fid else next(reversed(self.lists.values()), None)
        return status, {**answer, "route": json.loads(json.dumps(shown))}

    def send_to(self, fid, stops=STOPS, kind="buying"):
        self.lists.pop(fid, None)
        self.send(stops)
        self.lists[fid] = {**self.now, "kind": kind, "commander": fid}


@pytest.fixture
def both():
    one = Pilot()
    one.site = EachTheirOwn()
    one.route.ask = one.site.post
    one.site.send_to(TWO, STOPS[1:])
    one.site.send_to(ONE)
    one.line("LoadGame", FID=ONE)
    one.later(0)
    return one


def test_it_says_who_is_flying_and_shows_theirs(both):
    assert both.site.asked == [{"fid": ONE, "playing": True}] and both.lines()[0].startswith("Next stop 1 of 3")
    both.line("LoadGame", FID=TWO)
    # Not the first one's meanwhile, and not only at the next minute.
    assert both.lines() == []
    both.later(0)
    assert both.site.asked[-1] == {"fid": TWO, "playing": True} and both.lines()[0].startswith("Next stop 1 of 2")
    # EDMC names the commander with each line; the same one asks for nothing more.
    asked = len(both.site.asked)
    both.line("Music", {"FID": TWO})
    both.later(0)
    assert len(both.site.asked) == asked


def test_while_nobody_flies_it_says_whose_stops_they_are():
    pilot = Pilot()
    pilot.game = False
    pilot.site = EachTheirOwn()
    pilot.route.ask = pilot.site.post
    pilot.site.send_to(ONE)
    pilot.site.send_to(TWO, STOPS[1:])
    # The site gives a name only to who does not say, and only with more than one commander.
    pilot.site.name = "Test Commander Two"
    pilot.later(0)
    assert pilot.site.asked == [{"playing": False}]
    assert pilot.lines()[:2] == ["Next stop 1 of 2: " + STOPS[1]["station"], "Stops for Test Commander Two"]
    pilot.site.name = None
    pilot.line("LoadGame", FID=TWO)
    # Theirs, and no longer to be said.
    assert pilot.lines()[1] == STOPS[1]["system"]
    pilot.later(0)
    pilot.line("LoadGame", FID=ONE)
    pilot.later(0)
    assert pilot.lines()[:2] == ["Next stop 1 of 3: " + STOPS[0]["station"], STOPS[0]["system"]]


def test_what_the_first_one_did_is_told_and_kept_when_the_second_enters_the_game(both):
    main, other = {"FID": ONE}, {"FID": TWO}
    both.line("Docked", main, MarketID=FIRST)
    good = STOPS[0]["goods"][0]
    both.line("MarketBuy", main, MarketID=FIRST, Type=good["symbol"], Count=5)
    both.later(0)
    both.line("LoadGame", FID=TWO)
    both.later(0)
    # The second one buys for a list of their own.
    both.line("Docked", other, MarketID=SECOND)
    both.line("MarketBuy", other, MarketID=SECOND, Type=STOPS[1]["goods"][0]["symbol"], Count=1)
    both.line("LoadGame", FID=ONE)
    both.later(0)
    assert both.lines()[0].startswith("Next stop 1 of 3") and left_of(both, 5)
    # Next, and the other commander before the site could be told.
    both.route.next()
    both.line("LoadGame", FID=TWO)
    asked = len(both.site.asked)
    assert both.later(0) == 60
    # Told, and the second one's list with the same question.
    assert [(one["fid"], one["move"]["done"]) for one in both.site.asked[asked:]] == [(TWO, 1)]
    assert both.site.lists[ONE]["done"] == 1 and both.site.lists[TWO]["done"] == 0
    assert both.lines()[0].startswith("Next stop 1 of 2") and both.route.bought == {STOPS[1]["goods"][0]["symbol"]: 1}


def test_a_move_that_could_not_be_told_waits_and_is_not_put_on_the_other_ones_list(both):
    both.route.next()
    both.line("LoadGame", FID=TWO)
    both.site.answers = [OSError("away")]
    both.route.ask = lambda *asked: Site.post(both.site, *asked)
    assert both.later(0) == 60
    both.route.ask = both.site.post
    assert both.later() == 60 and both.site.lists[ONE]["done"] == 1
    assert both.place() == 0 and both.site.lists[TWO]["done"] == 0 and both.route.owed == []


def test_both_have_moved_on_while_the_site_was_away(both):
    both.route.next()
    both.line("LoadGame", FID=TWO)
    both.later(0)
    both.route.next()
    both.line("LoadGame", FID=ONE)
    both.later(0)
    both.route.next()
    both.line("LoadGame", FID=TWO)
    assert [both.site.lists[fid]["done"] for fid in (ONE, TWO)] == [1, 1]
    both.later(0)
    assert [both.site.lists[fid]["done"] for fid in (ONE, TWO)] == [2, 1] and both.place() == 1


def test_an_answer_for_the_one_who_has_just_left_is_not_the_others(both):
    real = both.site.post

    def meanwhile(url, body, key):
        answer = real(url, body, key)
        if body["fid"] == ONE:
            both.line("LoadGame", FID=TWO)
        return answer
    both.route.ask = meanwhile
    assert both.later() == 0.0 and both.lines() == []
    both.later(0)
    assert both.lines()[0].startswith("Next stop 1 of 2")


def test_an_older_site_has_one_list_for_both_of_them():
    pilot = Pilot()
    pilot.site.send()
    answered = pilot.site.post
    pilot.route.ask = lambda url, body, key: answered(url, {k: v for k, v in body.items() if k != "fid"}, key)
    pilot.line("LoadGame", FID=ONE)
    pilot.later(0)
    pilot.route.next()
    pilot.line("LoadGame", FID=TWO)
    assert pilot.place() == 1
    pilot.later(0)
    assert pilot.place() == 1 and pilot.site.now["done"] == 1


def test_what_an_older_plugin_kept_is_read_and_no_more_than_some_lists_are_kept(pilot):
    good = STOPS[0]["goods"][0]["symbol"]
    pilot.config.set(route.BOUGHT_SETTING, json.dumps(
        {"route": pilot.site.now["route_id"], "stops": [[0, {good: 5}, 5]]}))
    again = Pilot(pilot.config)
    again.site.now = pilot.site.now
    again.later(0)
    assert left_of(again, 5)
    for number in range(route.LISTS_KEPT + 3):
        again.route._keep("list %d" % number, [[0, {good: 1}, 1]])
    kept = json.loads(pilot.config.get_str(route.BOUGHT_SETTING))
    assert len(kept) == route.LISTS_KEPT and list(kept)[-1] == "list %d" % (route.LISTS_KEPT + 2)
    # One that is taken off, or that new stops take the place of, can come back: it goes only
    # when there are too many.
    pilot.dock(FIRST)
    pilot.buy(0, tonnes=5)
    before = pilot.route.route.id
    assert before in pilot.route._all_bought()
    pilot.site.send()
    pilot.later()
    assert before in pilot.route._all_bought() and buys(STOPS[0]) in pilot.lines()


# -- where the goods go -------------------------------------------------------------------------

SITE = {"system_id64": "164098653", "system": "Achenar", "market_id": 3963439106, "station": "Test Site"}
# Each shop in a system of its own.
SHOPS = [{**STOPS[0], "system_id64": "5", "system": "LP 634-1"}, STOPS[1]]


@pytest.fixture
def builder():
    one = Pilot()
    one.site.send([*SHOPS, SITE])
    one.later(0)
    return one


def all_of(pilot, stop):
    for good in range(len(STOPS[stop]["goods"])):
        pilot.buy(good, stop=stop)


def to_copy(pilot):
    found = pilot.route.copy_next()
    return found and found[1]


def test_after_the_last_shop_it_is_brought_to_the_site(builder):
    assert to_copy(builder) is None
    for number, shop in enumerate(SHOPS):
        builder.dock(shop["market_id"])
        assert to_copy(builder) is None
        all_of(builder, number)
        # All is bought: the next name, before they leave.
        assert to_copy(builder) == ("Sol", "Achenar")[number]
        builder.line("Undocked")
    assert builder.lines() == ["Stop 3 of 3: bring the goods to Test Site", "Achenar"]
    assert builder.route.said().system == "Achenar" and to_copy(builder) is None
    builder.dock(SITE["market_id"])
    assert builder.lines()[-1] == "The next stop comes when you leave"
    builder.line("Undocked")
    assert builder.lines() == ["All 3 stops done"]


def test_between_two_loads_it_names_the_site_and_then_the_shop_again(builder):
    good, more = STOPS[0]["goods"][0], STOPS[0]["goods"][0]["tonnes"] - 5

    def fetches():
        builder.dock(FIRST)
        builder.buy(0, tonnes=5)
        builder.line("Undocked")
    fetches()
    assert builder.place() == 0
    assert builder.lines() == ["Bring the goods to Test Site", "Achenar", "Then back to %s in LP 634-1 for the rest" % STOPS[0]["station"]]
    first = builder.route.copy_next()
    assert first[1] == "Achenar" == builder.route.said().system
    # Somewhere else on the way changes nothing.
    builder.dock(ELSEWHERE)
    builder.line("Undocked")
    assert builder.lines()[0] == "Bring the goods to Test Site"
    builder.dock(SITE["market_id"])
    assert to_copy(builder) == "LP 634-1" and "%s %d t" % (good["name"], more) in builder.lines()[-1]
    builder.line("Undocked")
    fetches()
    # The next load is copied again.
    assert builder.route.copy_next()[1] == "Achenar" and builder.route.copy_next() != first
    builder.route.next()
    assert builder.lines()[0].startswith("Next stop 2 of 3") and to_copy(builder) is None


def test_nothing_is_copied_for_the_system_they_are_in(builder):
    builder.line("FSDJump", SystemAddress=int(STOPS[1]["system_id64"]))
    builder.dock(FIRST)
    all_of(builder, 0)
    assert to_copy(builder) is None


def test_a_list_from_before_ends_with_the_last_shop(pilot):
    pilot.dock(FIRST)
    pilot.buy(0, tonnes=5)
    pilot.line("Undocked")
    assert pilot.lines()[0].startswith("Next stop 1 of 3") and to_copy(pilot) is None


# -- a list that comes back (what the site gives back: tests/test_my_route.py) --------------------


def shows(pilot, route_id, stops, done, kind="buying"):
    """This list is what the site has now, under this number."""
    pilot.site.now = {"route_id": route_id, "kind": kind, "stops": stops, "done": done, "sent_at": "2026-12-25T20:00:00Z"}


def a_part_bought(pilot, stops=STOPS[:1]):
    """At the last shop, five tonnes of the first good bought; and what is said of the rest."""
    pilot.site.send(stops)
    pilot.later()
    pilot.dock(FIRST)
    pilot.buy(0, tonnes=5)
    rest = pilot.lines()[-1]
    assert rest != buys(STOPS[0]) and rest.startswith("Buy ")
    return pilot.site.now["route_id"], rest


@pytest.mark.parametrize("closed", [False, True], ids=["", "EDMC closed between"])
def test_back_after_next_by_mistake_at_the_last_shop_has_what_was_bought(pilot, closed):
    """The trip that waited is there by then, and Back on it brings the list back."""
    number, rest = a_part_bought(pilot)
    pilot.route.next()
    shows(pilot, "the trip", [*TRIP, *TRIP], 1, "trip")
    pilot.later()
    assert pilot.lines() == ["Back to your trip. Next stop 2 of 4: Sol"]
    if closed:
        again = Pilot(pilot.config)
        again.site, again.route.ask = pilot.site, pilot.site.post
        again.later(0)
        again.dock(FIRST)
        pilot = again
    pilot.route.back()
    shows(pilot, number, STOPS[:1], 0)
    pilot.later()
    assert pilot.lines()[0].startswith("At stop 1 of 1") and pilot.lines()[-1] == rest
    # All of it is counted on from there.
    pilot.buy(0, tonnes=STOPS[0]["goods"][0]["tonnes"] - 5)
    assert STOPS[0]["goods"][0]["name"] not in pilot.lines()[-1]


def test_a_list_that_waited_comes_back_as_it_was(pilot):
    shop = [STOPS[0], SITE]
    number, rest = a_part_bought(pilot, shop)
    shows(pilot, "another", STOPS[1:], 0)
    pilot.later()
    # They leave that shop while the other list is there.
    pilot.line("Undocked")
    assert pilot.lines()[-1] == buys(STOPS[1])
    # What is bought for the other one is its own.
    pilot.dock(SECOND)
    pilot.buy(0, tonnes=7, stop=1)
    shows(pilot, number, shop, 0)
    pilot.later()
    assert pilot.lines()[-1] == rest
    # That was another visit: leaving somewhere else is not leaving this shop.
    pilot.line("Undocked")
    assert pilot.place() == 0 and pilot.lines()[-1] == rest
    # Taken off, and there once more.
    pilot.site.now = None
    pilot.later()
    assert pilot.lines() == []
    shows(pilot, number, shop, 0)
    pilot.later()
    assert pilot.lines()[-1] == rest


# -- a trip -------------------------------------------------------------------------------------

SOL, ACHENAR, FAR = 10477373803, 164098653, 5
TRIP = [{"system_id64": str(ACHENAR), "system": "Achenar", "words": "Planet 3, worth about 19 M"},
        {"system_id64": str(SOL), "system": "Sol"}]


@pytest.fixture
def tripper():
    one = Pilot()
    one.site.send(TRIP)
    one.site.now["kind"] = "trip"
    one.later(0)
    return one


def test_a_trip_says_the_system_and_what_to_do_in_it(tripper):
    assert tripper.lines() == ["Next stop 1 of 2: Achenar", "Planet 3, worth about 19 M"]
    assert tripper.route.said().system == "Achenar"
    tripper.route.next()
    assert tripper.lines() == ["Next stop 2 of 2: Sol"]


@pytest.mark.parametrize("jump", ["FSDJump", "CarrierJump"])
def test_a_trip_moves_on_when_they_have_been_in_the_system_and_left(tripper, jump):
    tripper.line(jump, SystemAddress=FAR)
    assert tripper.place() == 0
    tripper.line(jump, SystemAddress=ACHENAR)
    assert tripper.lines() == ["At stop 1 of 2: Achenar", "Here: Planet 3, worth about 19 M"] and tripper.place() == 0
    # Docking, buying and leaving a station there is not leaving the system.
    tripper.dock(FIRST)
    tripper.line("MarketBuy", MarketID=FIRST, Type="steel", Count=5)
    tripper.line("Undocked")
    tripper.line("Died")
    tripper.line("Location", SystemAddress=ACHENAR)
    assert tripper.place() == 0
    tripper.line(jump, SystemAddress=FAR)
    assert tripper.lines() == ["Next stop 2 of 2: Sol"]
    tripper.later(0)
    assert tripper.site.now["done"] == 1
    tripper.line(jump, SystemAddress=SOL)
    tripper.line(jump, SystemAddress=FAR)
    assert tripper.lines() == ["All 2 stops done"]
    tripper.line(jump, SystemAddress=6)
    assert tripper.lines() == []


def test_who_mines_at_a_stop_is_told_its_words_and_nobody_anywhere_else(tripper, pilot):
    here, there = (int(stop["system_id64"]) for stop in TRIP[:2])
    tripper.line("FSDJump", SystemAddress=here)
    assert tripper.route.words_in(here) == TRIP[0]["words"] and tripper.route.words_in(there) == ""
    tripper.line("FSDJump", SystemAddress=there)
    assert tripper.route.words_in(here) == ""
    # A list to buy at is no trip.
    assert all(pilot.route.words_in(number) == "" for number in (here, there))


def test_the_system_after_the_one_they_are_at_for_the_clipboard(tripper):
    assert tripper.route.trips_next() == "Achenar"
    tripper.line("FSDJump", SystemAddress=ACHENAR)
    assert tripper.route.trips_next() == "Sol"
    tripper.line("FSDJump", SystemAddress=SOL)
    assert tripper.route.trips_next() is None


def test_a_stop_to_buy_at_is_no_trips_next():
    one = Pilot()
    one.site.send(STOPS)
    one.later(0)
    assert one.route.said() is not None and one.route.trips_next() is None


def test_from_one_stop_straight_to_the_next(tripper):
    tripper.line("FSDJump", SystemAddress=ACHENAR)
    tripper.line("FSDJump", SystemAddress=SOL)
    assert tripper.lines()[0] == "At stop 2 of 2: Sol" and tripper.place() == 1


def test_waking_up_elsewhere_after_the_ship_was_lost_is_not_leaving(tripper):
    tripper.line("FSDJump", SystemAddress=ACHENAR)
    # Killed on foot, the ship is where it was.
    tripper.line("Died", {"OnFoot": True})
    tripper.line("Location", SystemAddress=FAR, OnFoot=True)
    assert tripper.lines()[0].startswith("At stop 1")
    tripper.line("Died", {"OnFoot": False})
    assert tripper.lines()[0].startswith("Next stop 1")
    tripper.line("Location", SystemAddress=FAR, Docked=True, MarketID=5)
    tripper.line("FSDJump", SystemAddress=6)
    assert tripper.place() == 0
    # Back there, it goes on as always.
    tripper.line("FSDJump", SystemAddress=ACHENAR)
    tripper.line("FSDJump", SystemAddress=FAR)
    assert tripper.place() == 1


@pytest.mark.parametrize("how", ["Taxi", "Multicrew"])
def test_a_trip_is_flown_in_their_own_ship_by_the_same_commander(tripper, how):
    tripper.line("FSDJump", SystemAddress=ACHENAR, **{how: True})
    assert tripper.lines()[0].startswith("Next stop 1")
    tripper.line("FSDJump", {"FID": "F1"}, SystemAddress=ACHENAR)
    tripper.line("FSDJump", {"FID": "F1"}, SystemAddress=FAR, **{how: True})
    tripper.line("LoadGame", FID="F2")
    tripper.line("Location", {"FID": "F2"}, SystemAddress=FAR)
    tripper.line("FSDJump", {"FID": "F2"}, SystemAddress=SOL)
    assert tripper.place() == 0
    tripper.line("LoadGame", FID="F1")
    tripper.line("Location", {"FID": "F1"}, SystemAddress=ACHENAR)
    assert tripper.lines()[0].startswith("At stop 1")
    tripper.line("FSDJump", {"FID": "F1"}, SystemAddress=FAR)
    assert tripper.place() == 1


def test_edmc_started_in_the_system_of_a_trip():
    one = Pilot()
    one.line("StartUp", {"SystemAddress": ACHENAR, "IsDocked": True, "MarketID": 5})
    one.site.send(TRIP)
    one.site.now["kind"] = "trip"
    one.later(0)
    assert one.lines()[0] == "At stop 1 of 2: Achenar"
    one.line("FSDJump", SystemAddress=None)
    assert one.place() == 1


def test_a_trip_that_waited_is_back_with_the_answer_to_the_last_move(pilot):
    """The site puts it back (tests/test_my_route.py): here it is another list in its answer."""
    def back():
        pilot.site.now = {**pilot.site.now, "route_id": str(uuid.uuid4()), "kind": "trip", "stops": [*TRIP, *TRIP], "done": 1}
        return 200, {"moved": True, "route": pilot.site.now}
    for _ in STOPS:
        pilot.route.next()
    pilot.site.answers = [back]
    pilot.later(0)
    assert pilot.lines() == ["Back to your trip. Next stop 2 of 4: Sol"]
    pilot.line("FSDJump", SystemAddress=SOL)
    assert pilot.lines()[0] == "At stop 2 of 4: Sol"
    pilot.line("FSDJump", SystemAddress=FAR)
    assert pilot.lines()[0] == "Next stop 3 of 4: Achenar"


def test_a_stop_that_has_just_been_sent_is_there_to_copy_once(pilot):
    # The list that was there when EDMC was started is no news.
    assert pilot.route.just_came() is None
    pilot.site.send(STOPS[1:])
    pilot.later()
    found, name = pilot.route.just_came()
    assert name == STOPS[1]["system"] and pilot.route.just_came() is None
    # Nothing was there, and then something: that is one too, and the same again is not.
    pilot.site.now = None
    pilot.later()
    assert pilot.route.just_came() is None
    pilot.site.send()
    pilot.later()
    pilot.later()
    assert pilot.route.just_came()[1] == STOPS[0]["system"] and pilot.route.just_came() is None
    # Another commander comes into the game: theirs was there before.
    pilot.line("LoadGame", {"FID": "F1000022"})
    pilot.site.send(STOPS[2:])
    pilot.later()
    assert pilot.lines() and pilot.route.just_came() is None


def jumps_to(pilot, system, number):
    """The carrier that the goods are for has jumped: ED-Finder gives the same list, with where it is now."""
    stops = pilot.site.now["stops"]
    pilot.site.now = {**pilot.site.now, "stops": [*stops[:-1], {**stops[-1], "system": system, "system_id64": number}]}
    pilot.later()


def test_a_carrier_that_has_jumped_is_named_where_it_is_now_and_what_was_bought_stays(builder):
    left = STOPS[0]["goods"][0]["tonnes"] - 5
    builder.dock(FIRST)
    builder.buy(0, tonnes=5)
    builder.line("Undocked")
    first, seen = builder.route.copy_next(), builder.route.seen()
    assert first[1] == "Achenar"
    jumps_to(builder, "Sol", "10477373803")
    assert builder.lines()[:2] == ["Bring the goods to Test Site", "Sol"] and builder.route.seen() != seen
    # The name that was copied is of no use now: the new one is.
    assert builder.route.copy_next()[1] == "Sol" and builder.route.just_came() is None
    # What was bought is still counted, and the place in the list is the same.
    builder.dock(SITE["market_id"])
    assert builder.place() == 0 and " %d t" % left in builder.lines()[-1]
    builder.line("Undocked")
    # With all of it on board the carrier is the stop that is next.
    for _ in SHOPS:
        builder.route.next()
    assert builder.route.just_came() is None
    jumps_to(builder, "LP 634-1", "5")
    assert builder.lines() == ["Stop 3 of 3: bring the goods to Test Site", "LP 634-1"]
    assert builder.route.just_came()[1] == "LP 634-1" and builder.route.just_came() is None
    # Left for exploring, another name is not put on the clipboard for it.
    builder.line("SAAScanComplete")
    jumps_to(builder, "Achenar", "164098653")
    assert builder.route.said().system == "Achenar" and builder.route.just_came() is None
    # Aboard while it jumps there is nowhere to go; and the same answer again changes nothing.
    builder.dock(SITE["market_id"])
    jumps_to(builder, "Sol", "10477373803")
    seen = builder.route.seen()
    builder.later()
    assert builder.route.just_came() is None and builder.route.seen() == seen and builder.route.said().system == "Sol"


def test_moved_on_here_while_the_site_answers_it_has_the_new_system_too(builder):
    def pressed():
        builder.route.next()
        stops = builder.site.now["stops"]
        return 200, {"route": {**builder.site.now, "stops": [*stops[:-1], {**stops[-1], "system": "Sol", "system_id64": "10477373803"}]}}
    builder.site.answers = [pressed]
    builder.later()
    assert builder.place() == 1 and builder.route.route.stops[-1].system == "Sol"


def test_a_stop_in_the_system_they_are_in_is_not_copied(pilot):
    pilot.line("FSDJump", SystemAddress=int(STOPS[1]["system_id64"]))
    pilot.site.send(STOPS[1:])
    pilot.later()
    assert pilot.route.just_came() is None


def test_only_a_system_of_a_trip_still_to_go_to_is_being_on_a_trip(tripper, pilot):
    # Stations to buy at are not, and nor is nothing at all.
    assert pilot.route.on_trip() is False and Pilot().route.on_trip() is False
    # Stops to buy at say where to go next as much as a trip does.
    assert pilot.route.leads() and pilot.route.shopping() and not Pilot().route.leads() and not Pilot().route.shopping()
    assert tripper.route.on_trip() is True
    tripper.route.next()
    assert tripper.route.on_trip() is True
    tripper.route.next()
    assert tripper.route.on_trip() is False and not tripper.route.leads()
    tripper.route.back()
    assert tripper.route.on_trip() is True


@pytest.mark.parametrize("explores", [
    ("Scan", {"ScanType": "Detailed"}), ("SAAScanComplete", {}), ("SAASignalsFound", {}), ("ScanOrganic", {"ScanType": "Log"})], ids=str)
def test_a_list_left_unfinished_says_where_to_go_until_they_explore(pilot, explores):
    """It can be left for a week: then the next target is what they want to see."""
    kind, more = explores
    # What the ship does by itself on the way to a shop is no exploring.
    for passing in ({"ScanType": "AutoScan"}, {"ScanType": "Basic"}, {}):
        pilot.line("Scan", **passing)
    pilot.line("FSSDiscoveryScan", BodyCount=9)
    assert pilot.route.leads() and pilot.route.shopping()
    said, seen = pilot.lines(), pilot.route.seen()
    pilot.line(kind, **more)
    assert not pilot.route.leads() and not pilot.route.shopping() and pilot.route.seen() != seen
    # The stop stays in the window, and another place they dock at brings nothing back.
    assert pilot.lines() == said
    pilot.later()
    pilot.dock(ELSEWHERE)
    pilot.line("Undocked")
    assert not pilot.route.leads()
    pilot.dock(THIRD)
    assert pilot.route.leads() and pilot.route.shopping()
    for again in (pilot.route.next, pilot.route.back, lambda: (pilot.site.send(), pilot.later())):
        pilot.line(kind, **more)
        assert not pilot.route.leads()
        again()
        assert pilot.route.leads(), again


def test_at_the_galaxy_map_it_is_where_the_list_sends_them_now(builder):
    def name():
        return builder.route.at_the_map()
    assert name() == "LP 634-1" and Pilot().route.at_the_map() is None
    # In that system already there is nothing to look for.
    builder.line("FSDJump", SystemAddress=5)
    assert name() is None
    builder.dock(FIRST)
    builder.buy(0, tonnes=5)
    assert name() is None
    # With a part of it on board it goes to the site first; with all of it to the next shop.
    builder.line("Undocked")
    assert name() == "Achenar"
    builder.dock(FIRST)
    all_of(builder, 0)
    assert name() == "Sol"
    builder.line("Undocked")
    assert name() == "Sol"
    # Left for exploring it sends them nowhere.
    builder.line("SAAScanComplete")
    assert name() is None
    builder.route.next()
    assert name() == "Achenar"
    builder.dock(SITE["market_id"])
    assert name() is None


def test_at_the_galaxy_map_on_a_trip_it_is_the_system_after_the_one_they_are_in(tripper):
    first, second = (stop["system"] for stop in TRIP[:2])
    assert tripper.route.at_the_map() == first
    tripper.line("FSDJump", SystemAddress=int(TRIP[0]["system_id64"]))
    assert tripper.route.at_the_map() == second
    tripper.line("ScanOrganic", ScanType="Log")
    assert tripper.route.at_the_map() == second


def there(done=(), kinds=None, all_done=False):
    return route.SampledThere(frozenset(done), None if kinds is None else frozenset(kinds), all_done)


@pytest.mark.parametrize("words, sampled, left", [
    ("Stratum Tectonicas on A 2 and A 1, 172 M on average, 264 M with the bonus if all of it is there", {}, None),
    # The sum was for both, and goes with the first.
    ("Stratum Tectonicas on A 2 and A 1, 172 M on average", {"A 2": there(["stratum"])}, "Stratum Tectonicas on A 1"),
    ("Stratum Tectonicas on A 2 and A 1, 172 M on average", {"A 2": there(["stratum"]), "A 1": there(["stratum"])}, ""),
    ("Stratum Tectonicas on 3, 12 a and 17, 8.4 M on average", {"12 a": there(["stratum"])}, "Stratum Tectonicas on 3 and 17"),
    # Another kind is not what is looked for; and one that its map does not have is not to be found there.
    ("Stratum Tectonicas on A 2", {"A 2": there(["bacterium"])}, None),
    ("Stratum Tectonicas on A 2", {"A 2": there(["bacterium"], ["bacterium", "frutexa"])}, ""),
    ("a Recepta, Tussock Stigmasis and 2 more on D 4; Stratum Tectonicas on A 1, 47 to 66 M", {"D 4": there(["recepta", "tussock"]), "A 1": there(["stratum"])},
     "a Recepta, Tussock Stigmasis and 2 more on D 4"),
    ("a Recepta, Tussock Stigmasis and 2 more on D 4", {"D 4": there(all_done=True)}, ""),
    # ED-Finder cuts a line at 200 letters: a planet that is not to be read there is still to sample, so nothing is done.
    ("Clypeus Speculumi, Osseus Pellebantus, Stratum Cucumisis and 2 more on 1 d; Tussock Virgam, Clypeus Margaritus, Cactoida Vermis and "
     "2 more on B 3; Stratum Tectonicas, Cactoida Vermis, Tussock Virgam\u2026", {"1 d": there(all_done=True), "B 3": there(all_done=True)}, None),
    ("Stratum Tectonicas on A 4, A 2 and A\u2026", {"A 4": there(["stratum"]), "A 2": there(["stratum"])}, None),
    ("Stratum Tectonicas on A 4; a Recepta on Moon 1b, 90 M on average", {"A 4": there(["stratum"])}, None),
    ("Stratum Tectonicas on A 4, A 2 and Moon, 90 M on average", {"A 4": there(["stratum"]), "A 2": there(["stratum"])}, None),
    # What the member has written, or another page, stays word for word.
    ("Stratum Tectonicas on A 2 · Take a picture", {"A 2": there(["stratum"])}, "Take a picture"),
    ("Take a picture on A 2", {"A 2": there(["stratum"], ["stratum"], True)}, None),
    ("Drop a flag on A 2; Stratum Tectonicas on A 2", {"A 2": there(["stratum"], ["stratum"], True)}, None),
    ("Sell samples at Port One", {"A 2": there(all_done=True)}, None), ("", {"A 2": there(all_done=True)}, None)], ids=str)
def test_a_planet_that_is_sampled_goes_from_the_stops_words(words, sampled, left):
    assert route.still_to_do(words, sampled, plugin.having("KIND_NAMES")[0].KIND_NAMES) == left


def test_at_a_stop_where_all_is_sampled_the_next_one_is_said_and_copied(tripper, monkeypatch):
    first, second = (stop["system"] for stop in TRIP)
    tripper.site.now["stops"] = [{**TRIP[0], "words": "Stratum Tectonicas on A 2 and A 1, 172 M on average"}, {**TRIP[1], "words": "Stratum Tectonicas on B 4"}]
    tripper.later()
    sampled = {}
    tripper.route.sampled, tripper.route.kinds = lambda: dict(sampled), {"stratum"}
    # On the way there it is what to look for, also with the same names sampled in the system they are leaving.
    sampled["A 2"] = there(["stratum"])
    assert tripper.lines()[1] == "Stratum Tectonicas on A 2 and A 1, 172 M on average" and tripper.route.done_here() is None
    tripper.line("FSDJump", SystemAddress=int(TRIP[0]["system_id64"]))
    seen = tripper.route.seen()
    assert tripper.lines() == ["At stop 1 of 2: " + first, "Here: Stratum Tectonicas on A 1"] and tripper.route.done_here() is None
    sampled["A 1"] = there(["stratum"])
    assert tripper.route.seen() != seen
    assert tripper.lines() == ["Done here. Next: " + second] and tripper.route.said().system == second
    assert tripper.route.done_here() == tripper.route.done_here() and tripper.route.done_here()[1] == second
    # They are in the next one's system already: its name is of no use on the clipboard.
    monkeypatch.setattr(tripper.route.route.stops[1], "id64", int(TRIP[0]["system_id64"]))
    assert tripper.route.done_here() is None
    monkeypatch.undo()
    # The last one.
    tripper.route.next()
    tripper.line("FSDJump", SystemAddress=int(TRIP[1]["system_id64"]))
    sampled["B 4"] = there(["stratum"])
    assert tripper.lines() == ["Done here. That was the last stop"] and tripper.route.done_here() is None and tripper.route.said().system == ""


def test_a_trip_says_where_to_go_also_while_they_explore(tripper):
    tripper.line("ScanOrganic", ScanType="Log")
    assert tripper.route.leads() and not tripper.route.shopping()


def test_the_next_target_goes_with_a_trip_and_comes_back_after_it(screen, tripper, monkeypatch):  # noqa: F811
    config, seen = FakeConfig(**{plugin.PLACE_SETTING: plugin.YES, plugin.TARGET_SETTING: plugin.YES}), []
    monkeypatch.setattr(plugin, "_target", plugin.NextTarget(
        None, lambda: ("", ""), lambda: None, plugin.PlaceChoice(lambda: config), plugin.TargetChoice(lambda: config),
        on_trip=tripper.route.on_trip))
    monkeypatch.setattr(plugin, "_show_target", lambda: seen.append(plugin._target.view().lines))
    tripper.route.on_change = plugin._stops_changed
    window = Widget()
    window.clipboard = []
    tripper.route.attach(window, 3)
    assert seen == [[]]
    for _ in range(2):
        plugin._target.wake.clear()
        tripper.route.next()
        tripper.route.panel.waiting.pop()()
    # It is looked for again at once.
    assert seen == [[], [], ["Next target: known after your next jump"]] and plugin._target.wake.is_set()


# -- where it is shown ------------------------------------------------------------------------


@pytest.fixture
def on_screen(screen, pilot):  # noqa: F811
    """EDMC's main window with the stops in it, and the tracker's window made anew with them."""
    screen.hauler.tracker.route = pilot.route
    screen.window.close()
    screen.window.open()
    window = Widget()
    window.clipboard = []
    pilot.route.attach(window, 3)
    return screen


def press(key):
    key["command"]()


def test_edmcs_window_shows_it_with_its_keys(on_screen, pilot, monkeypatch):
    panel, keys = pilot.route.panel, pilot.route.keys
    assert panel.shown and pilot.route.text["text"].splitlines() == pilot.lines()
    assert [key.shown for key in keys.all] == [True, True, False]
    copied = []
    monkeypatch.setattr(keys.frame, "clipboard_clear", copied.clear, raising=False)
    monkeypatch.setattr(keys.frame, "clipboard_append", copied.append, raising=False)
    press(keys.copy)
    assert copied == [STOPS[0]["system"]] and keys.copy["text"] == "Copied %s" % STOPS[0]["system"]
    press(keys.next)
    panel.waiting.pop()()
    assert keys.copy["text"].endswith(STOPS[1]["system"])
    assert pilot.route.text["text"].startswith("Next stop 2 of 3") and [key.shown for key in keys.all] == [True] * 3
    press(keys.back)
    panel.waiting.pop()()
    assert pilot.place() == 0
    pilot.site.now = None
    pilot.later()
    panel.waiting.pop()()
    assert panel.shown is False


def test_with_the_trackers_window_open_edmcs_own_does_not_show_it_again(on_screen, pilot):
    panel, opened = pilot.route.panel, [True]
    pilot.route.shown_elsewhere = lambda: opened[0]
    panel.waiting.pop()()
    assert panel.shown is False
    opened[0] = False
    panel.waiting.pop()()
    assert panel.shown is True


def test_the_windows_say_how_long_ago_as_time_goes_by(on_screen, pilot):
    panel, window, drawn = pilot.route.panel, on_screen.window, []
    pilot.route.on_change = lambda: drawn.append(pilot.lines())
    pilot.site.sold_out = gone(STOPS[0], 0)
    pilot.later(0)
    pilot.route.next()
    pilot.route.back()
    pilot.later(0)
    for minutes in (20, 21, 95):
        pilot.clock.now = 1000.0 + 60 * (minutes - 20)
        panel.waiting.pop()()
        window.top.waiting.pop()()
        said = "%s sold out %s" % (STOPS[0]["goods"][0]["name"], "1 hour ago" if minutes == 95 else "%d minutes ago" % minutes)
        assert pilot.route.text["text"].splitlines()[-1] == said and window.stop_text["text"].splitlines()[-1] == said
    # The stops did not change with that: nobody is called for it.
    assert len(drawn) == 1


def test_the_trackers_window_shows_it_too_and_moves_it(on_screen, pilot):
    window = on_screen.window
    assert window.stop.shown and window.stop_name["text"] == pilot.lines()[0]
    assert window.stop_text["text"].splitlines() == pilot.lines()[1:]
    press(window.keys.next)
    window.top.waiting.pop()()
    assert window.stop_name["text"].startswith("Next stop 2 of 3")
    pilot.site.now = None
    pilot.later()
    window.top.waiting.pop()()
    assert window.stop.shown is False


def test_over_the_game_it_takes_the_place_of_the_goods(game, hauler, overlay, pilot):  # noqa: F811
    hauler.tracker.route = pilot.route
    hauler.clock.now += 1
    game.one_round()
    rows = overlay.rows()
    assert rows[0] == "Womack Landing 24%" and rows[1].startswith("Next stop 1 of 3")
    assert rows[2] == STOPS[0]["system"] and rows[3].startswith("Buy ") and len(rows) <= 6
    assert all(8 * len(text) <= plugin.over_game.BLOCK_WIDE for text, *_ in overlay.shown.values())
    pilot.site.sold_out = gone(STOPS[0], 0, 1)
    pilot.later()
    hauler.clock.now += 1
    game.one_round()
    assert " ".join(overlay.rows()).endswith("%s and %s sold out 21 minutes ago" % tuple(
        good["name"] for good in STOPS[0]["goods"][:2])) and len(overlay.rows()) <= 8
    assert all(8 * len(text) <= plugin.over_game.BLOCK_WIDE for text, *_ in overlay.shown.values())
    # At a market what fits in the ship is said too, and still no list of goods.
    hauler.dock()
    hauler.open_market()
    hauler.clock.now += 1
    game.one_round()
    assert overlay.rows()[-1].startswith("Buy here: ") and "Left | Ship | Carrier" not in overlay.rows()
    hauler.line("Undocked")
    pilot.route.next()
    hauler.clock.now += 1
    game.one_round()
    assert overlay.rows()[1].startswith("Next stop 2 of 3")
    pilot.site.now = None
    pilot.later()
    hauler.clock.now += 1
    game.one_round()
    assert overlay.rows()[2] == "Left | Ship | Carrier"


def test_a_window_that_fails_and_a_broken_config_go_no_further(monkeypatch):
    class Broken:
        def __getattr__(self, _):
            raise RuntimeError("broken")
    one = route.Route(None, None, None, Broken, None)
    monkeypatch.setattr(plugin, "_route", one)
    monkeypatch.setattr(plugin, "_watcher", plugin.Watcher())
    one.route = route.Stops({"route_id": "a", "kind": "buying", "done": 0, "stops": STOPS})
    for entry in ({"event": "Docked", "MarketID": FIRST},
                  {"event": "MarketBuy", "Type": STOPS[0]["goods"][0]["symbol"], "Count": 5}, {"event": "Undocked"}):
        assert plugin.journal_entry("Test Pilot", False, None, None, entry, {}) is None
    monkeypatch.setitem(sys.modules, "tkinter", None)
    one.attach(Widget(), 3)
    assert not one.lock.locked()
    plugin.plugin_stop()
    assert one.stopping.is_set()


def test_the_settings_and_the_guide_say_what_is_sent():
    guide = " ".join((plugin.Path(plugin.__file__).parent / "README.md").read_text(encoding="utf-8").split())
    assert route.ADDRESS == PLUGIN and MIGRATION.exists()
    for said in ("stops from the Haul page, or a trip, it says which of them is next", "Once a minute it asks",
                 "says whether the game is running"):
        assert said in plugin.ALWAYS_SENT, said
    for said in ("Send to EDMC", "which stop is next, when you leave one", "once a minute while the game runs", "**Copy** with the system's name", "Take it off",
                 "sold out 20 minutes ago", "says whose they are", "whether the game is running", "not written down"):
        assert said in guide, said
