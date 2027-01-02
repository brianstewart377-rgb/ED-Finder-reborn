"""Mining for merits (the plugin's edfinder_mining.py): after a sale.

What must hold: what each good gave is what the game's own line said, or less where the total rose by less; a line
that is not a sale's, a weekly reward say, is given to none, also in the same second; a sale that no line came for
says so and takes no later line; what a visit gave is kept on this PC once, by the system and by what it can say of others,
and takes the place of the measured figures; and nothing of it is sent.

The lines are real (tests/fixtures/mining), but where a test says that one is made up.
"""
from __future__ import annotations

import json

import pytest

from tests.test_edmc_plugin import MY_FID, OTHER_FID, PLUGIN, FakeConfig, commander, loaded, plugin
from tests.test_plugin_mining import (  # noqa: F401 - fixtures
    ARRIVED, DOCKED, FREE, LEFT, LINES, OPENED, PLEDGED, RUN, SALES, THEM, Told, at, follower, market, mining, modern, flying, over_it, old,
    panels, started, system)
from tests.test_plugin_overlay_contract import broken
from tests.test_plugin_panels import words
from tests.test_plugin_tracker import hauler, site  # noqa: F401 - fixtures

WITHOUT = [json.loads(line) for line in (LINES / "a-sale-without-merits.jsonl").read_text("utf-8").splitlines()]
GAVE = [line["MeritsGained"] for line in RUN if line["event"] == "PowerplayMerits"]
FROM_DOCKING = RUN[RUN.index(DOCKED):]


def played(one: Told, lines, fid=MY_FID) -> Told:
    """Lines with their own times: the seconds between them matter here."""
    for line in lines:
        one.now[0] = max(one.now[0], mining.seconds_of(line["timestamp"]))
        one.one.line(fid, line)
    return one


def at_sea(one: Told, **tons) -> Told:
    """The start of the game and the hold, before the first of the real lines."""
    one.now[0] = mining.seconds_of(PLEDGED["timestamp"])
    one.say(commander(MY_FID), loaded(MY_FID), ARRIVED, PLEDGED)
    return one.mined(**tons)


def the_run(**more) -> Told:
    return at_sea(Told(**more), **{sale["Type"]: sale["Count"] for sale in SALES})


def gained(merits, total=None, **more):
    return {"event": "PowerplayMerits", "Power": "Example Power", "MeritsGained": merits, "TotalMerits": total, **more}


def sold(good="platinum", tons=10, price=200_000, paid=0):
    return {"event": "MarketSell", "MarketID": 1, "Type": good, "Count": tons, "SellPrice": price, "TotalSale": tons * price, "AvgPricePaid": paid}


def rows(one: Told):
    """Of the sales themselves, also while there is more to sell."""
    said = mining.after_a_sale(one.one.each[MY_FID], one.now[0], float("inf"))
    return [("%s %s" % row[:2], row.figure, row.wants) for row in said.rows]


# -- the real sales ----------------------------------------------------------------------------------------


def test_each_good_of_the_real_run_has_what_the_game_gave_for_it():
    one = played(the_run(), FROM_DOCKING)
    assert [row[1] for row in rows(one)] == ["{:,}".format(merits) for merits in GAVE] and len(GAVE) == 7
    assert rows(one)[:2] == [("Tritium 36 t", "861", "24 a ton"), ("Platinum 25 t", "2,152", "86 a ton")]
    assert one.lines() == ["10,754 merits. 247 t for 28 M credits. 1 merit for 2,577 credits."]
    # Once no more is sold: one note, and the visit is kept.
    assert not one.notes
    one.one.look()
    assert not one.notes, "the last sale was a moment ago"
    one.now[0] += 15
    one.one.look()
    one.one.look()
    assert [(note.title, note.words, note.colour) for note in one.notes] == [("+10,754 merits", "247 t, 28 M credits", panels.GREEN)]
    assert json.loads(one.config.saved[mining.SALES_SETTING]) == [[mining.seconds_of(SALES[0]["timestamp"]), 1, "usual", 27_715_095, 10_754, 7]]


