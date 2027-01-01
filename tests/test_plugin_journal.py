"""A member's exploration, sent by ED-Finder's EDMC plugin only when they have
chosen that: the plugin's side (apps/edmc-plugin/EDFinder/edfinder_journal.py) and the
site's (routers/plugin_journal.py, journal/store.py).

What must hold: with the box not ticked nothing of it leaves the PC; ticked, the
kinds of line the member was told of go and no other; a line the plugin sends
and the same line from the Account page's upload are one row, whichever comes
first; one journal file stays one row while the game writes it; only a linked
commander's lines are taken, and only that account reads them; an ED-Finder
without the address, or one that is busy, holds up nothing else; and no death is
sent for a member who ticked the box when its words left deaths out, until they
say so.

The journal both sides read is tests/fixtures/journal/both-ways.txt, and what the
page sends of it was recorded from the page's own reader (both-ways.json; a
Vitest test holds the page to it). The database tests go through the addresses
against real PostgreSQL 18, and need RATINGS_V4_VALIDATION_DATABASE_URL. CI sets
EDF_DB_TESTS_REQUIRED=1 so they cannot be skipped there.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import sys
import time
import types
import uuid

from fastapi import FastAPI
import httpx
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://plugin-journal-test.invalid")

from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.exobiology import missing_time  # noqa: E402
from edfinder_api.haul import keys  # noqa: E402
from edfinder_api.journal import event_contract, store  # noqa: E402
from edfinder_api.routers import plugin_journal as route  # noqa: E402
from edfinder_api.routers import v3_journal as page_route  # noqa: E402
from tests.test_edmc_plugin import Box, Clock, FakeConfig, Site as AnySite, plugin, receipt, samples  # noqa: E402
from tests.test_journal_upload import (  # noqa: E402
    MINE, MY_FID, THEIR_FID, THEIRS, link_the_commanders, me, sent, stored, the_apis_own_pool, them,
    to_send_again,
)

FIXTURES = Path(__file__).resolve().parent / "fixtures/journal"
JOURNAL = (FIXTURES / "both-ways.txt").read_bytes()
FROM_THE_PAGE = json.loads((FIXTURES / "both-ways.json").read_text(encoding="utf-8"))
NAME = FROM_THE_PAGE["files"][0]["name"]
KINDS = event_contract.EXPLORATION_KINDS
SHARED = [event for event in FROM_THE_PAGE["events"] if event["event_type"] in KINDS]
ALL = len(SHARED)
EVENTS = "https://ed-finder.test" + plugin.ADDRESS
LINES = "https://ed-finder.test" + plugin.JOURNAL_ADDRESS
# The system of the journal's jump, and two of its scans.
SYSTEM = "6131166483162"


class Site(AnySite):
    """The answers given are those to exploration; Haul's events are always taken."""

    def post(self, url, body, key):
        if url == LINES:
            return super().post(url, body, key)
        self.posted.append((url, json.loads(json.dumps(body)), key))
        return 200


class Settings(FakeConfig):
    def __init__(self, ticked: bool | None = None):
        super().__init__()
        if ticked is not None:
            self.tick(ticked)

    def tick(self, on: bool) -> None:
        plugin.ExploreChoice(lambda: self).choose(on)


def pc(folder, site, config, data: bytes = JOURNAL):
    """The plugin on one PC with one journal file, read as the game writes it."""
    (folder / NAME).write_bytes(data)
    told, clock = [], Clock(1000.0)
    out = plugin.Sender(site.post, lambda: ("edfp_key", "https://ed-finder.test/"), told.append, clock=clock,
                        explore=plugin.ExploreChoice(lambda: config) if config is not None else None)
    follower = plugin.Follower(lambda: folder, out)
    follower.look()
    return out, follower, told, clock


def more(folder, data: bytes) -> None:
    with (folder / NAME).open("ab") as file:
        file.write(data)


def bodies(site) -> list[dict]:
    return [body for url, body, _ in site.posted if url == LINES]


def as_kept(event: dict) -> dict:
    """The line as the plugin sends it and the site keeps it. From the page the
    same, but for a death and a codex entry, of which the plugin sends less."""
    payload = event_contract.strip_payload(event["event_type"], event["payload"])[0]
    if event["event_type"] in plugin.SENT_IN_PART:
        fields = (*plugin.EXPLORED[event["event_type"]], "GameVersion", "GameBuild")
        payload = {key: payload[key] for key in fields if key in payload}
    return {**event, "payload": payload}


