"""How the ED-Finder tab in EDMC's settings is laid out (apps/edmc-plugin/EDFinder/edfinder_settings_page.py).

What must hold: no row of the tab is longer than its longest row was before the SRV's box came
(the box with its two figures beside it made the settings 1,052 pixels wide); every box has one
plain line under it, set in; the figures that belong to a box are set in under its line; the
figure for the planets stands at the edge and says that it is about the planets; and "Saved ...
Ticked:" names every box that is ticked, each by words with no comma in them.

EDMC and Tk are stand-ins that keep where each thing was put. What it looks like is in the
pictures of the pull request, taken in the real EDMC.
"""
from __future__ import annotations

import os
import sys
import types

import pytest

os.environ.setdefault("CORS_ORIGINS", "https://plugin-tab-test.invalid")

from tests.test_edmc_plugin import FakeConfig, plugin  # noqa: E402

page = plugin.having("_save_all")[0]


class Var:
    def __init__(self, value=None):
        self.value = value

    def get(self):
        return self.value

    def set(self, value):
        self.value = value


class Thing:
    """Stands in for any widget: what it is, its options, where it was put, and what was put in it."""
    kind = ""

    def __init__(self, parent=None, *_, **options):
        self.parent, self.options, self.at, self.inside = parent, options, None, []
        if isinstance(parent, Thing):
            parent.inside.append(self)

    def grid(self, **at):
        self.at = at

    def __setitem__(self, name, value):
        self.options[name] = value

    def __getitem__(self, name):
        return self.options.get(name, "")

    def nothing(self, *_, **__):
        return None

    columnconfigure = bind = after = nothing

    def winfo_exists(self):
        return False

    @property
    def words(self) -> str:
        return str(self.options.get("text", ""))

    def letters(self) -> int:
        """How long it is along its row, counted in letters: a line that is wrapped does not count."""
        if self.kind == "Frame":
            # A frame can have rows of its own: the longest of them.
            longest: dict[int, int] = {}
            for one in self.inside:
                row = one.at.get("row", 0)
                longest[row] = longest.get(row, 0) + one.letters()
            return max(longest.values(), default=0)
        if self.kind == "EntryMenu":
            return int(self.options.get("width", 0))
        return 0 if self.options.get("wraplength") else len(self.words)


class Menu(Thing):
    kind = "OptionMenu"

    def __init__(self, parent, variable, first, *values, **options):
        super().__init__(parent, text=max(values, key=len), **options)


class Over:
    """Stands in for what draws over the game: only whether an overlay plugin is there."""
    solid_words = "How solid the panels are, % (empty: 80)"

    def __init__(self, there: bool):
        self.is_there, self.ticked, self.begun = there, True, False
        # The second panel, which starts unticked.
        self.way = types.SimpleNamespace(ticked=lambda: False)

    def there(self):
        return self.is_there

    def on(self):
        return self.ticked

    def choose(self, on):
        self.ticked = on

    def solid_typed(self):
        return ""

    def choose_solid(self, typed):
        return None

    def state(self):
        return ""


@pytest.fixture
def tab(monkeypatch):
    """``tab(overlay)`` opens EDMC's settings: the ED-Finder tab as it was laid out."""
    config = FakeConfig(**{plugin.KEY_SETTING: "edfp_key"})
    kinds = {name: type(name, (Thing,), {"kind": name}) for name in ("Frame", "Label", "EntryMenu", "Checkbutton", "Button")}
    tk = types.SimpleNamespace(**kinds, OptionMenu=Menu, W="w", EW="ew", LEFT="left", StringVar=lambda value="": Var(value),
                               IntVar=lambda value=0: Var(value))
    monkeypatch.setitem(sys.modules, "tkinter", tk)
    monkeypatch.setitem(sys.modules, "myNotebook", tk)
    ui: dict = {}
    for file in plugin.files:
        for name, value in (("_ui", ui), ("_config", lambda: config)):
            if hasattr(file, name):
                monkeypatch.setattr(file, name, value)
    for name in ("_sender", "_target", "_tracker", "_route", "_newer", "_this_pc", "_life"):
        monkeypatch.setattr(plugin.wiring, name, None)
    monkeypatch.setattr(plugin.wiring, "_srv", plugin.Srv(lambda: config))
    monkeypatch.setattr(plugin.wiring, "_mining", plugin.Mining(lambda: config, lambda: None))
    monkeypatch.setattr(plugin.wiring, "scaled", lambda parent, wide: wide)
    monkeypatch.setattr(page, "scaled", lambda parent, wide: wide)

    def open_it(overlay: bool = False) -> Thing:
        monkeypatch.setattr(plugin.wiring, "_over", Over(overlay))
        frame = page.plugin_prefs(None, "Test Commander One", False)
        frame.ui, frame.config = ui, config
        return frame
    return open_it


