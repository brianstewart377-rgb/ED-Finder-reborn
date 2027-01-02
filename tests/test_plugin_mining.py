"""Mining for merits (the plugin's edfinder_mining.py, with edfinder_panels.py, over_game.py and edfinder_follow.py):
before a sale.

What must hold: "no merits" is said only where the players' rule says no of tons whose system this PC's journals name,
with "players say" beside it; goods of no known place, off a carrier or out of another ship are never given a plain no or a plain
yes; nothing is said to who is not pledged, did not mine, sits in a taxi or stands at a building site; what was mined before EDMC
was started counts, and once; the figures are the two that were measured and the one worked out from them, and with no
figure there is none; and nothing of all this is sent.

The lines are real (tests/fixtures/mining). Of the system's line the power's fields are changed here to make the other
cases, and ``MiningRefined`` is repeated with the names of the goods that were sold. Market.json is made in the shape the game
writes it, with the prices of the real sales; how much the market wants is made up.
"""
from __future__ import annotations

import json
import os
import types
from pathlib import Path

import pytest

from tests.test_edmc_plugin import MY_FID, OTHER_FID, PLUGIN, FakeConfig, Site, commander, loaded, plugin, sender, write
from tests.test_plugin_overlay_contract import broken
from tests.test_plugin_panels import a_build, flying, modern, words  # noqa: F401 - fixtures
from tests.test_plugin_tracker import hauler, site  # noqa: F401 - fixtures

mining, panels = plugin.having("RATES")[0], plugin.having("Panel")[0]
LINES = Path(__file__).resolve().parent / "fixtures" / "mining"
RUN = [json.loads(line) for line in (LINES / "one-run.jsonl").read_text("utf-8").splitlines()]
PLEDGED, ARRIVED = RUN[:2]
REFINED, DOCKED, OPENED = (next(one for one in RUN if one["event"] == kind) for kind in ("MiningRefined", "Docked", "Market"))
SALES = [one for one in RUN if one["event"] == "MarketSell"]
US, THEM, HOME = "Example Power", "Other Power 1", "Example System"
NOW = mining.seconds_of(DOCKED["timestamp"])


def at(seconds: float, entry: dict, **changes) -> dict:
    """A line at so many seconds after the docking, with its fields changed; None takes one away."""
    entry = {**entry, **changes, "timestamp": mining.time.strftime("%Y-%m-%dT%H:%M:%SZ", mining.time.gmtime(NOW + seconds))}
    return {name: value for name, value in entry.items() if value is not None}



def system(number=1, name=HOME, far=0.0, **power) -> dict:
    return {**ARRIVED, "SystemAddress": number, "StarSystem": name, "StarPos": [far, 0.0, 0.0], **power}


FREE = {"ControllingPower": None, "PowerplayState": "Unoccupied", "PowerplayStateControlProgress": None,
        "PowerplayStateReinforcement": None, "PowerplayStateUndermining": None}
NO_POWER = {**FREE, "PowerplayState": None, "Powers": None}


class Told:
    """A Mining that is told lines one after the other, a second between them."""

    def __init__(self, folder=None, config=None):
        self.config = config or FakeConfig()
        self.now = [NOW]
        self.changes, self.notes = [], []
        self.one = mining.Mining(lambda: self.config, lambda: folder, lambda: self.now[0], lambda: self.changes.append(1))
        self.one.on_note = self.notes.append
        self.one.fid = MY_FID

    def say(self, *entries, fid=MY_FID):
        for entry in entries:
            self.now[0] += 1
            self.one.line(fid, at(self.now[0] - NOW, entry))
        return self

    def mined(self, **tons):
        return self.say(*({**REFINED, "Type": "$%s_name;" % good, "Type_Localised": good.capitalize()} for good, many in tons.items() for _ in range(many)))

    def lines(self):
        return self.one.lines()

    def title(self):
        said = self.one.told()
        return said.title if said is not None else None


def started(**more) -> Told:
    return Told(**more).say(commander(MY_FID), loaded(MY_FID), ARRIVED, PLEDGED)


def market(folder, *items, number=1, wants=10_000):
    told = {"timestamp": OPENED["timestamp"], "event": "Market", "MarketID": number, "StationName": "Example Port", "StarSystem": HOME, "Items": [
        {"id": n, "Name": "$%s_name;" % sale["Type"].capitalize(), "Name_Localised": sale["Type"].capitalize(), "Category": "$MARKET_category_metals;",
         "BuyPrice": 0, "SellPrice": sale["SellPrice"], "MeanPrice": sale["SellPrice"], "StockBracket": 0, "DemandBracket": 3, "Stock": 0,
         "Demand": sale.get("wants", wants), "Consumer": True, "Producer": False, "Rare": False} for n, sale in enumerate(items or SALES)]}
    (folder / "Market.json").write_text(json.dumps(told), encoding="utf-8")


# -- whether it gives merits ---------------------------------------------------------------------------


def test_the_real_run_mined_and_sold_in_the_members_own_system_gives_merits():
    one = started().mined(**{sale["Type"]: sale["Count"] for sale in SALES})
    one.say({"event": "SupercruiseEntry"})
    assert one.lines() == [] and not one.notes, "nothing is said while they fly"
    one.say(DOCKED)
    assert one.lines() == ["Merits: yes. Mined in this system, and it is your power's.", "Open the market here to see about how many."]
    assert one.one.told().good is True and not one.notes


