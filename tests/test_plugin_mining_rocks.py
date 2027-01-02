"""Mining for merits (the plugin's edfinder_mining.py): while they mine.

What must hold: the panel is there from the first rock or ton until they leave the ring or stop, and only for who is pledged; the tons
an hour go by the last minutes and are not said before there is something to count; a rock is worth a note where one of the
member's own goods is at or above its limit, or where it has a core, once, and is quiet in the panel otherwise; what
they type for it is kept as far as it can be used; and it says before the hold is full whether goods from this system can give merits.

The rock and the tons are real lines (tests/fixtures/mining); other shares and goods are put in their place, and the core
rock has the shape of the public journal schema's examples (jixxed/ed-journal-schemas, Apache-2.0, commit e54ad00).
"""
from __future__ import annotations

import time

import pytest

from tests.test_edmc_plugin import MY_FID, OTHER_FID, PLUGIN, FakeConfig, commander, plugin
from tests.test_plugin_mining import (  # noqa: F401 - fixtures
    ARRIVED, DOCKED, FREE, REFINED, RUN, THEM, Told, flying, mining, modern, over_it, panels, started, system)
from tests.test_plugin_overlay_contract import broken
from tests.test_plugin_panels import words
from tests.test_plugin_tracker import hauler, site  # noqa: F401 - fixtures

ROCK, AGAIN = [line for line in RUN if line["event"] == "ProspectedAsteroid"]
GREEN, QUIET, RED, WHITE = panels.GREEN, panels.QUIET, panels.RED, panels.WHITE
PAYS_HERE = "For merits sell it in this system, or, players say, in a free system within 30 ly."


def rock(core=None, **shares):
    return {**ROCK, "Materials": [{"Name": name, "Proportion": share} for name, share in shares.items()], **({"MotherlodeMaterial": core} if core else {})}


def ship(one: Told, room=256, fid=MY_FID, **hold):
    one.one.follow(fid, {"Cargo": hold, "CargoCapacity": room})
    return one


def limits(typed):
    return started(config=FakeConfig(**{mining.ROCKS_SETTING: typed}))


def digs(tons, seconds):
    """So many tons, the last one so many seconds after the first rock."""
    one = started().say(rock(Platinum=18.2))
    began = one.now[0]
    for number in range(tons):
        one.now[0] = began + (number + 1) * seconds / tons - 1
        one.mined(platinum=1)
    return one


def row(one, name):
    return next((found for found in one.one.told().rows if found[0].startswith(name) or found[0].endswith(name)), None)


# -- the hold ------------------------------------------------------------------------------------------


def test_the_hold_the_tons_an_hour_when_it_is_full_and_the_limpets():
    one = ship(digs(30, 900), platinum=81, drones=62)
    said = one.one.told()
    assert (said.title, said.full, round(said.share, 3)) == ("Hold 143 of 256 t", False, 0.559)
    # 30 t in a quarter of an hour; 113 t more take not quite an hour.
    full = time.strftime("full about %H:%M", time.localtime(round((one.now[0] + 113 / 120 * 3600) / 300) * 300))
    assert said.rows == (("120 t an hour", full, WHITE), ("Limpets left", "62", WHITE), ("Rock: Platinum", "18%", QUIET))
    assert one.lines() == ["Hold 143 of 256 t. 120 t an hour: %s. 62 limpets left. Rock: Platinum 18%%." % full, PAYS_HERE]
    assert full[-1] in "05", "no more exact than five minutes"


