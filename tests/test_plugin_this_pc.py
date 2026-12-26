"""What EDMC's window says of this PC: what it sends, what only another PC of the member's sends,
and where to sell what is on board (the plugin's edfinder_this_pc.py, edfinder_unsold.py and
edfinder_window.py).

What must hold: the line says each box as it is; nothing is offered but what ED-Finder says
another PC sends and this one does not; nothing is ticked without the button, and the button ticks
what its line names and no more; what a member unticked, or left, is not said again; and a place to
sell is named only while the samples are, from what can be read.

EDMC, Tk and the site are stand-ins here; tests/test_your_pcs.py and tests/test_plugin_unsold.py
hold the site's half.
"""
from __future__ import annotations

import types

import pytest

from tests.test_edmc_plugin import MY_FID, FakeConfig, plugin
from tests.test_plugin_newer import Button, edmc  # noqa: F401 - a fixture

wiring = plugin.wiring
YES, KINDS = plugin.YES, ("exploration", "place", "carrier")
BOX = {"exploration": plugin.EXPLORE_SETTING, "place": plugin.PLACE_SETTING, "carrier": plugin.CARRIER_SETTING}


def this_pc(ticked=(), **saved):
    config, on, told = FakeConfig(**saved), set(ticked), []
    pc = plugin.ThisPC(lambda: config, lambda: {kind: kind in on for kind in KINDS}, lambda: told.append(1))
    pc.on, pc.changes = on, told
    return pc


# -- the line --------------------------------------------------------------------------------------


@pytest.mark.parametrize("ticked, last, waiting, line", [
    (KINDS, None, 0, "This PC sends: builds, exploration, your system, your carrier"),
    (["place"], "22:41", 0, "This PC sends: builds, your system · not: exploration, your carrier · last 22:41"),
    ([], "22:41", 1, "This PC sends: builds · not: exploration, your system, your carrier · 1 line waiting · last 22:41"),
    (KINDS, None, 3120, "This PC sends: builds, exploration, your system, your carrier · 3,120 lines waiting")])
def test_the_line_says_what_goes_and_what_does_not(ticked, last, waiting, line):
    assert this_pc(ticked).line(last, waiting) == line


# -- what another PC sends ----------------------------------------------------------------------------


def test_only_what_another_pc_sends_and_this_one_does_not_is_offered():
    pc = this_pc(["place"])
    assert pc.asks() and pc.offer() == ""
    pc.told(["exploration", "place", "something new"])
    assert pc.missing() == ["exploration"] and pc.changes == [1]
    assert pc.offer() == ("Another PC of yours also sends your exploration (jumps, scans, mapping, samples, codex entries, "
                          "sales and deaths). This one does not.")
    pc.told(["exploration", "place"])
    assert pc.changes == [1]
    pc.told(["exploration", "carrier"])
    assert pc.offer().count(" and where your fleet carrier is. This one") == 1
    for nothing in (None, "exploration", {}, []):
        pc.told(nothing)
        assert pc.offer() == ""


def test_what_is_left_or_unticked_on_purpose_is_not_said_again_until_it_is_ticked():
    pc = this_pc(["place"])
    pc.told(list(KINDS))
    pc.leave(pc.missing())
    assert pc.missing() == [] and not pc.asks()
    # The tick of another box is taken out in the settings: that is meant.
    before = pc.ticked()
    pc.on.clear()
    pc.chosen(before)
    assert pc.missing() == [] and pc.left() == set(KINDS)
    # Ticked and saved, and later gone some other way: then it is worth a word again.
    before = pc.ticked()
    pc.on.add("exploration")
    pc.chosen(before)
    pc.on.clear()
    assert pc.missing() == ["exploration"] and pc.asks()


def test_a_pc_that_sends_all_asks_nothing():
    assert not this_pc(KINDS).asks() and this_pc(["exploration", "place"]).asks()


# -- in EDMC's window -----------------------------------------------------------------------------------


@pytest.fixture
def window(edmc, monkeypatch):  # noqa: F811
    config = wiring._config()
    pc = plugin.ThisPC(lambda: config, wiring._ticked, plugin.having("_this_pc_changed")[0]._this_pc_changed)
    monkeypatch.setattr(wiring, "_this_pc", pc)
    monkeypatch.setattr(wiring, "_unsold", plugin.Unsold())
    monkeypatch.setattr(wiring, "_life", types.SimpleNamespace(shown_fid=lambda: MY_FID, lines=lambda: [], done_in=lambda: None))
    edmc.start()

    def said(name):
        widget = edmc.ui[name]
        return edmc.ui.get(name + "_text", widget)["text"].replace("\u00a0", " ") if widget.shown else None
    return types.SimpleNamespace(pc=pc, config=config, said=said, ui=edmc.ui, edmc=edmc)


def test_the_window_offers_it_and_the_button_ticks_that_and_nothing_else(window):
    assert window.said("sends") == "This PC sends: builds · not: exploration, your system, your carrier"
    assert window.said("offer") is None
    window.pc.told(["exploration", "carrier"])
    assert window.said("offer").startswith("Another PC of yours also sends your exploration (")
    # Until the button is pressed nothing is ticked.
    assert not any(window.config.get_str(name) == YES for name in BOX.values())
    Button.made[plugin.TICK_HERE]()
    assert {kind: window.config.get_str(name) == YES for kind, name in BOX.items()} == {
        "exploration": True, "place": False, "carrier": True}
    # The words above it name deaths and codex entries, so these go too, and no line asks for them again.
    choice = plugin.ExploreChoice(lambda: window.config)
    assert choice.deaths() and choice.codex() and not choice.must_say()
    assert window.said("offer") is None
    assert window.said("sends") == "This PC sends: builds, exploration, your carrier · not: your system"
    assert "Send past journals" in window.ui["status"]["text"]