@pytest.mark.parametrize("mined_in, sold_in, title, why", [
    # A system that another power holds: the same rule.
    (system(ControllingPower=THEM), None, "Merits: yes", "Mined in this system, which Other Power 1 holds. That counts, players say, unless an enemy Stronghold Carrier is here."),
    # Sold elsewhere, where a power holds the system.
    (system(), system(2, "Achenar", 12.34), "No merits for this hold",
     "You mined it in Example System. Merits come only when it is sold in the same system, players say. It pays in Example System, 12.3 ly from here, "
     "or, players say, in a free system within 30 ly of it."),
    (system(ControllingPower=THEM), system(2, "Achenar", 12.34, ControllingPower=THEM), "No merits for this hold",
     "You mined it in Example System. Merits come only when it is sold in the same system, players say. It pays in Example System, 12.3 ly from here."),
    (system(**FREE), system(2, "Achenar", 12.34), "No merits for this hold",
     "You mined it in Example System. Merits come only when it is sold in the same system, players say. No power held Example System when you mined it. "
     "Goods from there give none anywhere, players say."),
    # No power has a hand in the system.
    (system(), system(2, "Achenar", 12.34, **NO_POWER), "No merits for this hold",
     "No power has a hand in this system, so a sale here gives none. It pays in Example System, 12.3 ly from here, or, players say, in a free system within 30 ly of it."),
    # A free system: from a Stronghold up to 30 ly, from a Fortified system up to 20.
    (system(), system(2, "Achenar", 29.9, **FREE), "Merits: yes", "Mined in reach of this free system, in one of your power's. That counts, players say."),
    (system(PowerplayState="Fortified"), system(2, "Achenar", 19.9, **FREE), "Merits: yes", "Mined in reach of this free system, in one of your power's. That counts, players say."),
    (system(), system(2, "Achenar", 30.1, **FREE), "No merits for this hold", "You mined it in Example System, 30.1 ly away. From a Stronghold system it counts up to 30 ly, players say."),
    (system(PowerplayState="Fortified"), system(2, "Achenar", 20.1, **FREE), "No merits for this hold",
     "You mined it in Example System, 20.1 ly away. From a Fortified system it counts up to 20 ly, players say."),
    (system(PowerplayState="Exploited"), system(2, "Achenar", 5.0, **FREE), "No merits for this hold", "A free system takes only what was mined in a Fortified system of your power"),
    (system(ControllingPower=THEM), system(2, "Achenar", 5.0, **FREE), "No merits for this hold", "A free system takes only what was mined in a Fortified system of your power"),
    (system(**FREE), None, "No merits for this hold", "You mined it in this system, which no power holds."),
    (system(PowerplayState="Unoccupied"), None, "No merits for this hold", "You mined it in this system, which no power holds."),
    # A word of the game that is not known here, or no place on the map: no plain answer.
    (system(PowerplayState="HomeSystem"), system(2, "Achenar", 5.0, **FREE), "Merits: not known", "Whether that is near and strong enough is not known."),
    (system(StarPos=None), system(2, "Achenar", 5.0, **FREE), "Merits: not known", "Whether that is near and strong enough is not known."),
])
def test_the_players_rule_and_what_is_said_where(mined_in, sold_in, title, why):
    one = started().say(mined_in).mined(platinum=5)
    if sold_in is not None:
        one.say(sold_in)
    one.say(DOCKED)
    assert one.title() == title and why in " ".join(one.lines()), one.lines()
    none = title.startswith("No merits")
    # A note at the top for a plain no, once, and for nothing else.
    assert [(note.title, note.colour) for note in one.notes] == ([("Do not sell here for merits", panels.RED)] if none else [])
    assert one.one.told().good is (True if "yes" in title else False if none else None)
    # Every rule that is the players' word says so.
    assert not none or "players say" in " ".join(one.lines()) or "No power has a hand" in why


def test_what_another_power_holds_has_no_figure_until_somebody_has_measured_it(tmp_path):
    market(tmp_path)
    one = started(folder=tmp_path).say(system(ControllingPower=THEM)).mined(platinum=25).say(DOCKED, OPENED)
    one.one.look()
    assert one.lines()[1:] == ["All 25 t: 5.5 M", "How many is not known: nobody has measured it for another power's system."]


# -- what is not known is never a plain no or a plain yes --------------------------------------------------------


def transfer(way, tons, good="platinum"):
    return {"event": "CargoTransfer", "Transfers": [{"Type": good, "Count": tons, "Direction": way}]}


def whole_hold(**tons):
    return {"event": "Cargo", "Vessel": "Ship", "Count": sum(tons.values()), "Inventory": [
        {"Name": good, "Count": many, "Stolen": 0} for good, many in tons.items()]}


CARRIER = {**DOCKED, "StationType": "FleetCarrier", "StationName": "AAA-000", "MarketID": 3700000007}
LEFT = {"event": "Undocked"}


def test_over_a_carrier_and_back_it_may_give_none_and_docked_at_one_it_says_to_keep_them_in_the_ship():
    one = started().mined(platinum=10).say(CARRIER)
    assert one.lines() == ["Mined goods on board. Keep what you mined in the ship. Players say that goods which were on a carrier give no merits."] and not one.notes
    one.say(transfer("tocarrier", 10))
    assert one.lines() == []
    one.say(transfer("toship", 10), LEFT, DOCKED)
    assert one.lines() == ["Merits: not known. It has been on a carrier. Players say that such goods give no merits."] and not one.notes


def test_bought_goods_are_passed_over_and_beside_mined_ones_they_are_told_apart():
    buys = {"event": "MarketBuy", "Type": "platinum", "Count": 40}
    one = started().say(DOCKED, buys)
    assert one.lines() == []
    one.say(LEFT).mined(platinum=10).say(DOCKED)
    assert one.lines()[0] == "Merits for 10 of 50 t. Mined in this system, and it is your power's. Part of it was bought, and bought goods give none, players say."
    # Which of them went the game does not say: nothing is known of the rest.
    one.say({**SALES[1], "Count": 20, "AvgPricePaid": 200_000})
    assert one.lines() == ["Merits: not known. I do not know where this was mined: the journals on this PC do not say."]
    one.say({**SALES[1], "Count": 30, "AvgPricePaid": 200_000})
    assert one.lines() == []
    # They have mined that good, and this is bought all the same.
    one.say(buys)
    assert one.lines() == []