def test_while_there_is_more_to_sell_that_leads():
    one = the_run()
    played(one, FROM_DOCKING[:5])
    assert one.one.told().title == "Merits: yes" and one.one.told().so_far == ("Sold so far", "861 merits") and "Sold so far: 861 merits" in one.lines()
    # A sale whose line has not come yet says nothing of it.
    played(the := the_run(), FROM_DOCKING[:3])
    assert the.one.told().so_far is None


def test_the_real_sale_that_brought_none_says_so_and_takes_no_later_line():
    one = at_sea(Told(), osmium=55, platinum=2, silver=2)
    one.now[0] = mining.seconds_of(WITHOUT[0]["timestamp"]) - 60
    one.say(DOCKED)
    one.one.each[MY_FID].total = 100_000
    played(one, WITHOUT[:4])
    assert rows(one)[1] == ("Platinum 2 t", "", "waiting")
    played(one, WITHOUT[4:])
    assert rows(one) == [("Osmium 55 t", "599", "11 a ton"), ("Platinum 2 t", "", "none came"), ("Silver 2 t", "19", "9.5 a ton")]
    # Its credits are not counted for the rate.
    assert one.lines()[0] == "618 merits. 59 t for 3.1 M credits. 1 merit for 4,179 credits." and round((2_501_620 + 81_052) / 618) == 4_179


# -- lines that are not a sale's ------------------------------------------------------------------------------


@pytest.mark.parametrize("first", [True, False])
@pytest.mark.parametrize("reward", [1_800, 3_000, 900, 50_000])
def test_a_weekly_reward_in_the_same_second_is_not_the_sales(reward, first):
    """The rewards are made up. The sale's own line fits the measured rate better than one that is near it by chance."""
    one = started().mined(platinum=10).say(DOCKED)
    one.one.each[MY_FID].total = 1_000
    gains = [(reward, 1), (781, 2)] if first else [(781, 2), (reward, 1)]
    total, when = 1_000, one.now[0] + 1 - mining.seconds_of(DOCKED["timestamp"])
    played(one, [at(when, sold())])
    for merits, _ in gains:
        total += merits
        played(one, [at(when, gained(merits, total))])
    assert rows(one) == [("Platinum 10 t", "781", "78 a ton")]


def test_a_line_far_from_the_usual_or_too_late_or_before_is_no_sales():
    for merits, seconds in ((7_000, 1), (100, 1), (781, 6), (781, -1)):
        one = started().mined(platinum=10).say(DOCKED)
        when = one.now[0] + 10 - mining.seconds_of(DOCKED["timestamp"])
        played(one, sorted([at(when, sold()), at(when + seconds, gained(merits))], key=lambda line: line["timestamp"]))
        one.now[0] += 20
        title, row = ("Merits: not known", "not clear") if seconds == 1 else ("This sale brought no merits", "none came")
        assert one.title() == title and rows(one) == [("Platinum 10 t", "", row)], (merits, seconds)
        # What came at that moment is said, and that it is not known what for.
        assert ("{:,} merits came at that moment. Whether for the sale is not known.".format(merits) in one.lines()[0]) is (seconds == 1)
        one.one.look()
        assert not one.notes and mining.SALES_SETTING not in one.config.saved


def test_where_nothing_was_measured_sales_that_agree_are_believed_and_one_alone_is_not():
    """Made up: another power's system that gives a fifth of what was worked out for a free one."""
    there = system(ControllingPower=THEM)
    one = started().say(there).mined(platinum=25, gold=50).say(DOCKED, sold("platinum", 25, 200_000), gained(500))
    assert rows(one) == [("Platinum 25 t", "", "waiting")]
    one.now[0] += 6
    assert rows(one) == [("Platinum 25 t", "", "not clear")] and one.one.told().so_far is None
    one.say(sold("gold", 50, 60_000), gained(300), LEFT)
    assert json.loads(one.config.saved[mining.SALES_SETTING])[0][2:] == ["another's", 8_000_000, 800, 2]
    # In their own system, where the rate was measured, the same two are not believed.
    one = started().mined(platinum=25, gold=50).say(DOCKED, sold("platinum", 25, 200_000), gained(500), sold("gold", 50, 60_000), gained(300), LEFT)
    assert mining.SALES_SETTING not in one.config.saved


