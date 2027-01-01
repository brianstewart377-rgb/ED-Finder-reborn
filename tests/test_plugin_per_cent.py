"""How far along a build is, as the whole per cent the game shows, in every place of the plugin.

The sum was "cut 0.29 times 100 off to a whole number", and 0.29 times 100 is 28.999999999999996 to a computer:
EDMC's window read 28% beside the game's 29% (and 56 for 57, 57 for 58). What comes from ED-Finder is kept there
as a shorter number, where fifty of the hundred whole per cents came out one low. One sum now
(``percent_done`` in edfinder_panels.py, the same as the Haul page's), used by EDMC's own line for a site, the
tracker's window, its list of builds, the panel over the game and the plain lines over the game.

Needs no database.
"""
from __future__ import annotations

import struct

import pytest

from tests.test_edmc_plugin import depot
from tests.test_plugin_over_game import game, look, overlay  # noqa: F401 - fixtures
from tests.test_plugin_tracker import hauler, plugin, screen, site, tracker  # noqa: F401 - fixtures

panels = plugin.having("Panel")[0]


def as_the_site_keeps(share: float) -> float:
    """The share as it comes back from ED-Finder, which keeps it as a shorter number."""
    return struct.unpack("f", struct.pack("f", share))[0]


def test_every_whole_per_cent_reads_as_the_game_shows_it():
    for whole in range(101):
        assert panels.percent_done(whole / 100) == whole
        assert panels.percent_done(as_the_site_keeps(whole / 100)) == whole
    # The three the old sum had one low from the game's own figure.
    assert [int(share * 100) for share in (0.29, 0.57, 0.58)] == [28, 56, 57]


def test_every_share_the_game_can_write_is_cut_off_and_never_rounded_up():
    # The game writes six decimals: a million and one shares.
    for millionths in range(0, 1_000_001, 7):
        assert panels.percent_done(millionths / 1_000_000) == millionths // 10_000
    # A hair under the whole is not finished either.
    assert [panels.percent_done(share) for share in (0.289999, 0.996, 0.999999, 0.99999999, 1.0, 1.2, 0.0, -0.1)] == [
        28, 99, 99, 99, 100, 100, 0, 0]


@pytest.mark.parametrize("share", [0.29, 0.57, 0.58])
def test_edmcs_own_line_for_a_site(share):
    first, _ = plugin.site_summary({**depot(), "ConstructionProgress": share}, "X")
    assert first.startswith("X: %d%% done, " % round(share * 100))


def at_29(hauler):  # noqa: F811
    """ED-Finder's answer for one build that the game shows at 29%."""
    share = as_the_site_keeps(0.29)
    assert int(share * 100) == 28
    told = tracker.Answer({
        "builds": [{"market_id": 1, "name": "Womack Landing", "progress": share, "counted": True}],
        "left_t": 30, "progress": share, "carriers": [],
        "goods": [{"symbol": "steel", "name": "Steel", "left": 30, "to_buy": 30, "by_carrier": {}}]})
    with hauler.tracker.lock:
        hauler.tracker.answer = told
        hauler.tracker.changes += 1


def test_the_window_and_its_list_of_builds(screen):  # noqa: F811
    at_29(screen.hauler)
    screen.window.draw()
    assert screen.window.percent["text"] == "29%"
    builds_menu = screen.window.menus[0][1]
    builds_menu["postcommand"]()
    assert [one["label"] for one in builds_menu.entries if "Womack" in one["label"]] == ["Womack Landing · 29%"]


def test_the_panel_over_the_game(hauler):  # noqa: F811
    at_29(hauler)
    words = [item.text for item in panels.build_panel(hauler.tracker.view()).items if isinstance(item, panels.Words)]
    assert "29%" in words and "28%" not in words


def test_the_plain_lines_over_the_game(game, hauler, overlay):  # noqa: F811
    at_29(hauler)
    look(hauler)
    assert overlay.rows()[0] == "Womack Landing 29%"
