"""The warning before an SRV runs out of fuel, and when its shields drop (the plugin's
edfinder_srv.py, and what over_game.py, edfinder_window.py and load.py do with it).

What must hold: a quiet amber line only near the SRV and only at or under the member's share of a
full tank; a Scorpion's full tank reads 0.45 tonnes, and with the boxes empty it is low at a
reading of 0.22 and nearly gone at 0.05; a type of SRV whose full tank is not known goes by the
fullest reading seen, and never by less than 0.45; how long the fuel lasts goes by how fast the
reading fell over the last three minutes in the seat, begins again when the tank is filled, and
until two minutes were measured is a first guess that says so: 0.19 tonnes an hour, or 0.07 after
premium fuel was made; large and red without a count at the lower level, or with under ten
minutes as it went; what the tank reads stands under those two and under nothing that counts; when the shields drop in the SRV's seat, by the journal or by Status.json and
never for the ship's, it says what the tank's reading says: out of fuel with a count, fuel is
there with none, or to check where no reading is known; a tank that reads empty is out of fuel at
once; the count of four minutes runs in the seat and stops on foot, and says to get out near its
end; every line is understood by itself; an SRV that leaves the ship nearly empty is said to; it
ends with the shields up, a tank that fills, the SRV docked or gone, and a death; the worth of the
samples stands beside what is red; nothing is sent; and a Status.json that says nothing new costs
nothing.

The lines are made up, in the shape the game writes them: no flight of anybody's.
"""
from __future__ import annotations

import re
import types

import pytest

from tests.test_edmc_plugin import MY_FID, PLUGIN, FakeConfig, plugin
from tests.test_plugin_over_game import Overlay
from tests.test_plugin_overlay_contract import broken
from tests.test_plugin_panels import flying, modern, words  # noqa: F401 - fixtures
from tests.test_plugin_tracker import Clock

# The plugin's own file, and not whatever stands under its name in sys.modules.
srv = next(file for file in plugin.files if file.__name__ == "edfinder_srv")
over, panels = plugin.over_game, plugin.having("Panel")[0]
# The two names the journal's LaunchSRV gives: the Scorpion's, and the Scarab's, whose full tank
# nobody has read for us.
SCORPION, SCARAB = "combat_multicrew_srv_01", "testbuggy"
# Status.json's flags: in the SRV with its shields up, the same without, on foot, and in the ship.
DRIVING = srv.IN_SRV | srv.SHIELDS_UP | 1 << 21
NO_SHIELDS = srv.IN_SRV | 1 << 21
SHIP = srv.IN_SHIP | srv.SHIELDS_UP


def status(flags=DRIVING, tonnes=None, on_foot=False):
    """As the game writes it: in an SRV the tank is the reservoir, and the main tank is 0."""
    said = {"timestamp": "2026-12-01T12:00:00Z", "event": "Status", "Flags": flags, "Flags2": 1 if on_foot else 0}
    if tonnes is not None:
        said["Fuel"] = {"FuelMain": 0.0, "FuelReservoir": tonnes}
    return said


WALKING = status(0, on_foot=True)


def line(event, **more):
    return {"timestamp": "2026-12-01T12:00:00Z", "event": event, **more}


LAUNCH = line("LaunchSRV", SRVType=SCORPION, SRVType_Localised="SRV Scorpion", Loadout="default", ID=44, PlayerControlled=True)
DOCK = line("DockSRV", SRVType=SCORPION, SRVType_Localised="SRV Scorpion", ID=44)
GONE = line("SRVDestroyed", ID=44, SRVType=SCORPION, SRVType_Localised="SRV Scorpion")
DOWN, UP = line("ShieldState", ShieldsUp=False), line("ShieldState", ShieldsUp=True)
OUT = line("Disembark", SRV=True, Taxi=False, Multicrew=False, ID=44, OnStation=False, OnPlanet=True)
IN = line("Embark", SRV=True, Taxi=False, Multicrew=False, ID=44, OnStation=False, OnPlanet=True)
MADE = line("Synthesis", Name="Fuel Basic", Materials=[{"Name": "sulphur", "Count": 1}, {"Name": "phosphorus", "Count": 1}])
# The premium kind, in the shape Frontier's journal manual gives a Synthesis line: its name, and the
# materials with a count each. Which materials it takes is not read by anything here.
MADE_PREMIUM = line("Synthesis", Name="Fuel Premium", Materials=[{"Name": "sulphur", "Count": 1}, {"Name": "phosphorus", "Count": 1}])
LAUNCH_SCARAB = line("LaunchSRV", SRVType=SCARAB, SRVType_Localised="SRV Scarab", Loadout="starter", ID=45, PlayerControlled=True)


