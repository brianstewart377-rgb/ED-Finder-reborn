"""The clock of the member's carriers in the plugin (apps/edmc-plugin/EDFinder/
edfinder_carriers.py), in EDMC's window and over the game.

What must hold: both carriers of two commanders, whichever game asked; a jump that was
called off is gone, also when the site says it once more; what the other PC asked for comes
from the site and goes with it; a squadron's carrier is nobody's here; and the wait after a
jump, which no line says, is "about".

The game's lines are EDDI's of tests/fixtures/haul/eddi-carrier-whereabouts.jsonl, their
times moved. The wait of five minutes was measured (edfinder_carriers.py), and is not tested.
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from tests.test_edmc_plugin import Clock, plugin
from tests.test_plugin_over_game import game, overlay  # noqa: F401 - fixtures
from tests.test_plugin_tracker import hauler, screen, site  # noqa: F401 - fixtures

LINES = [json.loads(line) for line in (Path(__file__).resolve().parent / "fixtures/haul/eddi-carrier-whereabouts.jsonl")
         .read_text(encoding="utf-8").splitlines()]
LOCATED, ASKED, OFF, ABOARD = LINES[0], LINES[1], LINES[3], LINES[4]
MINE, SECOND = 3700000007, 3700000008
AT = 1_798_225_200.0  # 2026-12-25 19:00
STATS = {"event": "CarrierStats", "CarrierID": MINE, "Callsign": "AAA-000"}


class Bridge:
    def __init__(self):
        self.clock = Clock(AT)
        self.carriers = plugin.Carriers(lambda: self.clock.now)

    def line(self, line, minutes=0.0, **more):
        self.carriers.line({**line, "timestamp": plugin.utc(AT + 60 * minutes), **more})

    def asks(self, leaves=16.0, minutes=0.0, **more):
        self.line(ASKED, minutes, DepartureTime=plugin.utc(AT + 60 * leaves), **more)

    def after(self, minutes):
        self.clock.now = AT + 60 * minutes
        return self.carriers.lines()

    def site(self, leaves=16.0, number=SECOND, callsign="AAA-001"):
        self.carriers.told([{"carrier_id": str(number), "callsign": callsign, "system_name": "Achenar",
                             "leaves_at": plugin.utc(AT + 60 * leaves).replace("Z", "+00:00")}])


@pytest.fixture
def bridge():
    return Bridge()


def test_it_counts_down_to_the_jump_and_then_to_the_next(bridge):
    bridge.line(STATS)
    assert bridge.carriers.lines() == []
    bridge.asks()
    assert bridge.after(0) == ["Your carrier leaves in 16 min for Shinrarta Dezhra"]
    assert bridge.after(9.5) == ["Your carrier leaves in 7 min for Shinrarta Dezhra"]
    assert bridge.after(15.9) == ["Your carrier leaves in 1 min for Shinrarta Dezhra"]
    assert bridge.after(16.5) == ["Your carrier is jumping to Shinrarta Dezhra"]
    # Five minutes from when it left, by the clock alone.
    assert bridge.after(17) == ["Your carrier can jump again in about 4 min"]
    assert bridge.after(20.9) == ["Your carrier can jump again in about 1 min"]
    assert bridge.after(21) == ["Your carrier can jump again"] and bridge.after(26) == []
    # The next time.
    bridge.asks(95, 30)
    assert bridge.after(30) == ["Your carrier leaves in 1 h 5 min for Shinrarta Dezhra"]


def test_a_carriers_place_at_the_second_it_leaves_is_not_its_landing(bridge):
    bridge.asks()
    bridge.line(LOCATED, 16)
    assert bridge.after(16) == ["Your carrier is jumping to Shinrarta Dezhra"] == bridge.after(16.9)
    assert bridge.after(17) == ["Your carrier can jump again in about 4 min"]


def test_aboard_the_games_line_says_that_it_has_landed_and_the_wait_stays_the_same(bridge):
    bridge.asks()
    # From before it left: it was somewhere else then.
    bridge.line(ABOARD, 3)
    assert bridge.after(16.5) == ["Your carrier is jumping to Shinrarta Dezhra"]
    bridge.line(ABOARD, 16.7)
    assert bridge.after(16.7) == ["Your carrier can jump again in about 5 min"]
    assert bridge.after(21) == ["Your carrier can jump again"]


def test_called_off_it_is_gone_and_a_site_that_is_a_minute_behind_does_not_bring_it_back(bridge):
    bridge.asks()
    bridge.line(OFF, 2)
    bridge.site(number=MINE)
    assert bridge.after(3) == []
    bridge.asks(20, 4)
    assert len(bridge.after(5)) == 1


def test_a_squadrons_carrier_or_a_request_without_a_time_is_nothing(bridge):
    bridge.asks(CarrierType="SquadronCarrier")
    bridge.line(LINES[2])
    bridge.line(ASKED, DepartureTime="soon")
    assert bridge.carriers.lines() == []


def test_two_carriers_are_told_apart_the_soonest_first(bridge):
    bridge.line(STATS)
    bridge.asks(20)
    bridge.site(12)
    assert bridge.after(1) == ["Carrier AAA-001 leaves in 11 min for Achenar", "Carrier AAA-000 leaves in 19 min for Shinrarta Dezhra"]
    # What was asked for here is the game's own word, and the site takes nothing of it back.
    bridge.carriers.told([])
    assert bridge.after(2) == ["Carrier AAA-000 leaves in 18 min for Shinrarta Dezhra"]


def test_what_the_site_said_stays_for_the_wait_once_it_has_left(bridge):
    bridge.site(12)
    bridge.after(13.5)
    bridge.carriers.told([])
    assert bridge.after(14) == ["Your carrier can jump again in about 3 min"]


@pytest.mark.parametrize("told", [None, "no", [5, {}, {"carrier_id": "1"}, {"carrier_id": "1", "leaves_at": 7}]], ids=str)
def test_a_site_that_does_not_say_or_says_nonsense(bridge, told):
    bridge.site()
    bridge.carriers.told(told)
    assert len(bridge.carriers.lines()) == (0 if isinstance(told, list) else 1)


def test_the_follower_hears_every_game_and_past_journals_are_not_heard(bridge):
    sender = plugin.Sender(lambda *_: 200, lambda: ("", ""), lambda _: None)
    sender.carriers = bridge.carriers
    asked = json.dumps({**ASKED, "timestamp": plugin.utc(AT), "DepartureTime": plugin.utc(AT + 960)})
    plugin.Reader(sender).line(asked)
    assert bridge.carriers.lines() == []
    plugin.Reader(sender, live=True).line(asked)
    plugin.Reader(sender, live=True).line(asked.replace(str(MINE), str(SECOND)))
    # The box for where the carrier is, is empty: nothing of it waits to be sent.
    assert len(bridge.carriers.lines()) == 2 and not sender.items


def test_over_the_game_it_stands_with_the_goods_and_alone(game, hauler, overlay, bridge):  # noqa: F811
    hauler.tracker.carriers = bridge.carriers.lines
    bridge.asks()

    def rows():
        hauler.clock.now += 1
        game.one_round()
        return overlay.rows()
    with_goods = rows()
    assert with_goods[0] == "Womack Landing 24%" and "leaves in 16 min" in " ".join(with_goods) and len(with_goods) > 4
    assert all(8 * len(text) <= plugin.over_game.BLOCK_WIDE for text, *_ in overlay.shown.values())
    bridge.after(1)
    assert "leaves in 15 min" in " ".join(rows())
    view = plugin.tracker.View()
    view.carriers = bridge.carriers.lines()
    drawn = plugin.over_game.lines_of(view, plugin.over_game.Place(), True)
    assert " ".join(text for text, *_ in drawn.values()) == "Your carrier leaves in 15 min for Shinrarta Dezhra"


def test_the_guide_says_what_it_goes_by():
    guide = " ".join((plugin.Path(plugin.__file__).parent / "README.md").read_text(encoding="utf-8").split())
    for said in ("Your carrier leaves in 6 min for Achenar", "can jump again in about", "nothing is sent for it"):
        assert said in guide, said