def in_parts(count: int) -> list[bytes]:
    lines = JOURNAL.split(b"\r\n")[:-1]
    size = -(-len(lines) // count)
    return [b"".join(line + b"\r\n" for line in lines[at:at + size]) for at in range(0, len(lines), size)]


# -- what is sent, and that it is the page's own ---------------------------------------------


def test_the_plugin_and_the_site_agree_on_the_kinds_and_the_fields():
    assert set(plugin.EXPLORED) == KINDS
    assert plugin.EXPLORATION_READER == event_contract.EXPLORATION_READER
    assert plugin.EXPLORATION_READER in event_contract.EXPLORATION_READERS_TODAY
    # The plugin sends deaths since v5, codex entries since v6, the game's own count since v7 and
    # that a jump was boosted since v8, which only the jumps of the last month are asked.
    # The fields of the others are those of v4, so nobody is asked to upload everything again: the
    # page's reader keeps its number.
    assert {"edmc-plugin-exploration-v4", "edmc-plugin-exploration-v5", "edmc-plugin-exploration-v6",
            "edmc-plugin-exploration-v7"} < (
        event_contract.EXPLORATION_READERS_TODAY)
    assert (event_contract.EXPLORATION_READER, event_contract.JOURNAL_READER) == (
        "edmc-plugin-exploration-v8", "journal-import-worker-v4")
    assert event_contract.PLUGIN_ONLY_FIELDS == {"FSDJump": (plugin.BOOSTED,)}
    # Of the line of a start of the game: three numbers, each from inside one part of it.
    assert plugin.EXPLORED[plugin.STATISTICS] == event_contract.STATISTICS_FIELDS == tuple(plugin.COUNTED_IN)
    assert set(plugin.COUNTED_IN.values()) == {"Exobiology", "Bank_Account"}
    for kind, fields in plugin.EXPLORED.items():
        if kind not in plugin.SENT_IN_PART:
            assert {*fields, "GameVersion", "GameBuild"} == event_contract.EVENT_PAYLOAD_ALLOWLIST[kind], kind
    # Of a death: that it happened and how they came back. Not who did it, nor the cost.
    assert {kind: plugin.EXPLORED[kind] for kind in plugin.DEATHS} == {"Died": (), "Resurrect": ("Option",)}
    # Of a codex entry: what was found and where, with all that makes it the same find as the
    # page's (journal/identity.py). Not the traits, nor what is not in the site's list, as the pay.
    codex = {*plugin.EXPLORED[plugin.CODEX]}
    assert {"EntryID", "SystemAddress", "BodyID", "Latitude", "Longitude"} < codex
    assert codex < event_contract.EVENT_PAYLOAD_ALLOWLIST[plugin.CODEX] and "Traits" not in codex
    assert not KINDS & plugin.KINDS


def test_every_line_is_sent_as_the_page_sends_it(tmp_path):
    """The same fingerprint, time, place in the file and fields, line by line."""
    assert {event["event_type"] for event in SHARED} == KINDS and len(SHARED) == ALL == 31
    page = [as_kept(event) for event in SHARED]
    live, whole = Site(), Site()
    out, _, _, clock = pc(tmp_path, live, Settings(True))
    out.one_round()
    (body,) = bodies(live)
    assert body["events"] == page
    # And as text, so that 5 and 5.0, or 1 and true, are not taken for the same.
    for mine, theirs in zip(body["events"], page, strict=True):
        assert json.dumps(mine, sort_keys=True) == json.dumps(theirs, sort_keys=True)
    clock.now += 1000
    out.post = whole.post
    plugin.queue_past_exploration([tmp_path / NAME], out, lambda text: None)
    out.one_round()
    assert bodies(whole)[0]["events"] == page
    # A finished file has the page's own fingerprint too, so it is one file.
    (file,) = bodies(whole)[0]["files"]
    theirs = FROM_THE_PAGE["files"][0]
    assert {key: file[key] for key in ("name", "content_sha256", "size_bytes", "line_count")} == {
        key: theirs[key] for key in ("name", "content_sha256", "size_bytes", "line_count")}
    # The page sends kinds the plugin leaves out, so the plugin never calls a file complete.
    assert file["complete"] is False and file["event_count"] == len(SHARED) < theirs["event_count"]


def test_a_line_is_read_by_its_bytes_not_by_what_it_says():
    """Spaces round the line are not in the fingerprint; those in it are."""
    whose = b'{ "timestamp":"2026-11-15T18:00:05Z", "event":"Commander", "FID":"F1000001" }\n'
    line = JOURNAL.split(b"\r\n")[2]
    prints = []
    for written in (line + b"\r\n", b"\xef\xbb\xbf " + line + b"\t\n", line.replace(b'", "', b'","', 1) + b"\n"):
        (one,) = plugin.ExplorationFile(NAME).read(whose + written)
        prints.append(one.event["source_record_hash"])
    assert prints[0] == prints[1] == hashlib.sha256(line).hexdigest() != prints[2]


def test_a_journal_that_is_not_clearly_one_commanders_is_left_out():
    jump = JOURNAL.split(b"\r\n")[2] + b"\n"

    def whose(fid: str) -> bytes:
        return b'{ "timestamp":"2026-11-15T18:00:05Z", "event":"Commander", "FID":"%s" }\n' % fid.encode()

    for data, count in ((jump, 0), (whose("nonsense") + jump, 0), (whose("F1") + jump + whose("F1") + jump, 2),
                        (whose("F1") + jump + whose("F2") + jump, 1), (b"not json\n[]\n5\n" + whose("F1") + jump, 1),
                        (whose("F1") + jump[:-1], 0)):
        assert len(plugin.ExplorationFile(NAME).read(data)) == count, data
    # A finished file's last line needs no ending.
    assert len(plugin.ExplorationFile(NAME).read_all(whose("F1") + jump[:-1])) == 1


# -- off means off ---------------------------------------------------------------------------


@pytest.mark.parametrize("config", [None, FakeConfig(), Settings(False),
                                    FakeConfig(**{plugin.EXPLORE_SETTING: "0"}),
                                    FakeConfig(**{plugin.EXPLORE_SETTING: "True"}),
                                    FakeConfig(**{plugin.PLACE_SETTING: plugin.YES})],
                         ids=["no choice", "never asked", "unticked", "0", "True", "only the other box"])
def test_not_ticked_nothing_of_it_leaves_the_pc(tmp_path, config):
    site = Site()
    haul = json.dumps(samples()[3]).encode() + b"\r\n"     # a construction site's list
    out, follower, told, clock = pc(tmp_path, site, config, JOURNAL + haul)
    for _ in range(4):
        out.one_round()
        more(tmp_path, JOURNAL.split(b"\r\n")[2] + b"\r\n" + haul)
        follower.look()
        clock.now += 1000
    plugin.queue_past_journals(tmp_path, out, told.append)
    out.settings_changed()
    assert not [text for text in told if "xploration" in text]
    out.one_round()
    assert {url for url, _, _ in site.posted} == {EVENTS} and not out.explored
    said = json.dumps([body for _, body, _ in site.posted])
    assert not [kind for kind in KINDS if '"%s"' % kind in said]
    # Said only to who pressed the button for it.
    assert [text.split(". ")[1:] for text in told if "xploration" in text] in ([], [["Your exploration was not sent"]])


def test_unticking_stops_it_at_once_and_throws_away_what_was_waiting(tmp_path):
    site, config = Site(503), Settings(True)
    out, follower, told, clock = pc(tmp_path, site, config, in_parts(3)[0])
    out.one_round()
    assert len(bodies(site)) == 1 and out.explore_batch is not None
    config.tick(False)
    clock.now += 1000
    out.one_round()
    assert not out.explored and out.explore_batch is None
    more(tmp_path, in_parts(3)[1])
    follower.look()
    # Ticked again: what was done meanwhile stays on the PC, what comes after goes.
    config.tick(True)
    more(tmp_path, in_parts(3)[2])
    follower.look()
    out.one_round()
    assert len(bodies(site)) == 2
    before = len(in_parts(3)[0]) + len(in_parts(3)[1])
    assert bodies(site)[1]["events"] == [as_kept(one) for one in SHARED if one["source_offset"] >= before]
    # The file's fingerprint is still the whole file's: it was read all along.
    assert bodies(site)[1]["files"][0]["content_sha256"] in {
        hashlib.sha256(JOURNAL[:end]).hexdigest() for end in range(before, len(JOURNAL) + 1)}


def test_ok_alone_keeps_the_choice(monkeypatch):
    config = FakeConfig()
    monkeypatch.setattr(plugin, "_config", lambda: config)
    monkeypatch.setattr(plugin, "_sender", None)
    monkeypatch.setitem(plugin._ui, "key_var", Box("edfp_key"))
    monkeypatch.setitem(plugin._ui, "site_var", Box(""))
    monkeypatch.setitem(plugin._ui, "explore_var", Box(1))
    plugin._save_settings()
    assert plugin._explore_choice().on() is False
    plugin.prefs_changed("Test Pilot", False)
    assert plugin._explore_choice().on() is True and plugin._choice().on() is False
    monkeypatch.setitem(plugin._ui, "explore_var", Box(0))
    plugin.prefs_changed("Test Pilot", False)
    assert plugin._explore_choice().on() is False


def test_the_settings_and_the_guide_say_what_is_sent_and_how_to_stop():
    guide = " ".join((plugin.Path(plugin.__file__).parent / "README.md").read_text(encoding="utf-8").split())
    assert plugin.SEND_EXPLORATION in guide
    for said in ("jumps", "scans, mapping", "samples", "codex entries", "sales of scans and samples", "your deaths",
                 "that it happened", "whether you kept your ship", "ot who did it", "every couple of minutes",
                 "every commander you play on this PC", "Only you can see them", "with the journals you upload",
                 "ntick", "already sent stays"):
        assert said in plugin.SEND_EXPLORATION_MEANS and said in guide, said
    # Which boxes there are is said wherever the plugin says what it sends.
    page = (Path(__file__).resolve().parents[1] / "apps/web/src/lib/components/plugin-sent.ts").read_text(
        encoding="utf-8")
    head = " ".join(plugin.__doc__.split())
    assert plugin.SEND_EXPLORATION in " ".join(page.split()) and plugin.SEND_EXPLORATION in head
    for words in (page, head, plugin.SEND_EXPLORATION_MEANS):
        assert "samples, codex entries," in words and "not codex" not in words


# -- the box is empty, and it matters --------------------------------------------------


class Line:
    """Stands in for a line of EDMC's window."""

    def __init__(self):
        self.shown = False

    def grid(self):
        self.shown = True

    def grid_remove(self):
        self.shown = False


SAMPLE = {"event": "ScanOrganic", "ScanType": "Analyse"}


@pytest.fixture
def window(monkeypatch):
    """EDMC's window with the plugin's key saved. ``window()`` is EDMC started once more."""
    config = FakeConfig(**{plugin.KEY_SETTING: "edfp_key"})
    monkeypatch.setattr(plugin, "_config", lambda: config)
    for name in ("_sender", "_target", "_tracker", "_route"):
        monkeypatch.setattr(plugin.wiring, name, None)
    monkeypatch.setattr(plugin.wiring, "_watcher", plugin.Watcher())
    for name in ("site", "deaths", "place_var", "carrier_var", "target_var", "key_var"):
        monkeypatch.setitem(plugin._ui, name, None)

    def start() -> Line:
        monkeypatch.setitem(plugin._ui, "not_sent", Line())
        monkeypatch.setitem(plugin._ui, "not_sent_said", False)
        return plugin._ui["not_sent"]
    start.config = config
    return start


def play(*entries, beta=False) -> None:
    for entry in entries:
        plugin.journal_entry("Test Pilot", beta, "Sol", None, {"timestamp": "2026-12-23T19:00:00Z", **entry}, {"FID": MY_FID})


def press_ok(monkeypatch, ticked: bool, seen: bool = True) -> None:
    monkeypatch.setitem(plugin._ui, "explore_var", Box(int(ticked)))
    monkeypatch.setitem(plugin._ui, "tab_seen", seen)
    plugin.prefs_changed("Test Pilot", False)


@pytest.mark.parametrize("entry, said", [
    (SAMPLE, True), ({"event": "SellOrganicData"}, True), ({"event": "SellExplorationData"}, True),
    ({"event": "MultiSellExplorationData"}, True), ({"event": "Died"}, True),
    ({**SAMPLE, "ScanType": "Log"}, False), ({**SAMPLE, "ScanType": "Sample"}, False), ({"event": "FSDJump"}, False),
    ({"event": "Scan"}, False), ({"event": "MarketSell"}, False)])
def test_the_window_says_that_samples_and_sales_are_not_sent_when_there_is_one(window, entry, said):
    line = window()
    play(entry)
    assert line.shown is said


def test_it_is_said_once_while_edmc_runs_and_never_to_who_has_no_key_or_plays_the_beta(window):
    line = window()
    play(SAMPLE, beta=True)
    assert not line.shown
    window.config.set(plugin.KEY_SETTING, "")
    play(SAMPLE)
    assert not line.shown and not window.config.get_str(plugin.NOT_SENT_SETTING)
    window.config.set(plugin.KEY_SETTING, "edfp_key")
    play(SAMPLE)
    assert line.shown
    line.grid_remove()
    play(SAMPLE, {"event": "Died"})
    assert not line.shown
    line = window()
    play({"event": "Died"})
    assert line.shown


def test_ticking_the_box_takes_the_line_away(window, monkeypatch):
    line = window()
    play(SAMPLE)
    press_ok(monkeypatch, True)
    assert not line.shown and plugin._explore_choice().on()
    line = window()
    play(SAMPLE)
    assert not line.shown


def test_ok_with_the_box_left_empty_is_the_last_of_it(window, monkeypatch):
    line = window()
    # The first OK, with the key put in, says nothing of the box yet.
    press_ok(monkeypatch, False)
    play(SAMPLE)
    assert line.shown
    # Nor does OK for something else in EDMC's settings.
    press_ok(monkeypatch, False, seen=False)
    assert line.shown
    press_ok(monkeypatch, False)
    assert not line.shown
    for _ in range(2):
        line = window()
        play(SAMPLE, {"event": "SellOrganicData"})
        assert not line.shown


def test_who_took_the_tick_out_is_not_told(window, monkeypatch):
    press_ok(monkeypatch, True)
    press_ok(monkeypatch, False)
    line = window()
    play(SAMPLE)
    assert not line.shown
    # Ticked and taken out again it is the same, and nothing of it is a promise to send.
    assert not plugin._explore_choice().on() and not plugin._explore_choice().deaths()


def test_the_line_sends_nothing_and_the_guide_tells_of_it(window, monkeypatch):
    site = Site()
    out = plugin.Sender(site.post, lambda: ("edfp_key", "https://x.test"), lambda text: None,
                        explore=plugin.ExploreChoice(lambda: window.config))
    monkeypatch.setattr(plugin.wiring, "_sender", out)
    line = window()
    play(SAMPLE, {"event": "SellOrganicData"}, {"event": "Died"})
    out.one_round()
    assert line.shown and site.posted == [] and not out.items
    guide = " ".join((plugin.Path(plugin.__file__).parent / "README.md").read_text(encoding="utf-8").split())
    assert plugin.NOT_SENT_LINE.split(".")[0] in guide and "Nothing is sent by that" in guide


def test_a_tab_that_came_on_the_screen_has_been_seen(window, monkeypatch):
    """EDMC makes the tab of every plugin when its settings open."""
    class Widget:
        bound = {}

        def __init__(self, *_, **__):
            pass

        def bind(self, event, call):
            Widget.bound[event] = call

        def __getattr__(self, name):
            return lambda *_, **__: None

    named = types.SimpleNamespace(**dict.fromkeys(("Frame", "Label", "EntryMenu", "Checkbutton", "Button", "OptionMenu"), Widget))
    monkeypatch.setitem(sys.modules, "myNotebook", named)
    monkeypatch.setitem(sys.modules, "tkinter", types.SimpleNamespace(
        StringVar=lambda value: Box(value), IntVar=lambda value: Box(value), W="w", EW="ew", LEFT="left"))
    for name in ("key_var", "site_var", "place_var", "carrier_var", "explore_var", "target_var", "range_var", "distance_var", "look_var", "small_var", "map_var",
                 "prefs_status", "tab_seen"):
        monkeypatch.setitem(plugin._ui, name, None)
    line = window()
    play(SAMPLE)
    plugin.plugin_prefs(None, "Test Pilot", False)
    plugin.prefs_changed("Test Pilot", False)
    assert line.shown
    plugin.plugin_prefs(None, "Test Pilot", False)
    Widget.bound["<Map>"](None)
    plugin.prefs_changed("Test Pilot", False)
    assert not line.shown


# -- deaths, which the box did not cover at first ------------------------------------------------


def deaths_sent(site) -> list[str]:
    return [event["event_type"] for body in bodies(site) for event in body["events"]
            if event["event_type"] in plugin.DEATHS]


def test_a_member_from_before_is_asked_first_and_no_death_goes_until_then(tmp_path, monkeypatch):
    """Ticked in 0.6.0, whose words left deaths out."""
    site, config = Site(), FakeConfig(**{plugin.EXPLORE_SETTING: plugin.YES})
    choice = plugin.ExploreChoice(lambda: config)
    assert choice.on() and choice.must_say() and not choice.deaths()
    out, follower, _, clock = pc(tmp_path, site, config)
    plugin.queue_past_exploration([tmp_path / NAME], out, lambda text: None)
    for _ in range(3):
        out.one_round()
        clock.now += 1000
    # Nor a codex entry, nor the game's count, which the box did not cover then either.
    assert sum(len(body["events"]) for body in bodies(site)) == 2 * (ALL - 8) and deaths_sent(site) == []
    # OK in the settings, pressed for something else with the box as it was, does not answer it.
    choice.choose(True)
    assert choice.must_say()
    # OK beside the line about it does, from then on, and it is not said again.
    monkeypatch.setattr(plugin, "_config", lambda: config)
    told = []
    monkeypatch.setattr(plugin, "_tell", told.append)
    plugin._agree_to_deaths()
    assert not choice.must_say() and choice.deaths() and "Send past journals" in told[-1]
    plugin.queue_past_exploration([tmp_path / NAME], out, lambda text: None)
    out.one_round()
    assert deaths_sent(site) == ["Died", "Resurrect", "Resurrect"]


def test_ticking_the_box_with_todays_words_covers_deaths_and_unticking_ends_both(tmp_path):
    config = Settings(True)
    choice = plugin.ExploreChoice(lambda: config)
    assert choice.deaths() and not choice.must_say()
    choice.choose(False)
    choice.agree()
    assert not choice.on() and not choice.deaths() and not choice.must_say()


def test_who_did_it_and_what_it_cost_stay_on_the_pc(tmp_path):
    killed = (b'{ "timestamp":"2026-11-15T19:59:00Z", "event":"Died", "KillerName":"Cmdr Somebody", '
              b'"KillerShip":"python", "KillerRank":"Elite" }\r\n')
    site = Site()
    out, _, _, _ = pc(tmp_path, site, Settings(True), JOURNAL + killed)
    out.one_round()
    said = json.dumps(bodies(site))
    for secret in ("Somebody", "Killer", "ps_turretbasesmall_3m", '"Cost"', "36479", "Bankrupt"):
        assert secret not in said, secret
    assert deaths_sent(site)[-1] == "Died"


def test_after_a_death_from_the_plugin_nothing_is_left_to_lose(tmp_path):
    """The two sides together: what the plugin sends of a death is what the page's sum needs."""
    from tests.helpers import my_journal as j
    from edfinder_api.exobiology import my_samples

    whose = {"timestamp": "2026-09-01T00:00:00Z", "event": "Commander", "FID": MY_FID}
    for back, ship_lost in ((j.REBUY, True), (j.RECOVER, False)):
        lines = [whose, j.changed(j.DIED, "2026-09-03T20:00:00Z"), j.changed(back, "2026-09-03T20:01:00Z")]
        read = plugin.ExplorationFile(NAME).read(b"".join(json.dumps(line).encode() + b"\n" for line in lines))
        rows = [{"event_type": one.event["event_type"], "payload": one.event["payload"], "system_id64": None,
                 "body_id": None, "event_timestamp": datetime.fromisoformat(one.event["event_timestamp"])}
                for one in read]
        found = my_samples.carried(rows)
        assert found.last_death.ship_lost is ship_lost and (found.ship_lost_at is not None) is ship_lost


# -- the game's own count, which it did not cover before 0.25.0 ------------------------------------

START_OF_THE_GAME = next(line for line in JOURNAL.split(b"\r\n") if b'"Statistics"' in line)


def counts_sent(site) -> list[dict]:
    return [event["payload"] for body in bodies(site) for event in body["events"] if event["event_type"] == plugin.STATISTICS]


def test_of_the_line_of_a_start_three_numbers_are_sent_and_nothing_else():
    whole = json.loads(START_OF_THE_GAME)
    assert {"Bank_Account", "Crime", "Combat", "Exploration", "Exobiology"} < set(whole) and whole["Bank_Account"]["Current_Wealth"]
    (line,) = [one.event for one in plugin.ExplorationFile(NAME).read_all(JOURNAL) if one.event["event_type"] == plugin.STATISTICS]
    assert line["payload"] == {"Organic_Data": 2, "Organic_Data_Profits": 13350500, "Insurance_Claims": 2}
    assert line == next(event for event in SHARED if event["event_type"] == plugin.STATISTICS)
    # And the site keeps no more of it, whatever it is sent.
    assert event_contract.strip_payload("Statistics", {**line["payload"], "Current_Wealth": 5, "Bank_Account": {"x": 1}})[0] == line["payload"]
    assert plugin.counts_of({"Exobiology": {"Organic_Data": 0}}) == {"Organic_Data": 0}
    # A line that does not say how many samples were sold is not sent.
    for odd in ({}, {"Bank_Account": {"Insurance_Claims": 2}}, {"Exobiology": {"Organic_Data": "2"}}, {"Exobiology": {"Organic_Data": True}},
                {"Exobiology": {"Organic_Data": -1}}, {"Exobiology": [2]}, {"Organic_Data": 2}):
        assert plugin.counts_of(odd) is None, odd


def test_who_ticked_the_box_before_its_words_named_the_count_sends_none_until_they_say_yes(tmp_path, monkeypatch, window):
    site, config = Site(), FakeConfig(**{plugin.KEY_SETTING: "edfp_key", plugin.WORDS_SETTING: "3", plugin.EXPLORE_SETTING: plugin.YES,
                                         plugin.DEATHS_SETTING: plugin.YES, plugin.CODEX_SETTING: plugin.YES})
    choice, unread = plugin.ExploreChoice(lambda: config), plugin.Unread(lambda: config)
    assert choice.on() and choice.codex() and not choice.counts()
    plugin.tell_of_the_new(config, unread)
    assert unread.text() == plugin.NEW_LINE_BOTH
    out, _, _, clock = pc(tmp_path, site, config)
    out.one_round()
    assert sum(len(body["events"]) for body in bodies(site)) == ALL - 1 and counts_sent(site) == []
    # OK pressed for another tab says nothing of it; with this one before them it does.
    choice.choose(True, seen=False)
    assert not choice.counts()
    choice.choose(True)
    assert choice.counts()
    clock.now += 1000
    plugin.queue_past_exploration([tmp_path / NAME], out, lambda text: None)
    out.one_round()
    assert counts_sent(site) == [{"Organic_Data": 2, "Organic_Data_Profits": 13350500, "Insurance_Claims": 2}]
    # Taking the tick out takes the yes with it, and one who ticks it anew has read the words.
    choice.choose(False)
    assert not choice.counts() and config.get_str(plugin.COUNTS_SETTING) == ""
    choice.choose(True)
    assert choice.counts()


def test_ok_in_the_settings_puts_the_line_about_the_count_away(window, monkeypatch):
    config = window.config
    config.set(plugin.EXPLORE_SETTING, plugin.YES)
    config.set(plugin.BOOSTS_SETTING, plugin.YES)
    unread, choice = plugin.Unread(lambda: config), plugin.ExploreChoice(lambda: config)
    plugin.tell_of_the_new(config, unread)
    assert plugin.NEW_LINE_COUNTS in unread.text() and not choice.counts()
    press_ok(monkeypatch, True, seen=False)
    assert plugin.NEW_LINE_COUNTS in unread.text() and not choice.counts()
    press_ok(monkeypatch, True)
    assert plugin.NEW_LINE_COUNTS not in unread.text() and choice.counts()


# -- that a jump was boosted, which it did not cover before 0.25.5 ---------------------------------

A_JUMP = next(line for line in JOURNAL.split(b"\r\n") if b'"FSDJump"' in line)
# MADE UP: the real line with the game's own field put in, as Frontier's journal manual names it.
BOOSTED_JUMP = JOURNAL.replace(A_JUMP, A_JUMP.replace(b'"FuelUsed"', b'"BoostUsed":3, "FuelUsed"'))


def jumps_sent(site) -> list[dict]:
    return [event["payload"] for body in bodies(site) for event in body["events"] if event["event_type"] == "FSDJump"]


def test_with_a_boosted_jump_goes_the_games_note_and_the_site_keeps_it(tmp_path):
    site, config = Site(), Settings(True)
    pc(tmp_path, site, config, BOOSTED_JUMP)[0].one_round()
    (jump,) = jumps_sent(site)
    assert jump["BoostUsed"] == 3
    assert event_contract.strip_payload("FSDJump", jump) == (jump, 0)
    # A jump that was not boosted has no such field in the game's line, and gains none.
    plain = Site()
    pc(tmp_path, plain, config)[0].one_round()
    assert jumps_sent(plain) == [{key: value for key, value in jump.items() if key != "BoostUsed"}]


def test_who_ticked_the_box_before_its_words_named_the_boost_sends_the_jump_without_it_until_they_say_yes(tmp_path, window, monkeypatch):
    site, config = Site(), FakeConfig(**{plugin.KEY_SETTING: "edfp_key", plugin.WORDS_SETTING: "4", plugin.EXPLORE_SETTING: plugin.YES,
                                         plugin.DEATHS_SETTING: plugin.YES, plugin.CODEX_SETTING: plugin.YES, plugin.COUNTS_SETTING: plugin.YES})
    choice, unread = plugin.ExploreChoice(lambda: config), plugin.Unread(lambda: config)
    assert choice.on() and choice.counts() and not choice.boosts()
    plugin.tell_of_the_new(config, unread)
    assert unread.text() == plugin.NEW_LINE_BOOSTS and config.get_str(plugin.WORDS_SETTING) == plugin.WORDS
    out, _, _, clock = pc(tmp_path, site, config, BOOSTED_JUMP)
    out.one_round()
    (jump,) = jumps_sent(site)
    assert sum(len(body["events"]) for body in bodies(site)) == ALL and "BoostUsed" not in jump and jump["JumpDist"] and jump["FuelUsed"]
    # OK pressed for another tab says nothing of it; with this one before them it does.
    choice.choose(True, seen=False)
    assert not choice.boosts()
    choice.choose(True)
    assert choice.boosts()
    clock.now += 1000
    plugin.queue_past_exploration([tmp_path / NAME], out, lambda text: None)
    out.one_round()
    assert [one.get("BoostUsed") for one in jumps_sent(site)] == [None, 3]
    choice.choose(False)
    assert not choice.boosts() and config.get_str(plugin.BOOSTS_SETTING) == ""


def test_ok_in_the_settings_puts_the_line_about_the_boost_away(window, monkeypatch):
    config = window.config
    config.set(plugin.EXPLORE_SETTING, plugin.YES)
    config.set(plugin.COUNTS_SETTING, plugin.YES)
    unread, choice = plugin.Unread(lambda: config), plugin.ExploreChoice(lambda: config)
    plugin.tell_of_the_new(config, unread)
    press_ok(monkeypatch, True, seen=False)
    assert plugin.NEW_LINE_BOOSTS in unread.text() and not choice.boosts()
    press_ok(monkeypatch, True)
    assert plugin.NEW_LINE_BOOSTS not in unread.text() and choice.boosts()


def test_both_at_once_are_one_line_that_names_all_that_is_sent_and_one_save_says_yes_to_both(window, monkeypatch):
    """Who had the line about the count waiting since 0.25.0 had a second one below it, for the same Save."""
    config = window.config
    config.set(plugin.EXPLORE_SETTING, plugin.YES)
    config.set(plugin.CODEX_SETTING, plugin.YES)
    config.set(plugin.WORDS_SETTING, "4")
    unread, choice = plugin.Unread(lambda: config), plugin.ExploreChoice(lambda: config)
    unread.say("counts", plugin.NEW_LINE_COUNTS)
    plugin.tell_of_the_new(config, unread)
    line = plugin.NEW_LINE_BOTH
    assert unread.text() == line and len(line) < 0.85 * len(plugin.NEW_LINE_COUNTS + plugin.NEW_LINE_BOOSTS)
    for named in ("At each start", "how many samples you have ever sold, what they paid, and how many ships you have lost",
                  "the game's own note that it was boosted, with materials or by a star", "what you sold on a PC that sends nothing",
                  "leave it out of how far your ship jumps", "Open File, Settings, ED-Finder and press Save to send both.",
                  "Until then neither is sent: your jumps go without the note."):
        assert named in line, named
    press_ok(monkeypatch, True, seen=False)
    assert unread.text() == line and not choice.counts() and not choice.boosts()
    press_ok(monkeypatch, True)
    assert unread.text() == "" and choice.counts() and choice.boosts()


def test_the_settings_the_guide_and_the_page_name_the_boost():
    guide = " ".join((plugin.Path(plugin.__file__).parent / "README.md").read_text(encoding="utf-8").split())
    page = (Path(__file__).resolve().parents[1] / "apps/web/src/lib/components/plugin-sent.ts").read_text(encoding="utf-8")
    for words in (plugin.SEND_EXPLORATION_MEANS, plugin.NEW_LINE_BOOSTS, plugin.NEW_LINE_BOTH, guide, page.replace("’", "'")):
        assert "the game's own note" in words and "boosted, with materials or by a star" in words
    # The key that ticks the box for what another PC sends is a yes too, by the words above it.
    offered = plugin.having("SENT_KINDS")[0]
    assert "jumps and which of them were boosted" in offered.SENT_KINDS["exploration"][1] and "jumps and which of them were boosted" in page
    assert "boosts" in plugin.SEND_EXPLORATION_SHORT and "(``BoostUsed``)" in " ".join(plugin.__doc__.split())


# -- codex entries, which it did not cover before 0.17.0 -----------------------------------------


def test_ok_in_the_settings_with_the_tab_seen_says_yes_to_codex_entries_and_puts_the_line_away(window, monkeypatch):
    config = window.config
    config.set(plugin.EXPLORE_SETTING, plugin.YES)
    unread, choice = plugin.Unread(lambda: config), plugin.ExploreChoice(lambda: config)
    plugin.tell_of_the_new(config, unread)
    assert plugin.NEW_LINE_CODEX in unread.text() and not choice.codex()
    # EDMC's OK is for all its tabs: one pressed for another says nothing of this.
    press_ok(monkeypatch, True, seen=False)
    assert plugin.NEW_LINE_CODEX in unread.text() and not choice.codex()
    press_ok(monkeypatch, True)
    assert plugin.NEW_LINE_CODEX not in unread.text() and choice.codex()
    # Whoever takes the tick out has answered too, and nothing is left of the yes.
    unread.say("codex", plugin.NEW_LINE_CODEX)
    press_ok(monkeypatch, False)
    assert plugin.NEW_LINE_CODEX not in unread.text() and not choice.codex()


def test_past_journals_leave_codex_entries_out_until_the_yes(tmp_path):
    site, config = Site(), Settings(True)
    config.set(plugin.CODEX_SETTING, "")
    out, _, _, clock = pc(tmp_path, site, config)
    plugin.queue_past_exploration([tmp_path / NAME], out, lambda text: None)
    for _ in range(3):
        out.one_round()
        clock.now += 1000
    sent = [event["event_type"] for body in bodies(site) for event in body["events"]]
    assert len(sent) == 2 * (ALL - 4) and plugin.CODEX not in sent


# -- how it goes ------------------------------------------------------------------------------


def test_playing_sends_a_batch_now_and_then_and_not_a_request_a_line(tmp_path, monkeypatch):
    # Sales and deaths, which do not wait, have a test of their own below.
    monkeypatch.setattr(plugin, "OFF_THE_SHIP", frozenset())
    parts = [line + b"\r\n" for line in JOURNAL.split(b"\r\n")[:-1]]
    site = Site()
    out, follower, told, clock = pc(tmp_path, site, Settings(True), b"".join(parts[:3]))
    out.one_round()
    assert len(bodies(site)) == 1 and told[-1].startswith("Sent ") and out.explore_sent == 1
    for part in parts[3:-1]:
        more(tmp_path, part)
        follower.look()
        clock.now += 1
        out.one_round()
    assert len(bodies(site)) == 1
    clock.now += plugin.EXPLORE_EVERY_SECONDS
    out.one_round()
    assert len(bodies(site)) == 2 and len(bodies(site)[1]["events"]) == ALL - 1
    # The game closes: what is left goes at once.
    more(tmp_path, parts[2])
    follower.look()
    out.wake.clear()
    out.one_round()
    assert len(bodies(site)) == 2
    more(tmp_path, parts[-1])
    follower.look()
    assert out.wake.is_set()
    clock.now += plugin.EXPLORE_PAUSE_SECONDS
    out.one_round()
    assert len(bodies(site)) == 3 and not out.explored


@pytest.mark.parametrize("kind", ["SellOrganicData", "SellExplorationData", "MultiSellExplorationData", "Died"])
def test_a_sale_or_a_death_does_not_wait_and_takes_along_what_waited(tmp_path, kind):
    from tests.helpers import my_journal as j

    whose = {"timestamp": "2026-09-01T00:00:00Z", "event": "Commander", "FID": MY_FID}
    ended = {
        "SellOrganicData": j.sale(["Stratum Tectonicas"], "2026-09-03T20:00:00Z"),
        "Died": j.changed(j.DIED, "2026-09-03T20:00:00Z"),
    }.get(kind, {"timestamp": "2026-09-03T20:00:00Z", "event": kind, "TotalEarnings": 1000})

    def written(*lines):
        return b"".join(json.dumps(line).encode() + b"\r\n" for line in lines)

    def sampled(day):
        return j.sampled("Stratum Tectonicas", j.YU_P_D4, day)

    site = Site()
    out, follower, _, clock = pc(tmp_path, site, Settings(True), written(whose, sampled("2026-09-02T20:00:00Z")))
    out.one_round()
    more(tmp_path, written(sampled("2026-09-02T21:00:00Z")))
    follower.look()
    clock.now += plugin.EXPLORE_PAUSE_SECONDS
    out.one_round()
    assert len(bodies(site)) == 1, "a sample waits for the next batch"
    out.wake.clear()
    more(tmp_path, written(ended))
    follower.look()
    assert out.wake.is_set()
    out.one_round()
    assert [one["event_type"] for one in bodies(site)[-1]["events"]] == ["ScanOrganic", kind]
    # And then it is as before.
    more(tmp_path, written(sampled("2026-09-04T21:00:00Z")))
    follower.look()
    clock.now += plugin.EXPLORE_PAUSE_SECONDS
    out.one_round()
    assert len(bodies(site)) == 2


def test_a_growing_file_says_what_it_grew_from(tmp_path):
    site = Site()
    first, second, third = in_parts(3)
    out, follower, _, clock = pc(tmp_path, site, Settings(True), first)
    out.one_round()
    for part in (second, third):
        more(tmp_path, part)
        follower.look()
        clock.now += 1000
        out.one_round()
    files = [body["files"][0] for body in bodies(site)]
    assert [file.get("grew_from") for file in files] == [None, *(file["content_sha256"] for file in files[:-1])]
    for file in files:
        assert file["content_sha256"] == hashlib.sha256(JOURNAL[:file["size_bytes"]]).hexdigest()
        assert file["line_count"] == JOURNAL[:file["size_bytes"]].count(b"\n")
    assert [event for body in bodies(site) for event in body["events"]] == [as_kept(event) for event in SHARED]


def test_past_journals_go_in_batches_the_site_takes_one_a_round(tmp_path):
    """Ten years of journals: many small files together, a long one in parts,
    each commander's apart, and Haul's events between them."""
    site = Site()
    out, _, told, clock = pc(tmp_path, site, Settings(True), b"")
    for number in range(60):
        (tmp_path / ("Journal.2026-11-16T1800%02d.01.log" % number)).write_bytes(JOURNAL)
    other = JOURNAL.replace(MY_FID.encode(), THEIR_FID.encode())
    (tmp_path / "Journal.2026-11-17T180000.01.log").write_bytes(other)
    plugin.queue_past_journals(tmp_path, out, told.append)
    assert told[-1] == "Past exploration queued: %s lines" % "{:,}".format(61 * ALL)
    rounds = 0
    while out.explored:
        # However often it is woken, there is a pause between two batches.
        for _ in range(3):
            out.one_round()
        assert out.pause == plugin.EXPLORE_PAUSE_SECONDS or not out.explored
        clock.now += plugin.EXPLORE_PAUSE_SECONDS
        rounds += 1
        assert len(bodies(site)) == rounds
    assert rounds > 2
    for body in bodies(site):
        route.PluginJournalLines(**body)
        assert len(json.dumps(body)) < 600_000 and len(body["events"]) <= plugin.BATCH_MAX
    assert {body["fid"] for body in bodies(site)} == {MY_FID, THEIR_FID}
    assert sum(len(body["events"]) for body in bodies(site) if body["fid"] == THEIR_FID) == ALL
    assert plugin.BATCH_MAX == route.MAX_LINES and plugin.EXPLORE_FILES_MAX == route.MAX_FILES


@pytest.mark.parametrize("answer, wait", [(404, 3600), (405, 3600), (503, 5), (530, 5), ((429, 40), 40),
                                          ((503, 10 ** 6), plugin.RETRY_AFTER_MAX_SECONDS), (OSError("no way"), 5)])
def test_an_old_site_or_a_busy_one_holds_up_nothing_else_and_loses_nothing(tmp_path, answer, wait):
    site = Site(answer)
    haul = json.dumps(samples()[3]).encode() + b"\r\n"     # a construction site's list
    out, follower, told, clock = pc(tmp_path, site, Settings(True), JOURNAL + haul)
    out.one_round()
    assert [url for url, _, _ in site.posted] == [EVENTS, LINES] and len(out.explored) == ALL
    asked = bodies(site)[0]
    clock.now += wait - 1
    more(tmp_path, haul + JOURNAL.split(b"\r\n")[2] + b"\r\n")
    follower.look()
    out.one_round()
    assert [url for url, _, _ in site.posted] == [EVENTS, LINES, EVENTS]
    clock.now += 2
    out.one_round()
    # The batch goes again as it was, so that a lost answer makes no second file.
    assert bodies(site)[1] == asked and len(out.explored) == 1


def test_a_site_without_the_address_does_not_keep_the_past_journals_waiting(tmp_path, monkeypatch):
    monkeypatch.setattr(plugin, "PAST_JOURNALS_ROOM", 10)
    out, _, told, _ = pc(tmp_path, Site(404), Settings(True))
    out.one_round()
    assert out.explore_no_address
    plugin.queue_past_exploration([tmp_path / NAME] * 3, out, told.append)
    assert told[-1] == "This ED-Finder cannot take your exploration yet: press Send past journals again later"


def unread_of(config=None) -> "plugin.Unread":
    config = config or FakeConfig()
    return plugin.Unread(lambda: config)


def whole_past(tmp_path, answers, choice) -> tuple:
    """"Send past journals", to its end: what the window said last, and what stays there."""
    site = AnySite(*answers)
    (tmp_path / "on-its-own").mkdir()
    out, _, told, clock = pc(tmp_path / "on-its-own", site, choice, b"")
    (tmp_path / NAME).write_bytes(JOURNAL + json.dumps(samples()[3]).encode() + b"\r\n")
    out.unread = unread_of()
    plugin.queue_past_journals(tmp_path, out, told.append)
    for _ in range(4):
        out.one_round()
        clock.now += plugin.EXPLORE_PAUSE_SECONDS
    return told[-1], out.unread.text(), [url for url, _, _ in site.posted]


@pytest.mark.parametrize("kept, begins", [(0, "Haul has all of it already"), (1, "1 new line sent")])
def test_past_journals_with_the_box_empty_never_say_that_all_of_it_is_there(tmp_path, kept, begins):
    last, stays, asked = whole_past(tmp_path, [(200, {**receipt(0, []), "kept": kept})], Settings(False))
    assert last == "Done: %s. Your exploration was not sent" % begins
    assert "NOT sent" in stays and plugin.SEND_EXPLORATION in stays and "File, Settings" in stays
    assert asked == [EVENTS]


def test_with_the_box_ticked_all_of_it_goes_and_nothing_stays_said(tmp_path):
    nothing_new = (200, {**receipt(0, []), "kept": 0})
    last, stays, asked = whole_past(tmp_path, [nothing_new, nothing_new], Settings(True))
    assert (last, stays, asked) == ("Done: ED-Finder has all of it already", "", [EVENTS, LINES])


def test_a_box_emptied_before_the_past_has_gone_is_said_too(tmp_path):
    choice = Settings(True)
    out, _, told, _ = pc(tmp_path, Site(), choice)
    out.unread = unread_of()
    plugin.queue_past_journals(tmp_path, out, told.append)
    choice.tick(False)
    out.settings_changed()
    out.one_round()
    assert told[-1].endswith("Your exploration was not sent") and out.unread.text()


def test_a_refused_batch_stays_said_with_how_many_lines_were_in_it(tmp_path):
    out, _, told, _ = pc(tmp_path, Site(422), Settings(True))
    out.unread = unread_of()
    haul = samples()[3]
    out.one_round()
    assert out.unread.text().startswith("ED-Finder refused %d lines of your exploration (422)" % ALL)
    # What goes well after it takes the status line, and not this.
    out.add(MY_FID, haul, None)
    out.one_round()
    assert told[-1].startswith("Sent ") and "(422)" in out.unread.text()
    for answer in (413, 400):
        out.post = AnySite(answer).post
        out.add(MY_FID, haul, None)
        out.one_round()
    assert "refused 2 events (400)" in out.unread.text() and out.unread.text().count("\n") == 1


def test_a_past_with_a_refused_batch_in_it_is_not_all_there(tmp_path):
    last, stays, _ = whole_past(tmp_path, [(200, {**receipt(0, []), "kept": 0}), 422], Settings(True))
    assert last == "Done: nothing new was sent · ED-Finder refused some of your exploration (422)" and "(422)" in stays


def test_what_is_unread_is_there_after_edmc_was_closed_and_goes_when_it_is_read():
    config = FakeConfig()
    unread_of(config).say("past", "one")
    unread_of(config).say("events", "two")
    assert unread_of(config).text() == "one\ntwo"
    unread_of(config).take_back("past")
    assert unread_of(config).text() == "two"
    unread_of(config).read()
    assert unread_of(config).text() == "" and not config.get_str(plugin.UNREAD_SETTING)
    for broken in ("{", "[1]"):
        config.set(plugin.UNREAD_SETTING, broken)
        assert unread_of(config).text() == ""


def test_a_refused_key_or_batch_is_said(tmp_path):
    for answer, said, waiting in (
            (401, "ED-Finder did not accept the key", ALL), (403, "This commander is not linked", 0),
            (422, "ED-Finder refused some of your exploration (422)", 0),
            ((200, receipt(3, ["Scan: BodyID must be a uint64"])), "Sent ", 0)):
        out, _, told, _ = pc(tmp_path, Site(answer), Settings(True))
        out.one_round()
        assert told[-1].startswith(said) and len(out.explored) == waiting
        assert out.key_refused is (answer == 401)
    assert told[-1].endswith(" · 3 lines refused, see EDMC's log")


def test_a_full_queue_drops_the_oldest(tmp_path, monkeypatch):
    monkeypatch.setattr(plugin, "QUEUE_MAX", 5)
    site = Site()
    out, _, _, _ = pc(tmp_path, site, Settings(True))
    out.one_round()
    assert bodies(site)[0]["events"] == [as_kept(event) for event in SHARED[-5:]] and not out.explored


# -- the address, without a database ------------------------------------------------------------


def asked(files: list[dict] | None = None, events: list[dict] | None = None, **changes) -> dict:
    """The plugin's own request for the whole journal."""
    lines = plugin.ExplorationFile(NAME).read_all(JOURNAL)
    body = plugin.ExplorationBatch(lines).body()
    return {**body, "files": files or body["files"], "events": events or body["events"], **changes}


def test_the_address_takes_only_what_the_plugin_sends():
    route.PluginJournalLines(**asked())
    file, event = asked()["files"][0], asked()["events"][0]
    page_line = next(one for one in FROM_THE_PAGE["events"] if one["event_type"] == "Commander")
    for wrong in (asked(events=[page_line]), asked(events=[{**event, "event_type": "Touchdown"}]),
                  asked(events=[event] * 501), asked(files=[file] * 2), asked(events=[{**event, "source_file": "x"}]),
                  asked(reader=event_contract.JOURNAL_READER), asked(more=1), {**asked(), "events": []},
                  asked(files=[{**file, "grew_from": "x"}])):
        with pytest.raises(ValueError):
            route.PluginJournalLines(**wrong)


def test_one_odd_line_does_not_lose_the_rest():
    events = [event.model_dump() for event in route.PluginJournalLines(**asked()).events]
    jump = next(event for event in events if event["event_type"] == "FSDJump")
    odd = [{"StarSystem": "Nowhere"}, {"SystemAddress": "-5"}, {"SystemAddress": SYSTEM, "x": "a\0b"}]
    good, reasons = route.readable([*({**jump, "payload": payload} for payload in odd), *events])
    assert good == events and len(reasons) == 3


# -- the two ways together, in the database -------------------------------------------------------


@pytest.fixture(scope="module")
def journal_database():
    from tests import test_v3_derived_product_publication as publication
    from tests.helpers import finder_seed
    from tests.ratings_v4_pg_fixture import canonical_database

    with canonical_database() as database:
        connection = database[0]
        for name in finder_seed.migration_names():
            connection.execute((publication.MIGRATIONS / name).read_text(encoding="utf-8"))
        for account in (MINE, THEIRS):
            connection.execute("INSERT INTO v3_identity.account (account_id) VALUES (%s)", (account,))
        asyncio.run(link_the_commanders(connection))
        yield connection


@pytest.fixture
def database(journal_database, monkeypatch):
    journal_database.execute(
        "TRUNCATE v3_private.private_import, v3_private.journal_event, v3_private.journal_import_file CASCADE")
    journal_database.execute("DELETE FROM v3_identity.plugin_key")
    limiter.reset()

    async def who_is_asking(request):
        account = {"mine": MINE, "theirs": THEIRS}.get(request.headers.get("X-Test-Account", ""))
        if account is None:
            return None
        return AuthenticatedUser(account_id=account, commander_name=None, is_owner=False,
                                 recent_auth_at=datetime.now(timezone.utc), session_id=uuid.uuid4())
    monkeypatch.setattr(page_route, "get_request_user", who_is_asking)
    return journal_database


def through_the_addresses(connection, scenario):
    """Run ``scenario(client, key)``, the key being a live one of MINE's."""
    async def run():
        pool = await the_apis_own_pool(connection)
        app = FastAPI()
        app.state.limiter = limiter
        app.include_router(page_route.router)
        app.include_router(route.router)
        app.dependency_overrides[get_pool] = lambda: pool
        try:
            async with pool.acquire() as conn, conn.transaction():
                _, key = await keys.make_key(conn, MINE, "gaming PC")
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                         base_url="http://journal.test") as client:
                return await scenario(client, key)
        finally:
            await pool.close()
    return asyncio.run(run())