def test_a_line_that_is_one_sales_leaves_nothing_open_for_the_other():
    one = started().mined(platinum=10, gold=20).say(DOCKED)
    when = one.now[0] + 1 - mining.seconds_of(DOCKED["timestamp"])
    played(one, [at(when, sold()), at(when, sold("gold", 20)), at(when + 1, gained(781))])
    one.now[0] += 10
    assert [row[2] for row in rows(one)] == ["78 a ton", "none came"]


def test_two_sales_that_are_not_clear_name_all_that_came():
    one = started().mined(platinum=20).say(DOCKED, sold(), gained(100))
    one.now[0] += 8
    one.say(sold(), gained(110))
    one.now[0] += 10
    assert "210 merits came at that moment" in one.lines()[0] and [row[2] for row in rows(one)] == ["not clear", "not clear"]


def test_a_second_note_says_only_what_is_new():
    one = started().mined(platinum=30).say(DOCKED, sold(), gained(781))
    for merits in (781, None):
        one.now[0] += 15
        one.one.look()
        if merits:
            one.say(sold(tons=20), gained(1_562))
    assert [(note.title, note.words) for note in one.notes] == [("+781 merits", "10 t, 2 M credits"), ("+1,562 merits", "20 t, 4 M credits")]


def test_who_leaves_their_power_begins_at_nothing_with_the_next():
    one = started().mined(platinum=10).say({"event": "PowerplayLeave", "Power": "Example Power"}, {"event": "PowerplayJoin", "Power": "Example Power"}, DOCKED, sold(), gained(781, 100_000))
    assert rows(one)[0][1] == "781"
    miner = one.one.each[MY_FID]
    miner.total = 5_000
    one.say({"event": "PowerplayLeave", "Power": "Example Power"})
    assert miner.total is None


def test_the_rise_of_the_total_counts_where_the_line_says_more():
    one = started().mined(platinum=10).say(DOCKED, gained(20, 5_000), sold(), gained(800, 5_781))
    assert rows(one)[0][1] == "781"
    # Merits won on another PC are in the total too: then the line is right. And a total that fell is another power's.
    one = started().mined(platinum=20).say(DOCKED, gained(20, 5_000), sold(), gained(781, 9_000), sold(), gained(781, 1_000))
    assert [row[1] for row in rows(one)] == ["781", "781"]


def test_the_note_is_for_the_one_edmc_follows_and_for_what_is_new():
    for fid, late, notes in ((MY_FID, 15, 1), (OTHER_FID, 15, 0), (MY_FID, 600, 0)):
        one = started().mined(platinum=10).say(DOCKED, sold(), gained(781))
        one.one.fid = fid
        one.now[0] += late
        one.one.look()
        assert len(one.notes) == notes and one.config.saved[mining.SALES_SETTING], (fid, late)


def test_what_is_usual_is_what_their_own_sales_gave():
    config = FakeConfig(**{mining.SALES_SETTING: "[[1.0, 9, \"usual\", 8000000, 10000, 3]]"})
    one = started(config=config).mined(platinum=20).say(DOCKED, sold(), gained(400))
    assert rows(one)[0][2] in ("waiting", "none came"), "5,000 credits for one is six times what they ever had"
    one.say(sold(), gained(2_400))
    assert rows(one)[1][1] == "2,400"