def test_between_the_ship_and_its_srv_nothing_changes():
    one = started().mined(platinum=10).say(transfer("tosrv", 4), transfer("toship", 4))
    assert one.one.each[MY_FID].lots["platinum"].tons == {1: 10}


def test_a_hold_the_journals_do_not_know_is_not_known_only_to_who_mined_that_good_before():
    one = Told().say(commander(MY_FID), loaded(MY_FID), ARRIVED, PLEDGED, whole_hold(platinum=30, drones=12), DOCKED)
    assert one.lines() == [], "nothing says that they ever mined"
    one.say(LEFT).mined(platinum=1).say({**SALES[1], "Count": 31}, commander(MY_FID), PLEDGED, whole_hold(platinum=30), DOCKED)
    assert one.title() == "Merits: not known" and not one.notes


def test_the_games_own_list_at_a_start_rules_and_one_in_the_middle_of_play_does_not():
    one = started().mined(platinum=30, gold=5)
    # It is written before the line of the same ton now and then.
    one.say(whole_hold(platinum=31, gold=5), DOCKED)
    assert one.title() == "Merits: yes"
    # The same hold after a restart is still from there; the good that differs is not known, and one that went is gone.
    one.say(commander(MY_FID), ARRIVED, PLEDGED, whole_hold(platinum=30, gold=4), DOCKED)
    assert one.title() == "Merits for 30 of 34 t"
    one.say(commander(MY_FID), ARRIVED, PLEDGED, {**whole_hold(platinum=7), "Vessel": "SRV"}, whole_hold(platinum=30), DOCKED)
    assert one.title() == "Merits: yes"


def test_another_ship_a_death_what_was_thrown_out_and_what_was_scooped_up():
    one = started().mined(platinum=10)
    one.say({"event": "EjectCargo", "Type": "platinum", "Count": 4, "Abandoned": True}, DOCKED)
    assert one.title() == "Merits: yes" and one.one.each[MY_FID].lots["platinum"].tons == {1: 6}
    one.say(LEFT, {"event": "CollectCargo", "Type": "platinum", "Stolen": False}, DOCKED)
    assert one.title() == "Merits for 6 of 7 t"
    one.say({"event": "ShipyardSwap", "ShipType": "type8"})
    assert one.lines() == ["Merits: not known. It was in another of your ships before. Whether it still gives merits is not known."]
    one.say({"event": "Died"}, DOCKED)
    assert one.lines() == []


def test_the_last_tons_of_a_full_refinery_come_at_the_station():
    one = started().mined(platinum=3).say(DOCKED).mined(platinum=2)
    assert one.one.each[MY_FID].lots["platinum"].tons == {1: 5}
    # In another system than they were mined in nobody knows how the game counts them.
    one.say(LEFT, system(2, "Achenar", 12.0), DOCKED).mined(platinum=2)
    assert one.one.each[MY_FID].lots["platinum"].tons == {1: 5, mining.NOT_KNOWN: 2} and 2 not in one.one.each[MY_FID].places


def waits(one, seconds):
    one.now[0] += seconds
    return one


@pytest.mark.parametrize("state", ["Exploited", "Fortified", "Stronghold"])
def test_after_a_turn_of_the_week_how_the_place_stands_is_not_known(state):
    here, free = system(PowerplayState=state), system(2, "Achenar", 5.0, **FREE)
    one = waits(started().say(here).mined(platinum=5), 8 * 86_400).say(free, DOCKED)
    assert one.title() == "Merits: not known" and "The week has turned since you were there" in one.lines()[0] and not one.notes
    # Seen again this week, on passing through, it is known.
    one.say(LEFT, here, free, DOCKED)
    assert one.title() == ("No merits for this hold" if state == "Exploited" else "Merits: yes")


def test_in_a_held_system_the_turn_changes_only_where_it_is_said_to_pay():
    for power, said in (({}, "It pays in Example System if a power holds it now: the week has turned since you were there."),
                        (FREE, "It pays in Example System if a power holds it now: the week has turned since you were there.")):
        one = waits(started().say(system(**power)).mined(platinum=5), 8 * 86_400).say(system(2, "Achenar", 5.0), DOCKED)
        assert one.title() == "No merits for this hold" and one.lines()[0].endswith(said)


def test_the_week_turns_on_thursdays_at_seven():
    def stands(seen, now):
        return mining.where_of({**ARRIVED, "timestamp": seen}).still(mining.seconds_of(now))
    # 31 December 2026 was a Thursday.
    assert stands("2026-12-24T07:00:00Z", "2026-12-31T06:59:59Z") and not stands("2026-12-31T06:59:59Z", "2026-12-31T07:00:00Z")


def test_the_most_that_was_mined_is_spoken_of_where_more_was_bought():
    one = started().mined(platinum=5).say(system(2, "Achenar", 9.0), {"event": "MarketBuy", "Type": "platinum", "Count": 50}, DOCKED)
    assert one.title() == "No merits for this hold" and "You mined it in Example System." in one.lines()[0] and "It pays in Example System" in one.lines()[0]


def test_what_is_not_known_stands_before_what_gives_none():
    one = started().mined(platinum=20).say(CARRIER, transfer("tocarrier", 20), transfer("toship", 5), LEFT).mined(gold=20).say(system(2, "Achenar", 9.0), DOCKED)
    assert one.title() == "Merits: not known" and not one.notes
    assert [said.split(".")[0] for said in one.one.told().why] == ["It has been on a carrier", "You mined it in Example System"]