def by_plugin(client, key: str, body: dict):
    return client.post(plugin.JOURNAL_ADDRESS, json=body, headers={"Authorization": "Bearer %s" % key})


async def taken(client, key: str, body: dict) -> dict:
    answer = await by_plugin(client, key, body)
    assert answer.status_code == 200, answer.text
    return answer.json()


def kept(connection) -> list[tuple]:
    """Every row's own facts: what it is, when, its key, its fields and its fingerprint."""
    return connection.execute(
        """SELECT event_type, event_timestamp, event_key::text, event_payload::text, encode(source_record_hash, 'hex'),
                  source_offset, owner_account_id, owner_commander_id
             FROM v3_private.journal_event ORDER BY source_offset""").fetchall()


def the_files(connection) -> list[tuple]:
    return connection.execute(
        """SELECT file_name, encode(content_sha256, 'hex'), size_bytes, line_count
             FROM v3_private.journal_import_file ORDER BY size_bytes, created_at""").fetchall()


PAGE_FILE = (NAME, FROM_THE_PAGE["files"][0]["content_sha256"], len(JOURNAL), JOURNAL.count(b"\n"))


def test_the_same_line_from_the_plugin_and_the_page_is_one_row(database):
    async def page_first(client, key):
        return await sent(client, FROM_THE_PAGE), await taken(client, key, asked())

    page, mine = through_the_addresses(database, page_first)
    assert (page["events_inserted"], page["held_files"]) == (len(FROM_THE_PAGE["events"]), [])
    assert mine == {"received": ALL, "kept": 0, "repeated": ALL, "refused": 0, "reasons": []}
    from_the_page = kept(database)
    assert len(from_the_page) == len(FROM_THE_PAGE["events"]) and the_files(database) == [PAGE_FILE]
    database.execute(
        "TRUNCATE v3_private.private_import, v3_private.journal_event, v3_private.journal_import_file CASCADE")

    async def plugin_first(client, key):
        first, again = await taken(client, key, asked()), await taken(client, key, asked())
        alone = kept(database)
        return first, again, alone, await sent(client, FROM_THE_PAGE)

    first, again, alone, page = through_the_addresses(database, plugin_first)
    assert (first["kept"], again["kept"], again["repeated"]) == (ALL, 0, ALL)
    # What the plugin alone gives is, row for row, what the page gives of those kinds.
    assert [row for row in alone if row[0] not in plugin.SENT_IN_PART] == [
        row for row in from_the_page if row[0] in KINDS - plugin.SENT_IN_PART]
    # Of a death and a codex entry it is the same row with less in it: the line's place and
    # fingerprint are the page's, and so is what tells it from others.
    in_part = [row for row in from_the_page if row[0] in plugin.SENT_IN_PART]
    assert [(*row[:3], *row[4:]) for row in alone if row[0] in plugin.SENT_IN_PART] == [
        (*row[:3], *row[4:]) for row in in_part]
    entries = [json.loads(row[3]) for row in alone if row[0] == plugin.CODEX]
    assert len(entries) == 4 and all({"EntryID", "Name", "Region", "System"} < set(one) for one in entries)
    assert not any({"Traits", "VoucherAmount"} & set(one) for one in entries)
    assert [json.loads(row[3]) for row in alone if row[0] in plugin.DEATHS] == [
        {}, {"Option": "rebuy"}, {"Option": "recover"}]
    # And the page then adds the kinds the plugin leaves out, and the rest of these.
    assert (page["events_inserted"], page["duplicates_skipped"], page["events_filled"], page["held_files"]) == (
        len(FROM_THE_PAGE["events"]) - ALL, ALL, len(in_part), [])
    assert kept(database) == from_the_page and the_files(database) == [PAGE_FILE]


