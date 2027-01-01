"""That a newer plugin is out, said in EDMC (apps/edmc-plugin/EDFinder), from the
answer about the stops (routers/my_route.py).

What must hold: only the numbers are compared, and an ED-Finder that says nothing,
nonsense, the same or an older one gives nothing to say; it is said once each time
EDMC runs, on a line of its own, never while the commander is docking and never over
"Sent ..."; it leads to the Account page and fetches nothing; and nothing is asked or
sent for it.

EDMC, Tk and the site are stand-ins here; tests/test_my_route.py holds the real
answer to the field that is read.
"""
from __future__ import annotations

import json
import os
import re
import sys
import types

import pytest

os.environ.setdefault("CORS_ORIGINS", "https://plugin-newer-test.invalid")

from edfinder_api.routers import my_route, plugin_download  # noqa: E402
from tests.test_edmc_plugin import CODE, PLUGIN, FakeConfig, plugin  # noqa: E402
from tests.test_plugin_route import Pilot  # noqa: E402
from tests.test_plugin_tracker import Widget  # noqa: E402

ROUTE = "https://ed-finder.test/api/v1/plugin/route"


class Button(Widget):
    """A button that can be pressed, found by its words."""
    made: dict = {}

    def __init__(self, *args, **options):
        super().__init__(*args, **options)
        if "text" in options:
            Button.made[options["text"]] = options["command"]


@pytest.fixture
def edmc(monkeypatch):
    """EDMC's window with the plugin in it. ``edmc.start()`` is EDMC started once more,
    and ``edmc.hears(version)`` ED-Finder's answer about the stops."""
    config, opened, told = FakeConfig(**{plugin.KEY_SETTING: "edfp_key", plugin.SITE_SETTING: "https://ed-finder.test/"}), [], []
    monkeypatch.setattr(plugin, "_config", lambda: config)
    for name in ("_sender", "_target", "_tracker", "_route", "_newer"):
        monkeypatch.setattr(plugin.wiring, name, None)
    named = dict.fromkeys(("Frame", "Label", "EntryMenu", "Checkbutton"), Widget)
    tk = types.SimpleNamespace(**named, Button=Button, OptionMenu=lambda parent, *_: Widget(parent), W="w", NW="nw", E="e", EW="ew",
                               font=types.SimpleNamespace(Font=lambda **_: types.SimpleNamespace(configure=lambda **_: None)),
                               LEFT="left", StringVar=lambda value: value, IntVar=lambda value: value)
    monkeypatch.setitem(sys.modules, "tkinter", tk)
    monkeypatch.setitem(sys.modules, "myNotebook", tk)
    monkeypatch.setitem(sys.modules, "webbrowser", types.SimpleNamespace(open=opened.append))
    monkeypatch.setattr(Widget, "event_generate", lambda self, event, when: self.bound[event](None), raising=False)
    kept = dict(plugin._ui)

    class Edmc:
        ui, pages = plugin._ui, opened

        def start(self):
            plugin._ui.clear()
            Button.made = {}
            plugin.wiring._newer, plugin.wiring._watcher = None, plugin.Watcher()
            plugin.plugin_app(None)
            return self

        def hears(self, version, **more):
            answer = {"moved": False, "route": None, **more, **({} if version is ... else {"newest_plugin": version})}
            session = types.SimpleNamespace(post=lambda url, **sent: told.append((url, sent)) or types.SimpleNamespace(
                status_code=200, json=lambda: answer))
            monkeypatch.setattr(plugin.wiring, "_route_session", session)
            assert plugin._ask_route(ROUTE, {"fid": "F1000021"}, "edfp_key") == (200, answer)
            return self

        def plays(self, *kinds):
            for kind in kinds:
                plugin.journal_entry("Test Pilot", False, "Sol", None, {"timestamp": "2026-12-24T12:00:00Z", "event": kind}, {})
            return self

        @property
        def says(self):
            return self.ui["newer_text"]["text"] if self.ui["newer"].shown else None

        def tab(self):
            words = []
            monkeypatch.setattr(tk, "Label", lambda *_, text="", **more: words.append(text) or Widget())
            Button.made = {}
            plugin.plugin_prefs(None, "Test Pilot", False)
            monkeypatch.setattr(tk, "Label", Widget)
            return [one for one in words if one.startswith("A newer")], "Open Account page" in Button.made

    edmc = Edmc()
    edmc.told = told
    yield edmc.start()
    plugin._ui.clear()
    plugin._ui.update(kept)