def test_tons_mined_in_two_systems_count_each_by_its_own():
    one = started().mined(platinum=10).say(system(2, "Achenar", 12.0)).mined(platinum=5, gold=5).say(DOCKED)
    assert one.title() == "Merits for 10 of 20 t"
    assert one.lines()[0].endswith("You mined it in Example System. Merits come only when it is sold in the same system, players say.")


# -- to whom nothing is said ------------------------------------------------------------------------------


@pytest.mark.parametrize("before, docks", [
    ([], DOCKED),                                                                 # not pledged: the game wrote no such line
    ([PLEDGED, {"event": "PowerplayLeave", "Power": US}], DOCKED),
    ([PLEDGED], {**DOCKED, "Taxi": True}),
    ([PLEDGED], {**DOCKED, "Multicrew": True}),
    ([PLEDGED], {**DOCKED, "StationType": "SpaceConstructionDepot", "StationServices": ["dock", "commodities", "colonisationcontribution"]}),
    ([PLEDGED], {**DOCKED, "StationType": "SurfaceStation", "StationServices": ["dock", "commodities", "colonisationcontribution"]}),
    ([PLEDGED], {**DOCKED, "StationType": "PlanetaryConstructionDepot"}),
    ([PLEDGED], {**DOCKED, "StationServices": ["dock", "refuel"]}),
    # Started again, and the game wrote no such line this time.
    ([PLEDGED, commander(MY_FID)], DOCKED),
])
def test_nothing_is_said_to_who_is_not_pledged_or_has_no_market_before_them(before, docks):
    one = Told().say(commander(MY_FID), loaded(MY_FID), ARRIVED, *before).mined(platinum=5).say(system(2, "Achenar", 9.0), docks)
    assert one.lines() == [] and not one.notes
    one = Told().say(commander(MY_FID), loaded(MY_FID), ARRIVED, PLEDGED).mined(platinum=5).say(system(2, "Achenar", 9.0), DOCKED)
    assert one.lines() and one.notes


def test_a_new_power_counts_from_then_on():
    one = started().mined(platinum=5).say({"event": "PowerplayDefect", "FromPower": US, "ToPower": THEM}, DOCKED)
    assert one.lines()[0].startswith("Merits: yes. Mined in this system, which Example Power holds.")


def test_with_its_box_unticked_nothing_is_said_and_it_starts_ticked():
    one = started().mined(platinum=5).say(system(2, "Achenar", 9.0))
    assert one.one.on()
    one.one.choose(False)
    one.say(DOCKED)
    assert one.lines() == [] and not one.notes and one.config.saved == {mining.MINING_SETTING: "no"}
    one.one.choose(True)
    assert one.lines()


def test_each_commander_has_a_hold_of_their_own_and_an_old_docking_is_no_news():
    one = started().mined(platinum=5).say(system(2, "Achenar", 9.0))
    one.say(commander(OTHER_FID), ARRIVED, PLEDGED, DOCKED, fid=OTHER_FID)
    assert one.lines() == []
    one.one.follow(OTHER_FID, {"Cargo": {}})
    one.say(DOCKED)
    assert one.lines() == [] and not one.notes, "the note is for the one EDMC follows"
    one.one.follow(MY_FID, {"Cargo": {"platinum": 5, "drones": 90}})
    assert one.title() == "No merits for this hold"
    one.now[0] += 3600
    one.one.line(MY_FID, at(one.now[0] - NOW - 300, DOCKED))
    assert not one.notes


def test_edmc_is_told_of_each_change_until_the_window_has_looked():
    one = started()
    one.lines()
    one.changes.clear()
    one.say(ARRIVED, ARRIVED)
    assert len(one.changes) == 1, "a journal read from its start does not wake the window for each line"
    one.lines()
    one.say(ARRIVED)
    assert len(one.changes) == 2


def test_at_the_next_docking_it_is_another_market(tmp_path):
    market(tmp_path)
    one = with_the_market(tmp_path, {"osmium": 50})
    assert "All 50 t" in one.lines()[1]
    # No line said that they left.
    one.say(DOCKED)
    assert "Open the market" in one.lines()[-1]


def test_edmcs_count_of_the_hold_rules_over_what_was_seen_to_come_in():
    one = started().mined(platinum=10).say(DOCKED)
    for held, title in ((10, "Merits: yes"), (4, "Merits: yes"), (13, "Merits for 10 of 13 t"), (0, None)):
        one.one.follow(MY_FID, {"Cargo": {"platinum": held}})
        assert one.title() == title
        assert held != 13 or "I do not know where this was mined" in one.lines()[0]
    # Of a mixed lot fewer than were seen are of no known place.
    one.say(LEFT, system(2, "Achenar", 9.0)).mined(platinum=10).say(DOCKED)
    one.one.follow(MY_FID, {"Cargo": {"platinum": 15}})
    assert one.title() == "Merits: not known"


# -- about how many ---------------------------------------------------------------------------------------


def with_the_market(folder, tons, **power):
    one = started(folder=folder).say(system(**power)).mined(**tons).say(DOCKED, OPENED)
    one.one.look()
    return one