def test_a_file_the_game_is_writing_stays_one_row_and_the_upload_joins_it(database, tmp_path):
    """The plugin follows the file; every answer it gets is the site's own."""
    site = Site()
    out, follower, _, clock = pc(tmp_path, site, Settings(True), in_parts(3)[0])
    out.one_round()
    for part in in_parts(3)[1:]:
        more(tmp_path, part)
        follower.look()
        clock.now += 1000
        out.one_round()

    async def scenario(client, key):
        seen = []
        for body in bodies(site):
            await taken(client, key, body)
            seen.append(the_files(database))
        # The last again, as after an answer that was lost.
        await taken(client, key, bodies(site)[-1])
        seen.append(the_files(database))
        asked_for = await to_send_again(client)
        return seen, asked_for, await sent(client, FROM_THE_PAGE)

    seen, asked_for, page = through_the_addresses(database, scenario)
    assert len(bodies(site)) == 3 and [len(files) for files in seen] == [1, 1, 1, 1]
    assert [files[0][1:] for files in seen[:3]] == [
        (file["content_sha256"], file["size_bytes"], file["line_count"])
        for file in (body["files"][0] for body in bodies(site))]
    assert asked_for == 0 and page["held_files"] == []
    assert stored(database) == len(FROM_THE_PAGE["events"])
    # Every kept line is counted under the file, whichever batch brought it.
    assert database.execute("SELECT count(DISTINCT journal_event_id) FROM v3_private.journal_file_event"
                            ).fetchone()[0] == len(FROM_THE_PAGE["events"])


