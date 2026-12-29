"""The tracker's lines drawn over the game (Haul, step 11): the plugin's
over_game.py, with a stand-in for the overlay plugin.

What must hold: nothing is loaded, asked or drawn unless the member has ticked it
and an overlay plugin is there; the lines are few, and stay in the left or the
right third of the screen whatever is chosen; only what changed is sent; they go
when the build is done, when the box is unticked and when EDMC stops; and an
overlay that fails or keeps a caller waiting is felt by nobody.

The stand-in answers the calls that EDMCModernOverlay and EDMCOverlay publish.
What either of them really draws is not tested, nor is the game.
"""
from __future__ import annotations

import sys
import threading
import types

import pytest

from edfinder_api import changes  # noqa: E402
from tests.test_plugin_tracker import (  # noqa: F401 - fixtures
    ALCOCK, FIRST, LEFT, NAMES, PORT, SECOND, WOMACK, Clock, Hauler, MEMBER, Widget, chosen, hauler, plugin, screen,
    sent, site, sums, tracker)

over = plugin.over_game
CANVAS, THIRD = over.WIDE, over.WIDE / 3


class Overlay:
    """An overlay as it answers: each line by its id until it is emptied."""
    MODERN = {"plugin": "EDMCModernOverlay", "version": "0.8.0"}

    def __init__(self, monkeypatch, modern=True, folder=None):
        self.shown, self.boxes, self.calls, self.made, self.groups, self.fails = {}, {}, [], 0, [], None
        # Every call as it came, for the contract (test_plugin_overlay_contract.py).
        self.came = []
        self.modern = modern
        module = types.ModuleType("edmcoverlay")
        module.Overlay = self.client
        if modern:
            # As version 0.9.2 has it: ``edmcoverlay`` passes its Overlay on, and not its name.
            inner = types.ModuleType("EDMCOverlay.edmcoverlay")
            inner.MODERN_OVERLAY_IDENTITY = self.MODERN
            module.Overlay = type("Overlay", (), {"__module__": "EDMCOverlay.edmcoverlay", "__new__": lambda cls: self.client()})
            monkeypatch.setitem(sys.modules, "EDMCOverlay.edmcoverlay", inner)
            api = types.ModuleType("overlay_plugin.overlay_api")
            api.define_plugin_group = lambda **told: self.groups.append(told)
            # Its own call, which says whether a message was taken; and the folder its files are in.
            self.asked, self.takes = [], True
            api.send_overlay_message = lambda message: self.asked.append(dict(message)) or self.takes
            api.__file__ = str(folder / "overlay_plugin" / "overlay_api.py") if folder is not None else "nowhere/overlay_plugin/overlay_api.py"
            monkeypatch.setitem(sys.modules, "overlay_plugin", types.ModuleType("overlay_plugin"))
            monkeypatch.setitem(sys.modules, "overlay_plugin.overlay_api", api)
        monkeypatch.setitem(sys.modules, "edmcoverlay", module)

    def client(self):
        self.made += 1
        return self

    def send_message(self, msgid, text, color, x, y, ttl=4, size="normal"):
        if self.fails:
            raise self.fails
        assert (size == "normal" or self.modern and size in ("large", "huge")) and 0 < ttl <= 60 and color.startswith("#")
        self.calls.append(msgid)
        self.came.append(("message", {"id": msgid, "text": text, "color": color, "x": x, "y": y, "ttl": ttl, "size": size}))
        if text:
            self.shown[msgid] = (text, color, x, y)
        else:
            self.shown.pop(msgid, None)
            self.boxes.pop(msgid, None)

    def send_shape(self, shapeid, shape, color, fill, x, y, w, h, ttl):
        if self.fails:
            raise self.fails
        assert self.modern and shape == "rect" and 0 < ttl <= 60 and w > 0 and h > 0
        assert all(type(one) is int for one in (x, y, w, h))
        self.calls.append(shapeid)
        self.came.append(("shape", {"id": shapeid, "shape": shape, "color": color, "fill": fill, "x": x, "y": y, "w": w, "h": h, "ttl": ttl}))
        self.boxes[shapeid] = (color, fill, x, y, w, h)

    def rows(self):
        """What is on the screen, row by row, as it is read."""
        by_row = {}
        for text, _, x, y in self.shown.values():
            by_row.setdefault(y, []).append((x, text))
        return [" | ".join(text for _, text in sorted(by_row[y])) for y in sorted(by_row)]


