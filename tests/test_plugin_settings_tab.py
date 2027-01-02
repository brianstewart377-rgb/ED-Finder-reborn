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
        self.parent, self.options, self.at, self.inside, self.bound = parent, options, None, [], {}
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

    columnconfigure = after = nothing

    def bind(self, event, do, add=""):
        self.bound[event] = do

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
    solid_words, solid_usual = "Panel background: {} %", "80"

    def __init__(self, there: bool):
        self.typed = ""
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
        return self.typed

    def choose_solid(self, typed):
        self.typed = typed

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
        frame = page._the_tab(None, "Test Commander One", False)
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
    assert [one.words for one in figures.inside if one.kind == "Label"] == ["Warn me at", "% fuel, and in red at", "%"]
    assert [one.options["textvariable"] for one in figures.inside if one.kind == "EntryMenu"] == [
        frame.ui["srv_low_var"], frame.ui["srv_red_var"]]
    # It is the last thing of the tab, and the tab says nothing of an SRV where there is no warning.
    assert row + 2 == max(laid)


def test_the_planets_figure_stands_at_the_edge_and_says_what_it_is_about(tab):
    frame = tab()
    small, by_map = (next(one for one in frame.inside if one.kind == "Frame" and one.inside[0].words == words)
                     for words in ("Grey out life that pays less than", "Tell me to map a planet from"))
    # Not set in under "Copy the next system's name", of which it is no part: it begins where the boxes begin.
    copy = next(one for one in boxes(frame) if one.words == plugin.COPY_NEXT)
    assert small.at["padx"] == copy.at["padx"] == 10 and small.at["row"] == copy.at["row"] + 2
    # The figure for a map stands right under it. Each box stands in its own sentence.
    assert by_map.at["padx"] == 10 and by_map.at["row"] == small.at["row"] + 1
    for line, name, after in ((small, "small_var", "million (bonus counted). 0: never"), (by_map, "map_var", "million. 0: never")):
        assert sorted(one.at["column"] for one in line.inside) == [0, 1, 2]
        (typed,) = [one for one in line.inside if one.kind == "EntryMenu"]
        assert typed.options["textvariable"] is frame.ui[name] and typed.at["column"] == 1
        assert next(one.words for one in line.inside if one.at["column"] == 2) == after


FIGURES = (("small_var", "40", "25"), ("map_var", "2", "3"), ("solid_var", "80", "30"), ("rocks_var", "Platinum 25, core", "Osmium 30"),
           ("srv_low_var", "49", "60"), ("srv_red_var", "11", "20"))


def test_the_usual_figure_stands_in_each_box_and_is_kept_as_nothing_typed(tab):
    """So that a later change of the usual one reaches who never chose another."""
    def kept(frame):
        return [plugin.SmallChoice(lambda: frame.config).typed(), plugin.MapChoice(lambda: frame.config).typed(), plugin.wiring._over.typed,
                plugin.wiring._mining.rocks_typed(), plugin.wiring._srv.low_typed(), plugin.wiring._srv.red_typed()]
    frame = tab(True)
    assert [(name, frame.ui[name].get()) for name, _, _ in FIGURES] == [(name, usual) for name, usual, _ in FIGURES]
    page.prefs_changed("Test Commander One", False)
    assert kept(frame) == [""] * 6
    # Another is kept, and stands there the next time; the usual one typed again is nothing typed.
    for name, _, other in FIGURES:
        frame.ui[name].set(other)
    page.prefs_changed("Test Commander One", False)
    assert kept(frame) == [other for _, _, other in FIGURES]
    frame.ui["rocks_var"].set(" platinum 25, CORE ")
    for name, usual, _ in FIGURES:
        if name != "rocks_var":
            frame.ui[name].set(f" {usual} ")
    rocks = frame.ui["rocks_var"]
    page.prefs_changed("Test Commander One", False)
    assert kept(frame) == [""] * 6 and rocks.get() == "Platinum 25, core"
    # 0 and none are choices of their own.
    for name, never in (("small_var", "0"), ("map_var", "0"), ("rocks_var", "none")):
        frame.ui[name].set(never)
    page.prefs_changed("Test Commander One", False)
    assert kept(frame)[:2] == ["0", "0"] and kept(frame)[3] == "none"
    frame = tab()
    assert [frame.ui[name].get() for name in ("small_var", "map_var", "rocks_var")] == ["0", "0", "none"]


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
    assert rocks.kind == "Frame" and set_in(rocks) and [one.words for one in rocks.inside if one.kind == "Label"] == ["Tell me about a rock with:", "(25: at least 25% of it. none: never)"]
    assert next(one for one in rocks.inside if one.kind == "EntryMenu").options["textvariable"] is frame.ui["rocks_var"]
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


# -- no higher than the screen --------------------------------------------------------------------