def test_the_figure_for_the_real_run_is_what_the_real_run_gave(tmp_path):
    """Hard pressed: what was done against the system is as much as what was done for it."""
    market(tmp_path)
    one = with_the_market(tmp_path, {sale["Type"]: sale["Count"] for sale in SALES})
    gave = sum(line["MeritsGained"] for line in RUN if line["event"] == "PowerplayMerits")
    assert gave == 10_754 and sum(sale["TotalSale"] for sale in SALES) == 27_715_095
    assert one.lines()[1:] == ["All 247 t: 28 M, about 10,800 merits", "Hard pressed this week: likely pays best. 1 merit for 2,560 credits. Measured in one member's sales."]
    rows = {"%s %s" % row[:2]: (row.figure, row.wants) for row in one.one.told().rows}
    assert rows == {"Osmium 50 t": ("3,500", "10,000 t"), "Platinum 25 t": ("2,200", "10,000 t"), "Lowtemperaturediamond 13 t": ("1,400", "10,000 t"),
                    "Gold 59 t": ("1,300", "10,000 t"), "Palladium 47 t": ("1,100", "10,000 t"), "Tritium 36 t": ("860", "10,000 t"), "Painite 17 t": ("450", "10,000 t")}
    assert next(iter(rows)).startswith("Osmium"), "what gives most is first"


# The cases of the page's own test (apps/web, mining/sum.test.ts, "how a system stands"), one for one: the two say the same of a system.
@pytest.mark.parametrize("done_for, against, seen, stands", [
    (0, 0, "2027-01-01T21:48:52Z", "quiet"),
    (20_000, 1_999, "2027-01-01T21:48:52Z", "quiet"),
    (20_000, 2_000, "2027-01-01T21:48:52Z", None),
    (27_385, 119_532, "2027-01-01T21:48:52Z", "attacked"),
    (20_000, 10_000, "2027-01-01T21:48:52Z", "attacked"),
    (20_001, 10_000, "2027-01-01T21:48:52Z", None),
    (0, 9_999, "2027-01-01T21:48:52Z", None),
    (None, None, "2027-01-01T21:48:52Z", None),
    (0, 0, "2026-12-31T06:59:00Z", None),
    # The week's first day says nothing, either way.
    (0, 0, "2026-12-31T07:01:00Z", None),
    (0, 0, "2027-01-01T06:59:59Z", None),
    (0, 0, "2027-01-01T07:00:00Z", "quiet"),
    (20_000, 1_999, "2026-12-31T19:00:00Z", None),
    (20_000, 10_000, "2026-12-31T19:00:00Z", None),
    (0, 21_541, "2027-01-01T06:59:59Z", None),
    (0, 21_541, "2027-01-01T07:00:00Z", "attacked"),
])
def test_how_a_system_stands_by_the_same_rule_as_on_the_page(done_for, against, seen, stands):
    here = mining.where_of({**ARRIVED, "timestamp": seen, "PowerplayStateReinforcement": done_for, "PowerplayStateUndermining": against})
    assert here.under_attack(mining.seconds_of("2027-01-01T22:30:00Z")) == stands


@pytest.mark.parametrize("done_for, against, total, basis", [
    (30_000, 15_000, "All 50 t: 9.1 M, about 3,500 merits", "Hard pressed this week: likely pays best. 1 merit for 2,560 credits."),
    (30_000, 2_999, "All 50 t: 9.1 M, about 2,200 merits", "Well ahead this week: likely pays least. 1 merit for 4,100 credits."),
    (30_000, 0, "All 50 t: 9.1 M, about 2,200 merits", "Well ahead this week: likely pays least. 1 merit for 4,100 credits."),
    # Nothing was done for it either: it is ahead of nobody.
    (0, 0, "All 50 t: 9.1 M, about 2,200 merits", "Nothing done for it or against it this week: likely pays least. 1 merit for 4,100 credits."),
    (30_000, 3_000, "All 50 t: 9.1 M, 2,200 to 3,500 merits", "Whether it is hard pressed is not known: 1 merit for 2,560 to 4,100 credits."),
    (0, 75, "All 50 t: 9.1 M, 2,200 to 3,500 merits", "Whether it is hard pressed is not known: 1 merit for 2,560 to 4,100 credits."),
    (0, 9_999, "All 50 t: 9.1 M, 2,200 to 3,500 merits", "Whether it is hard pressed is not known: 1 merit for 2,560 to 4,100 credits."),
    (0, 10_000, "All 50 t: 9.1 M, about 3,500 merits", "Hard pressed this week: likely pays best. 1 merit for 2,560 credits."),
    (30_000, 14_999, "All 50 t: 9.1 M, 2,200 to 3,500 merits", "Whether it is hard pressed is not known: 1 merit for 2,560 to 4,100 credits."),
    (None, None, "All 50 t: 9.1 M, 2,200 to 3,500 merits", "Whether it is hard pressed is not known: 1 merit for 2,560 to 4,100 credits."),
])
def test_what_is_shown_of_each(tmp_path, done_for, against, total, basis):
    market(tmp_path)
    one = with_the_market(tmp_path, {"osmium": 50}, PowerplayStateReinforcement=done_for, PowerplayStateUndermining=against)
    assert one.lines()[1] == total and one.lines()[2].startswith(basis)


def test_a_free_systems_figure_is_worked_out_and_says_so(tmp_path):
    market(tmp_path)
    assert [round(rate * 0.65 * times) for rate, times in ((2_560, 1.30), (4_100, 0.80))] == [2_163, 2_132] and mining.RATES[mining.FREE] == 2_150
    one = started(folder=tmp_path).mined(osmium=50).say(system(2, "Achenar", 9.0, **FREE), DOCKED, OPENED)
    one.one.look()
    assert one.lines()[1:] == ["All 50 t: 9.1 M, about 4,200 merits", "A free system: 1 merit for about 2,150 credits. Worked out, not measured."]


def figures(folder, wants, mined, **power):
    """What is said of a hold where the market wants so many tons of each good."""
    market(folder, *({**next(sale for sale in SALES if sale["Type"] == good), "wants": tons} for good, tons in wants.items()))
    said = with_the_market(folder, mined, **power).one.told()
    assert (said.total is None) is (len(said.basis) == 1), "with nothing counted nothing is said of a rate"
    return [("%s %s" % row[:2], row.figure, row.wants, row.little) for row in said.rows], said.total, said.basis[0]