@pytest.fixture
def overlay(monkeypatch):
    """The older one, which is given plain lines. The panels are in test_plugin_panels.py."""
    return Overlay(monkeypatch, modern=False)


@pytest.fixture
def game(hauler, overlay, monkeypatch):  # noqa: F811
    """The tracker with its window closed and the lines over the game switched on."""
    hauler.tracker.opened(False)
    hauler.running = True
    lines = over.OverGame(hauler.tracker, lambda: True, lambda: hauler.running, hauler.clock)
    hauler.tracker.over = lines
    monkeypatch.setattr(lines, "thread", types.SimpleNamespace(is_alive=lambda: True))
    lines.choose(True)
    lines.one_round()
    return lines


def look(hauler, seconds=1.0):  # noqa: F811
    hauler.clock.now += seconds
    return hauler.tracker.over.one_round()


def test_a_few_lines_what_to_load_and_what_is_still_to_be_fetched(game, hauler, overlay):  # noqa: F811
    assert overlay.rows() == [
        "Womack Landing 24%", "Next load: CMM Composite 784 t", "Left | Ship | Carrier",
        "CMM Composite | 4,368", "Steel | 4,302 | 1,200", "Titanium | 4,150", "Liquid oxygen | 1,703",
        "Aluminium | 502"]
    # Polymers are left out: the carrier has them all.
    assert LEFT["polymers"] > LEFT["aluminium"]
    hauler.dock()
    hauler.open_market(sold={"titanium": 5000, "copper": 900})
    look(hauler)
    rows = overlay.rows()
    assert rows[1] == "Buy here: Titanium 784 t" and rows[3:6] == [
        "> Titanium | 4,150", "> Copper | 234", "CMM Composite | 4,368"]
    # Marked by more than a colour, and with one that stands out.
    assert {colour for text, colour, *_ in overlay.shown.values() if text.startswith(">")} == {over.ON_NOTHING[1]}


def test_off_to_start_with_and_then_nothing_is_loaded_or_asked(site, tmp_path, overlay):  # noqa: F811
    member = Hauler(site, tmp_path, is_open=False)
    lines = member.tracker.over = over.OverGame(member.tracker, lambda: True, lambda: True, member.clock)
    lines.begin()
    member.dock(WOMACK)
    member.later(100)
    assert lines.thread is None and member.asked == [] and overlay.made == 0 and not lines.on()


def test_without_an_overlay_plugin_nothing_is_said_or_done(site, tmp_path, monkeypatch):  # noqa: F811
    member = Hauler(site, tmp_path, is_open=False)
    lines = member.tracker.over = over.OverGame(member.tracker, clock=member.clock)
    monkeypatch.setitem(sys.modules, "edmcoverlay", None)
    lines.choose(True)
    member.dock(WOMACK)
    member.later(100)
    assert not over.found() and lines.thread is None and member.asked == []
    menu, held = Widget(), []
    lines.menu(menu, None, held, None)
    assert menu.entries == [] and held == []


def test_it_is_looked_for_only_when_edmc_has_loaded_its_plugins(hauler):  # noqa: F811
    looked = []
    lines = over.OverGame(hauler.tracker, lambda: looked.append(1) or True, lambda: False, hauler.clock)
    hauler.config.set(over.ON_SETTING, over.YES)
    assert not lines.on() and looked == []
    lines.begin()
    assert lines.on() and lines.on() and looked == [1]
    lines.stop()
    lines.thread.join(5)
    assert not lines.thread.is_alive()