def test_two_sales_together_and_then_their_two_lines():
    """Made up: by one rate for both each finds its own, in either order."""
    for order in ((2_440, 1_220), (1_220, 2_440)):
        one = started().mined(platinum=50, gold=50).say(DOCKED)
        when = one.now[0] + 1 - mining.seconds_of(DOCKED["timestamp"])
        played(one, [at(when, sold("platinum", 50, 200_000)), at(when, sold("gold", 50, 100_000)), *(at(when + 1, gained(merits)) for merits in order)])
        assert [row[:2] for row in rows(one)] == [("Platinum 50 t", "2,440"), ("Gold 50 t", "1,220")]


def test_what_goes_to_a_carrier_is_no_sale_for_merits():
    one = started().mined(platinum=10).say({**DOCKED, "StationType": "FleetCarrier"}, sold(), gained(781))
    assert one.one.each[MY_FID].run is None and one.lines() == []


def test_after_a_journal_without_a_name_no_later_line_is_of_that_sale_and_no_docking_stands():
    one = started().mined(platinum=20).say(DOCKED, sold())
    one.one.nobodys("MarketSell")
    one.say(gained(781))
    assert one.lines() == [] and one.one.each[MY_FID].run is None and one.one.each[MY_FID].berth is None


def test_what_was_bought_is_no_sale_of_a_miner():
    one = started().mined(platinum=10).say(DOCKED, {"event": "MarketBuy", "Type": "gold", "Count": 9}, sold("gold", 9), gained(700))
    assert one.one.each[MY_FID].run is None
    one.say(sold(paid=4_000), gained(781))
    assert one.one.each[MY_FID].run is None and one.lines() == []


# -- what the rule said -------------------------------------------------------------------------------------


def test_a_sale_that_pays_against_the_players_rule_says_so_and_teaches_no_rate():
    one = started().mined(platinum=10).say(system(2, "Achenar", 9.0), DOCKED, sold(), gained(781))
    assert one.lines() == ["781 merits. 10 t for 2 M credits. 1 merit for 2,561 credits. Players say that such a sale gives none. This one did."]
    one.say(LEFT)
    assert mining.SALES_SETTING not in one.config.saved
    one = started().mined(platinum=10).say(DOCKED, sold(), gained(781))
    assert "Players say" not in one.lines()[0]


# -- what it learns ------------------------------------------------------------------------------------------


def sells(one, place, merits, tons=10, price=200_000):
    return one.say(place).mined(platinum=tons).say(DOCKED, sold("platinum", tons, price), gained(merits), LEFT)


PAST, FAR = {"PowerplayStateControlProgress": 2.0}, {"PowerplayStateControlProgress": 3.5}


def foretold(folder, one, place, tons=100):
    market(folder)
    one.say(place).mined(platinum=tons).say(DOCKED, OPENED)
    one.one.look()
    said = one.lines()
    one.say(LEFT, {"event": "Died"})
    return said[1:]


def test_their_own_sales_take_the_place_of_the_measured_figures(tmp_path):
    one = started(folder=tmp_path)
    here, like_it, past, other = system(), system(2, "Achenar", 5.0, PowerplayState="Exploited"), system(3, "Sol", 6.0, **PAST), system(4, "Wolf 359", 7.0, ControllingPower=THEM)
    sells(one, here, 800)
    assert foretold(tmp_path, one, here) == ["All 100 t: 22 M, about 8,800 merits", "By your own sales here: 1 merit for 2,500 credits."]
    assert foretold(tmp_path, one, like_it)[1] == "By your own sales in systems like this: 1 merit for 2,500 credits."
    # Of one that is past its level that says nothing, and what such a one gave says it of that one alone.
    for place in (past, system(6, "Lave", 9.0, PowerplayStateControlProgress=None)):
        assert foretold(tmp_path, one, place)[1].endswith("may pay less. 1 merit for 2,560 to 4,100 credits. Measured in one member's sales.")
    sells(one, past, 500)
    sells(one, other, 1_000)
    assert foretold(tmp_path, one, past)[1] == "By your own sales here: 1 merit for 4,000 credits."
    assert foretold(tmp_path, one, system(7, "Ross 128", 9.0, **PAST))[1].startswith(mining.PAST)
    assert foretold(tmp_path, one, other) == ["All 100 t: 22 M, about 11,000 merits", "By your own sales here: 1 merit for 2,000 credits."]
    # The same system another week, near its level: still their own sales there, before those anywhere else.
    assert foretold(tmp_path, one, system(3, "Sol", 6.0))[1] == "By your own sales here: 1 merit for 4,000 credits."
    # Kept on this PC, for the next start and for their other commander.
    again = Told(folder=tmp_path, config=one.config).say(commander(OTHER_FID), loaded(OTHER_FID), PLEDGED, here, fid=OTHER_FID)
    again.one.fid = OTHER_FID
    again.say(*({"event": "MiningRefined", "Type": "$platinum_name;"} for _ in range(5)), DOCKED, OPENED, fid=OTHER_FID)
    again.one.look()
    assert again.lines()[-1] == "By your own sales here: 1 merit for 2,500 credits."