def test_each_limpet_that_goes_makes_room_for_a_ton():
    def hours(room, limpets, gone, rate=120.0):
        dig = mining.Dig(0.0)
        dig.limpets = [float(n) for n in range(1, gone + 1)]
        return dig.hours_to_full(900.0, room, limpets, rate)
    # 100 t of room at 120 t an hour: 50 minutes with no limpet used; with 48 an hour it is 1 hour 23 minutes.
    assert round(hours(100, 120, 0) * 60) == 50 and round(hours(100, 120, 12) * 60) == 83
    # They run out before: then all of their room is used, and no more.
    assert hours(100, 20, 12) == hours(100, 20, 200) == 1.0
    one = started().say(rock(Platinum=18.2), *[{"event": "LaunchDrone", "Type": "Collection"}] * 2)
    assert len(one.one.each[MY_FID].dig.limpets) == 2
    # The limpets on board count: 36 t and 120 of them in 256 t, which all go before it is full.
    one = digs(30, 900)
    one.one.each[MY_FID].dig.limpets = [one.now[0] - 5] * 30
    ship(one, platinum=36, drones=120)
    hour = time.strftime("full about %H:%M", time.localtime(round((one.now[0] + 220 / 120 * 3600) / 300) * 300))
    assert row(one, "an hour") == ("120 t an hour", hour, WHITE)
    one = started().say({"event": "LaunchDrone", "Type": "Hatchbreaker"})
    assert one.lines() == []


def test_the_rate_is_that_of_the_last_minutes_and_not_said_too_soon():
    assert row(ship(digs(4, 600), platinum=4), "an hour") is None, "4 t tell nothing"
    assert row(ship(digs(20, 290), platinum=20), "an hour") is None, "nor do five minutes that are not over"
    one = digs(60, 900)
    assert row(one, "an hour")[0] == "240 t an hour"
    # Nothing for half of that quarter of an hour: the rate goes with it.
    one.now[0] += 450
    assert row(one, "an hour")[0] == "120 t an hour"
    # So slow that it would take a night: no hour is named.
    assert row(ship(digs(5, 899), room=900, platinum=5), "an hour")[1] == ""


def test_a_full_hold_says_so_once_with_where_it_pays():
    one = ship(digs(10, 300), platinum=255)
    assert not one.notes
    ship(one, platinum=256)
    ship(one, platinum=256)
    said = one.one.told()
    assert said.title == "Hold full: 256 t" and said.full and said.share == 1.0 and row(one, "an hour") is None
    assert [(note.title, note.words, note.colour) for note in one.notes] == [("Your hold is full", PAYS_HERE, GREEN)]


def test_few_limpets_and_none_are_red():
    one = digs(5, 60)
    for left, said in ((11, ("Limpets left", "11", WHITE)), (10, ("Limpets left", "10", RED)), (0, ("No limpets left", "", RED))):
        ship(one, platinum=5, **({"drones": left} if left else {}))
        assert said in one.one.told().rows
    assert "No limpets left" in one.lines()[0]


@pytest.mark.parametrize("where, said, colour", [
    (system(), PAYS_HERE, QUIET),
    (system(PowerplayState="Fortified"), "For merits sell it in this system, or, players say, in a free system within 20 ly.", QUIET),
    (system(PowerplayState="Exploited"), "For merits sell it in this system.", QUIET),
    (system(ControllingPower=THEM), "For merits sell it in this system, players say. Other Power 1 holds it.", QUIET),
    (system(**FREE), "No power holds this system. Goods from here give no merits anywhere, players say.", RED),
])
def test_before_the_hold_is_full_it_says_whether_goods_from_here_can_give_any(where, said, colour):
    one = started().say(where, rock(Platinum=10.0))
    assert one.one.told().merits == (said, colour)
    ship(one, room=1, platinum=1)
    assert one.notes[-1].colour == (RED if colour == RED else GREEN)


# -- when it is there --------------------------------------------------------------------------------------


@pytest.mark.parametrize("ends", [{"event": "SupercruiseEntry"}, system(2, "Achenar", 5.0), DOCKED, {"event": "Died"}, None])
def test_it_goes_as_they_leave(ends):
    one = started().say(ROCK)
    assert one.title() == "Hold 0 t"
    if ends is None:
        one.one.nobodys("MiningRefined")
    else:
        one.say(ends)
    assert one.lines() == [] and one.one.each[MY_FID].dig is None