def another(step: int) -> str:
    """The version so many small steps from this one."""
    major, minor, patch = (int(part) for part in plugin.VERSION.split("."))
    return "%d.%d.%d" % (major, minor, patch + step)


@pytest.mark.parametrize("said, tells", [
    (another(1), True), ("0.100.0", True), ("1.0.0", True), (plugin.VERSION, False), (another(-1), False), ("0.9.9", False),
    (None, False), (..., False), ("", False), ("9", False), ("9.9.9-test", False), ("9.9.9\n", False), (9.9, False), (["9.9.9"], False)],
    ids=str)
def test_only_a_newer_number_is_told_and_the_rest_says_nothing(edmc, said, tells):
    edmc.hears(said)
    assert edmc.says == ("A newer plugin is out: %s" % said if tells else None)
    assert edmc.tab() == (["A newer plugin is out: %s" % said] if tells else [], tells)


def test_it_leads_to_the_account_page_and_is_said_once_while_edmc_runs(edmc):
    edmc.hears("9.0.0")
    Button.made["Open Account page"]()
    assert edmc.pages == ["https://ed-finder.test/account"] and edmc.says is None
    edmc.hears("9.0.0").hears("9.0.1").plays("Docked", "FSDJump")
    assert edmc.says is None
    # The settings go on saying it.
    assert edmc.tab() == (["A newer plugin is out: 9.0.1"], True)
    edmc.start().hears("9.0.1")
    assert edmc.says == "A newer plugin is out: 9.0.1"
    Button.made["Not now"]()
    assert edmc.says is None and len(edmc.pages) == 1


@pytest.mark.parametrize("over", ["Docked", "DockingCancelled", "DockingTimeout", "DockingDenied", "FSDJump", "ShutDown"])
def test_not_while_they_are_docking(edmc, over):
    edmc.plays("DockingRequested", "DockingGranted").hears("9.0.0").plays("Music", "ReceiveText")
    assert edmc.says is None
    edmc.plays(over)
    assert edmc.says == "A newer plugin is out: 9.0.0"
    # One that is there already stays where it is: nothing moves on the way in.
    edmc.plays("DockingRequested")
    assert edmc.says


def test_it_is_never_in_the_way_of_what_was_sent(edmc):
    plugin._tell("Sent 3 events · 12:00")
    edmc.hears("9.0.0")
    assert edmc.ui["status"]["text"] == "Sent 3 events · 12:00" and edmc.says
    plugin._tell("Sent 4 events · 12:01")
    assert edmc.ui["status"]["text"] == "Sent 4 events · 12:01" and edmc.says


def test_heard_of_before_the_window_is_on_the_screen_it_is_there_once_it_is(edmc, monkeypatch):
    monkeypatch.setattr(Widget, "event_generate", lambda self, event, when: None)
    edmc.hears("9.0.0")
    assert edmc.says is None
    edmc.ui["frame"].bound["<Map>"](None)
    assert edmc.says == "A newer plugin is out: 9.0.0"


def test_what_was_said_before_that_is_there_too_and_no_line_makes_the_window_wider(edmc, monkeypatch):
    monkeypatch.setattr(Widget, "event_generate", lambda self, event, when: None)
    plugin._tell("Connected to ED-Finder")
    assert edmc.ui["status"]["text"] == "Waiting for the game"
    edmc.ui["frame"].bound["<Map>"](None)
    assert edmc.ui["status"]["text"] == "Connected to ED-Finder"
    for line in ("status", "sends", "site", "goods", "target_text", "not_sent", "newer_text", "unread_text"):
        assert 0 < int(edmc.ui[line]["wraplength"]) <= 420, line


@pytest.mark.parametrize("scaling, wide", [(4 / 3, 420), (2.0, 630), (8 / 3, 840), (1.0, 420), ("", 420)])
def test_with_larger_letters_a_line_is_wider_and_no_word_is_cut(scaling, wide):
    """At "UI scale" 150 a line of 420 pixels ended in the middle of "more"."""
    widget = types.SimpleNamespace(tk=types.SimpleNamespace(call=lambda *asked: {("tk", "scaling"): scaling}[asked]))
    assert plugin.wiring.scaled(widget, 420) == wide