def test_with_the_window_closed_the_figures_are_still_asked_for(game, hauler, overlay):  # noqa: F811
    asked = len(hauler.asked)
    sent(hauler, kept=1)
    hauler.later()
    assert len(hauler.asked) == asked + 1
    game.choose(False)
    sent(hauler, kept=1)
    hauler.later(100)
    assert len(hauler.asked) == asked + 1


def test_only_what_changed_is_sent_and_all_of_it_now_and_then(game, hauler, overlay):  # noqa: F811
    overlay.calls.clear()
    for _ in range(10):
        look(hauler)
    assert overlay.calls == []
    hauler.line("MarketBuy", {"Cargo": {"steel": 184}})
    look(hauler)
    assert sorted(overlay.calls) == ["edfinder-tracker-good1-2", "edfinder-tracker-load0"]
    overlay.calls.clear()
    look(hauler, over.AGAIN_SECONDS)
    # Before the overlay takes them away by itself.
    assert set(overlay.calls) == set(overlay.shown) and over.AGAIN_SECONDS + 5 < over.LINE_SECONDS
    assert len(overlay.shown) <= 30


@pytest.mark.parametrize("side", [over.LEFT, over.RIGHT])
def test_it_never_leaves_its_third_of_the_screen(game, hauler, overlay, side):  # noqa: F811
    for across in range(-9, 10):
        for down in range(-20, 21):
            game.move_to(over.Place(side, across, down))
            left, top = game.place().corner()
            assert (left >= 0 and left + over.BLOCK_WIDE <= THIRD) if side == over.LEFT else (
                left >= CANVAS - THIRD and left + over.BLOCK_WIDE <= CANVAS)
            assert 0 < top and top + 10 * over.LINE_HIGH < over.HIGH
    look(hauler)
    left, top = game.place().corner()
    # Eight to a letter is what the older overlay reckons with.
    assert overlay.shown and all(
        left <= x and x + 8 * len(text) <= left + over.BLOCK_WIDE and top <= y for text, _, x, y in overlay.shown.values())


def test_long_words_are_cut_to_the_block(game, hauler, overlay):  # noqa: F811
    told = tracker.Answer({
        "builds": [{"market_id": 1, "name": "An Extraordinarily Long Name For One Orbital Outpost", "progress": 0.5,
                    "counted": True}], "left_t": 30, "progress": 0.5, "carriers": [], "goods": [
            {"symbol": str(n), "name": "Medical Diagnostic Equipment", "left": 10, "to_buy": 10, "by_carrier": {}}
            for n in range(9)]})
    with hauler.tracker.lock:
        hauler.tracker.answer = told
        hauler.tracker.changes += 1
    look(hauler)
    rows = overlay.rows()
    assert rows[0] == "An Extraordinarily Long Name For… 50%" and rows[1].startswith("Next load: Medical")
    assert len(rows) == 1 + over.LOAD_LINES + 1 + over.GOODS_MAX and rows[-1] == "Medical Diagnostic E… | 10"
    assert rows[over.LOAD_LINES + 1] == "Left | Ship"


def test_moving_it_sends_it_again_in_its_new_place(game, hauler, overlay):  # noqa: F811
    before = dict(overlay.shown)
    game.nudge(1, 2)
    look(hauler)
    assert {name: (text, colour, x - 20, y - 80) for name, (text, colour, x, y) in overlay.shown.items()} == before
    game.move_to(over.Place(over.RIGHT, 0, 0))
    look(hauler)
    assert max(x for _, _, x, _ in overlay.shown.values()) > CANVAS - THIRD
    game.nudge(-3, 0)
    assert game.place().across == 0
    hauler.config.set(over.MOVED_SETTING, "what?")
    assert game.place().corner() == over.Place(over.RIGHT).corner()