def test_a_high_rank_is_kept_apart_and_so_is_what_is_far_past_its_level(tmp_path):
    def at_rank(rank, config=None):
        return started(folder=tmp_path, config=config).say({**PLEDGED, "Rank": rank})
    high = at_rank(85)
    sells(high, system(), 500)
    assert foretold(tmp_path, high, system(2, "Achenar", 5.0))[1] == "By your own sales in systems like this: 1 merit for 4,000 credits."
    sells(high, system(3, "Sol", 6.0, **FAR), 480)
    assert foretold(tmp_path, high, system(4, "Lave", 7.0, **FAR))[1] == "By your own sales in systems like this: 1 merit for 4,167 credits."
    assert [visit[2] for visit in json.loads(high.config.saved[mining.SALES_SETTING])] == ["high-rank", "far-past"]
    # For a lower rank neither says anything of another system; in the same one it does.
    low = at_rank(84, high.config)
    assert foretold(tmp_path, low, system(2, "Achenar", 5.0))[1].startswith("1 merit for 2,560 credits is the usual.")
    assert foretold(tmp_path, low, system(4, "Lave", 7.0, **FAR))[1].startswith(mining.PAST)
    assert foretold(tmp_path, low, system())[1] == "By your own sales here: 1 merit for 4,000 credits."


def test_what_the_old_rule_kept_counts_for_its_own_system(tmp_path):
    """Up to version 0.26.0 a visit was kept as "attacked" or "quiet", by what was done for and against the system."""
    kept = [[1.0, 1, "attacked", 8_000_000, 3_200, 3], [2.0, 2, "quiet", 8_000_000, 3_100, 3], [3.0, 3, "free", 8_000_000, 4_000, 3]]
    one = started(folder=tmp_path, config=FakeConfig(**{mining.SALES_SETTING: json.dumps(kept)}))
    assert foretold(tmp_path, one, system())[1] == "By your own sales here: 1 merit for 2,500 credits."
    assert foretold(tmp_path, one, system(2, "Achenar", 5.0))[1] == "By your own sales here: 1 merit for 2,581 credits."
    assert foretold(tmp_path, one, system(4, "Lave", 7.0))[1].startswith("1 merit for 2,560 credits is the usual.")
    # With a new visit beside them they are still there, each for its own.
    sells(one, system(4, "Lave", 7.0), 780)
    assert [visit[1:3] for visit in json.loads(one.config.saved[mining.SALES_SETTING])] == [[1, "this-one"], [2, "this-one"], [3, "free"], [4, "usual"]]


def test_where_it_may_be_either_a_sale_at_either_rate_is_known():
    for merits, said in ((1_562, "1,562"), (976, "976"), (200, "")):
        one = started().say(system(**PAST)).mined(platinum=20).say(DOCKED, sold(tons=20), gained(merits))
        assert rows(one)[0][1] == said
    here = mining.where_of(system(**PAST))
    assert mining.usual_rate([], mining.STRENGTHENS, here, 20) == (3_240, True) and mining.usual_rate([], mining.WINS, here, 20) == (2_200, False)