def test_each_way_in_throws_away_what_a_search_before_a_later_moment_came_to(database):
    """What My samples keeps in memory (exobiology/missing_time.py), once the lines are in the database."""
    times = sorted(datetime.fromisoformat(event["event_timestamp"]) for event in asked()["events"])
    day, commander = timedelta(days=1), uuid.UUID(int=9)

    def keep() -> None:
        missing_time._kept.update({missing_time._Key(account, commander, "last_hole", times[0] - 9 * day, until):
                                   missing_time._Kept(time.monotonic() + 60, None)
                                   for account, until in ((MINE, times[0] - day), (MINE, times[-1] + day), (THEIRS, times[-1] + day))})

    def left() -> set:
        return {(key.account_id, key.until) for key in missing_time._kept}

    async def scenario(client, key):
        keep()
        await by_plugin(client, "edfp_wrong", asked())
        none = left()
        await taken(client, key, asked())
        plugins = left()
        keep()
        # The page's file begins with the same lines.
        await sent(client, FROM_THE_PAGE)
        return none, plugins, left()
    none, plugins, page = through_the_addresses(database, scenario)
    assert len(none) == 3 and plugins == page == {(MINE, times[0] - day), (THEIRS, times[-1] + day)}


def test_a_file_from_an_upload_is_never_changed_by_the_plugin(database):
    longer = {**asked()["files"][0], "content_sha256": "ab" * 32, "size_bytes": len(JOURNAL) + 5,
              "grew_from": PAGE_FILE[1]}

    async def scenario(client, key):
        await sent(client, FROM_THE_PAGE)
        return await taken(client, key, asked(files=[longer]))

    assert through_the_addresses(database, scenario)["repeated"] == ALL
    assert [row[1] for row in the_files(database)] == [PAGE_FILE[1], "ab" * 32]