def test_no_more_tons_count_than_the_market_wants_as_on_the_page(tmp_path):
    # Four times what they bring: the price holds.
    assert figures(tmp_path, {"osmium": 200}, {"osmium": 50}) == (
        [("Osmium 50 t", "3,500", "200 t", False)], ("All 50 t: 9.1 M", "about 3,500 merits"), "Hard pressed this week: likely pays best. 1 merit for 2,560 credits.")
    # Less: at most.
    assert figures(tmp_path, {"osmium": 199}, {"osmium": 50}) == (
        [("Osmium 50 t", "3,500", "199 t", True)], ("All 50 t: 9.1 M", "at most 3,500 merits"),
        "It wants 199 t and you bring 50 t of osmium: the price drops as you sell, players say.")
    # Less than they bring: no more than that is counted. 181,493 a ton.
    assert figures(tmp_path, {"osmium": 20}, {"osmium": 50}) == (
        [("Osmium 50 t", "1,400", "20 t", True)], ("20 of 50 t: 3.6 M", "at most 1,400 merits"), "It wants only 20 of your 50 t of osmium: the rest is not counted.")
    # Both ends of it, where it is not known how the system stands.
    assert figures(tmp_path, {"osmium": 20}, {"osmium": 50}, PowerplayStateUndermining=5_000)[1] == ("20 of 50 t: 3.6 M", "at most 890 to 1,400 merits")


def test_where_only_a_small_part_is_short_it_says_what_the_page_says(tmp_path):
    """The good that gives the most has its price, so it is "about"; the small one is red in its row, and no line warns of the whole."""
    rows, total, basis = figures(tmp_path, {"osmium": 200, "gold": 40}, {"osmium": 50, "gold": 12})
    assert rows[1] == ("Gold 12 t", "260", "40 t", False) and total == ("All 62 t: 9.7 M", "about 3,800 merits") and basis.startswith("Hard pressed this week")
    rows, total, basis = figures(tmp_path, {"osmium": 200, "gold": 5}, {"osmium": 50, "gold": 12})
    assert rows[1] == ("Gold 12 t", "110", "5 t", True) and total == ("55 of 62 t: 9.4 M", "about 3,700 merits") and basis.startswith("Hard pressed this week")


def test_what_it_does_not_buy_and_what_it_sells_itself_is_not_counted(tmp_path):
    rows, total, _ = figures(tmp_path, {"osmium": 200}, {"osmium": 50, "gold": 9})
    assert rows[1] == ("Gold 9 t", "", "not bought", True) and total == ("50 of 59 t: 9.1 M", "about 3,500 merits")
    # The game writes that it wants 1 t of what the station sells itself.
    for wants in (0, 1):
        assert figures(tmp_path, {"osmium": wants}, {"osmium": 50}) == ([("Osmium 50 t", "", "not wanted", True)], None, "It does not want your osmium.")


def test_the_markets_file_is_read_again_while_the_game_writes_it_and_never_anothers(tmp_path):
    one = started(folder=tmp_path).mined(osmium=5).say(DOCKED, OPENED)
    for left in (4, 3):
        one.one.look()
        assert one.one.to_read == (MY_FID, 1, left) and "Open the market" in one.lines()[-1]
    market(tmp_path, number=2)
    one.one.look()
    assert "Open the market" in one.lines()[-1]
    market(tmp_path)
    one.one.look()
    assert "All 5 t" in one.lines()[1] and one.one.to_read is None
    # At the next station it is another market, until that is opened.
    one.say(LEFT, {**DOCKED, "MarketID": 9})
    assert "Open the market" in one.lines()[-1]
    for _ in range(9):
        one.say({**OPENED, "MarketID": 9})
        one.one.to_read = (MY_FID, 9, 1)
        one.one.look()
    assert one.one.to_read is None


# -- with the journals themselves -------------------------------------------------------------------------


def follower(tmp_path, one, now):
    out, _ = sender(Site())
    out.mining = one.one
    return plugin.Follower(lambda: tmp_path, out, clock=lambda: now[0]), out


def old(path, days):
    os.utime(path, (NOW - days * 86_400,) * 2)


def test_what_was_mined_before_edmc_was_started_counts_and_once(tmp_path):
    one = Told(folder=tmp_path)
    first, second, live = (tmp_path / ("Journal.2026-0%d-01T100000.01.log" % number) for number in (1, 2, 3))
    hour = 3600
    write(first, at(-60 * hour, commander(MY_FID)), at(-60 * hour, ARRIVED), at(-60 * hour, PLEDGED), *(at(-59 * hour + n, REFINED) for n in range(20)))
    write(second, at(-30 * hour, commander(MY_FID)), at(-30 * hour, ARRIVED), at(-30 * hour, PLEDGED), at(-30 * hour, whole_hold(osmium=20)), at(-30 * hour + 60, REFINED))
    write(live, at(-600, commander(MY_FID)), at(-600, ARRIVED), at(-600, PLEDGED), at(-600, whole_hold(osmium=21)), at(-120, REFINED))
    old(first, 3)
    old(second, 1)
    now = [NOW]
    os.utime(live, (NOW, NOW))
    reads, out = follower(tmp_path, one, now)
    reads.look()
    assert one.one.each[MY_FID].lots["osmium"].tons == {1: 22} and one.one.each[MY_FID].berth is None
    write(live, at(0, system(2, "Achenar", 9.0)), at(0, DOCKED))
    reads.look()
    assert one.title() == "No merits for this hold" and [note.title for note in one.notes] == ["Do not sell here for merits"]
    # The game goes on with a file that was read already: it is read again from its start, and no ton counts twice.
    write(second, at(3, commander(MY_FID)), at(3, PLEDGED), at(3, whole_hold(osmium=22)))
    now[0] += 120
    reads.look()
    assert one.one.each[MY_FID].lots["osmium"].tons == {1: 22}
    # And nothing of it is queued to be sent: of these lines only the start of a game, a docking and the system are.
    assert {item[2]["event"] for item in out.items} <= {"Docked", "LoadGame", "Location"}