def test_gone_when_the_build_is_done_and_not_another_in_its_place(game, hauler, overlay, site):  # noqa: F811
    hauler.line(plugin.DEPOT, MarketID=WOMACK)
    hauler.later()
    look(hauler)
    assert overlay.rows()[0] == "Womack Landing 24%"
    site.haul = {"listed": (SECOND,)}
    changes.tell(MEMBER, changes.HAUL)
    sent(hauler, kept=1)
    hauler.later()
    look(hauler)
    # The window goes on with the other build; the lines over the game are gone.
    assert hauler.shows().title == "Alcock Reach" and overlay.shown == {}
    hauler.line(plugin.DEPOT, MarketID=ALCOCK)
    hauler.later()
    look(hauler)
    assert overlay.rows()[0] == "Alcock Reach 90%"


def test_gone_when_it_is_switched_off_and_when_edmc_stops(hauler, overlay):  # noqa: F811
    lines = hauler.tracker.over = over.OverGame(hauler.tracker, lambda: True, lambda: True, hauler.clock)
    lines.choose(True)
    for end in (lambda: lines.choose(False), hauler.tracker.stop):
        for _ in range(500):
            if len(overlay.shown) > 10:
                break
            threading.Event().wait(0.01)
        assert overlay.shown
        end()
        lines.thread.join(5)
        assert not lines.thread.is_alive() and overlay.shown == {}
        lines.choose(True)
    # EDMC is closing: nothing is started again.
    assert not lines.thread.is_alive()


def test_without_the_game_the_overlay_is_left_alone(game, hauler, overlay):  # noqa: F811
    hauler.running = False
    overlay.calls.clear()
    assert look(hauler) == over.NO_GAME_SECONDS and overlay.calls == []
    # It went with the game, so all of it is sent when the game is back.
    hauler.running = True
    look(hauler)
    assert set(overlay.calls) == set(overlay.shown)


def test_an_overlay_that_fails_is_left_alone_for_longer_each_time(game, hauler, overlay):  # noqa: F811
    overlay.fails = OSError("refused")
    hauler.line("MarketBuy", {"Cargo": {"steel": 184}})
    waits = [look(hauler)]
    for _ in range(3):
        waits.append(look(hauler, waits[-1]))
    assert waits == [30.0, 60.0, 300.0, 300.0]
    overlay.fails, overlay.calls = None, []
    assert look(hauler, 100) == pytest.approx(200) and overlay.calls == []
    look(hauler, 200)
    assert overlay.made == 5 and set(overlay.calls) == set(overlay.shown)


def test_the_menu_offers_it_and_its_place_only_once_it_is_on(screen, overlay, monkeypatch):  # noqa: F811
    config, options = screen.hauler.config, screen.window.menus[1][1]
    lines = screen.hauler.tracker.over = over.OverGame(screen.hauler.tracker, lambda: True, lambda: False, Clock(5.0))
    monkeypatch.setattr(lines, "thread", types.SimpleNamespace(is_alive=lambda: True))
    lines.begin()
    options["postcommand"]()
    assert "On the left" not in [entry["label"] for entry in options.entries]
    chosen(options, "Draw it over the game")
    assert config.get_str(over.ON_SETTING) == over.YES
    chosen(options, "On the right")
    chosen(options, "Down a bit")
    chosen(options, "A bit to the left")
    now = lines.place()
    assert (now.side, now.across, now.down) == (over.RIGHT, 1, 1)
    chosen(options, "Back to the edge")
    chosen(options, "Up a bit")
    now = lines.place()
    assert (now.side, now.across, now.down) == (over.RIGHT, 0, 0)
    chosen(options, "Draw it over the game")
    assert not lines.on()


def test_the_plugin_gives_it_the_tracker_and_the_guide_says_how(monkeypatch):
    assert over.plugin_name == tracker.plugin_name and FIRST["MarketID"] == WOMACK and PORT and NAMES
    guide = " ".join((plugin.Path(plugin.__file__).parent / "README.md").read_text(encoding="utf-8").split())
    for said in ("Draw it over the game", "On the left", "On the right", "Up a bit", "Down a bit", "EDMCModernOverlay"):
        assert said in guide, said