# Two runs of a member's: what was sold, for how many credits, and the merits. Not the lines themselves: their seconds are made up.
FIVE = ((("osmium", 64, 13_204_608, 5_082), ("platinum", 199, 49_748_209, 17_107), ("painite", 27, 3_115_935, 1_218)),
        (("osmium", 53, 10_935_066, 4_276), ("platinum", 165, 41_248_515, 15_738)))


@pytest.mark.parametrize("run, progress, done_for, rank", [(FIVE[0], 0.20, 70_000, 21), (FIVE[1], 0.25, 87_000, 24)])
def test_the_five_sales_that_disproved_the_first_rule(tmp_path, run, progress, done_for, rank):
    """In an Exploited system with nothing done against it, which the first rule called well ahead and the dear one: it paid the best
    rate. Of the largest sale a part brought nothing: that line is still that sale's."""
    here = system(PowerplayState="Exploited", PowerplayStateControlProgress=progress, PowerplayStateReinforcement=done_for, PowerplayStateUndermining=0)
    one = started(folder=tmp_path).say({**PLEDGED, "Rank": rank}, here).mined(**{good: tons for good, tons, _, _ in run})
    market(tmp_path, *({"Type": good, "SellPrice": round(credits_ / tons)} for good, tons, credits_, _ in run))
    one.say(DOCKED, OPENED)
    one.one.look()
    assert one.lines()[2].startswith("1 merit for 2,560 credits is the usual.")
    for good, tons, credits_, merits in run:
        one.say({**sold(good, tons), "SellPrice": round(credits_ / tons), "TotalSale": credits_}, gained(merits))
    assert [row[1] for row in rows(one)] == ["{:,}".format(merits) for *_, merits in run]
    one.say(LEFT)
    (visit,) = json.loads(one.config.saved[mining.SALES_SETTING])
    assert visit[1:] == [1, "usual", sum(sale[2] for sale in run), sum(sale[3] for sale in run), len(run)]
    assert all(2_550 < credits_ / merits < 2_630 for good, _, credits_, merits in (*FIVE[0], *FIVE[1]) if (good, merits) != ("platinum", 17_107))


def test_a_line_that_is_less_is_a_sales_only_beside_one_that_says_the_rate():
    """Made up. 781 is what 2 million give."""
    def told(*merits, alone=False):
        one = started().mined(platinum=10, gold=10).say(DOCKED)
        if not alone:
            one.say(sold("gold"), gained(781))
        when = one.now[0] + 10 - mining.seconds_of(DOCKED["timestamp"])
        played(one, [at(when, sold()), *(at(when + 1, gained(one_)) for one_ in merits)])
        one.now[0] += 20
        return rows(one)[-1]
    assert told(640)[1] == "640" and told(620)[2] == "not clear" and told(640, 650)[2] == "not clear" and told(840)[2] == "not clear"