def test_it_goes_when_they_stop_and_the_count_begins_anew():
    one = digs(30, 600)
    one.now[0] += mining.STOPPED_SECONDS - 5
    assert one.lines()
    one.now[0] += 10
    assert one.lines() == []
    one.mined(platinum=1)
    assert one.lines() and row(one, "an hour") is None and len(one.one.each[MY_FID].dig.tons) == 1


def test_nothing_for_who_is_not_pledged_or_has_the_box_unticked_or_is_docked():
    one = Told().say(commander(MY_FID), ARRIVED, rock(Platinum=40.0))
    assert one.lines() == [] and not one.notes
    ship(one, room=1, platinum=1)
    assert not one.notes
    one = started()
    one.one.choose(False)
    one.say(rock(Platinum=40.0))
    ship(one, room=1, platinum=1)
    assert one.lines() == [] and not one.notes
    one = started().mined(platinum=1).say(DOCKED).mined(platinum=3)
    assert one.one.each[MY_FID].dig is None and one.title() == "Merits: yes"


# -- the rocks ----------------------------------------------------------------------------------------------


def test_the_real_rock_is_said_once_by_the_members_own_limit():
    one = limits("Osmium 44.9").say(ROCK, AGAIN)
    assert ROCK["Materials"] == AGAIN["Materials"] and AGAIN["Remaining"] < 100, "the same rock, read again when some was mined"
    assert [(note.title, note.words, note.colour) for note in one.notes] == [("Osmium 44%", "Above your 44.9%", GREEN)]
    assert row(one, "Rock") == ("Rock: Osmium", "44%", GREEN)
    one = limits("Osmium 45").say(ROCK)
    assert not one.notes and row(one, "Rock") == ("Rock: Osmium", "44%", QUIET)


def test_with_nothing_typed_it_is_platinum_from_25_and_a_core():
    one = started().say(rock(Platinum=24.99), rock(Platinum=25.0), rock(Osmium=60.0), rock("Monazite", Platinum=30.0, Osmium=2.0), rock("Alexandrite"))
    assert [(note.title, note.words) for note in one.notes] == [
        ("Platinum 25%", "Above your 25%"), ("Core: Monazite", "A rock to crack open, Platinum 30%"), ("Core: Alexandrite", "A rock to crack open")]
    assert row(one, "Rock") == ("Rock: core of Alexandrite", "", GREEN)
    one.say(rock(Osmium=60.0))
    assert row(one, "Rock") == ("Rock: Osmium", "60%", QUIET)


def test_two_goods_over_their_limits_are_both_named_the_better_one_first():
    one = limits("Platinum 25, Osmium 10").say(rock(Platinum=26.0, Osmium=30.0))
    assert (one.notes[0].title, one.notes[0].words) == ("Osmium 30%, Platinum 26%", "Above your 10%, 25%")