def test_only_a_linked_commanders_lines_with_a_live_key_and_only_the_account_reads_them(database):
    async def scenario(client, key):
        refused = [
            (await client.post(plugin.JOURNAL_ADDRESS, json=asked())).status_code,
            (await by_plugin(client, "edfp_wrong", asked())).status_code,
            (await by_plugin(client, key, asked(fid=THEIR_FID))).status_code,
            (await by_plugin(client, key, asked(fid="nonsense"))).status_code,
        ]
        none = stored(database)
        await taken(client, key, asked())
        address = "/api/v1/journal/systems/%s/firsts" % SYSTEM
        mine, theirs = (await client.get(address, headers=who)).json(), (await client.get(address, headers=them())).json()
        return refused, none, mine, theirs, (await client.get(address)).status_code

    who = me()
    refused, none, mine, theirs, nobody = through_the_addresses(database, scenario)
    assert refused == [401, 401, 403, 403] and none == 0 and nobody == 401
    assert (mine["visits"], mine["every_body_scanned"]) == (2, True) and theirs["visits"] == 0
    assert database.execute("SELECT DISTINCT owner_account_id FROM v3_private.journal_event").fetchall() == [(MINE,)]


def test_an_odd_line_is_refused_and_the_rest_kept_and_the_days_limit_holds(database, monkeypatch):
    events = asked()["events"]
    jump = next(at for at, event in enumerate(events) if event["event_type"] == "FSDJump")
    odd = {**events[jump], "payload": {"StarSystem": "Nowhere"}}

    async def scenario(client, key):
        some = await taken(client, key, asked(events=[odd, *events[jump + 1:jump + 3]]))
        monkeypatch.setattr(store, "MAX_DAILY_EVENTS_PER_ACCOUNT", 5)
        return some, (await by_plugin(client, key, asked())).status_code, stored(database)

    some, full, count = through_the_addresses(database, scenario)
    assert (some["kept"], some["refused"], len(some["reasons"])) == (2, 1, 1)
    assert full == 429 and count == 2