def test_the_middle_one_of_the_newest_visits_counts_and_one_odd_visit_changes_little():
    def visits(*merits, sales=3, kind="usual"):
        return [mining.Visit(float(n), 1, kind, 2_000_000, one, sales) for n, one in enumerate(merits)]
    assert mining.own_rate(visits(100, 800, 790, 400, 810, 805), "usual") == 2_500 and mining.own_rate(visits(800), "high-rank") is None
    # The same for one system: five right ones and then a reward that fitted by chance.
    here = mining.where_of(ARRIVED)
    assert mining.rates_here(mining.STRENGTHENS, here, visits(781, 781, 781, 781, 781, 1_200), 12)[0] == (2_561, 2_561)
    # Of two the one nearer to the usual, whichever came last.
    assert mining.own_rate(visits(781, 1_200), "usual") == mining.own_rate(visits(1_200, 781), "usual") == 2_561
    # A single sale with no other visit beside it is not gone by where it is far from what was measured; two are.
    assert mining.own_rate(visits(1_200, sales=1), "usual") is None and mining.own_rate(visits(700, sales=1), "usual") == 2_857
    assert mining.own_rate(visits(1_200, 1_200, sales=1), "usual") == 1_667 == mining.own_rate(visits(1_200), "usual")
    # Where it may be either, up to the dear one is not far; and of two there the one nearer to the best rate.
    assert mining.own_rate(visits(480, sales=1), "usual") is None and mining.own_rate(visits(480, sales=1), "usual", 1) == 4_167 == mining.own_rate(visits(480, sales=1, kind="high-rank"), "high-rank")
    assert mining.own_rate(visits(380, sales=1), "usual", 1) is None and mining.own_rate(visits(480, 781), "usual", 1) == 2_561
    # Where nobody measured anything it is all there is.
    assert mining.own_rate(visits(1_200, sales=1, kind="free"), "free") == 1_667


def test_a_sale_in_a_free_system_is_kept_as_one(tmp_path):
    one = started(folder=tmp_path).mined(platinum=10).say(system(5, "Ross 128", 8.0, **FREE), DOCKED, sold(), gained(1_000), LEFT)
    assert json.loads(one.config.saved[mining.SALES_SETTING])[0][1:] == [5, "free", 2_000_000, 1_000, 1]
    one.say(system(), *[{"event": "MiningRefined", "Type": "$platinum_name;"}] * 5)
    market(tmp_path)
    one.say(system(6, "Lave", 9.0, **FREE), DOCKED, OPENED)
    one.one.look()
    # Measured now, and no more the least it can be.
    assert one.lines()[1:] == ["All 5 t: 1.1 M, about 550 merits", "By your own sales in systems like this: 1 merit for 2,000 credits."]


def test_little_or_mixed_teaches_nothing_and_the_newest_forty_are_kept():
    one = started()
    sells(one, system(), 78, tons=1, price=199_999)
    one.say(system()).mined(platinum=5).say(system(2, "Achenar", 5.0)).mined(platinum=5).say(DOCKED, sold(), gained(781), LEFT)
    one.say(system(2, "Achenar", 5.0)).mined(platinum=5).say(system()).mined(platinum=5).say(system(2, "Achenar", 5.0), DOCKED, sold(), gained(781), LEFT)
    assert mining.SALES_SETTING not in one.config.saved
    for number in range(45):
        sells(one, system(), 780)
    kept = json.loads(one.config.saved[mining.SALES_SETTING])
    assert len(kept) == 40 == len({tuple(one) for one in kept}) and kept == sorted(kept)


@pytest.mark.parametrize("kept", ["", "not json", "{}", "[[1,2]]", "[[1,2,\"attacked\",5,0,1]]", "[[1,2,\"attacked\",5,1]]", "5"])
def test_what_is_kept_and_cannot_be_read_is_nothing(kept):
    assert mining.Mining(lambda: FakeConfig(**{mining.SALES_SETTING: kept}), lambda: None).visits == []


def test_the_old_journals_teach_it_from_the_first_day_and_once(tmp_path):
    config = FakeConfig()
    path = tmp_path / "Journal.2026-03-02T100000.01.log"
    refined = [{"timestamp": "2026-03-02T12:30:00Z", "event": "MiningRefined", "Type": "$%s_name;" % sale["Type"]} for sale in SALES for _ in range(sale["Count"])]
    path.write_text("\n".join(json.dumps(line) for line in [commander(MY_FID, "2026-03-02T11:59:00Z"), *RUN[:2], *refined, *FROM_DOCKING, at(3600, LEFT)]) + "\n")
    old(path, -0.5)
    for _ in range(2):
        one = Told(folder=tmp_path, config=config)
        one.now[0] += 2 * 86_400
        follower(tmp_path, one, one.now)[0].look()
        assert [visit[1:] for visit in json.loads(config.saved[mining.SALES_SETTING])] == [[1, "usual", 27_715_095, 10_754, 7]] and not one.notes


