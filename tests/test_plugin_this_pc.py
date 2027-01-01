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
    config, on = FakeConfig(**saved), set(ticked)
    pc = plugin.ThisPC(lambda: config, lambda: {kind: kind in on for kind in KINDS})
    pc.on = on
    return pc


# -- the line --------------------------------------------------------------------------------------


@pytest.mark.parametrize("ticked, last, waiting, line", [
    # All of it goes: the status line above says so, and this one is not there.
    (KINDS, "22:41", 0, ""),
    (["place"], "22:41", 0, "This PC sends: builds, your location\nNot sent from here: exploration, carrier location"),
    ([], "22:41", 1, "1 line still to send, last sent at 22:41\nThis PC sends: builds\nNot sent from here: exploration, your location, carrier location"),
    (KINDS, None, 3120, "3,120 lines still to send")])
def test_the_line_says_what_does_not_go_and_what_waits(ticked, last, waiting, line):
    assert this_pc(ticked).line(last, waiting) == line


# -- what another PC sends ----------------------------------------------------------------------------


def test_only_what_another_pc_sends_and_this_one_does_not_is_offered():
    pc = this_pc(["place"])
    assert pc.asks() and pc.offer(pc.missing()) == ""
    pc.told(["exploration", "place", "something new"])
    assert pc.missing() == ["exploration"]
    assert pc.offer(pc.missing()) == (
        "In the last 30 days ED-Finder was also sent your exploration (jumps and which of them were boosted, scans, mapping, "
        "samples, codex entries, sales, deaths, and the game's count of samples sold and ships lost). This PC does not send that now.")
    pc.told(["exploration", "carrier"])
    assert pc.offer(pc.missing()).count(" and where your fleet carrier is. This PC") == 1
    for nothing in (None, "exploration", {}, []):
        pc.told(nothing)
        assert pc.offer(pc.missing()) == ""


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
    pc = plugin.ThisPC(lambda: config, wiring._ticked)
    monkeypatch.setattr(wiring, "_this_pc", pc)
    monkeypatch.setattr(wiring, "_unsold", plugin.Unsold())
    monkeypatch.setattr(wiring, "_life", types.SimpleNamespace(shown_fid=lambda: MY_FID, looked=lambda: (None, [], 0, ""), worth_mapping=lambda: ("", ""), told=False, done_in=lambda: None))
    edmc.start()

    def hears(*kinds):
        """ED-Finder's answer; the window looks two seconds later."""
        pc.told(list(kinds))
        edmc.ui["frame"].waiting[-1]()

    def said(name):
        widget = edmc.ui[name]
        return edmc.ui.get(name + "_text", widget)["text"].replace("\u00a0", " ") if widget.shown else None
    return types.SimpleNamespace(pc=pc, config=config, said=said, ui=edmc.ui, edmc=edmc, hears=hears)


def test_the_window_offers_it_and_the_button_ticks_that_and_nothing_else(window):
    assert window.said("sends") == "This PC sends: builds\nNot sent from here: exploration, your location, carrier location"
    assert window.said("offer") is None
    window.hears("exploration", "carrier")
    assert window.said("offer").startswith("In the last 30 days ED-Finder was also sent your exploration (")
    # Until the button is pressed nothing is ticked.
    assert not any(window.config.get_str(name) == YES for name in BOX.values())
    Button.made[plugin.TICK_HERE]()
    assert {kind: window.config.get_str(name) == YES for kind, name in BOX.items()} == {
        "exploration": True, "place": False, "carrier": True}
    # The words above it name deaths and codex entries, so these go too, and no line asks for them again.
    choice = plugin.ExploreChoice(lambda: window.config)
    assert choice.deaths() and choice.codex() and not choice.must_say()
    assert window.said("offer") is None
    assert window.said("sends") == "This PC sends: builds, exploration, carrier location\nNot sent from here: your location"
    assert "Send past journals" in window.ui["status"]["text"]