class Sized(Thing):
    """Widgets that know how high they are, for the frame that scrolls."""
    screen, asks, size = 1080, (800, 900), (1, 1)

    def __init__(self, parent=None, *_, **options):
        super().__init__(parent, **options)
        self.shown, self.rolled, self.inner = False, [], {}

    def grid(self, **at):
        self.at, self.shown = at, True

    def grid_remove(self):
        self.shown = False

    def configure(self, **options):
        self.options.update(options)

    def itemconfigure(self, _, **options):
        self.inner.update(options)

    def create_window(self, *_, **options):
        return 1

    def cget(self, name):
        return self.options.get(name, "")

    def yview_scroll(self, steps, _):
        self.rolled.append(steps)

    def yview_moveto(self, share):
        self.rolled.append("top")

    yview = set = rowconfigure = Thing.nothing
    winfo_class = lambda self: "TFrame"  # noqa: E731
    winfo_screenheight = lambda self: self.screen  # noqa: E731
    winfo_reqwidth = lambda self: self.asks[0]  # noqa: E731
    winfo_reqheight = lambda self: self.asks[1]  # noqa: E731
    winfo_width = lambda self: self.size[0]  # noqa: E731
    winfo_height = lambda self: self.size[1]  # noqa: E731
    winfo_ismapped = lambda self: self.shown if self.kind == "Scrollbar" else self.size != (1, 1)  # noqa: E731
    winfo_children = lambda self: self.inside  # noqa: E731


@pytest.fixture
def rolling(monkeypatch):
    """``rolling(high, large)``: the frame that scrolls round one that is so high, with letters ``large`` times as large."""
    kinds = {name: type(name, (Sized,), {"kind": name}) for name in ("Frame", "Canvas", "Scrollbar", "Label")}
    ttk = types.SimpleNamespace(Scrollbar=kinds["Scrollbar"], Style=lambda: types.SimpleNamespace(lookup=lambda style, what: "white"))
    tk = types.SimpleNamespace(**kinds, ttk=ttk, **{name: name.lower() for name in ("NSEW", "NS", "NW", "VERTICAL", "UNITS")})

    def make(high, large=1.0):
        monkeypatch.setitem(sys.modules, "tkinter", tk)
        monkeypatch.setitem(sys.modules, "myNotebook", tk)
        monkeypatch.setattr(page, "scaled", lambda _, pixels: round(pixels * large))
        made = []

        def fill(inside):
            made.append(kinds["Frame"](inside))
            made[0].asks = (800, high)
            made.append(kinds["Label"](made[0]))
            return made[0]
        outer = page._that_scrolls(None, fill)
        canvas, bar = outer.inside
        return types.SimpleNamespace(outer=outer, canvas=canvas, bar=bar, frame=made[0], label=made[1])
    return make


@pytest.mark.parametrize("high, large, shown, scrolls", [(780, 1.0, 780, False), (890, 1.0, 890, False), (900, 1.0, 890, True), (1061, 1.5, 795, True)])
def test_the_tab_is_no_higher_than_the_screen_has_room_for(rolling, high, large, shown, scrolls):
    """OK is below the tab, and EDMC's settings do not scroll: 1,061 was measured with an overlay and letters at 150%."""
    one = rolling(high, large)
    assert one.canvas.options["height"] == shown and one.canvas.options["width"] == 800 and one.bar.shown is scrolls
    assert one.canvas.options["scrollregion"] == (0, 0, 800, high) and one.canvas.options["background"] == "white"


def test_the_wheel_moves_it_over_everything_in_it_and_only_where_there_is_more_to_see(rolling):
    down, up = types.SimpleNamespace(num="??", delta=-120), types.SimpleNamespace(num=4, delta=0)
    one = rolling(900)
    for widget in (one.canvas, one.frame, one.label):
        widget.bound["<MouseWheel>"](down)
        widget.bound["<Button-4>"](up)
    assert one.canvas.rolled == [page.STEP, -page.STEP] * 3
    # A wheel that turns in small steps moves it too.
    one.label.bound["<MouseWheel>"](types.SimpleNamespace(num="??", delta=-15))
    assert one.canvas.rolled[-1] == page.STEP
    # It fits again once the window is made higher, and does not then when a line in it grows.
    one.canvas.size = (820, 950)
    one.canvas.bound["<Configure>"](None)
    assert not one.bar.shown and one.canvas.inner == {"width": 820, "height": 950} and one.canvas.rolled[-1] == "top"
    one.label.bound["<MouseWheel>"](down)
    assert one.canvas.rolled[-1] == "top"
    one.frame.asks = (800, 960)
    one.frame.bound["<Configure>"](None)
    assert one.bar.shown


def test_the_tab_has_been_seen_once_the_outermost_comes_on_the_screen_and_not_what_scrolls_in_it(tab, rolling, monkeypatch):
    """Seen in the real EDMC: what is in the part that scrolls is "mapped" as the settings open, with another tab on the screen."""
    frame = tab()
    assert "<Map>" not in frame.bound and "<Destroy>" in frame.bound
    one = rolling(900)
    monkeypatch.setattr(page, "_that_scrolls", lambda *_: one.outer)
    assert page.plugin_prefs(None, "Test Commander One", False) is one.outer and page._ui["tab_seen"] is False
    one.outer.bound["<Map>"](None)
    assert page._ui["tab_seen"] is True


def test_where_it_cannot_scroll_the_tab_is_there_all_the_same(tab):
    """EDMC's own widgets may change: the stand-in here has no canvas."""
    frame = tab()
    assert [one.words for one in boxes(page.plugin_prefs(None, "Test Commander One", False))] == [one.words for one in boxes(frame)]