@pytest.mark.parametrize("old_one", [True, False])
def test_a_journal_that_names_nobody_makes_every_place_unknown(tmp_path, old_one):
    """10 t mined in one system; then, in a journal without a name, sold, and as many mined in the next."""
    one = Told(folder=tmp_path)
    first, second, live = (tmp_path / ("Journal.2026-0%d-01T100000.01.log" % number) for number in (1, 2, 3))
    write(first, at(-30_000, commander(MY_FID)), at(-30_000, ARRIVED), at(-30_000, PLEDGED), *(at(-29_000, REFINED) for _ in range(10)))
    write(second, at(-20_000, {"event": "Fileheader", "part": 2}), at(-19_000, {"event": "MarketSell", "Type": "osmium", "Count": 10, "TotalSale": 5}),
          at(-18_000, system(2, "Achenar", 9.0)), *(at(-17_000, REFINED) for _ in range(10)))
    write(live, at(-60, commander(MY_FID)), at(-60, system(2, "Achenar", 9.0)), at(-60, PLEDGED), at(-60, whole_hold(osmium=10)), at(-50, DOCKED))
    old(first, 1)
    os.utime(second, (NOW - (86_400 if old_one else 60),) * 2)
    os.utime(live, (NOW, NOW))
    follower(tmp_path, one, [NOW])[0].look()
    assert one.title() == "Merits: not known" and not one.notes


def test_a_journal_without_a_name_that_says_nothing_of_a_hold_changes_nothing(tmp_path):
    one = started().mined(platinum=5)
    one.one.nobodys("Fileheader")
    one.one.nobodys("Music")
    one.say(DOCKED)
    assert one.title() == "Merits: yes"


def test_a_hold_older_than_the_journals_that_are_read_is_not_known(tmp_path):
    one = Told(folder=tmp_path)
    path, live = tmp_path / "Journal.2026-01-01T100000.01.log", tmp_path / "Journal.2026-03-01T100000.01.log"
    write(path, at(-15 * 86_400, commander(MY_FID)), at(-15 * 86_400, ARRIVED), *(at(-15 * 86_400, REFINED) for _ in range(5)))
    old(path, mining.LOOK_BACK_DAYS + 1)
    write(live, at(-60, commander(MY_FID)), at(-60, system(2, "Achenar", 9.0)), at(-60, PLEDGED), at(-60, whole_hold(osmium=5)), at(-50, DOCKED))
    os.utime(live, (NOW, NOW))
    follower(tmp_path, one, [NOW])[0].look()
    assert one.lines() == []


def test_the_games_beta_is_not_looked_at_and_a_bad_line_costs_only_itself(tmp_path, caplog):
    one = Told(folder=tmp_path)
    beta = tmp_path / "Journal.2026-01-01T100000.01.log"
    write(beta, {"event": "Fileheader", "gameversion": "4.3.0.0 (Beta 1)"}, at(-9000, commander(MY_FID)), at(-9000, ARRIVED), at(-9000, REFINED))
    path = tmp_path / "Journal.2026-01-02T100000.01.log"
    write(path, at(-8000, commander(MY_FID)), at(-8000, ARRIVED), at(-8000, PLEDGED), end='\n{"event":"MiningRefined" not json\n')
    write(path, at(-8000, {"event": "CargoTransfer", "Transfers": 5}), at(-8000, REFINED))
    one.one.look_back([beta, path])
    assert one.one.each[MY_FID].lots["osmium"].tons == {1: 1}
    one.one.line(MY_FID, {"timestamp": "no time", "event": "MiningRefined"})
    one.one.line(MY_FID, {"timestamp": DOCKED["timestamp"], "event": "MiningRefined", "Type": ["platinum"]})
    assert "osmium" in one.one.each[MY_FID].lots


def test_journals_without_a_ton_in_them_are_not_taken_apart(tmp_path, monkeypatch):
    path = tmp_path / "Journal.2026-01-01T100000.01.log"
    write(path, at(-9000, commander(MY_FID)), at(-9000, ARRIVED), at(-9000, PLEDGED))
    monkeypatch.setattr(mining.Mining, "_read_old", lambda *_: pytest.fail("nobody mined"))
    Told().one.look_back([path])


# -- what it looks like ----------------------------------------------------------------------------------


@pytest.fixture
def over_it(flying, monkeypatch, tmp_path):  # noqa: F811
    """Both panels of ``flying``, and a hold."""
    market(tmp_path)
    one = started(folder=tmp_path).mined(**{sale["Type"]: sale["Count"] for sale in SALES})
    monkeypatch.setattr(plugin.wiring, "_mining", one.one)
    one.one.on_note = flying.here.note
    flying.mining = one
    return flying


def test_docked_it_has_the_place_of_the_system_and_of_the_build_and_gives_it_back(over_it):
    a_build(over_it.view)
    over_it.mining.say({"event": "SupercruiseEntry"})
    over_it.look()
    before = words(over_it.screen)
    assert before and not words(over_it.screen, "edfinder-tracker-")
    over_it.mining.say(system(2, "Achenar", 12.34), DOCKED)
    plugin.wiring._watcher.entry(DOCKED, False)
    over_it.look()
    said = words(over_it.screen)
    assert said[0] == "No merits for this hold" and not words(over_it.screen, "edfinder-tracker-") and not set(before) & set(said)
    assert words(over_it.screen, "edfinder-note-")[0] == "Do not sell here for merits"
    over_it.mining.say(LEFT)
    plugin.wiring._watcher.entry(at(99, LEFT), False)
    over_it.look(60.0)
    assert words(over_it.screen) == before and broken(over_it.screen) == []