@pytest.mark.parametrize("button", [plugin.TICK_HERE, plugin.LEAVE_IT])
def test_a_button_is_for_what_its_line_says_and_not_for_what_came_in_since(window, button):
    window.hears("carrier")
    window.pc.told(["carrier", "exploration"])
    Button.made[button]()
    assert not window.config.get_str(BOX["exploration"]) and "exploration" not in window.pc.left()
    assert window.said("offer").startswith("In the last 30 days ED-Finder was also sent your exploration (")


def test_the_thread_that_hears_of_it_never_wakes_the_window(window, monkeypatch):
    """Tk's event_generate waits for the main thread, and that may wait for the stops' lock (seen
    with a real Tk: EDMC hung)."""
    def woken(*_, **__):
        raise AssertionError("the window was woken")
    monkeypatch.setattr(window.ui["frame"], "event_generate", woken, raising=False)
    window.pc.told(["exploration"])


def test_leaving_it_ticks_nothing_and_is_remembered(window):
    window.hears("exploration")
    Button.made[plugin.LEAVE_IT]()
    assert window.said("offer") is None and not window.config.get_str(BOX["exploration"])
    # Nor by the line that comes with a finished sample.
    assert not plugin.ExploreChoice(lambda: window.config).may_say_not_sent()
    window.edmc.start()
    window.hears()
    window.hears("exploration")
    assert window.said("offer") is None


def test_without_a_key_only_the_line_about_the_key_is_there(window):
    window.config.set(plugin.KEY_SETTING, "")
    window.edmc.start()
    window.hears("exploration")
    assert window.said("sends") is None and window.said("offer") is None
    assert window.ui["status"]["text"] == plugin.NOT_CONNECTED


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
    (NEAR, "Abraham Lincoln, Sol · 14 ly"), (SMALL, "Test Outpost, Achenar · 3.3 ly, 25,940 ls from the star · no large pad"),
    ({**NEAR, "distance_ly": 0, "distance_to_arrival_ls": None, "largest_pad": None}, "Abraham Lincoln, Sol · in this system"),
    # The member's own carrier, as ED-Finder names it.
    ({"station": "your carrier ABC-011 (leaves in 12 min)", "system": "Achenar", "distance_ly": 3.3, "distance_to_arrival_ls": None,
      "largest_pad": "L"}, "your carrier ABC-011 (leaves in 12 min), Achenar · 3.3 ly"),
    ({**NEAR, "distance_ly": 3118.2, "largest_pad": "S"}, "Abraham Lincoln, Sol · 3,118 ly · small pads only"),
    *((odd, None) for odd in (None, "Sol", {}, {**NEAR, "system": ""}, {**NEAR, "station": 5}, {**NEAR, "distance_ly": None},
                              {**NEAR, "distance_ly": True}, {**NEAR, "distance_ly": -1}))], ids=str)
def test_a_place_to_sell_in_words(told, words):
    found = plugin.buyer(told)
    assert (found and found.words()) == words