def test_an_older_upload_is_still_asked_for_and_the_plugins_file_is_not(database):
    """The plugin leaves kinds out, so it does not stand in for sending an old file again.
    Nor is a file from plugin 0.6.0, without its deaths, or from 0.16.0, without its codex
    entries, a reason to ask: the plugin adds them."""
    async def scenario(client, key):
        await sent(client, {**FROM_THE_PAGE, "parser_version": "journal-import-worker-v3"})
        before = await to_send_again(client)
        await taken(client, key, asked())
        longer = {**asked()["files"][0], "content_sha256": "cd" * 32, "size_bytes": len(JOURNAL) + 5}
        await taken(client, key, asked(files=[longer]))
        earlier = {**asked()["files"][0], "name": "Journal.2026-11-16T180000.01.log", "content_sha256": "ef" * 32}
        await taken(client, key, asked(files=[earlier], reader="edmc-plugin-exploration-v4", events=[
            {**asked()["events"][0], "source_file": earlier["name"]}]))
        between = {**earlier, "name": "Journal.2026-11-17T180000.01.log", "content_sha256": "fe" * 32}
        await taken(client, key, asked(files=[between], reader="edmc-plugin-exploration-v5", events=[
            {**asked()["events"][0], "source_file": between["name"]}]))
        after = await to_send_again(client)
        await sent(client, FROM_THE_PAGE)
        return before, after, await to_send_again(client)

    assert through_the_addresses(database, scenario) == (1, 1, 0)
