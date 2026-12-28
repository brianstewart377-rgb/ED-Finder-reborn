"""How the plugin's part of EDMC's main window is laid out (edfinder_window.py and
edfinder_planets.py).

What must hold: no key moves while a system is scanned; a key says which system it copies; one
line is enough while all goes well; without a key there is what to do and no key that does
nothing; while there are stops to go to no other system is named; and the table of planets has
the same planets and figures as the panel over the game.

How Tk draws it was looked at by hand in EDMC 6.1.2 on Linux, at 100, 150 and 200 % and in both
its themes.
"""
from __future__ import annotations

import types

import pytest

from tests.test_edmc_plugin import HOME_ADDRESS, MY_FID, FakeConfig, plugin
from tests.test_plugin_life import HOME, found, honk, jumped, mapped, near, planet, sampled
from tests.test_plugin_newer import Button, edmc  # noqa: F401 - a fixture

wiring, planets = plugin.wiring, plugin.having("Table")[0]
Spot, Sampled = plugin.having("Spot")[0].Spot, plugin.having("Sampled")[0].Sampled


@pytest.fixture
def flying(edmc, monkeypatch):  # noqa: F811
    """A commander in EDMC's window; ``flying(*lines)`` is what the game writes."""
    life = plugin.Life()
    monkeypatch.setattr(wiring, "_life", life)

    def say(*lines):
        for line in lines:
            life.line(MY_FID, line)
        plugin._show_planets()
        return edmc.ui["planets"].shown
    say.ui, say.life = edmc.ui, life
    return say


SYSTEM = [jumped(HOME_ADDRESS, name=HOME), honk(3), *planet("A 1", 1), *planet("A 2", 2, life=5), *planet("A 3", 3, life=1, walked=True)]


def test_the_table_says_where_to_go_first_and_what_it_pays(flying):
    head, rows = flying(*SYSTEM)
    assert head == "Best planets so far"
    head, rows = flying(found(3))
    assert head == "Planets with life, best first" and [row.name for row in rows] == ["A 2", "A 1", "A 3"]
    # The same figure as the panel over the game has.
    _, spots, _, _ = flying.life.spots_now(4)
    assert [row.what.split("\n")[0] for row in rows[:2]] == [spot.pays for spot in spots[:2]] and not spots[2].pays
    assert rows[0].what == "21 M, or 104 M with the bonus\nLikely Stratum Tectonicas and 4 more kinds · not walked on" and (rows[0].far, rows[0].weight) == ("812 ls", "0.24 g")
    assert rows[2].what.endswith(" · walked on") and all(row.what.endswith(" · not walked on") for row in rows[:2])


def test_at_a_planet_its_kinds_with_the_samples_and_then_the_next(flying):
    flying(*SYSTEM, found(3), mapped("Stratum", "Bacterium", name="A 2", number=2), near("ApproachBody", 2))
    head, rows = flying({**sampled(scan="Log", number=2), "Species_Localised": "Stratum Tectonicas"})
    assert head == "" and rows[0].name == "A 2" and rows[0].what.startswith("21 M, or 105 M with the bonus\n2 kinds left to sample · you walked here first")
    assert rows[1] == ("", "", "each with the bonus", "", "")
    assert (rows[2].name, rows[2].what, rows[2].pays, rows[2].far) == ("", "Stratum Tectonicas", "95 M", "1 of 3 samples")
    # Under 40 M with the bonus: not worth the walk beside the Stratum, and it says so where "done" would stand.
    assert rows[3].what.startswith("Bacterium") and (rows[3].pays, rows[3].far) == ("8.4 to 9.7 M", "small")
    assert rows[4].name == "then A 1" and rows[5].what == "1 more planet with life"
    _, rows = flying(sampled(number=2), sampled("Bacterium", "Bacterial_01", number=2))
    assert rows[0].what == "Nothing left to sample here · you walked here first" and {rows[2].far, rows[3].far} == {"done"}


def test_a_planet_left_with_only_small_kinds_is_no_row_and_the_line_above_says_so(flying):
    """They took the Stratum and flew on: "then A 2" would send them back for a Bacterium."""
    taken = [{**sampled(scan="Log", number=2), "Species_Localised": "Stratum Tectonicas"}, sampled(number=2)]
    flying(jumped(HOME_ADDRESS, name=HOME), honk(1), *planet("A 2", 2, life=2), found(1), mapped("Stratum", "Bacterium", name="A 2", number=2),
           near("ApproachBody", 2), *taken)
    # While they are still at it, it stands below the planet's kinds.
    assert flying()[1][-1].what == "Only small kinds left here: 1 on A 2, 8.4 to 9.7 M with the bonus"
    head, rows = flying(near("LeaveBody", 2))
    assert (head, rows) == ("Only small kinds left here: 1 on A 2, 8.4 to 9.7 M with the bonus", [])