def test_while_they_shop_the_next_stop_keeps_the_place(over_it):
    a_build(over_it.view)
    over_it.build.tracker.route = types.SimpleNamespace(shopping=lambda: True)
    over_it.mining.say(system(2, "Achenar", 12.34), DOCKED)
    over_it.look()
    assert words(over_it.screen, "edfinder-tracker-") and not words(over_it.screen)


def test_with_what_to_do_here_unticked_it_is_not_drawn(over_it):
    over_it.choices[plugin.over_game.HERE_SETTINGS[0]] = plugin.over_game.NO
    over_it.mining.say(DOCKED)
    over_it.look()
    assert "Merits: yes" not in words(over_it.screen) + words(over_it.screen, "edfinder-tracker-")


def test_the_older_overlay_has_the_same_in_plain_lines(over_it, monkeypatch):
    over_it.mining.say(system(2, "Achenar", 12.34), DOCKED)
    lines, much = plugin.wiring._over_here()
    assert much and lines == over_it.mining.lines()


@pytest.mark.parametrize("figures", [(30_000, 30_000), (30_000, 5_000)])
def test_nothing_runs_out_of_the_panel_and_no_word_is_cut(tmp_path, figures):
    market(tmp_path, *({**sale, "SellPrice": 999_999, "wants": 10} for sale in SALES))
    long = {"lowtemperaturediamond": 199, "methanolmonohydratecrystals": 120, **{sale["Type"]: 100 for sale in SALES if sale["Type"] != "lowtemperaturediamond"}}
    one = started(folder=tmp_path).say(system(PowerplayStateReinforcement=figures[0], PowerplayStateUndermining=figures[1], ControllingPower=US))
    for good, tons in long.items():
        one.one.each[MY_FID].goods[good] = {"lowtemperaturediamond": "Low Temperature Diamonds", "methanolmonohydratecrystals": "Methanol Monohydrate Crystals"}.get(good, good.capitalize())
        one.one.each[MY_FID]._lot(good).add(1, tons)
    one.one.each[MY_FID].places[1] = one.one.each[MY_FID].here
    one.say(DOCKED, OPENED)
    one.one.look()
    for told in (one.one.told(), one.one.told()._replace(rows=()), mining.Mined("No merits for this hold", False, (
            "You mined it in Blae Drye XY-Z d13-1234 and nowhere else. Merits come only when it is sold in the same system, players say.",))):
        panel = panels.system_panel(panels.Told(mined=told, clocks=(panels.Clock("Your carrier leaves for Sol", "6:12", 0.6),)))
        drawn = panel.drawn("x-", 0, 0)
        high = drawn["x-b00"].high
        for item in drawn.values():
            if isinstance(item, panels.Words):
                assert item.x >= 0 and item.x + panels.wide(item.text, item.size) <= panel.width, item
                assert item.y + panels.PIXELS[item.size] <= high, item
                assert "…" not in item.text or item.text.startswith(("Low Temp", "Methanol")) and item.text.endswith("… %s" % ("199 t" if item.text[0] == "L" else "120 t")), item
        # Words of one row do not run into each other.
        rows: dict = {}
        for item in panel.items:
            if isinstance(item, panels.Words):
                rows.setdefault(item.y, []).append(item)
        for row in rows.values():
            row.sort(key=lambda item: item.x)
            assert all(one.x + panels.wide(one.text, one.size, panels._USUAL) <= other.x for one, other in zip(row, row[1:], strict=False)), row
        assert high <= 560, "it fits under its lowest usual place"


# -- what it says of itself --------------------------------------------------------------------------------


def test_the_guide_and_the_settings_tell_of_it_and_of_no_members_own_places():
    guide = " ".join((PLUGIN.parent / "README.md").read_text(encoding="utf-8").split())
    part = guide[guide.index("### Mining for merits"):guide.index("### Before your SRV runs out of fuel")]
    for said in ("**No merits for this hold**", "**Merits: yes**", "**Merits: not known**", "players say", "Nothing is sent for it", "1 merit for 2,560 credits",
                 "4,100", "2,150", "within 20 ly", "30 ly", "14 days", "starts ticked"):
        assert said in part, said
    assert "This box sends nothing" in mining.MINING_MEANS
    # None of what it reads is among what is sent with the builds or the exploration.
    assert not {"MiningRefined", "ProspectedAsteroid", "Powerplay", "PowerplayMerits", "MarketSell"} & (plugin.KINDS | set(plugin.EXPLORED) | plugin.CARRIER_WHERE)


def test_no_word_a_member_reads_says_that_anybody_attacks(tmp_path):
    """What is done against a strong system is likely for a large part the game's own charge at the turn of the week."""
    market(tmp_path)
    for against in (30_000, 5_000, 0):
        said = " ".join(with_the_market(tmp_path, {"osmium": 50}, PowerplayStateUndermining=against).lines())
        assert "attack" not in said.lower() and "quiet" not in said.lower(), said
    assert "attack" not in (mining.MINING_BOX + mining.MINING_MEANS + mining.ROCKS_WORDS).lower()
    guide = " ".join((PLUGIN.parent / "README.md").read_text(encoding="utf-8").split())
    part = guide[guide.index("### Mining for merits"):guide.index("### Before your SRV runs out of fuel")]
    assert "None of it means that somebody attacks" in part and "likely for a large part the game's own charge" in part and part.lower().count("attack") == 1 and "quiet" not in part
