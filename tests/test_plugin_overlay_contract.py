"""What ED-Finder's plugin sends to EDMCModernOverlay, held to what that program takes.

The contract below is a description in our own words of what its version 0.9.2 did with our
pieces when the plugin was run in EDMC beside the program itself (28 December 2026). None of
its code is here. It tells a sender nothing: what it will not take, it drops. So a piece that
breaks one of these rules is a piece that a member never sees, with no error anywhere.

1. A piece has a name, a text of its own. A name is either words or a box for as long as it
   is used: the program keeps what was drawn under it.
2. Pieces are kept together, moved, and switched off and on by groups. A group is named to the
   program with the first part of the names of its pieces. "!ovr off" and "!ovr on" in the
   game's chat, and the program's own settings, reach the groups it knows of at that moment.
   So all of ours are named together, before the first piece: with plugin 0.25.0 the tracker's
   was named only when a build was first drawn, days after the other two. A member who had
   switched the overlay off in between then saw the tracker's panel and never the system's or
   the example, and nothing said why.
3. Words: a text that is not empty (an empty one takes the name away), a colour as "#RRGGBB",
   the size "normal", "large" or "huge", whole numbers for the place.
4. A box: the shape "rect", whole numbers for the place and a size above nothing, a colour and
   a fill as "#RRGGBB", or "#AARRGGBB" where the first two say how solid it is.
5. A place is on the program's canvas of 1280 by 960, which it stretches to the game's window; a
   size is in pixels of the screen and is not stretched, so how far a box reaches is no matter of
   this canvas (test_plugin_panels.py holds the panels to the screen). A piece stays for a whole
   number of seconds above nothing.
6. A message is at most 16,384 bytes as JSON. There is no limit to how many are sent at once
   (80 at once were all drawn).
"""
from __future__ import annotations

import json
import re

import pytest

from tests.test_plugin_life import jumped
from tests.test_plugin_panels import a_build, flying, mapped, modern, near, sampled  # noqa: F401 - fixtures
from tests.test_plugin_tracker import hauler, site  # noqa: F401 - fixtures
from tests.test_edmc_plugin import plugin

over = plugin.over_game
COLOUR, SOLID_COLOUR = re.compile(r"#[0-9a-f]{6}\Z"), re.compile(r"#[0-9a-f]{6}([0-9a-f]{2})?\Z")
SIZES, BYTES_MOST = ("normal", "large", "huge"), 16_384
PLACES = ("nw", "ne", "top")


def broken(screen) -> "list[str]":
    """Every rule that something sent has broken, in words."""
    out, kinds = [], {}
    firsts = {first for told in screen.groups for first in told["matching_prefixes"]}
    named = {first for told in screen.groups for first in told["id_prefixes"]}
    if screen.came and not (firsts == named == {first for first, _ in over.GROUPS}):
        out.append("not all of our groups were named: %s" % sorted(named))
    if any(told["id_prefix_group_anchor"] not in PLACES or told["plugin_group"] != over.GROUP for told in screen.groups):
        out.append("a group is placed by a point the program does not know, or is not ours")
    for kind, sent in screen.came:
        name = sent["id"]
        if not isinstance(name, str) or not any(name.startswith(first) for first in named):
            out.append("%r belongs to no group that was named" % (name,))
        if kind == "message" and not sent["text"]:
            # Taken away: the name is free for either kind again.
            kinds.pop(name, None)
            continue
        if kinds.setdefault(name, kind) != kind:
            out.append("%s was words and a box" % name)
        if len(json.dumps({"event": "LegacyOverlay", "type": kind, **sent}, ensure_ascii=False).encode()) > BYTES_MOST:
            out.append("%s is too long" % name)
        if any(type(sent[one]) is not int for one in ("x", "y", "ttl")) or sent["ttl"] <= 0:
            out.append("%s has a place or a time that is no whole number" % name)
        elif not (0 <= sent["x"] <= over.WIDE and 0 <= sent["y"] <= over.HIGH):
            out.append("%s is off the canvas" % name)
        if kind == "message":
            if not isinstance(sent["text"], str) or not COLOUR.match(sent["color"]) or sent["size"] not in SIZES:
                out.append("%s is no words the program draws" % name)
        elif sent["shape"] != "rect" or any(type(sent[one]) is not int or sent[one] <= 0 for one in ("w", "h")) or not (
                SOLID_COLOUR.match(sent["color"]) and SOLID_COLOUR.match(sent["fill"])):
            out.append("%s is no box the program draws" % name)
    return out


@pytest.mark.parametrize("solid", ["", "0", "25", "80", "100"])
def test_everything_the_panels_send_is_something_the_overlay_takes(flying, solid):  # noqa: F811
    flying.choices[over.SOLID_SETTING] = solid
    # The planets of a system; one of them mapped and begun, with a note; the example with its note;
    # a build with the tracker's panel; and each on the other side of the screen.
    flying.look()
    flying.say(mapped(2, "Stratum", "Bacterium"), near(2), sampled(2, "Stratum", "Log"))
    flying.look()
    flying.here.show_example()
    flying.look()
    flying.look(over.EXAMPLE_SECONDS)
    a_build(flying.view)
    flying.say(jumped())
    flying.look()
    flying.here.move_to(over.PanelPlace(over.LEFT, 3, 11))
    flying.look()
    flying.here.show_example()
    flying.look()
    sent = {name.split("-")[1] for _, told in flying.screen.came for name in [told["id"]] if _ == "shape" or told["text"]}
    assert sent == {"here", "note", "tracker"} and len(flying.screen.came) > 300
    assert broken(flying.screen) == []


def test_the_groups_are_all_named_before_the_first_piece_whichever_panel_is_first(flying):  # noqa: F811
    """What 0.25.0 did not do (rule 2)."""
    flying.choices[over.ON_SETTING] = ""
    flying.here.one_round()
    assert flying.screen.came and not flying.build.drawn
    assert [told["id_prefix_group"] for told in flying.screen.groups] == ["Second panel", "Tracker", "Here", "Note", "Warning"]
    assert broken(flying.screen) == []


def test_the_contract_catches_what_the_overlay_would_drop(flying):  # noqa: F811
    flying.look()
    good = list(flying.screen.came)
    for kind, change, why in (
            ("shape", {"fill": "0b0e13"}, "no box"), ("shape", {"fill": "#0b0e1380ff"}, "no box"), ("shape", {"w": 0}, "no box"),
            ("shape", {"x": 1300}, "off the canvas"), ("message", {"x": 12.5}, "no whole number"), ("message", {"y": 2000}, "off the canvas"),
            ("message", {"color": "orange"}, "no words"), ("message", {"size": "giant"}, "no words"), ("message", {"ttl": 0}, "no whole number"),
            ("message", {"text": "x" * 17_000}, "too long"), ("message", {"id": "edfinder-other-w01"}, "belongs to no group")):
        first = next(sent for one, sent in good if one == kind and (kind == "shape" or sent["text"]))
        flying.screen.came = [*good, (kind, {**first, **change})]
        assert any(why in said for said in broken(flying.screen)), (change, broken(flying.screen))
    flying.screen.came = [*good, ("message", {**good[0][1], "text": "words", "size": "normal"})]
    assert any("was words and a box" in said for said in broken(flying.screen))
    flying.screen.came, flying.screen.groups = good, flying.screen.groups[:1]
    assert any("not all of our groups" in said for said in broken(flying.screen))