def test_leaving_it_ticks_nothing_and_is_remembered(window):
    window.pc.told(["exploration"])
    Button.made[plugin.LEAVE_IT]()
    assert window.said("offer") is None and not window.config.get_str(BOX["exploration"])
    window.edmc.start()
    window.pc.told([])
    window.pc.told(["exploration"])
    assert window.said("offer") is None


def test_without_a_key_only_the_line_about_the_key_is_there(window):
    window.config.set(plugin.KEY_SETTING, "")
    window.edmc.start()
    window.pc.told(["exploration"])
    assert window.said("sends") is None and window.said("offer") is None
    assert window.ui["status"]["text"] == "Add your key in Settings"


def test_the_sender_says_when_something_was_taken_and_what_waits():
    answers = [200, OSError("no way")]

    def post(*_):
        answer = answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer
    sender = plugin.Sender(post, lambda: ("edfp_key", "https://ed-finder.test"), lambda text: None)
    sender.wait_before_retry = lambda asked=None: None
    assert sender.taken_at is None and sender.stuck() == 0
    sender.add(MY_FID, {"event": "MarketBuy", "timestamp": "2026-12-26T12:00:00Z"}, None)
    # On its way: nothing is stuck.
    assert sender.stuck() == 0
    sender.send_waiting()
    assert len(sender.taken_at) == 5 and sender.stuck() == 0
    sender.add(MY_FID, {"event": "MarketBuy", "timestamp": "2026-12-26T12:01:00Z"}, None)
    sender.send_waiting()
    assert sender.stuck() == 1


# -- where to sell --------------------------------------------------------------------------------------------


NEAR = {"station": "Abraham Lincoln", "system": "Sol", "distance_ly": 14.4, "distance_to_arrival_ls": 496.0, "largest_pad": "L"}
SMALL = {**NEAR, "station": "Test Outpost", "system": "Achenar", "distance_ly": 3.26, "distance_to_arrival_ls": 25_940.2,
         "largest_pad": "M"}
WORTH = {"worth_cr": 190_000_000, "samples": 2, "as_of": "2026-12-26T12:00:00+00:00"}


@pytest.mark.parametrize("told, words", [
    (NEAR, "Abraham Lincoln, Sol · 14 ly"), (SMALL, "Test Outpost, Achenar · 3.3 ly, 25,940 ls out · no large pad"),
    ({**NEAR, "distance_ly": 0, "distance_to_arrival_ls": None, "largest_pad": None}, "Abraham Lincoln, Sol · in this system"),
    ({**NEAR, "distance_ly": 3118.2, "largest_pad": "S"}, "Abraham Lincoln, Sol · 3,118 ly · small pads only"),
    *((odd, None) for odd in (None, "Sol", {}, {**NEAR, "system": ""}, {**NEAR, "station": 5}, {**NEAR, "distance_ly": None},
                              {**NEAR, "distance_ly": True}, {**NEAR, "distance_ly": -1}))], ids=str)
def test_a_place_to_sell_in_words(told, words):
    found = plugin.buyer(told)
    assert (found and found.words()) == words


def test_it_is_named_only_while_the_samples_are():
    unsold = plugin.Unsold()
    unsold.told(MY_FID, {**WORTH, "worth_cr": 99_000_000, "sell_at": NEAR})
    assert unsold.where(MY_FID) == () == unsold.where(None)
    unsold.told(MY_FID, {**WORTH, "sell_at": SMALL, "sell_at_large_pad": NEAR})
    assert [one.system for one in unsold.where(MY_FID)] == ["Achenar", "Sol"]
    unsold.happened(MY_FID, plugin.having("seconds_of")[0].seconds_of("2026-12-26T12:30:00Z"), None)
    assert unsold.where(MY_FID) == ()
    # An ED-Finder that could not find one.
    unsold.told(MY_FID, {**WORTH, "as_of": "2026-12-26T12:31:00+00:00", "sell_at": None})
    assert unsold.words(MY_FID) == "190 M" and unsold.where(MY_FID) == ()


def test_the_window_says_where_and_copies_the_system(window, monkeypatch):
    copied = []
    monkeypatch.setattr(window.ui["frame"], "clipboard_clear", copied.clear, raising=False)
    monkeypatch.setattr(window.ui["frame"], "clipboard_append", copied.append, raising=False)
    show = plugin.having("_show_unsold")[0]._show_unsold
    wiring._unsold.told(MY_FID, {**WORTH, "sell_at": SMALL, "sell_at_large_pad": NEAR})
    show()
    # Not where deaths are not sent: what was lost with one may be counted.
    assert window.said("unsold") is None
    plugin.ExploreChoice(lambda: window.config).choose(True)
    show()
    assert window.said("unsold") == ("Unsold samples on board: 190 M\nSell at Test Outpost, Achenar · 3.3 ly, 25,940 ls out · "
                                     "no large pad\nLarge pad: Abraham Lincoln, Sol · 14 ly")
    window.ui["unsold_copy"]["command"]()
    assert copied == ["Achenar"] and window.ui["unsold_copy"]["text"] == "Copied"
    window.ui["unsold_copy_large"]["command"]()
    assert copied == ["Sol"]
    # Another one is the nearest now.
    wiring._unsold.told(MY_FID, {**WORTH, "sell_at": NEAR})
    show()
    assert window.ui["unsold_copy"]["text"] == "Copy name" and not window.ui["unsold_copy_large"].shown
    wiring._unsold.told(MY_FID, None)
    show()
    assert window.said("unsold") is None