def test_old_rocks_and_another_commanders_are_no_news():
    one = started()
    one.now[0] += 3600
    one.one.line(MY_FID, {**rock(Platinum=40.0), "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(one.now[0] - 300))})
    assert one.one.each[MY_FID].dig is not None and not one.notes
    one.one.fid = OTHER_FID
    one.say(rock(Platinum=41.0))
    assert not one.notes


@pytest.mark.parametrize("typed, kept, goods, core", [
    ("Platinum 25, core", "Platinum 25, core", {"platinum": 25.0}, True),
    ("platinum 22.5%; Void Opals 12", "platinum 22.5, Void Opals 12", {"platinum": 22.5, "voidopals": 12.0}, False),
    ("Platinum 22,5, CORE", "Platinum 22,5, core", {"platinum": 22.5}, True),
    ("Platinum 25,core,Gold 30", "Platinum 25, core, Gold 30", {"platinum": 25.0, "gold": 30.0}, True),
    ("Platinum, Gold 200, x 5, 30", "", {}, False),
    ("  ", "", {}, False),
])
def test_what_is_typed_is_kept_as_far_as_it_can_be_used(typed, kept, goods, core):
    one = started()
    one.one.choose_rocks(typed)
    assert one.one.rocks_typed() == kept and mining.as_rocks(typed)[0] == (goods, core, "")
    # What is kept says the same when it is read again; with nothing that can be used the usual counts.
    assert one.one.rocks() == (mining.Rocks(goods, core) if kept else mining.Rocks({"platinum": 25.0}, True))


def test_none_is_none():
    one = started()
    one.one.choose_rocks(" None ")
    one.say(rock("Monazite", Platinum=60.0))
    assert one.one.rocks_typed() == "none" and not one.notes and row(one, "Rock")[1:] == ("60%", QUIET)


def test_a_good_is_known_by_either_of_its_names():
    rocks = mining.as_rocks("Void Opals 10, Low Temperature Diamonds 20, Gold 5")[0]
    opal = {**ROCK, "Materials": [{"Name": "Opal", "Name_Localised": "Void Opal", "Proportion": 11.0}, {"Name": "LowTemperatureDiamond", "Proportion": 21.0},
                                  {"Name": "Goslarite", "Proportion": 50.0}]}
    assert [name for name, _, _ in mining.rock_of(opal, rocks).over()] == ["Void Opal", "LowTemperatureDiamond"]
    assert mining.rock_of({"event": "ProspectedAsteroid", "Materials": [{"Name": 5}, {"Name": "Gold", "Proportion": "much"}, {"Name": "$;", "Proportion": 90.0}, 7]}, rocks).goods == ()


def rows_of(one):
    return [found[:2] for found in one.one.told().rows if found[0].startswith(("Rock", "and "))]


def test_a_rock_is_never_said_to_have_nothing():
    one = started()
    for materials, found in (
            # What miners keep and there is more of stands below their own good; not below one that is over its limit.
            ({"Platinum": 2.0, "Osmium": 44.0, "Bauxite": 50.0}, [("Rock: Platinum", "2%"), ("and Osmium", "44%")]),
            ({"Platinum": 30.0, "Osmium": 44.0}, [("Rock: Platinum", "30%")]),
            ({"Platinum": 12.0, "Osmium": 4.0}, [("Rock: Platinum", "12%")]),
            ({"Platinum": 12.0, "Bauxite": 40.0}, [("Rock: Platinum", "12%")]),
            # None of theirs: what miners keep, however much there is of what nobody does; and else what there is most of.
            ({"LowTemperatureDiamond": 33.0, "LiquidOxygen": 40.0}, [("Rock: LowTemperatureDiamond", "33%")]),
            ({"Bauxite": 20.0, "Coltan": 31.0}, [("Rock: Coltan", "31%")]),
            ({}, [])):
        assert rows_of(one.say(rock(**materials))) == found
    assert "Rock: Platinum 2%. and Osmium 44%." in one.say(rock(Platinum=2.0, Osmium=44.0)).lines()[0]


def test_the_longest_name_is_not_cut_in_the_panel():
    diamonds = {"Name": "LowTemperatureDiamond", "Name_Localised": "Low Temperature Diamonds", "Proportion": 33.4}
    for materials in ([diamonds], [{"Name": "Platinum", "Proportion": 2.0}, diamonds]):
        told = started().say({**ROCK, "Materials": materials}).one.told()
        texts = [item.text for item in panels.system_panel(panels.Told(mined=told)).items if isinstance(item, panels.Words)]
        assert any(text.endswith("Low Temperature Diamonds") for text in texts) and not any("…" in text for text in texts), texts


def test_what_miners_keep_is_the_pages_own_list():
    from shared_contracts.mined_goods import MINED
    assert mining.MINERS_KEEP == set(MINED)


SENT = "Mine: Ring A of planet 5. Keep: Low Temperature Diamonds, Osmium. Sell: Example Port"


def test_in_the_system_the_page_sent_them_to_its_good_is_worth_a_word():
    one, asked = started(), []
    one.one.sent_for = lambda number: asked.append(number) or SENT
    one.say(rock(LowTemperatureDiamond=33.0))
    assert asked == [1] and [(note.title, note.words) for note in one.notes] == [("LowTemperatureDiamond 33%", "What you came for, and 25% or more of it")]
    assert row(one, "Rock") == ("Rock: LowTemperatureDiamond", "33%", GREEN)
    # Less than that is grey, and the second good of its list is no reason for a note. Platinum is still theirs.
    one.say(rock(LowTemperatureDiamond=24.0), rock(Osmium=60.0), rock(Platinum=30.0))
    assert [note.title for note in one.notes[1:]] == ["Platinum 30%"] and one.notes[1].words == "Above your 25%"
    # Both at once are both named.
    assert one.say(rock(LowTemperatureDiamond=40.0, Platinum=30.0)).notes[-1].title == "LowTemperatureDiamond 40%, Platinum 30%"
    # Their own figure for it comes first, and with "none" there is no note.
    for typed, notes in (("Low Temperature Diamonds 40", []), ("Low Temperature Diamonds 30", ["Above your 30%"]), ("none", [])):
        own = limits(typed)
        own.one.sent_for = one.one.sent_for
        assert [note.words for note in own.say(rock(LowTemperatureDiamond=33.0)).notes] == notes


@pytest.mark.parametrize("words_, goods", [
    (SENT, ["Low Temperature Diamonds", "Osmium"]), ("Keep: Platinum", ["Platinum"]),
    ("Mine: Ring A of planet 5. Keep: Platinum, Palladium. Sell in Veyra", ["Platinum", "Palladium"]),
    ("Mine: Ring A of planet 5. Keep: Gold, Silver · my own note", ["Gold", "Silver"]), ("Mine: Ring A of planet 5 · Keep: Gold", []),
    ("Mine: Ring A of planet 5. Sell: Example Port", []), ("", []), ("Stratum Tectonicas on A 2, 172 M on average", []), ("Upkeep: Gold", []), ("Keep: , ", [])])
def test_what_the_words_of_a_stop_say_to_keep(words_, goods):
    assert mining.keeps(words_) == goods


# -- the panel and the guide ------------------------------------------------------------------------------------


def test_the_panel_while_they_mine(over_it):  # noqa: F811
    one = over_it.mining
    one.say(rock(Platinum=34.2), *[REFINED] * 6)
    one.now[0] += 360
    ship(one, platinum=81, drones=62)
    over_it.look()
    said = words(over_it.screen)
    assert said[0] == "Hold 143 of 256 t" and {"Limpets left", "62", "Rock: Platinum", "34%"} < set(said) and any("an hour" in text for text in said)
    assert words(over_it.screen, "edfinder-note-") == ["Platinum 34%", "Above your 25%"] and broken(over_it.screen) == []
    for item in panels.system_panel(panels.Told(mined=one.one.told())).items:
        if isinstance(item, panels.Words):
            assert item.x + panels.wide(item.text, item.size) <= panels.WIDTH and "…" not in item.text, item
    assert plugin.wiring._over_here() == (one.lines(), True)
    one.say({"event": "SupercruiseEntry"})
    over_it.look()
    assert "Hold 143 of 256 t" not in words(over_it.screen)


def test_the_guide_tells_of_it():
    guide = " ".join((PLUGIN.parent / "README.md").read_text(encoding="utf-8").split())
    part = guide[guide.index("### Mining for merits"):guide.index("### Before your SRV runs out of fuel")]
    for said in ("**While you mine**", "**Rocks worth mining**", "Platinum 25, core", "**none**", "five minutes", "ten minutes", "**Your hold is full**"):
        assert said in part, said
    assert mining.ROCKS_WORDS.startswith("Rocks worth mining, %") and mining.ROCKS_USUAL in mining.ROCKS_WORDS