@pytest.fixture
def car():
    """An SRV that has just left the ship with them in it. ``car.say`` is the game; ``car.wait`` the clock."""
    clock, config, told = Clock(1000.0), FakeConfig(), []
    one = srv.Srv(lambda: config, clock, lambda: told.append(1))

    def say(*said):
        for each in said:
            (one.status if each.get("event") == "Status" else one.entry)(each)

    def wait(seconds):
        clock.now += seconds

    def burn(tonnes, an_hour, seconds, flags=DRIVING):
        """The tank falls from ``tonnes`` at so many tonnes an hour, read every ten seconds to six places
        as Status.json writes them. Says what it read last."""
        for _ in range(seconds // 10):
            clock.now += 10
            tonnes -= an_hour / 360
            say(status(flags, round(tonnes, 6)))
        return round(tonnes, 6)
    say(LAUNCH)
    return types.SimpleNamespace(srv=one, say=say, wait=wait, burn=burn, config=config, told=told, now=lambda: one.warning(lambda: "312 M"))


# -- amber, and red before the shields go ------------------------------------------------------


def test_nothing_is_said_of_a_tank_that_is_not_low(car):
    car.say(status(tonnes=0.41))
    assert car.now() is None and car.told == []


def test_a_full_scorpion_reads_0_45_tonnes_whatever_was_kept_before(car):
    """Its full tank is all of a tank, and not nine tenths of half a tonne."""
    car.say(status(tonnes=0.45), DOWN)
    assert car.now().title() == "SRV shields down. Fuel is fine (100% of a tank)"
    car.say(UP, status(tonnes=0.225), DOWN)
    assert car.now().title() == "SRV shields down. Fuel is fine (50% of a tank)"
    # What plugin 0.25.3 kept as the fullest reading of a Scorpion, whatever it is, changes nothing.
    for kept in ('{"%s": 0.8}' % SCORPION, '{"%s": 0.3}' % SCORPION, '{"%s": 0.45, "": 0.5}' % SCORPION, "not json", '["a"]', '{"%s": "x"}' % SCORPION):
        other = srv.Srv(lambda: FakeConfig(**{srv.FULL_SETTING: kept}), Clock(0.0))  # noqa: B023 - used at once
        other.entry(LAUNCH)
        assert other.full() == 0.45, kept
        other.status(status(tonnes=0.225))
        other.entry(DOWN)
        assert other.warning().title() == "SRV shields down. Fuel is fine (50% of a tank)", kept


def test_with_the_boxes_empty_a_scorpion_is_low_at_0_22_and_nearly_gone_at_0_05(car):
    car.say(status(tonnes=0.2201))
    assert car.now() is None
    car.say(status(tonnes=0.22))
    found = car.now()
    assert found.kind == srv.LOW and not found.red and found.worth == ""
    # Two quiet rows and no more: it may stand there for an hour. 0.22 t at 0.19 t an hour, which
    # nothing has measured yet.
    assert found.lines() == [("SRV fuel low: make fuel (right panel > Inventory > Synthesis)", srv.AMBER),
                             ("About 49% of a tank of fuel left, enough for up to 69 minutes", srv.AMBER)]
    assert found.line() == ("SRV fuel low: make fuel (right panel > Inventory > Synthesis). "
                            "About 49% of a tank of fuel left, enough for up to 69 minutes")
    said = [item for item in found.panel().items if isinstance(item, panels.Words)]
    assert [item.size for item in said] == [panels.NORMAL, panels.NORMAL] and found.panel().high() <= 70
    car.say(status(tonnes=0.0501))
    assert car.now().kind == srv.LOW
    car.say(status(tonnes=0.05))
    assert car.now().kind == srv.NEARLY
    # The settings show which shares count while nothing is typed: these two readings, of 0.45.
    assert (srv.LOW_SHOWN, srv.RED_SHOWN) == ("49", "11") and srv.WHEN_WORDS == "Warn me at {} % fuel, and in red at {} %"


def test_the_count_when_the_shields_drop_goes_by_the_same_0_05(car):
    car.say(status(tonnes=0.0501), DOWN)
    assert car.now().kind == srv.KNOCK and not car.now().counts
    car.say(UP, status(tonnes=0.05), DOWN)
    assert car.now().kind == srv.OUT and car.now().counts


def test_an_srv_whose_full_tank_is_not_known_goes_by_the_fullest_seen_and_never_by_less_than_0_45(car):
    car.say(DOCK, LAUNCH_SCARAB, status(tonnes=0.3))
    # Nothing fuller was seen: of 0.45, as a Scorpion. Low at the same share, so at 0.22.
    assert car.srv.full() == 0.45 and car.now() is None
    car.say(status(tonnes=0.2201))
    assert car.now() is None
    car.say(status(tonnes=0.22))
    assert car.now().tank() == "About 49% of a tank of fuel left, enough for up to 69 minutes"
    # A tank of this type once read 0.8: the same share of that is 0.39, and it is low sooner.
    other = srv.Srv(lambda: FakeConfig(**{srv.FULL_SETTING: '{"%s": 0.8}' % SCARAB}), Clock(0.0))
    other.entry(LAUNCH_SCARAB)
    other.status(status(tonnes=0.4))
    assert other.warning() is None
    other.status(status(tonnes=0.39))
    assert other.warning().tank() == "About 49% of a tank of fuel left, enough for up to 123 minutes"


def test_the_fullest_reading_of_each_type_is_kept_on_this_pc_and_a_ships_is_not(car):
    car.say(DOCK, LAUNCH_SCARAB, status(tonnes=0.62), status(tonnes=0.61))
    assert car.config.saved[srv.FULL_SETTING] == '{"%s": 0.62}' % SCARAB
    car.say(status(tonnes=0.1))
    assert car.now().tank() == "About 16% of a tank of fuel left, enough for up to 32 minutes"
    # A ship's tank with the SRV's flag, as the game is switching between the two: no tank of an SRV.
    car.say(status(tonnes=32.0))
    assert car.config.saved[srv.FULL_SETTING] == '{"%s": 0.62}' % SCARAB


def test_the_members_own_shares_and_none_at_all(car):
    car.say(status(tonnes=0.3))
    assert car.now() is None
    car.srv.choose(True, "70", "")
    assert car.now().kind == srv.LOW and car.config.saved[srv.LOW_SETTING] == "70"
    car.srv.choose(True, "70", "65")
    # Above the most that can be typed: not kept, and the usual tenth counts.
    assert car.now().kind == srv.LOW and car.config.saved[srv.RED_SETTING] == ""
    car.srv.choose(True, "70", "50")
    car.say(status(tonnes=0.23))
    assert car.now().kind == srv.LOW
    car.say(status(tonnes=0.22))
    assert car.now().kind == srv.NEARLY and car.config.saved[srv.RED_SETTING] == "50"
    car.say(status(tonnes=0.3))
    car.srv.choose(True, "70", "40")
    assert car.now().kind == srv.LOW and car.config.saved[srv.RED_SETTING] == "40" and car.srv.red_typed() == "40"
    # "Nearly gone" is never above "low": with 20 for low, 40 counts as 20.
    car.srv.choose(True, "20", "40")
    car.say(status(tonnes=0.11))
    assert car.now() is None
    car.say(status(tonnes=0.08))
    assert car.now().kind == srv.NEARLY
    # What is no share is not kept, and the usual ones count.
    car.say(status(tonnes=0.2))
    car.srv.choose(True, "a lot", "none")
    assert car.now().kind == srv.LOW and car.config.saved[srv.LOW_SETTING] == "" == car.config.saved[srv.RED_SETTING] and car.srv.low_typed() == ""
    car.srv.choose(False, "50", "10")
    car.say(status(tonnes=0.01), DOWN)
    assert car.now() is None and car.config.saved[srv.ON_SETTING] == "no"
    assert srv.as_share("4") is None and srv.as_share("91") is None and srv.as_share(" 30 % ") == 30
    assert srv.as_share("0", srv.RED_LEAST, srv.RED_MOST) is None and srv.as_share("51", srv.RED_LEAST, srv.RED_MOST) is None


def test_amber_stays_while_they_walk_beside_it_and_goes_in_the_ship(car):
    car.say(status(tonnes=0.2), OUT, WALKING)
    assert car.now() is not None and car.now().kind == srv.LOW
    car.say(IN, status(tonnes=0.2), DOCK, status(SHIP))
    assert car.now() is None
    # On foot with the SRV in the ship: nothing.
    car.say(WALKING)
    assert car.now() is None
    # And in the ship with the SRV left outside: it is not where they are.
    car.say(LAUNCH, status(tonnes=0.2), OUT, WALKING, line("Embark", SRV=False, Taxi=False, Multicrew=False, ID=34), status(SHIP))
    assert car.now() is None


def test_red_without_a_count_when_nearly_gone_with_what_to_do_the_tanks_reading_and_the_samples(car):
    car.say(status(tonnes=0.3), status(tonnes=0.051))
    assert car.now().kind == srv.LOW
    car.say(status(tonnes=0.05))
    found = car.now()
    assert found.kind == srv.NEARLY and found.red and not found.counts and found.worth == "312 M"
    # 0.05 t at 0.19 t an hour: 15.8 minutes, by the first guess.
    assert found.lines() == [("SRV FUEL NEARLY GONE: up to 16 minutes left", srv.ALARM),
                             ("Make fuel now: right panel > Inventory > Synthesis > SRV Refuel", srv.ALARM),
                             ("SRV Refuel: 1 sulphur and 1 phosphorus", srv.ALARM), ("About 11% of a tank of fuel left", srv.ALARM),
                             ("Samples on board: 312 M", srv.ALARM)]
    drawn = found.panel()
    assert drawn.items[0].text == found.title(), "in one row"
    assert drawn.items[0].size == panels.HUGE and not any(isinstance(item, panels.Box) and item.high == 8 for item in drawn.items), "no bar: nothing is counted"
    # The shields drop: now it is counted.
    car.say(DOWN)
    assert car.now().kind == srv.OUT and car.now().counts


def test_how_long_it_lasts_is_a_first_guess_that_says_so_until_two_minutes_were_measured(car):
    car.say(status(tonnes=0.22))
    assert car.now().guessed and car.now().tank() == "About 49% of a tank of fuel left, enough for up to 69 minutes"
    # It really burns three times what a parked SRV does. A minute and fifty seconds: still the guess.
    left = car.burn(0.22, 0.57, 110)
    assert car.now().guessed and " enough for up to " in car.now().tank()
    # Two minutes: measured, and the words as they were approved.
    left = car.burn(left, 0.57, 10)
    assert left == 0.201 and not car.now().guessed
    assert car.now().tank() == "About 45% of a tank of fuel left, enough for some 21 minutes"
    assert car.now().line() == "SRV fuel low: make fuel (right panel > Inventory > Synthesis). About 45% of a tank of fuel left, enough for some 21 minutes"


def test_how_long_it_lasts_goes_by_the_last_three_minutes_and_not_by_all_since_the_launch(car):
    """Twenty minutes standing, then driving: after three minutes it says what driving burns."""
    left = car.burn(0.2, 0.19, 1200)
    assert car.now().tank() == "About 30% of a tank of fuel left, enough for some 43 minutes"
    left = car.burn(left, 0.57, 180)
    # 0.108 t at 0.57 t an hour. Since the launch it went at 0.24 t an hour, which would say 27 minutes.
    assert left == 0.108167 and car.now().tank() == "About 24% of a tank of fuel left, enough for some 11 minutes"
    # And standing again, three minutes later.
    left = car.burn(left, 0.19, 180)
    assert car.now().tank() == "About 22% of a tank of fuel left, enough for some 31 minutes"
    # Slower than a parked SRV was ever read to burn is believed too: it is what the tank really does.
    left = car.burn(left, 0.03, 600)
    assert car.now().tank() == "About 21% of a tank of fuel left, enough for some 187 minutes"
    # Only the readings count: nothing is worked out from the clock alone while the tank reads the same.
    car.wait(3600)
    assert car.now().tank() == "About 21% of a tank of fuel left, enough for some 187 minutes"


def test_no_minutes_at_all_is_under_a_minute_measured_or_guessed(car):
    """"up to 0 minutes left" and "about 0 minutes left" say nothing."""
    # 0.0016 t at the first guess of 0.19 t an hour is just over half a minute: still "1 minute".
    car.say(status(tonnes=0.3), status(tonnes=0.0016))
    assert car.now().guessed and car.now().title() == "SRV FUEL NEARLY GONE: up to 1 minute left"
    car.say(status(tonnes=0.0015))
    assert car.now().guessed and car.now().title() == "SRV FUEL NEARLY GONE: under a minute left"
    assert car.now().line().startswith("SRV FUEL NEARLY GONE: under a minute left. Make fuel now: ")
    # Measured: the same words, and no "about" before them.
    car.say(DOCK, LAUNCH)
    left = car.burn(0.0125, 0.19, 180)
    assert left == 0.003 and not car.now().guessed and car.now().title() == "SRV FUEL NEARLY GONE: about 1 minute left"
    car.burn(left, 0.19, 30)
    assert not car.now().guessed and car.now().title() == "SRV FUEL NEARLY GONE: under a minute left"
    # The amber row, which no tank reaches with so little in it but which has the same sum.
    assert srv.Alert(srv.LOW, share=0.3, minutes=0.4).tank() == "About 30% of a tank of fuel left, enough for under a minute"
    assert srv.Alert(srv.LOW, share=0.3, minutes=0.4, guessed=True).tank() == "About 30% of a tank of fuel left, enough for under a minute"
    assert srv.Alert(srv.LOW, share=0.3, minutes=0.6, guessed=True).tank() == "About 30% of a tank of fuel left, enough for up to 1 minute"
    assert srv.Alert(srv.LOW, share=0.3).tank() == "About 30% of a tank of fuel left"
    for found in (srv.Alert(srv.NEARLY, share=0.01, minutes=0.0), srv.Alert(srv.NEARLY, share=0.01, minutes=0.49, guessed=True)):
        assert " 0 minute" not in found.line() and found.title() == "SRV FUEL NEARLY GONE: under a minute left"


def test_a_reading_above_a_full_scorpions_tank_is_the_ships_and_nothing_goes_by_it(car):
    """As the game switches between the two, the ship's tank can come with the SRV's flag: 2.3 t, then
    the SRV's 0.45. That was red for a minute, "about 1 minute left", as if 1.85 t had been burnt."""
    car.say(status(tonnes=2.3))
    assert car.srv.fuel is None and car.srv.readings == srv.deque() and car.now() is None
    # The shields drop before the SRV's own reading came: it does not say "Fuel is fine (100% of a tank)".
    car.say(DOWN)
    assert car.now().kind == srv.CHECK
    car.say(UP)
    car.burn(0.45, 0.19, 200)
    assert car.now() is None and round(car.srv.rate * 3600, 2) == 0.19
    # Up to a hundredth above it is still the SRV's: the last figure of a reading.
    car.say(status(tonnes=0.46))
    assert car.srv.fuel == 0.46
    car.say(status(tonnes=0.4601))
    assert car.srv.fuel == 0.46
    # And the first reading of this SRV is the one after: put away nearly empty is still said.
    car.say(DOCK, LAUNCH, status(tonnes=2.3), status(tonnes=0.03))
    assert car.now().kind == srv.NEARLY and car.now().stored
    # Fuel is made, and the tank then reads more than a full one was ever read to: the red warning
    # of before does not stay. Nothing is said until a reading comes that is the SRV's.
    car.say(MADE_PREMIUM, status(tonnes=0.5))
    assert car.now() is None and car.srv.fuel is None
    car.wait(600)
    car.say(status(tonnes=0.47))
    assert car.now() is None
    car.say(status(tonnes=0.46))
    assert car.now() is None and car.srv.fuel == 0.46 and not car.srv.stored


def test_of_an_srv_whose_full_tank_is_not_known_a_ships_reading_is_dropped_at_the_next_one(car):
    """A Scarab's full tank nobody read for us, so 2.3 t cannot be told from its own at once. The
    next reading tells: far under it at one step. It is not kept as a Scarab's full tank, which
    would call every Scarab low for good, and no fuel is taken to have been burnt."""
    car.say(DOCK, LAUNCH_SCARAB, status(tonnes=2.3))
    assert car.srv.full() == 2.3
    car.say(status(tonnes=0.5))
    assert car.srv.full() == 0.5 and car.srv.fullest == {SCARAB: 0.5} and car.config.saved[srv.FULL_SETTING] == '{"%s": 0.5}' % SCARAB
    car.burn(0.5, 0.19, 200)
    assert car.now() is None and round(car.srv.rate * 3600, 2) == 0.19
    # What was kept of this type before is put back, and not lost.
    other_config = FakeConfig(**{srv.FULL_SETTING: '{"%s": 0.62}' % SCARAB})
    other = srv.Srv(lambda: other_config, Clock(0.0))
    other.entry(LAUNCH_SCARAB)
    other.status(status(tonnes=2.3))
    other.status(status(tonnes=0.03))
    assert other.full() == 0.62 and other_config.saved[srv.FULL_SETTING] == '{"%s": 0.62}' % SCARAB
    assert other.warning().kind == srv.NEARLY and other.warning().stored, "the first reading of this SRV is the second one"
    # The ship's reading twice, with only a flag changed between: taken back all the same.
    car.say(DOCK, status(SHIP), LAUNCH_SCARAB, status(NO_SHIELDS, 2.3), status(DRIVING, 2.3), status(DRIVING, 0.45))
    assert car.srv.full() == 0.5 and car.srv.fullest == {SCARAB: 0.5} and car.now() is None
    # A tank that is only a little fuller than any before is its own: nothing is taken back.
    car.say(DOCK, LAUNCH_SCARAB, status(tonnes=0.62), status(tonnes=0.61), status(tonnes=0.1))
    assert car.srv.full() == 0.62


def test_a_fall_of_more_than_a_tenth_of_a_tank_at_one_step_is_no_fuel_burnt(car):
    left = car.burn(0.44, 0.19, 300)
    assert round(car.srv.rate * 3600, 2) == 0.19
    # 0.05 t less from one reading to the next: at that pace the tank would last minutes.
    left = car.burn(left - 0.05, 0.19, 110)
    assert car.now() is None and round(car.srv.rate * 3600, 2) == 0.19, "what was measured before stands"
    car.burn(left, 0.19, 60)
    assert car.now() is None and round(car.srv.rate * 3600, 2) == 0.19
    # Just under a tenth is still burning, however hard they drive: the pace shows.
    car.say(DOCK, LAUNCH)
    car.say(status(tonnes=0.24))
    car.wait(130)
    car.say(status(tonnes=0.196))
    assert car.now().kind == srv.NEARLY and car.now().title() == "SRV FUEL NEARLY GONE: about 10 minutes left"


def test_under_ten_minutes_as_it_went_is_red_whatever_the_share_and_time_on_foot_is_not_driving(car):
    car.say(status(tonnes=0.3))
    left = car.burn(0.3, 1.5, 110)
    assert car.now() is None, "too soon to say how fast it goes"
    left = car.burn(left, 1.5, 10)
    # 0.05 t in two minutes: 0.25 t lasts ten minutes. Not low by its share, and not yet under ten.
    assert left == 0.25 and car.now() is None and round(car.srv._measured()) == 10
    car.burn(left, 1.5, 10)
    found = car.now()
    assert found.kind == srv.NEARLY and found.title() == "SRV FUEL NEARLY GONE: about 10 minutes left"
    # On foot beside it, it says the same: the time there is not counted as driving.
    car.say(OUT, WALKING)
    car.wait(600)
    assert car.now().title() == "SRV FUEL NEARLY GONE: about 10 minutes left"
    # Back in the seat with less in the tank than when they left: that fall is not taken for the
    # seat's pace. What was measured before stands until two minutes were measured anew.
    car.say(IN, status(tonnes=0.2))
    car.burn(0.2, 0.19, 110)
    assert round(car.srv._measured()) == 8, "0.19 t at 1.5 t an hour still, and not 0.05 t in two minutes: that would be under five"
    car.burn(0.194194, 0.19, 10)
    assert car.now().tank() == "About 43% of a tank of fuel left, enough for some 61 minutes"


def test_a_long_time_with_no_reading_is_not_divided_into_the_next_fall(car):
    """The PC slept with the game open, or the game stood still: in the seat by all that was said."""
    left = car.burn(0.2, 0.19, 300)
    assert car.now().tank() == "About 41% of a tank of fuel left, enough for some 58 minutes"
    car.wait(7200)
    left = car.burn(left, 0.19, 10)
    # What was measured before stands; and not 0.0005 t in two hours, which would say days.
    assert car.now().tank() == "About 41% of a tank of fuel left, enough for some 58 minutes"
    car.burn(left, 0.19, 120)
    assert car.now().tank() == "About 39% of a tank of fuel left, enough for some 56 minutes"


def test_the_count_begins_only_by_what_the_tank_reads_and_never_by_how_fast_it_goes_alone(car):
    """Driven hard, then a knock: under ten minutes at that pace, with half a tank. Red, and no count."""
    left = car.burn(0.4, 3.0, 200)
    found = car.now()
    assert found.kind == srv.NEARLY and found.title() == "SRV FUEL NEARLY GONE: about 5 minutes left"
    car.say(DOWN)
    found = car.now()
    assert found.kind == srv.NEARLY and not found.counts and found.title() == "SRV FUEL NEARLY GONE: about 5 minutes left"
    assert "About 52% of a tank of fuel left" in found.line() and "blows up" not in found.line()
    # The pace eases: it was a knock, and says so. The tank reads nearly gone: now the count shows,
    # from when the shields dropped, as it always went.
    left = car.burn(left, 0.19, 180, NO_SHIELDS)
    assert car.now().title() == "SRV shields down. Fuel is fine (50% of a tank)"
    car.say(status(NO_SHIELDS, 0.05))
    assert car.now().kind == srv.OUT and car.now().title() == "SRV OUT OF FUEL: 1:00 until it blows up"


def test_a_tank_that_is_filled_starts_the_measuring_again(car):
    left = car.burn(0.1, 0.57, 180)
    assert car.now().tank() == "About 16% of a tank of fuel left" and car.now().title() == "SRV FUEL NEARLY GONE: about 8 minutes left"
    # Fuel made: the tank reads more, and nothing measured before says how this goes.
    car.say(MADE, status(tonnes=0.2))
    assert car.now().kind == srv.LOW and car.now().tank() == "About 44% of a tank of fuel left, enough for up to 63 minutes"
    left = car.burn(0.2, 0.19, 120)
    assert car.now().tank() == "About 43% of a tank of fuel left, enough for some 61 minutes"
    # A tank that reads more with no line of the journal, as at a station: the same.
    car.say(status(tonnes=round(left + 0.02, 6)))
    assert car.now().tank() == "About 47% of a tank of fuel left, enough for up to 67 minutes"


def test_the_first_guess_after_premium_fuel_was_made_is_0_07_tonnes_an_hour(car):
    car.say(status(tonnes=0.1), MADE_PREMIUM, status(tonnes=0.21))
    # 0.21 t at 0.07 t an hour.
    assert car.now().tank() == "About 47% of a tank of fuel left, enough for up to 180 minutes"
    # It is measured like any other: two minutes of it, at what premium fuel was read to burn.
    car.burn(0.21, 0.07, 120)
    assert car.now().tank() == "About 46% of a tank of fuel left, enough for some 178 minutes"
    # Ordinary fuel made after it: the guess is the ordinary one again.
    car.say(MADE, status(tonnes=0.22))
    assert car.now().tank() == "About 49% of a tank of fuel left, enough for up to 69 minutes"
    # Docking does not fill it: the premium fuel is still in the tank when the same SRV comes out again.
    car.say(MADE_PREMIUM, status(tonnes=0.2), DOCK, status(SHIP), LAUNCH, status(tonnes=0.2))
    assert car.now().tank() == "About 44% of a tank of fuel left, enough for up to 171 minutes"
    # Another SRV out of the ship, by its type or by its ID: nothing is known of its fuel.
    other = {**LAUNCH, "ID": 46}
    car.say(DOCK, status(SHIP), other, status(tonnes=0.2))
    assert car.now().tank() == "About 44% of a tank of fuel left, enough for up to 63 minutes"
    car.say(MADE_PREMIUM, status(tonnes=0.21), line("DockSRV", SRVType=SCORPION, ID=46), status(SHIP), {**LAUNCH_SCARAB, "ID": 46}, status(tonnes=0.2))
    assert car.now().tank() == "About 44% of a tank of fuel left, enough for up to 63 minutes"
    # Launches that name no ID: no telling whether it is the same one.
    unnamed = {key: value for key, value in LAUNCH.items() if key != "ID"}
    car.say(DOCK, status(SHIP), unnamed, status(tonnes=0.2), MADE_PREMIUM, status(tonnes=0.21), DOCK, status(SHIP))
    car.say(unnamed, status(tonnes=0.2))
    assert car.now().tank() == "About 44% of a tank of fuel left, enough for up to 63 minutes"
    # Destroyed, or a death: the next SRV is another, whatever its ID.
    for end in (GONE, line("Died")):
        car.say(DOCK, status(SHIP), LAUNCH, status(tonnes=0.2), MADE_PREMIUM, status(tonnes=0.21))
        assert "up to 180 minutes" in car.now().tank()
        car.say(end, status(SHIP), LAUNCH, status(tonnes=0.2))
        assert car.now().tank() == "About 44% of a tank of fuel left, enough for up to 63 minutes", end
    car.say(status(tonnes=0.199))
    # Only that name is premium fuel, and only fuel made in the seat.
    car.say(line("Synthesis", Name="Ammo Premium", Materials=[]), status(tonnes=0.19))
    assert car.now().tank() == "About 42% of a tank of fuel left, enough for up to 60 minutes"
    car.say(OUT, WALKING, MADE_PREMIUM, IN, status(tonnes=0.19))
    assert car.now().tank() == "About 42% of a tank of fuel left, enough for up to 60 minutes"


# -- the shields ---------------------------------------------------------------------------------


def test_out_of_fuel_when_the_shields_drop_on_a_tank_that_is_nearly_gone_with_four_minutes_and_the_samples(car):
    car.say(status(tonnes=0.3), status(tonnes=0.0004), DOWN)
    found = car.now()
    assert found.kind == srv.OUT and found.red and found.worth == "312 M"
    assert found.title() == "SRV OUT OF FUEL: 4:00 until it blows up"
    assert found.do() == ("Make fuel now: right panel > Inventory > Synthesis > SRV Refuel",
                          "Or get out and walk to your ship. The timer stops while you are on foot.")
    car.wait(28)
    assert car.now().title() == "SRV OUT OF FUEL: 3:32 until it blows up"
    assert car.now().line() == ("SRV OUT OF FUEL: 3:32 until it blows up. Make fuel now: right panel > Inventory > Synthesis > SRV Refuel. "
                                "Or get out and walk to your ship. The timer stops while you are on foot. "
                                "Samples on board: 312 M")
    # Never more than was seen to be enough; and near the end, the one thing that stops it.
    car.wait(181)
    assert car.now().title() == "SRV OUT OF FUEL: 0:31 until it blows up"
    car.wait(1)
    assert car.now().title() == "GET OUT NOW: 0:30 until the SRV blows up"
    assert car.now().do() == ("The timer stops while you are on foot. Walk to your ship.",)
    assert car.now().line() == "GET OUT NOW: 0:30 until the SRV blows up. The timer stops while you are on foot. Walk to your ship. Samples on board: 312 M"
    car.wait(30)
    assert car.now().title() == "GET OUT NOW: 0:00 until the SRV blows up" and car.now().left == 0


MAKE_FUEL = "Make fuel now: right panel > Inventory > Synthesis > SRV Refuel"
TAKES = "SRV Refuel: 1 sulphur and 1 phosphorus"
OR_WALK = "Or get out and walk to your ship. The timer stops while you are on foot."
NO_PHOSPHORUS = "You have no phosphorus: SRV Refuel needs 1 sulphur and 1 phosphorus"


def test_what_srv_refuel_takes_is_one_list_and_the_approved_line_is_made_of_it():
    assert srv.NEEDS == (("sulphur", 1), ("phosphorus", 1))
    assert srv.RECIPE == TAKES and srv.LACK % "no phosphorus" == NO_PHOSPHORUS


def test_it_says_whether_they_have_what_srv_refuel_takes_by_edmcs_own_count(car):
    """EDMC hands its count of the raw materials over with every line of the journal."""
    car.say(status(tonnes=0.05))
    assert car.now().do() == (MAKE_FUEL, TAKES), "EDMC has not said: nothing more than before"
    told = len(car.told)
    car.srv.entry(line("Music"), {"sulphur": 291, "phosphorus": 282, "iron": 4})
    assert car.now().do() == (MAKE_FUEL, TAKES, "You have sulphur 291, phosphorus 282") and len(car.told) == told + 1
    # The same count again, with a line that is not read: nothing is done.
    car.srv.entry(line("Music"), {"sulphur": 291, "phosphorus": 282, "iron": 5})
    assert len(car.told) == told + 1
    # A line without the count leaves what was known.
    car.say(line("Music"))
    assert car.now().have == (291, 282)
    # None of one: "Make fuel now" is not said to somebody who cannot.
    car.srv.entry(line("Music"), {"sulphur": 291, "iron": 4})
    assert car.now().do() == (NO_PHOSPHORUS,) and NO_PHOSPHORUS in car.now().line()
    car.srv.entry(line("Music"), {"sulphur": 0, "phosphorus": 3})
    assert car.now().do() == ("You have no sulphur: SRV Refuel needs 1 sulphur and 1 phosphorus",)
    car.srv.entry(line("Music"), {"iron": 4, "sulphur": "many", "phosphorus": True})
    assert car.now().do() == ("You have no sulphur and no phosphorus: SRV Refuel needs 1 sulphur and 1 phosphorus",)
    # A count with nothing in it at all: EDMC has not read the game's list yet.
    car.srv.entry(line("Music"), {})
    assert car.now().have is None and car.now().do() == (MAKE_FUEL, TAKES)
    # The shields drop: with a timer, in the seat and on foot.
    car.srv.entry(DOWN, {"sulphur": 2, "phosphorus": 1})
    assert car.now().kind == srv.OUT and car.now().do() == (MAKE_FUEL, "You have sulphur 2, phosphorus 1", OR_WALK)
    car.say(OUT, WALKING)
    assert car.now().do() == ("Do not get back in unless you make fuel at once", "Walk to your ship: your samples are safe on foot")
    car.srv.entry(line("Music"), {"sulphur": 2})
    assert car.now().do() == ("Do not get back in unless you make fuel at once", NO_PHOSPHORUS, "Walk to your ship: your samples are safe on foot")
    car.say(IN, status(NO_SHIELDS, 0.05))
    assert car.now().do() == (NO_PHOSPHORUS, "Get out and walk to your ship. The timer stops while you are on foot.")
    # Near the end it says one thing only, as before.
    car.wait(215)
    assert car.now().do() == ("The timer stops while you are on foot. Walk to your ship.",)
    # No reading of the tank.
    car.say(DOCK, LAUNCH, DOWN)
    assert car.now().do() == ("If the tank is empty the SRV blows up in 4:00", NO_PHOSPHORUS, "Get out and walk to your ship. The timer stops while you are on foot.")
    car.srv.entry(line("Music"), {"sulphur": 2, "phosphorus": 1})
    assert car.now().do() == ("If the tank is empty the SRV blows up in 4:00", MAKE_FUEL, "You have sulphur 2, phosphorus 1", OR_WALK)
    # Amber: two quiet rows while they have it, and a third only when they do not, early enough to fetch it.
    car.say(DOCK, status(SHIP), LAUNCH, status(tonnes=0.2))
    assert car.now().kind == srv.LOW and len(car.now().lines()) == 2
    car.srv.entry(line("Music"), {"phosphorus": 1})
    assert [text for text, _ in car.now().lines()] == ["SRV fuel low: make fuel (right panel > Inventory > Synthesis)",
                                                       "You have no sulphur: SRV Refuel needs 1 sulphur and 1 phosphorus",
                                                       "About 44% of a tank of fuel left, enough for up to 63 minutes"]
    # A knock says nothing of it.
    car.say(status(tonnes=0.3), DOWN)
    assert car.now().kind == srv.KNOCK and car.now().do() == ()
    # And with the box unticked the count is not kept.
    car.srv.choose(False, "", "")
    car.srv.entry(line("Music"), {"sulphur": 9, "phosphorus": 9})
    assert car.srv.have == (0, 1)


def test_a_count_that_stood_at_its_end_for_a_minute_is_no_longer_shown(car):
    """The game crashed with the count running: no line says that the SRV is gone, and Status.json
    stays as it was. "GET OUT NOW: 0:00" stood there for hours."""
    car.say(status(tonnes=0.03), DOWN)
    car.wait(240 + 59)
    assert car.now().title() == "GET OUT NOW: 0:00 until the SRV blows up"
    car.wait(2)
    found = car.now()
    assert not found.counts and found.title() == "SRV FUEL NEARLY GONE: up to 9 minutes left", "what the tank last read, and no count"
    # With no reading of the tank there is nothing left to say.
    car.say(DOCK, LAUNCH, DOWN)
    assert car.now().kind == srv.CHECK
    car.wait(240 + 61)
    assert car.now() is None
    # On foot the count waits, as it always did: that is no end.
    car.say(DOCK, status(SHIP), LAUNCH, status(tonnes=0.03), DOWN, OUT, WALKING)
    car.wait(7200)
    assert car.now().title() == "SRV out of fuel. Timer stopped: 4:00 left"


def test_with_the_game_gone_nothing_is_said_and_it_is_there_again_with_the_game(car, monkeypatch):
    runs = [True]
    monkeypatch.setattr(plugin.wiring, "_srv", car.srv)
    monkeypatch.setattr(plugin.wiring, "_game_runs", lambda: runs[0])
    car.say(status(tonnes=0.03), DOWN)
    assert plugin.wiring._srv_warning().kind == srv.OUT
    runs[0] = False
    assert plugin.wiring._srv_warning() is None
    runs[0] = True
    assert plugin.wiring._srv_warning().kind == srv.OUT
    # Where nothing says whether the game runs, it is said.
    monkeypatch.setattr(plugin.wiring, "_game_runs", None)
    assert plugin.wiring._srv_warning().kind == srv.OUT


def test_no_line_leaves_it_to_the_reader_what_is_meant():
    """Each line by itself: no "it" without the SRV named in the same line, and no "if" where the tank was read."""
    for found in (srv.Alert(srv.LOW, share=0.48, minutes=76.0), srv.Alert(srv.KNOCK, share=0.62), srv.Alert(srv.KNOCK, share=0.3, fine=False),
                  srv.Alert(srv.NEARLY, share=0.08, minutes=9.0, worth="312 M", stored=True),
                  srv.Alert(srv.OUT, 212.0, False, 0.0, None, "312 M", True), srv.Alert(srv.OUT, 212.0, True, 0.1, None, "312 M"),
                  srv.Alert(srv.OUT, 20.0, False, 0.0), srv.Alert(srv.CHECK, 212.0), srv.Alert(srv.CHECK, 212.0, True),
                  srv.Alert(srv.LOW, share=0.48, minutes=76.0, guessed=True), srv.Alert(srv.NEARLY, share=0.08, minutes=9.0, guessed=True),
                  srv.Alert(srv.LOW, share=0.48, have=(0, 3)), srv.Alert(srv.NEARLY, share=0.08, have=(4, 3)), srv.Alert(srv.NEARLY, share=0.08, have=(0, 0)),
                  srv.Alert(srv.OUT, 212.0, False, 0.0, have=(4, 0)), srv.Alert(srv.OUT, 212.0, True, 0.0, have=(4, 0)),
                  srv.Alert(srv.CHECK, 212.0, have=(0, 1)), srv.Alert(srv.CHECK, 212.0, True, have=(0, 1)), srv.Alert(srv.OUT, 212.0, False, 0.0, have=(4, 9))):
        for text, _ in found.lines():
            words = text.lower().replace(".", " ").replace(":", " ").split()
            assert "sitting" not in words and ("it" not in words and "its" not in words or "srv" in words), text
            assert found.kind == srv.CHECK or "if" not in words, text


def test_what_the_tank_reads_is_not_said_under_a_count_and_is_under_amber_and_nearly_gone(car):
    """Under "SRV OUT OF FUEL", "About 8% of a tank of fuel left" read as the opposite (the owner, 31 December)."""
    car.say(status(tonnes=0.3), status(tonnes=0.036))
    assert ("About 8% of a tank of fuel left", srv.ALARM) in car.now().lines() and car.now().kind == srv.NEARLY
    car.say(DOWN)
    in_the_seat = car.now()
    car.say(OUT, WALKING)
    on_foot = car.now()
    car.say(IN, status(NO_SHIELDS, 0.036))
    car.wait(215)
    get_out = car.now()
    assert in_the_seat.title().startswith("SRV OUT OF FUEL") and on_foot.title().startswith("SRV out of fuel. Timer stopped")
    assert get_out.title().startswith("GET OUT NOW")
    for found in (in_the_seat, on_foot, get_out, srv.Alert(srv.OUT, 212.0, False, 0.0), srv.Alert(srv.CHECK, 212.0, False, 0.3)):
        said = " ".join(text for text, _ in found.lines()) + found.line() + " ".join(item.text for item in found.panel().items if isinstance(item, panels.Words))
        assert "of a tank" not in said and "reads empty" not in said and found.tank() == "", found
    # That it was put away nearly empty is still said there: it is how it came to be so, and no reading.
    stored = srv.Alert(srv.OUT, 212.0, False, 0.02, stored=True)
    assert stored.after() == ("This SRV was put away nearly empty",)
    # Amber, and red with no count, keep it; and an SRV that leaves the ship with a tank that reads
    # empty, which nothing counts yet.
    car.say(DOCK, LAUNCH, status(tonnes=0.0))
    assert car.now().kind == srv.NEARLY and car.now().after() == ("This SRV was put away nearly empty", "The SRV's fuel tank reads empty")
    assert srv.Alert(srv.LOW, share=0.3).after() == ("About 30% of a tank of fuel left",)
    assert srv.Alert(srv.NEARLY, share=0.08, stored=True).after() == ("This SRV was put away nearly empty", "About 8% of a tank of fuel left")


def test_the_ships_shields_are_not_the_srvs(car):
    car.say(DOCK, status(SHIP), DOWN)
    assert car.now() is None
    # On foot beside the SRV: the line is not about a seat they are not in.
    car.say(LAUNCH, OUT, WALKING, DOWN)
    assert car.now() is None


def test_shields_down_on_a_tank_that_is_fine_is_one_amber_line_without_a_count(car):
    car.say(status(tonnes=0.28), DOWN)
    found = car.now()
    assert found.kind == srv.KNOCK and not found.red and found.worth == ""
    assert found.lines() == [("SRV shields down. Fuel is fine (62% of a tank)", srv.AMBER)]
    assert found.line() == "SRV shields down. Fuel is fine (62% of a tank)"
    car.wait(900)
    assert car.now().lines() == [("SRV shields down. Fuel is fine (62% of a tank)", srv.AMBER)]
    # On foot beside the SRV it stays; in the ship, with the SRV left outside, it is no matter.
    car.say(OUT, WALKING)
    assert car.now().kind == srv.KNOCK
    car.say(line("Embark", SRV=False, Taxi=False, Multicrew=False, ID=34), status(SHIP))
    assert car.now() is None
    car.say(line("Disembark", SRV=False, Taxi=False, Multicrew=False, ID=34), WALKING, IN, status(NO_SHIELDS, 0.28))
    assert car.now().kind == srv.KNOCK
    car.say(UP)
    assert car.now() is None
    # Low, and above "nearly gone": still a knock, and it says so.
    car.say(status(tonnes=0.135), DOWN)
    assert car.now().lines() == [("SRV shields down. Fuel is low but not out (30% of a tank)", srv.AMBER)]
    # Nearly gone: it is out of fuel.
    car.say(UP, status(tonnes=0.05), DOWN)
    assert car.now().kind == srv.OUT


def test_shields_down_and_no_reading_of_the_tank_says_to_check_with_the_count(car):
    car.say(DOWN)
    car.wait(28)
    found = car.now()
    assert found.kind == srv.CHECK and found.red and found.title() == "SRV shields down: check its fuel"
    assert found.do() == ("If the tank is empty the SRV blows up in 3:32",
                          "Make fuel now: right panel > Inventory > Synthesis > SRV Refuel",
                          "Or get out and walk to your ship. The timer stops while you are on foot.")
    car.say(OUT, WALKING)
    found = car.now()
    assert found.title() == "SRV shields down. Timer stopped: 3:32 left"
    assert found.do() == ("If the tank is empty, do not get back in unless you make fuel at once",
                          "Walk to your ship: your samples are safe on foot")
    # A reading comes, and says which it is.
    car.say(IN, status(NO_SHIELDS, 0.3))
    assert car.now().kind == srv.KNOCK
    car.say(status(NO_SHIELDS, 0.02))
    assert car.now().kind == srv.OUT and car.now().title() == "SRV OUT OF FUEL: 3:32 until it blows up"


def test_the_count_stops_on_foot_and_goes_on_in_the_seat(car):
    car.say(status(tonnes=0.3), status(tonnes=0.01), DOWN)
    car.wait(60)
    car.say(OUT, WALKING)
    car.wait(500)
    found = car.now()
    assert found.red and found.waits and found.title() == "SRV out of fuel. Timer stopped: 3:00 left"
    assert found.do() == ("Do not get back in unless you make fuel at once", "Walk to your ship: your samples are safe on foot")
    assert found.line() == ("SRV out of fuel. Timer stopped: 3:00 left. Do not get back in unless you make fuel at once. "
                            "Walk to your ship: your samples are safe on foot. Samples on board: 312 M")
    # Back in: the time left is the first thing they see, in the largest letters.
    car.say(IN, status(NO_SHIELDS, 0.01))
    assert car.now().title() == "SRV OUT OF FUEL: 3:00 until it blows up" and car.now().panel().items[0].size == panels.HUGE
    car.wait(30)
    assert not car.now().waits and car.now().title() == "SRV OUT OF FUEL: 2:30 until it blows up"
    # The game shut and started again: it stopped meanwhile.
    car.say(line("Shutdown"), status(0))
    car.wait(3600)
    car.say(status(NO_SHIELDS, 0.01))
    assert car.now().title() == "SRV OUT OF FUEL: 2:30 until it blows up"
    # With little left and on foot, nothing tells them to get out of a seat they are not in.
    car.wait(125)
    car.say(OUT, WALKING)
    assert car.now().title() == "SRV out of fuel. Timer stopped: 0:25 left"


@pytest.mark.parametrize("ends", [(UP,), (DOCK,), (GONE,), (line("Died"),), (MADE,), (status(NO_SHIELDS, 0.0), status(NO_SHIELDS, 0.45)),
                                  (status(NO_SHIELDS), status(DRIVING))],
                         ids=["shields up", "docked", "destroyed", "died", "fuel made", "the tank fills", "the flag says shields up"])
def test_it_ends_with_the_shields_up_a_full_tank_the_srv_docked_or_gone_and_a_death(car, ends):
    car.say(status(tonnes=0.0), DOWN)
    assert car.now().red
    car.say(*ends)
    # Nothing of the shields is left; the tank may still read nearly gone until its next reading.
    assert car.now() is None or car.now().kind == srv.NEARLY


def test_a_reading_that_wobbles_is_no_tank_that_fills(car):
    car.say(status(tonnes=0.0), DOWN, status(NO_SHIELDS, 0.004))
    assert car.now().kind == srv.OUT


def test_status_alone_says_it_where_the_journal_does_not(car):
    """The flag falls while they sit there; and a tank that reads empty after it read more."""
    car.say(status(DRIVING, 0.3), status(DRIVING, 0.036), status(NO_SHIELDS, 0.036))
    assert car.now().kind == srv.OUT and car.now().share == 0.036 / 0.45
    car.say(status(DRIVING, 0.036))
    assert car.now().kind == srv.NEARLY
    # No line of the shields at all: the tank reads empty, and that is out of fuel at once.
    car.say(status(DRIVING, 0.0))
    found = car.now()
    assert found.kind == srv.OUT and found.title() == "SRV OUT OF FUEL: 4:00 until it blows up"


def test_a_flag_that_was_never_up_in_this_seat_begins_nothing(car):
    """Whether the game keeps "Shields Up" for an SRV at all was not seen: a flag that is always off is no alarm."""
    car.say(status(NO_SHIELDS, 0.4), status(NO_SHIELDS, 0.39), OUT, WALKING, IN, status(NO_SHIELDS, 0.39))
    assert car.now() is None
    # And one that is always on ends none that the journal began.
    car.say(status(DRIVING, 0.39), DOWN, status(DRIVING, 0.38))
    assert car.now().kind == srv.KNOCK


def test_an_srv_put_away_nearly_empty_says_so_at_once_and_a_fresh_ones_shields_are_no_news(car):
    """A docked SRV keeps the fuel it had: the first reading after the launch is low already."""
    car.say(status(NO_SHIELDS, 0.027))
    found = car.now()
    assert found.kind == srv.NEARLY and found.stored
    assert found.line() == ("SRV FUEL NEARLY GONE: up to 9 minutes left. Make fuel now: right panel > Inventory > Synthesis > SRV Refuel. "
                            "SRV Refuel: 1 sulphur and 1 phosphorus. This SRV was put away nearly empty. About 6% of a tank of fuel left. Samples on board: 312 M")
    assert ("This SRV was put away nearly empty", srv.ALARM) in found.lines()
    car.say(status(NO_SHIELDS, 0.0))
    assert car.now().red and car.now().stored and "put away nearly empty" in car.now().line()
    car.say(MADE, status(NO_SHIELDS, 0.45))
    assert car.now() is None
    # One that ran low while they drove was not put away so; nor the next, which leaves the ship full.
    car.say(status(NO_SHIELDS, 0.04))
    assert not car.now().stored
    car.say(DOCK, LAUNCH, status(NO_SHIELDS, 0.45), status(NO_SHIELDS, 0.04))
    assert not car.now().stored
    # Put away half full is not "nearly empty".
    car.say(DOCK, LAUNCH, status(NO_SHIELDS, 0.2))
    assert car.now().kind == srv.LOW
    car.say(status(NO_SHIELDS, 0.04))
    assert car.now().kind == srv.NEARLY and not car.now().stored
    # A fresh SRV's shields come up minutes after the launch, with no line before that they were down.
    car.say(DOCK, LAUNCH, status(NO_SHIELDS, 0.45), UP, status(DRIVING, 0.45))
    assert car.now() is None


def test_with_the_box_unticked_nothing_is_read_kept_or_said(car):
    """Three doors, each shut by itself: Status.json, the journal, and what is said."""
    car.srv.choose(False, "", "")
    told = len(car.told)
    car.say(status(tonnes=0.01))
    assert car.srv.seen is None and car.srv.fuel is None, "Status.json is not read"
    car.say(DOCK)
    assert car.srv.out, "nor the journal"
    assert car.now() is None and len(car.told) == told
    car.srv.choose(True, "", "")
    car.say(status(tonnes=0.01))
    assert car.now().kind == srv.NEARLY


def test_the_next_reading_after_fuel_is_made_is_a_full_tank(car):
    car.say(status(tonnes=0.02), MADE, status(tonnes=0.45))
    assert car.now() is None and car.srv.fullest == {SCORPION: 0.45}


def test_a_status_that_says_nothing_new_is_dropped_before_anything_is_done(car, monkeypatch):
    car.say(status(tonnes=0.3))
    monkeypatch.setattr(car.srv, "lock", None)
    monkeypatch.setattr(car.srv, "config", None)
    for _ in range(3):
        # Another time, heading and place, as it is while they drive.
        car.srv.status({**status(tonnes=0.3), "timestamp": "2026-12-01T12:00:09Z", "Heading": 12, "Latitude": 1.5})
    car.srv.status("not a status")
    car.srv.status({"event": "Status"})


def test_the_window_is_told_only_when_there_is_something_else_to_say(car):
    car.say(status(tonnes=0.3), status(tonnes=0.29))
    assert car.told == []
    car.say(status(tonnes=0.1))
    assert len(car.told) == 1
    car.say(DOWN)
    car.wait(5)
    car.say(status(NO_SHIELDS, 0.1))
    assert len(car.told) == 2
    car.say(status(NO_SHIELDS, 0.04))
    assert len(car.told) == 3 and car.now().kind == srv.OUT
    # The seconds are the window's own to count, and so little less in the tank is no news; that it
    # is time to get out is.
    car.wait(100)
    car.say(status(NO_SHIELDS, 0.0399))
    assert len(car.told) == 3
    car.wait(111)
    car.say(status(NO_SHIELDS, 0.0398))
    assert len(car.told) == 4 and car.now().hurry()


# -- drawn --------------------------------------------------------------------------------------


def test_nothing_runs_out_of_the_panel_and_its_edges_have_the_colour():
    for found in (srv.Alert(srv.LOW, share=0.22, minutes=12.0, stored=True), srv.Alert(srv.KNOCK, share=0.62),
                  srv.Alert(srv.LOW, share=0.49, minutes=180.0, guessed=True), srv.Alert(srv.NEARLY, share=0.11, minutes=16.0, worth="312 M", stored=True, guessed=True),
                  srv.Alert(srv.OUT, 232.0, False, 0.0, None, "1,312 M", True), srv.Alert(srv.OUT, 20.0, False, 0.0, None, "312 M"),
                  srv.Alert(srv.OUT, 100.0, True, 0.1, None, "312 M"), srv.Alert(srv.CHECK, 232.0), srv.Alert(srv.CHECK, 0.0, True)):
        panel = found.panel()
        drawn = panel.drawn("edfinder-above-", 640, 100, 0)
        ground, bar = list(drawn.values())[:2]
        colour = srv.ALARM if found.red else srv.AMBER
        assert ground.colour == colour and bar.fill == colour and ground.fill == panels.ground(panels.STRIP_SOLID)
        assert ground.high == panel.high() and panels.NOTE_WIDTH <= ground.wide <= srv.ABOVE_WIDEST
        # The overlay cuts a box at the edge of its canvas, and the panel begins in the middle of it.
        assert over.NOTE_LEFT + ground.wide <= over.WIDE
        for item in drawn.values():
            across = panels.wide(item.text, item.size) if isinstance(item, panels.Words) else item.wide
            assert item.x - 640 + across <= ground.wide, item
        said = [item.text for item in drawn.values() if isinstance(item, panels.Words)]
        # Whole: nothing is cut, and all of every line is there.
        assert not any("…" in text for text in said) and said[0] == found.title()
        assert all(text in " ".join(said) for text, _ in found.lines() if not text.startswith("Samples"))


def test_over_the_game_it_is_at_the_top_with_its_own_group_and_a_note_goes_below(flying):  # noqa: F811
    found = [None]
    flying.here.above = lambda: found[0]
    flying.look()
    assert words(flying.screen, over.ABOVE_PREFIX) == []
    found[0] = srv.Alert(srv.OUT, 212.0, False, 0.0, None, "312 M")
    flying.here.note(panels.Note("A note", "of something else"))
    flying.look()
    assert words(flying.screen, over.ABOVE_PREFIX) == [
        "SRV OUT OF FUEL: 3:32 until it blows up", "Make fuel now: right panel > Inventory > Synthesis > SRV Refuel",
        "Or get out and walk to your ship. The timer stops while you are on foot.",
        "Samples on board", "312 M"]
    top = flying.screen.boxes["edfinder-above-b00"]
    assert (top[2], top[3]) == (over.NOTE_LEFT, over.NOTE_TOP)
    assert flying.screen.boxes["edfinder-note-b00"][3] == over.NOTE_TOP + found[0].panel().high() + over.ABOVE_GAP
    group = {told["id_prefix_group"]: told for told in flying.screen.groups}
    assert group["Warning"]["id_prefixes"] == [over.ABOVE_PREFIX] and group["Warning"]["id_prefix_group_anchor"] == "top"
    assert broken(flying.screen) == []
    # The planets' panel is still there beside it; and when it is over, only the warning goes.
    assert words(flying.screen)
    found[0] = None
    flying.look(10)
    assert words(flying.screen, over.ABOVE_PREFIX) == [] and words(flying.screen)
    # A warning that cannot be worked out takes nothing else with it.
    flying.here.above = lambda: 1 / 0
    flying.look()
    assert words(flying.screen) and "the warning at the top" in flying.here.state()


def test_with_draw_what_to_do_here_unticked_the_warning_alone_is_drawn_over_the_game(flying):  # noqa: F811
    """The warning has its own box. Nothing else of "what to do here" comes with it."""
    found = [srv.Alert(srv.OUT, 212.0, False, 0.0, None, "312 M")]
    flying.here.above = lambda: found[0]
    flying.here.choices[over.HERE_SETTINGS[0]] = over.NO
    assert not flying.here.on() and not flying.here.runs(), "nobody said that the warning is wanted"
    flying.here.warns = lambda: True
    assert not flying.here.on() and flying.here.runs()
    flying.here.note(panels.Note("A note", "of something else"))
    flying.look()
    assert words(flying.screen, over.ABOVE_PREFIX)[0] == "SRV OUT OF FUEL: 3:32 until it blows up"
    assert words(flying.screen) == [] and words(flying.screen, over.NOTE_PREFIX) == [], "no planets and no note"
    assert broken(flying.screen) == []
    # It goes when it is over, and the thread ends when the box for the warning is unticked.
    found[0] = None
    flying.look(10)
    assert words(flying.screen, over.ABOVE_PREFIX) == []
    flying.here.warns = lambda: False
    assert not flying.here.runs()


def test_the_older_overlay_gets_the_warning_alone_with_draw_what_to_do_here_unticked(monkeypatch):
    screen = Overlay(monkeypatch, modern=False)
    tracker = types.SimpleNamespace(choices=types.SimpleNamespace(kept=lambda name: over.NO, keep=lambda *_: None),
                                    view=lambda: plugin.tracker.View(), seen=lambda: 0, wanted=lambda: None)
    here = over.HereOverGame(over.OverGame(tracker, lambda: True, lambda: True, Clock(100.0)), lambda: (["Scan the system"], True))
    here.begun, here.thread = True, types.SimpleNamespace(is_alive=lambda: True)
    here.above, here.warns = (lambda: srv.Alert(srv.LOW, share=0.2)), (lambda: True)
    assert here.runs() and not here.on()
    here.one_round()
    assert not here.failures
    assert [text for text, *_ in screen.shown.values()] == ["SRV fuel low: make fuel (right panel > Inventory > Synthesis)", "About 20% of a tank of fuel left"]


def test_the_older_overlay_gets_plain_lines_in_the_colour(monkeypatch):
    screen = Overlay(monkeypatch, modern=False)
    clock = Clock(100.0)
    tracker = types.SimpleNamespace(choices=types.SimpleNamespace(kept=lambda name: over.YES if name == over.HERE_SETTINGS[0] else "", keep=lambda *_: None),
                                    view=lambda: plugin.tracker.View(), seen=lambda: 0, wanted=lambda: None)
    here = over.HereOverGame(over.OverGame(tracker, lambda: True, lambda: True, clock), lambda: ([], False))
    here.begun, here.thread = True, types.SimpleNamespace(is_alive=lambda: True)
    here.above = lambda: srv.Alert(srv.LOW, share=0.2)
    here.one_round()
    assert not here.failures
    assert [(text, colour) for text, colour, *_ in screen.shown.values()] == [
        ("SRV fuel low: make fuel (right panel > Inventory > Synthesis)", srv.AMBER), ("About 20% of a tank of fuel left", srv.AMBER)]


# -- EDMC's hooks -------------------------------------------------------------------------------


def test_edmc_hands_over_status_and_journal_and_the_window_says_one_line(monkeypatch, caplog):
    config = FakeConfig()
    shown = {}
    label = types.SimpleNamespace(grid=lambda: shown.update(there=True), grid_remove=lambda: shown.update(there=False),
                                  __setitem__=None)

    class Label(dict):
        grid = staticmethod(label.grid)
        grid_remove = staticmethod(label.grid_remove)
    line_ = Label()
    after = []
    monkeypatch.setattr(plugin, "_ui", {"srv": line_, "frame": types.SimpleNamespace(after=lambda ms, work: after.append(work))})
    unsold = plugin.Unsold()
    for name, value in (("_srv", srv.Srv(lambda: config, Clock(0.0), plugin._show_srv)), ("_unsold", unsold),
                        ("_life", types.SimpleNamespace(shown_fid=lambda: MY_FID, follow=lambda fid: None, status=lambda entry: None)),
                        ("_explore_choice", lambda: types.SimpleNamespace(on=lambda: True, deaths=lambda: True)),
                        ("_watcher", plugin.Watcher()), ("_tracker", None), ("_route", None), ("_target", None)):
        monkeypatch.setattr(plugin.wiring, name, value)
    unsold.told(MY_FID, {"worth_cr": 312_000_000, "as_of": "2026-12-01T11:00:00Z"})
    plugin.journal_entry("Test Commander One", False, "Sol", None, LAUNCH, {})
    plugin.dashboard_entry("Test Commander One", False, status(tonnes=0.4))
    plugin.dashboard_entry("Test Commander One", False, status(tonnes=0.2))
    assert shown == {"there": True} and line_["text"].startswith("SRV fuel low: make fuel (right panel > Inventory > Synthesis)")
    # EDMC's count of the raw materials comes with each line of the journal, and is handed on.
    plugin.journal_entry("Test Commander One", False, "Sol", None, line("Music"), {"Raw": {"sulphur": 0, "phosphorus": 12}})
    assert "You have no sulphur: SRV Refuel needs 1 sulphur and 1 phosphorus" in line_["text"]
    plugin.journal_entry("Test Commander One", False, "Sol", None, line("Music"), {"Raw": {"sulphur": 5, "phosphorus": 12}})
    assert "You have" not in line_["text"], "amber says it only when something is missing"
    plugin.journal_entry("Test Commander One", False, "Sol", None, line("Music"), {})
    plugin.journal_entry("Test Commander One", False, "Sol", None, line("Music"), None)
    assert "could not read" not in caplog.text, "a state that is no list of anything is nothing to stumble on"
    assert after == [], "no timer for a line that counts nothing"
    plugin.dashboard_entry("Test Commander One", False, status(NO_SHIELDS, 0.036))
    assert line_["text"] == ("SRV OUT OF FUEL: 4:00 until it blows up. Make fuel now: right panel > Inventory > Synthesis > SRV Refuel. "
                             "You have sulphur 5, phosphorus 12. Or get out and walk to your ship. The timer stops while you are on foot. "
                             "Samples on board: 312 M")
    assert len(after) == 1, "the minutes are said again while the count runs, by one timer"
    plugin.journal_entry("Test Commander One", False, "Sol", None, DOCK, {})
    assert shown == {"there": False}
    # The game's beta is another galaxy: nothing of it counts.
    plugin.dashboard_entry("Test Commander One", True, status(tonnes=0.01))
    plugin.journal_entry("Test Commander One", True, "Sol", None, LAUNCH, {})
    assert shown == {"there": False}
    plugin.journal_entry("Test Commander One", False, "Sol", None, LAUNCH, {})
    plugin.dashboard_entry("Test Commander One", False, status(tonnes=0.1))
    plugin.journal_entry("Test Commander One", True, "Sol", None, DOCK, {})
    assert shown == {"there": True}
    # Whatever Status.json holds, EDMC never sees it fail.
    plugin.dashboard_entry("Test Commander One", False, {"Flags": srv.IN_SRV, "Fuel": {"FuelMain": "x", "FuelReservoir": None}})


@pytest.mark.parametrize(("worth", "said"), [(312_000_000, "312 M"), (99_999_999, "100 M"), (60_000_000, "60 M"), (1_362_000, "1.4 M"), (50_000, "0.1 M"),
                                             (49_999, "under 0.1 M"), (1, "under 0.1 M"), (0, "")])
def test_the_red_warning_says_any_amount_on_board_and_every_other_place_from_a_hundred_million_on(flying, monkeypatch, worth, said):  # noqa: F811
    config = FakeConfig()
    monkeypatch.setattr(plugin.wiring, "_srv", srv.Srv(lambda: config, Clock(0.0)))
    flying.unsold.told(MY_FID, {"worth_cr": worth, "as_of": "2026-12-01T11:00:00Z"})
    plugin.wiring._srv.entry(LAUNCH)
    plugin.wiring._srv.status(status(tonnes=0.2))
    assert plugin.wiring._srv_warning().worth == "", "amber says nothing of them"
    plugin.wiring._srv.status(status(tonnes=0.04))
    found = plugin.wiring._srv_warning()
    assert found.red and found.worth == said and found.line().endswith("Samples on board: %s" % said if said else "of fuel left")
    usual = "312 M" if worth == 312_000_000 else ""
    assert (plugin.wiring._on_board()[0], plugin.wiring._over_panel().unsold, flying.unsold.words(MY_FID)) == (usual,) * 3
    # Where deaths are not sent the sum may count what was lost with one: nothing is said, as everywhere.
    monkeypatch.setattr(plugin.wiring, "_explore_choice", lambda: types.SimpleNamespace(on=lambda: True, deaths=lambda: False))
    assert plugin.wiring._srv_warning().worth == ""


def test_ok_in_settings_with_the_srvs_box_ticked_starts_the_drawing_over_the_game(monkeypatch):
    """With "Draw what to do here" unticked nothing ran that could draw the warning."""
    config, begun = FakeConfig(**{srv.ON_SETTING: srv.NO}), []
    var = lambda value: types.SimpleNamespace(get=lambda: value)  # noqa: E731
    monkeypatch.setattr(plugin, "_config", lambda: config)
    monkeypatch.setattr(plugin, "_ui", {"srv_var": var(1), "srv_low_var": var(""), "srv_red_var": var("")})
    car = srv.Srv(lambda: config, Clock(0.0))
    for name, value in (("_srv", car), ("_this_pc", None), ("_over", types.SimpleNamespace(begun=True, begin=lambda: begun.append(car.on())))):
        monkeypatch.setattr(plugin.wiring, name, value)
    assert not car.on()
    plugin.prefs_changed("Test Commander One", False)
    assert begun == [True], "after the choice was kept"
    # Before EDMC has loaded every plugin nothing is begun: that comes by itself then.
    plugin.wiring._over.begun = False
    plugin.prefs_changed("Test Commander One", False)
    assert begun == [True]


def _contrast(one, other):
    """As WCAG works it out, of two colours "#rrggbb"."""
    def light(colour):
        parts = [int(colour[place:place + 2], 16) / 255 for place in (1, 3, 5)]
        return sum(weight * (part / 12.92 if part <= 0.03928 else ((part + 0.055) / 1.055) ** 2.4) for weight, part in zip((0.2126, 0.7152, 0.0722), parts, strict=True))
    high, low = sorted((light(one), light(other)), reverse=True)
    return (high + 0.05) / (low + 0.05)


def test_in_edmcs_window_the_line_is_red_or_amber_and_can_be_read_on_a_dark_and_a_light_window(monkeypatch):
    """Plain black, "SRV OUT OF FUEL" looked like every other line."""
    window = next(file for file in plugin.files if file.__name__ == "edfinder_window")
    dark = types.SimpleNamespace(cget=lambda name: {"background": "grey4", "foreground": "#ff8000"}[name],
                                 winfo_rgb=lambda colour: {"grey4": (2570, 2570, 2570), "#ff8000": (65535, 32896, 0)}[colour])
    light = types.SimpleNamespace(cget=lambda name: {"background": "SystemButtonFace", "foreground": "SystemButtonText"}[name],
                                  winfo_rgb=lambda colour: {"SystemButtonFace": (61680, 61680, 61680), "SystemButtonText": (0, 0, 0)}[colour])
    config, label = FakeConfig(), {}
    label_ = type("Label", (dict,), {"grid": lambda self: None, "grid_remove": lambda self: None})(label)
    car = srv.Srv(lambda: config, Clock(0.0))
    monkeypatch.setattr(plugin, "_ui", {"srv": label_, "status": dark, "frame": types.SimpleNamespace(after=lambda ms, work: None)})
    monkeypatch.setattr(plugin.wiring, "_srv", car)
    monkeypatch.setattr(plugin.wiring, "_game_runs", None)
    car.entry(LAUNCH)
    car.status(status(tonnes=0.2))
    plugin._show_srv()
    assert label_["foreground"] == srv.AMBER and label_["text"].startswith("SRV fuel low")
    car.status(status(tonnes=0.03))
    plugin._show_srv()
    assert label_["foreground"] == srv.ALARM and label_["text"].startswith("SRV FUEL NEARLY GONE")
    plugin._ui["status"] = light
    plugin._show_srv()
    assert label_["foreground"] == window.SRV_ON_LIGHT[True] != srv.ALARM
    car.status(status(tonnes=0.2))
    plugin._show_srv()
    assert label_["foreground"] == window.SRV_ON_LIGHT[False] != srv.AMBER
    # A window that does not say its colours: those for a light one, which are read on both.
    plugin._ui["status"] = None
    plugin._show_srv()
    assert label_["foreground"] == window.SRV_ON_LIGHT[False]
    # Read on EDMC's dark window and on a light one: 4.5 to 1 at the least, as for small letters.
    for colour in window.SRV_ON_DARK.values():
        assert _contrast(colour, "#0a0a0a") >= 4.5, colour
    for colour in window.SRV_ON_LIGHT.values():
        assert _contrast(colour, "#f0f0f0") >= 4.5 and _contrast(colour, "#ffffff") >= 4.5, colour


def test_whatever_goes_wrong_with_it_the_line_goes_on_to_the_rest_and_edmc_sees_nothing(monkeypatch, caplog):
    """Not one kind of error, any: the tracker, the trip and the sending come after it in the same call."""
    heard = []

    class Broken:
        def entry(self, entry):
            raise RuntimeError("not a kind anybody thought of")

        def status(self, entry):
            raise KeyError("nor this one")
    watcher = types.SimpleNamespace(entry=lambda entry, is_beta: heard.append(entry["event"]) and False, in_dock=False, buys_samples=False)
    for name, value in (("_srv", Broken()), ("_watcher", watcher), ("_tracker", None), ("_route", None), ("_target", None), ("_life", None)):
        monkeypatch.setattr(plugin.wiring, name, value)
    monkeypatch.setattr(plugin, "_ui", {})
    with caplog.at_level("ERROR"):
        assert plugin.journal_entry("Test Commander One", False, "Sol", None, LAUNCH, {}) is None
        assert plugin.dashboard_entry("Test Commander One", False, status(tonnes=0.1)) is None
    assert heard == ["LaunchSRV"], "the rest of the plugin had the line"
    said = [record.getMessage() for record in caplog.records]
    assert said == ["ED-Finder: could not read the line for the SRV's warning", "ED-Finder: could not read the SRV's fuel"]


SAID = ("SRV ", "About ", "GET OUT", "Make fuel", "Or get out", "Get out and", "You have", "Do not get", "Walk to", "If the tank", "This SRV", "Fuel is", "enough for")


def test_every_line_the_guide_gives_as_an_example_is_one_the_plugin_gives(car):
    """The guide's examples, with their figures, are played here: none is worked out by hand."""
    given = []

    def keep():
        given.extend(text for text, _ in car.now().lines())
    # Amber: a first guess, then three minutes of a parked SRV measured.
    car.say(status(tonnes=0.22))
    keep()
    car.burn(0.22, 0.19, 180)
    keep()
    # Nearly gone, measured and guessed; and so little that no minute is left.
    car.say(DOCK, LAUNCH)
    car.burn(0.06, 0.19, 180)
    car.say(status(tonnes=0.05))
    keep()
    car.say(DOCK, status(SHIP), LAUNCH, status(tonnes=0.05))
    keep()
    car.say(status(tonnes=0.036))
    keep()
    car.say(status(tonnes=0.001))
    keep()
    # The shields drop: out of fuel with a timer, in the seat, on foot, and near its end.
    car.say(DOCK, LAUNCH, status(tonnes=0.036), DOWN)
    car.wait(28)
    keep()
    car.say(OUT, WALKING)
    keep()
    car.say(IN, status(NO_SHIELDS, 0.036))
    car.wait(182)
    keep()
    # A knock, on a tank that is fine and on one that is low; and no reading of the tank at all.
    for tonnes in (0.279, 0.135):
        car.say(DOCK, LAUNCH, status(tonnes=tonnes), DOWN)
        keep()
    car.say(DOCK, LAUNCH, DOWN)
    car.wait(28)
    keep()
    # With EDMC's count of the two materials: enough, and none of one, in the seat.
    car.srv.entry(line("Music"), {"sulphur": 291, "phosphorus": 282})
    car.say(DOCK, status(SHIP), LAUNCH, status(tonnes=0.05))
    keep()
    car.srv.entry(line("Music"), {"sulphur": 291})
    keep()
    car.say(DOWN)
    keep()
    guide = " ".join((PLUGIN.parent / "README.md").read_text(encoding="utf-8").split())
    part = guide[guide.index("### Before your SRV runs out of fuel"):guide.index("### When your carrier jumps")]
    examples = [one for pair in re.findall(r'\*\*([^*]+)\*\*|"([^"]+)"', part) for one in pair if one.startswith(SAID)]
    assert len(examples) >= 20, examples
    for example in examples:
        assert any(example.rstrip(".") in text for text in given), example
    # And the words for no minute at all are in it.
    assert "SRV FUEL NEARLY GONE: under a minute left" in examples


def test_nothing_of_it_is_sent():
    """The lines it reads alone are none that the plugin sends, and its file has no way to ED-Finder."""
    kinds = plugin.KINDS
    assert not kinds & {"Status", "ShieldState", "LaunchSRV", "DockSRV", "SRVDestroyed", "Synthesis"}
    with open(srv.__file__, encoding="utf-8") as file:
        code = file.read()
    assert not any(word in code for word in ("requests", "session", "_post", "Sender", "http", "edfinder_sending"))