@pytest.mark.parametrize("spot, what", [
    (Spot("A", False, 3), "3 life signals · not walked on"), (Spot("A", None, None), "Life not counted: scan it in the FSS"), (Spot("A", True, 1), "1 life signal · walked on"),
    (Spot("A", False, 1, likely="1 in 7 chance of Stratum Tectonicas", named=True, pays="1 in 7 chance of Stratum Tectonicas: 19 M, or 95 M with the bonus. Otherwise it is Bacterium"),
     "1 in 7 chance of Stratum Tectonicas: 19 M, or 95 M with the bonus. Otherwise it is Bacterium\nNot walked on"),
    (Spot("A", True, 5, likely="1 in 10 chance of Concha Aureolas", pays="10 M, or 48 M with the bonus"),
     "10 M, or 48 M with the bonus\n1 in 10 chance of Concha Aureolas · walked on"),
    (Spot("A", None, 1, likely="likely life worth 35 M or more with the bonus"), "Likely life worth 35 M or more with the bonus"), (Spot("A", None, 1, likely="likely pays little"), "Likely pays little"),
    (Spot("A", None, 2, likely="likely Stratum Tectonicas and 1 more kind", new="codex: new species"),
     "Likely Stratum Tectonicas and 1 more kind · codex: new species")], ids=str)
def test_what_lives_there_in_the_words_of_the_panel(spot, what):
    _, [row] = planets.table(None, [spot], "", "")
    assert row.what == what and row.pays == ""


def test_the_line_above_is_true_of_every_planet_below_it():
    def head(*spots):
        return planets.table(None, list(spots), "", "")[0]
    paid = {"likely": "likely Stratum Tectonicas", "pays": "19 M, or 95 M with the bonus"}
    walked, unknown = Spot("A 1", True, 1, **paid), Spot("A 2", False, None)
    assert head(walked) == "A planet with life" and head(walked, walked) == "Planets with life, best first"
    assert head(walked, unknown) == "Planets here, best first" and head(unknown) == "Life not counted yet"


def test_what_is_said_without_a_planet_and_that_the_table_is_large_enough():
    assert planets.table(None, [], "", "3 of 12 bodies still to scan") == ("3 of 12 bodies still to scan", [])
    kinds = tuple(Sampled("Bacterium", 0, "5 M", False) for _ in range(9))
    _, rows = planets.table(Spot("A 1", False, 9, kinds=kinds, unknown=3), [Spot("A 2", False, 1)], "6 more planets with life", "")
    assert len(rows) <= planets.ROWS_MOST
    _, rows = planets.table(None, [Spot("A %d" % number, False, 1) for number in range(4)], "6 more planets with life", "")
    assert len(rows) <= planets.ROWS_MOST


def test_a_line_goes_on_between_its_parts_and_never_inside_a_figure():
    """"walked on" alone on the next row would say the opposite."""
    from importlib import import_module
    whole = import_module("edfinder_planets").whole_parts
    def pieces(text):
        return [one.replace("\u00a0", " ") for one in whole(text).split(" ")]
    assert pieces("Likely Stratum Tectonicas and 2 more kinds · not walked on") == ["Likely Stratum Tectonicas and 2 more kinds ·", "not walked on"]
    long = pieces("21 M, or 104 M with the bonus\n1 in 4 chance of life worth 35 M or more with the bonus · not walked on")
    assert long[-1] == "not walked on" and any(one.endswith("\n1 in 4") for one in long) and {"35 M", "chance"} <= set(long)
    target = pieces("1 jump · 64% chance of Stratum Tectonicas. If all of it is there: 62 to 79 M, or 310 to 395 M with the bonus · codex: new species")
    assert target[0] == "1 jump ·" and {"62 to 79 M,", "310 to 395 M"} <= set(target) and target[-1] == "codex: new species"
    assert pieces("Bacterium Aurasus") == ["Bacterium", "Aurasus"]


def test_the_table_is_narrower_while_the_kinds_of_life_stand_beside_it(flying):
    """What each kind pays has a column of its own then, and the window is not to grow by it."""
    def widths():
        return {line[1]["wraplength"] for line in flying.ui["planets"].cells}
    flying(*SYSTEM, found(3))
    [widest] = widths()
    flying(near("ApproachBody", 2), mapped("Stratum", "Bacterium", name="A 2", number=2))
    [narrower] = widths()
    assert 0 < narrower < widest