def rows(frame: Thing) -> dict[int, list[Thing]]:
    out: dict[int, list[Thing]] = {}
    for one in frame.inside:
        out.setdefault(one.at["row"], []).append(one)
    return dict(sorted(out.items()))


def boxes(frame: Thing) -> list[Thing]:
    return [one for one in frame.inside if one.kind == "Checkbutton"]


def set_in(one: Thing) -> bool:
    return one.at["padx"] == (30, 10) and one.at["column"] == 0 and one.at["columnspan"] == 2


@pytest.mark.parametrize("overlay", [False, True])
def test_no_row_is_longer_than_the_longest_was_before_the_srvs_box_came(tab, overlay):
    laid = rows(tab(overlay))
    long = {row: sum(one.letters() for one in things) for row, things in laid.items()}
    jump_range = next(row for row, things in laid.items() if any("Jump range" in inner.words for one in things for inner in one.inside))
    # The row of the jump range and "Look within" was the longest, set in, and fitted the 700 pixels of a
    # wrapped line with room to spare. The SRV's box with its figures beside it was 136 letters.
    assert max(long.values()) == long[jump_range] == 89, long
    # Every line of words that could be longer is wrapped at that width.
    for one in tab(overlay).inside:
        if one.kind == "Label" and len(one.words) > 60:
            assert one.options.get("wraplength") == page.WIDE, one.words


@pytest.mark.parametrize("overlay", [False, True])
def test_every_box_has_one_plain_line_under_it_set_in(tab, overlay):
    frame = tab(overlay)
    laid = rows(frame)
    assert len(boxes(frame)) == (10 if overlay else 8)
    for box in boxes(frame):
        under = laid.get(box.at["row"] + 1, [])
        assert len(under) == 1 and under[0].kind == "Label" and set_in(under[0]), box.words
        assert under[0].words.endswith(".") and under[0].options.get("wraplength") == page.WIDE, box.words


@pytest.mark.parametrize("overlay", [False, True])
def test_the_srvs_box_has_its_row_to_itself_and_its_figures_are_set_in_under_its_line(tab, overlay):
    frame = tab(overlay)
    laid = rows(frame)
    box = next(one for one in boxes(frame) if one.words == page.SRV_WARN)
    row = box.at["row"]
    assert laid[row] == [box] and box.at["columnspan"] == 2
    (line,), (figures,) = laid[row + 1], laid[row + 2]
    assert line.words == (
        "In EDMC's main window and over the game, also with \"Draw what to do here\" unticked. Nothing is sent."
        if overlay else "In EDMC's main window. Nothing is sent.")
    assert plugin.DRAW_HERE.startswith("Draw what to do here") and len(line.words) <= 102, "one row: EDMC's settings do not scroll"
    assert figures.kind == "Frame" and set_in(figures)
    assert [one.words for one in figures.inside if one.kind == "Label"] == [page.SRV_LOW, page.SRV_RED]
    assert [one.options["textvariable"] for one in figures.inside if one.kind == "EntryMenu"] == [
        frame.ui["srv_low_var"], frame.ui["srv_red_var"]]
    # It is the last thing of the tab, and the tab says nothing of an SRV where there is no warning.
    assert row + 2 == max(laid)


def test_the_planets_figure_stands_at_the_edge_and_says_what_it_is_about(tab):
    frame = tab()
    small = next(one for one in frame.inside if one.kind == "Frame" and any(inner.words == plugin.SMALL_UNDER for inner in one.inside))
    assert plugin.SMALL_UNDER.startswith("Planets: call a kind of life small under")
    # Not set in under "Copy the next system's name", of which it is no part: it begins where the boxes begin.
    copy = next(one for one in boxes(frame) if one.words == plugin.COPY_NEXT)
    assert small.at["padx"] == copy.at["padx"] == 10 and small.at["row"] == copy.at["row"] + 2
    # The figure for a map stands right under it, in the same columns.
    assert [(one.words, one.at["row"]) for one in small.inside if one.kind == "Label"] == [(plugin.SMALL_UNDER, 0), (plugin.MAP_FROM, 1)]
    assert [one.options["textvariable"] for one in small.inside if one.kind == "EntryMenu"] == [frame.ui["small_var"], frame.ui["map_var"]]