# -- the evening, and what it looks like ----------------------------------------------------------------------------


def test_this_evening_counts_the_runs_since_it_began():
    one = started()
    began = one.now[0]
    sells(one, system(), 800)
    one.say(system()).mined(platinum=10).say(DOCKED, sold(), gained(790))
    assert one.one.told().total is None, "how long this evening is was not said"
    one.one.evening_from = lambda fid: began if fid == MY_FID else 0.0
    assert one.one.told().total == ("This evening: 2 runs", "1,590 merits") and "This evening: 2 runs, 1,590 merits" in one.lines()
    # Summed up, this one is not counted twice.
    one.now[0] += 15
    one.one.look()
    assert one.one.told().total == ("This evening: 2 runs", "1,590 merits")
    one.one.evening_from = lambda fid: one.now[0] - 5
    assert one.one.told().total is None


def test_the_evening_begins_as_the_second_panel_has_it():
    way = plugin.having("GAP_SECONDS")[0]
    now = [mining.seconds_of(DOCKED["timestamp"])]
    evenings = way.Evenings(now=lambda: now[0])
    assert evenings.began(MY_FID) == float("inf")
    evenings.line(MY_FID, DOCKED, 0)
    assert evenings.began(MY_FID) == now[0]
    now[0] += way.GAP_SECONDS
    assert evenings.began(MY_FID) == float("inf")


def test_it_stays_some_minutes_while_docked_and_goes_with_the_ship():
    one = started().mined(platinum=10).say(DOCKED, sold(), gained(781))
    one.now[0] += mining.SHOWN_SECONDS - 2
    assert one.title() == "781 merits"
    one.now[0] += 5
    assert one.lines() == []
    one = started().mined(platinum=10).say(DOCKED, sold(), gained(781), LEFT)
    assert one.lines() == []


def test_with_the_box_unticked_it_still_learns_and_says_nothing():
    one = started()
    one.one.choose(False)
    one.say(system()).mined(platinum=10).say(DOCKED, sold(), gained(781))
    one.now[0] += 20
    one.one.look()
    assert one.lines() == [] and not one.notes and one.config.saved[mining.SALES_SETTING]


def test_the_panel_after_the_real_run(over_it):  # noqa: F811
    one = played(the_run(), FROM_DOCKING)
    one.one.on_note = over_it.here.note
    plugin.wiring._mining = one.one
    one.now[0] += 15
    one.one.look()
    over_it.look()
    said = words(over_it.screen)
    assert said[0] == "10,754 merits" and "Osmium 50 t" in said and "3,475" in said and "70 a ton" in said
    assert words(over_it.screen, "edfinder-note-") == ["+10,754 merits", "247 t, 28 M credits"] and broken(over_it.screen) == []
    for told in (one.one.told(), one.one.told()._replace(total=("This evening: 12 runs", "1,238,490 merits"), so_far=("Sold so far", "138,490 merits"))):
        drawn = panels.system_panel(panels.Told(mined=told)).items
        assert all(text in [item.text for item in drawn if isinstance(item, panels.Words)] for text in told.so_far or ())
        for item in drawn:
            if isinstance(item, panels.Words):
                assert item.x + panels.wide(item.text, item.size) <= panels.WIDTH and ("…" not in item.text or item.text.startswith("Lowtemp") and item.text.endswith("… 13 t")), item


def test_the_guide_tells_of_it():
    guide = " ".join((PLUGIN.parent / "README.md").read_text(encoding="utf-8").split())
    part = guide[guide.index("### Mining for merits"):guide.index("### Before your SRV runs out of fuel")]
    for words_ in ("**After a sale**", "none came", "weekly reward", "Your own sales", "kept in EDMC's settings on this PC", "**This evening**"):
        assert words_ in part, words_