def test_no_key_moves_while_a_system_is_scanned(flying, monkeypatch):
    """Everything that has keys and is there while they fly stands above what grows with the scan."""
    # The widget is kept too: Python gives the number of one that is gone to another.
    placed = {}
    widget = type(flying.ui["frame"])
    monkeypatch.setattr(widget, "grid", lambda self, **where: placed.setdefault(id(self), (self, where)) and None)
    monkeypatch.setattr(wiring, "_route", types.SimpleNamespace(attach=lambda frame, row, wide: placed.update(route=row), playing=True,
                                                                  copy_next=lambda: None, done_here=lambda: None, just_came=lambda: None, on_trip=lambda: False))
    plugin.plugin_app(None)
    row = {name: placed[id(flying.ui[name])][1]["row"] for name in ("keys", "target", "unsold", "carriers", "site", "goods")}
    table = placed[id(flying.ui["planets"].frame)][1]["row"]
    assert row["keys"] < placed["route"] < row["target"] < row["unsold"] < min(row["carriers"], row["site"], row["goods"], table)


def test_without_a_key_it_says_what_to_do_and_has_that_key_only(edmc):  # noqa: F811
    assert edmc.ui["keys"].shown and not edmc.ui["set_up"].shown
    config = FakeConfig(**{plugin.SITE_SETTING: "https://ed-finder.test/"})
    plugin.__setattr__("_config", lambda: config)
    edmc.start()
    ui = edmc.ui
    assert ui["status"]["text"] == plugin.NOT_CONNECTED and ui["set_up"].shown and not ui["keys"].shown
    assert "File, Settings, ED-Finder" in ui["set_up_text"]["text"]
    guide = " ".join((plugin.Path(plugin.__file__).parent / "README.md").read_text(encoding="utf-8").split())
    assert "Open Account page" in Button.made and "Not connected yet" in guide
    # Saved: at the next look, with nothing started again.
    config.set(plugin.KEY_SETTING, "edfp_key")
    plugin._look_at_the_carriers()
    assert ui["status"]["text"] == "Waiting for the game" and ui["keys"].shown and not ui["set_up"].shown


@pytest.mark.parametrize("ticked, waiting, said", [(3, 0, "All sent "), (2, 0, "Sent "), (3, 1, "Sent ")])
def test_one_line_is_enough_while_all_goes_well(ticked, waiting, said):
    boxes = [types.SimpleNamespace(on=lambda: True)] * ticked + [types.SimpleNamespace(on=lambda: False)] * (3 - ticked)
    out = plugin.Sender(lambda *_: 200, lambda: ("k", "https://ed-finder.test"), lambda text: None, choice=boxes[0], explore=boxes[1],
                        carrier=boxes[2])
    out.explored.extend([None] * waiting)
    assert out.went().startswith(said) and len(out.went()) == len(said) + 5
    # While past journals go it is how many are left.
    out.explored.extend([None] * 1203)
    out.reading_past = True
    assert out.went() == "Sending past journals: %s lines to go" % "{:,}".format(1203 + waiting)


def test_while_nothing_is_played_no_target_is_promised(flying, monkeypatch):
    route = types.SimpleNamespace(playing=False, copy_next=lambda: None, done_here=lambda: None, just_came=lambda: None, on_trip=lambda: False)
    monkeypatch.setattr(wiring, "_route", route)
    seen = plugin.TargetView(["Next target: known after your next jump"])
    monkeypatch.setattr(wiring, "_target", types.SimpleNamespace(view=lambda: plugin.TargetView(list(seen.lines)), in_short=lambda: None))
    plugin._show_target()
    assert not flying.ui["target"].shown
    route.playing = True
    plugin._show_target()
    assert flying.ui["target"].shown


def test_the_key_can_be_tested_before_the_game_runs_and_the_answer_is_beside_it(edmc, monkeypatch):  # noqa: F811
    asked, told = [], []
    monkeypatch.setattr(plugin, "_post", lambda url, body, key: asked.append((url, body, key)) or (200, {"route": None}))
    monkeypatch.setattr(plugin.having("_test_connection")[0].threading, "Thread", lambda target, **_: types.SimpleNamespace(start=target))
    monkeypatch.setattr(plugin, "_tell", lambda text: told.append(text) or plugin._status.put(text))
    label = type(edmc.ui["frame"])()
    edmc.ui["prefs_status"] = label
    monkeypatch.setitem(plugin._last_fid, "fid", None)
    plugin._test_connection("Test Pilot")
    assert asked == [("https://ed-finder.test/api/v1/plugin/route", {}, "edfp_key")] and told[0].startswith("ED-Finder accepts the key")
    assert label["text"] == "Testing…"
    plugin._show_status()
    assert label["text"] == told[0] + "." and edmc.ui["status"]["text"] == told[0]