def test_without_an_overlay_the_line_about_one_stands_by_itself_at_the_edge(tab):
    """Set in under the planets' figure it read as a line about that figure."""
    frame = tab()
    (line,) = [one for one in frame.inside if one.words == plugin.NO_OVERLAY]
    assert line.at["padx"] == 10 and line.at["columnspan"] == 2 and line.options["wraplength"] == page.WIDE
    # With one it is not there: the box for it is, with its own line.
    assert not [one for one in tab(True).inside if one.words == plugin.NO_OVERLAY]


@pytest.mark.parametrize("overlay", [False, True])
def test_the_box_about_mining_starts_ticked_and_ok_keeps_what_they_choose(tab, overlay):
    frame = tab(overlay)
    box = next(one for one in boxes(frame) if one.words == page.MINING_BOX)
    (line,) = rows(frame)[box.at["row"] + 1]
    assert line.words == ("In EDMC's main window, and over the game with \"Draw what to do here\" ticked. Nothing is sent." if overlay
                          else "In EDMC's main window. Nothing is sent.")
    assert frame.ui["mining_var"].get() == 1 and plugin.wiring._mining.on()
    # What a rock is worth a word for stands under it, set in.
    (rocks,) = rows(frame)[box.at["row"] + 2]
    assert rocks.kind == "Frame" and set_in(rocks) and rocks.inside[0].words == page.ROCKS_WORDS and rocks.inside[1].options["textvariable"] is frame.ui["rocks_var"]
    frame.ui["rocks_var"].set("Osmium 30, nonsense")
    frame.ui["mining_var"].set(0)
    typed = frame.ui["rocks_var"]
    page.prefs_changed("Test Commander One", False)
    assert typed.get() == "Osmium 30", "with the settings still open it shows what counts"
    assert not plugin.wiring._mining.on() and tab(overlay).ui["mining_var"].get() == 0
    assert frame.ui["rocks_var"].get() == plugin.wiring._mining.rocks_typed() == "Osmium 30"
    # What it shows, and that this box sends nothing, stands with the rest in full.
    assert "This box sends nothing" in page.MINING_MEANS


@pytest.mark.parametrize("overlay", [False, True])
def test_the_box_that_sends_mining_sales_is_empty_until_it_is_ticked_and_is_not_the_other_one(tab, overlay):
    frame = tab(overlay)
    above, box = (next(one for one in boxes(frame) if one.words == words) for words in (page.MINING_BOX, plugin.SEND_MINED))
    (line,) = rows(frame)[box.at["row"] + 1]
    assert line.words == plugin.SEND_MINED_SHORT and box.at["row"] == above.at["row"] + 3
    assert frame.ui["mined_var"].get() == 0 and frame.ui["mining_var"].get() == 1
    page.prefs_changed("Test Commander One", False)
    assert not plugin._mined_choice().on()
    frame.ui["mined_var"].set(1)
    frame.ui["mining_var"].set(0)
    page.prefs_changed("Test Commander One", False)
    assert plugin._mined_choice().on() and tab(overlay).ui["mined_var"].get() == 1
    frame.ui["mined_var"].set(0)
    page.prefs_changed("Test Commander One", False)
    assert not plugin._mined_choice().on()


@pytest.mark.parametrize("overlay", [False, True])
def test_saved_names_every_box_that_is_ticked(tab, overlay, monkeypatch):
    frame = tab(overlay)
    monkeypatch.setattr(page, "prefs_changed", lambda cmdr, is_beta: None)
    monkeypatch.setattr(page.time, "strftime", lambda _: "00:14")
    ui = frame.ui
    names = [name for name in page.BOXES if ui.get(name) is not None]
    said_of = [(name, page.BOXES[name]) for name in names]
    # Every box of the tab is among them, in the tab's order: each is a variable that a Checkbutton was given.
    assert [ui[name] for name in names] == [box.options["variable"] for box in boxes(frame)]
    assert "srv_var" in names and ("over_var" in names) is ("way_var" in names) is overlay
    for name in names:
        ui[name].set(1)
    page._save_all("Test Commander One", False)
    said = ui["prefs_status"]["text"]
    assert said == "Saved 00:14. Ticked: " + ", ".join(words for _, words in said_of)
    assert said.endswith(", Warn me when my SRV's fuel is low")
    # One name each: a comma inside a box's words would read as two boxes.
    for box, (_, words) in zip(boxes(frame), said_of, strict=True):
        assert "," not in words and box.words.startswith(words), words
    # Each by itself, and none.
    for name, words in said_of:
        for other in names:
            ui[other].set(1 if other == name else 0)
        page._save_all("Test Commander One", False)
        assert ui["prefs_status"]["text"] == "Saved 00:14. Ticked: " + words
    ui[names[-1]].set(0)
    page._save_all("Test Commander One", False)
    assert ui["prefs_status"]["text"] == "Saved 00:14. Ticked: nothing"