def test_only_the_game_says_whether_they_are_in_its_system_and_a_jump_ends_how_far_it_was():
    """ED-Finder can be a jump behind, or not have the system they are in."""
    achenar, sol, beyond = ({"name": name, "number": number} for name, number in (("Achenar", 164098653), ("Sol", 10477373803), ("Colonia", 3238296097059)))
    flight = "25,940 ls from the star · no large pad"
    small = plugin.buyer(SMALL, "10477373803")
    # EDMC has not said where they are yet; they are where ED-Finder has them; and they are there.
    assert small.seen_from({}).words() == small.seen_from(sol).words() == "Test Outpost, Achenar · 3.3 ly, " + flight
    assert small.seen_from(achenar).words() == "Test Outpost, Achenar · in this system, " + flight
    # They have jumped on: not a word of how far it is, until it is known from there.
    assert small.seen_from(beyond).words() == "Test Outpost, Achenar · " + flight
    # It was in the system they have left. An older ED-Finder does not say which one it means.
    for left in (plugin.buyer({**NEAR, "distance_ly": 0}, "10477373803"), plugin.buyer({**NEAR, "distance_ly": 0})):
        assert left.seen_from(sol).far == "in this system" and left.seen_from(beyond).words() == "Abraham Lincoln, Sol"
    assert plugin.buyer(NEAR).seen_from(beyond).far == "14 ly"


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
    assert window.said("unsold") == ("Samples on board: 190 M\nSell at Test Outpost, Achenar · 3.3 ly, 25,940 ls from the star · "
                                     "no large pad\nNearest with a large pad: Abraham Lincoln, Sol · 14 ly")
    window.ui["unsold_copy"]["command"]()
    assert copied == ["Achenar"] and window.ui["unsold_copy"]["text"] == "Copied Achenar"
    window.ui["unsold_copy_large"]["command"]()
    assert copied == ["Sol"]
    # Another one is the nearest now.
    wiring._unsold.told(MY_FID, {**WORTH, "sell_at": NEAR})
    show()
    assert window.ui["unsold_copy"]["text"] == "Copy Sol" and not window.ui["unsold_copy_large"].shown
    # The nearest has no large pad, and one in the same system has: one name, one key.
    wiring._unsold.told(MY_FID, {**WORTH, "sell_at": SMALL, "sell_at_large_pad": {**NEAR, "system": "Achenar"}})
    show()
    assert "Nearest with a large pad: Abraham Lincoln, Achenar" in window.said("unsold")
    assert window.ui["unsold_copy"]["text"] == "Copy Achenar" and not window.ui["unsold_copy_large"].shown
    # While the trip's next stop is that place, the stop has said it, with its key.
    trip = types.SimpleNamespace(on_trip=lambda: True, said=lambda: plugin.route.Said("Next stop 3 of 3: Sol", buy="Sell samples and scans at your carrier ABC-011", system="Sol"),
                                 copy_next=lambda: None, just_came=lambda: None, done_here=lambda: None, trips_next=lambda: None)
    mine = {**NEAR, "station": "Your carrier ABC-011 (leaves in 12 min)"}
    monkeypatch.setattr(wiring, "_route", trip)
    wiring._unsold.told(MY_FID, {**WORTH, "sell_at": mine})
    show()
    assert window.said("unsold") == "Samples on board: 190 M" and not window.ui["unsold_copy"].shown
    # Another place in the same system is named, and that system has a key above; one elsewhere has its own.
    wiring._unsold.told(MY_FID, {**WORTH, "sell_at": NEAR})
    show()
    assert "Sell at Abraham Lincoln, Sol" in window.said("unsold") and not window.ui["unsold_copy"].shown
    wiring._unsold.told(MY_FID, {**WORTH, "sell_at": SMALL, "sell_at_large_pad": mine})
    show()
    # Also where the stop is the one with the large pad: no second place beside it.
    assert window.said("unsold") == "Samples on board: 190 M" and not window.ui["unsold_copy"].shown and not window.ui["unsold_copy_large"].shown
    monkeypatch.setattr(wiring, "_route", None)
    wiring._unsold.told(MY_FID, {**WORTH, "sell_at": mine})
    show()
    assert "Sell at your carrier ABC-011 (leaves in 12 min), Sol · 14 ly" in window.said("unsold") and window.ui["unsold_copy"].shown
    # Docked where they are bought: no other place is named.
    wiring._watcher.buys_samples = True
    show()
    assert window.said("unsold") == "Samples on board: 190 M\nSell them here" and not window.ui["unsold_copy"].shown
    # Under the sum: why it may be too much.
    wiring._unsold.told(MY_FID, {**WORTH, "sell_at": NEAR, "not_sent_from": ["laptop", "old PC"]})
    show()
    assert window.said("unsold") == ('Samples on board: 190 M\nSome may be sold: what you did on "laptop", "old PC" was not sent\n'
                                     "Sell them here")
    wiring._watcher.buys_samples = False
    wiring._unsold.told(MY_FID, None)
    show()
    assert window.said("unsold") is None