def test_what_must_be_read_stays_under_the_buttons_until_ok_and_goes_when_the_box_is_ticked(edmc, monkeypatch):
    ui = edmc.ui
    assert not ui["unread"].shown
    plugin._unread().say("past", plugin.PAST_NOT_SENT)
    plugin._tell("Done: 3 new lines sent. Your exploration was not sent")
    plugin._tell("Sent 4 events · 12:01")
    assert ui["unread"].shown and "NOT sent" in ui["unread_text"]["text"]
    # EDMC started again.
    edmc.start()
    assert ui["unread"].shown
    Button.made["OK, read"]()
    assert not ui["unread"].shown and not plugin._unread().text()
    plugin._unread().say("past", plugin.PAST_NOT_SENT)
    plugin._show_status()
    monkeypatch.setitem(ui, "explore_var", types.SimpleNamespace(get=lambda: 1))
    plugin.prefs_changed("Test Pilot", False)
    assert not ui["unread"].shown


def test_a_site_that_takes_it_back_takes_the_line_away(edmc):
    edmc.hears("9.0.0").hears(plugin.VERSION)
    assert edmc.says is None and edmc.tab() == ([], False)
    edmc.hears("9.0.0")
    assert edmc.says


def test_nothing_is_asked_or_sent_for_it():
    """The question about the stops is what it was, and comes as often as it did."""
    before, after = Pilot(), Pilot()

    def answered(*sent):
        status, told = after.site.post(*sent)
        return status, {**told, "newest_plugin": "9.0.0"}
    after.route.ask = answered
    waits = [[one.later(seconds) for seconds in (0, 61, 61)] for one in (before, after)]
    assert waits[0] == waits[1] and before.site.asked == after.site.asked == [{"playing": False}] * 3


def test_the_site_says_it_under_the_name_the_plugin_reads_and_only_what_it_gives_out(monkeypatch):
    plugin_download.plugin_zip.cache_clear()
    assert plugin_download.given_out() == plugin.VERSION
    told = json.loads(my_route.RouteMoved(moved=False, newest_plugin=plugin_download.given_out()).model_dump_json())
    assert told["newest_plugin"] == plugin.VERSION
    # A site without the plugin's files.
    monkeypatch.setattr(plugin_download, "PLACES", ())
    plugin_download.plugin_zip.cache_clear()
    try:
        assert plugin_download.given_out() is None
    finally:
        plugin_download.plugin_zip.cache_clear()


def test_the_plugin_never_fetches_or_changes_a_file_of_its_own():
    """It says that there is a newer one. Putting it in place is the member's."""
    for name in CODE:
        code = (PLUGIN.parent / name).read_text(encoding="utf-8")
        for word in ("plugin/download", "zipfile", "urllib.request", "shutil", "write_bytes", "write_text", "os.remove", "os.replace",
                     "exec(", "eval(", "subprocess"):
            assert word not in code, (name, word)


def test_the_guide_says_what_is_new_in_this_version_and_in_none_after_it():
    """A new number without its lines in the guide, or lines for a number the plugin does not have
    yet, is a release that says the wrong thing about itself."""
    guide = " ".join((PLUGIN.parent / "README.md").read_text(encoding="utf-8").split())

    def number(said):
        return tuple(int(part) for part in said.split("."))
    assert "New in version %s: " % plugin.VERSION in guide, "the guide says what is new in %s" % plugin.VERSION
    named = set(re.findall(r"\bversion ([0-9]+\.[0-9]+\.[0-9]+)", guide, flags=re.I))
    assert len(named) >= 5 and not {said for said in named if number(said) > number(plugin.VERSION)}, "no version after this one is named"


def test_the_guide_says_it_and_how_to_put_it_in_place():
    guide = " ".join((PLUGIN.parent / "README.md").read_text(encoding="utf-8").split())
    part = guide[guide.index("## Updating"):guide.index("## The tracker: a small window")]
    for words in ("A newer plugin is out", "**Open Account page**", "**Not now**", "once each time EDMC runs", "nothing is sent for it",
                  "**Open Plugins Folder**", "**File → Exit**", "Delete the old `EDFinder` folder", "Your key"):
        assert words in part, words
