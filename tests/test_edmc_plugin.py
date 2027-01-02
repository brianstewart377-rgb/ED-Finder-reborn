"""ED-Finder's EDMC plugin (apps/edmc-plugin/EDFinder), "Haul — design",
step 3, and its download (routers/plugin_download.py).

The plugin's own logic is tested without EDMC: what it queues from the
journal, how it groups and sends it, what it does with each answer, how it
reads past journals, and what EDMC's main window shows about the site you are
docked at. EDMC's hooks (the window and the settings tab) need EDMC itself and
are kept thin.

The journal lines are real: EDDI's published samples (tests/fixtures/haul).
The commanders' Frontier IDs are made up, as in tests/test_journal_upload.py.

What must hold: the plugin sends only the kinds the site reads, and of each only
the fields it reads, never the game's beta, and only with a commander's Frontier ID; its batch is one the
site's address accepts; a batch the site could not take now is kept and sent
again, one with a refused key waits for the key to be put right, and one the
site refused is dropped; past journals go with the commander and docking of
their own file; the window shows the game's own figures; and the download
holds the plugin, its licence and its guide.
"""
from __future__ import annotations

import copy
import importlib.util
import io
import json
import os
import re
import sys
import threading
import time
import types
import zipfile
from pathlib import Path

import pytest

os.environ.setdefault("CORS_ORIGINS", "https://edmc-plugin-test.invalid")

from edfinder_api.haul import carrier, carrier_place, claims, readings  # noqa: E402
from edfinder_api.routers import plugin_download, plugin_events  # noqa: E402
from tests.helpers import eddn_bodies  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
PLUGIN = ROOT / "apps" / "edmc-plugin" / "EDFinder" / "load.py"
CODE = sorted(file.name for file in PLUGIN.parent.glob("*.py"))
# Not of the running plugin: it is the load.py of the folder round it in the download.
BESIDE = "edfinder_one_folder_too_many.py"
SAMPLES = ROOT / "tests" / "fixtures" / "haul" / "eddi-colonisation-samples.jsonl"
SHIP_DOCKED = ROOT / "tests" / "fixtures" / "haul" / "bgs-tally-colonisation-ship-docked.jsonl"
LOADOUTS = ROOT / "tests" / "fixtures" / "haul" / "eddi-loadout-samples.jsonl"
MY_FID, OTHER_FID = "F1000021", "F1000022"


class Whole:
    """The plugin as one thing, whichever of its files a name is in. What a test puts
    in a name's place, it puts there in every file that has the name: as if they
    were one file."""

    def __init__(self, load):
        self.__dict__.update(files=[load, *(sys.modules[name] for name in load.NEEDED)], __doc__=load.__doc__)

    def having(self, name):
        return [file for file in self.files if name in vars(file)]

    def __getattr__(self, name):
        for file in self.having(name):
            return vars(file)[name]
        raise AttributeError(name)

    def __setattr__(self, name, value):
        for file in self.having(name):
            setattr(file, name, value)


def load_file(path, name="edfinder_edmc_plugin"):
    """A plugin's load.py, as EDMC loads it."""
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def load_plugin():
    return Whole(load_file(PLUGIN))


# This file is loaded under two names: "test_edmc_plugin" by pytest, and "tests.test_edmc_plugin" by
# the test files that import from it. Each loading of the plugin puts its files anew under their
# names in sys.modules, so a second one would leave the tests with two plugins: the one they
# imported, and the one its own files find each other by. So it is loaded once, whichever name
# comes first.
_TWIN = sys.modules.get("test_edmc_plugin" if __name__ == "tests.test_edmc_plugin" else "tests.test_edmc_plugin")
plugin = _TWIN.plugin if _TWIN is not None and hasattr(_TWIN, "plugin") else load_plugin()


def samples() -> list[dict]:
    return [json.loads(line) for line in SAMPLES.read_text(encoding="utf-8").splitlines()]


def loadouts() -> list[dict]:
    """Two real Loadout lines: a Viper with 6 t of hold and a Lakon miner with 257 t."""
    return [json.loads(line) for line in LOADOUTS.read_text(encoding="utf-8").splitlines()]


def depot() -> dict:
    return next(event for event in samples() if event["event"] == plugin.DEPOT)


def docked_at(market_id: int) -> dict:
    return {"timestamp": "2025-04-11T08:00:00Z", "event": "Docked", "StationName": "Construction site",
            "StationType": "SpaceConstructionDepot", "SystemAddress": 10477373803, "MarketID": market_id}


class Site:
    """Stands in for ED-Finder's address: answers each post with the next
    status, and keeps what was sent."""

    def __init__(self, *answers):
        self.answers = list(answers)
        self.posted: list[tuple[str, dict, str]] = []

    def post(self, url, body, key):
        self.posted.append((url, json.loads(json.dumps(body)), key))
        answer = self.answers.pop(0) if self.answers else 200
        if isinstance(answer, Exception):
            raise answer
        return answer


def sender(site, key="edfp_key", told=None):
    told = told if told is not None else []
    return plugin.Sender(site.post, lambda: (key, "https://ed-finder.test/"), told.append), told


# -- what is sent ---------------------------------------------------------------------------


# What plugins before 0.8.1 sent as well. The site still takes them, for a
# member who has not updated, and does nothing with them.
NO_LONGER_SENT = {"ColonisationContribution", "ColonisationBeaconDeployed",
                  "Cargo", "MarketSell", "Commander"}


def test_the_plugin_sends_only_kinds_the_site_takes_and_not_those_it_does_nothing_with():
    assert not plugin.KINDS & plugin.CARRIER_WHERE and not plugin.KINDS & NO_LONGER_SENT
    assert plugin.KINDS | plugin.CARRIER_WHERE | NO_LONGER_SENT == readings.KINDS
    assert set(plugin.SLIM) == plugin.KINDS | plugin.CARRIER_WHERE, "each says what is sent of it"
    # None of them is a sign the site goes by, and nothing in it reads one by name.
    assert not NO_LONGER_SENT & (plugin_events.CARRIER_ACTIVITY | plugin_events.SHOWS_A_CARRIER)
    code = "".join(path.read_text("utf-8") for path in (ROOT / "apps/api/src/edfinder_api/haul").glob("*.py"))
    code = code.replace(code[code.index("KINDS = CARRIER_WHERE"):code.index("MAX_GOODS = 200")], "")
    for kind in NO_LONGER_SENT - {"Cargo"}:         # "Cargo" is also a field of a carrier's lines
        assert '"%s"' % kind not in code, kind
    assert plugin_events.CARRIER_ACTIVITY <= plugin.KINDS
    assert plugin.ADDRESS == plugin_events.router.prefix + "/events"
    assert plugin.BATCH_MAX == plugin_events.MAX_EVENTS


def commander(fid: str, when: str = "2025-04-11T07:00:00Z") -> dict:
    return {"timestamp": when, "event": "Commander", "FID": fid, "Name": "Test Pilot"}


def loaded(fid: str, when: str = "2025-04-11T07:00:00Z") -> dict:
    """The game's other line that says whose journal it is; this one is sent on."""
    return {"timestamp": when, "event": "LoadGame", "FID": fid, "Commander": "Test Pilot", "Credits": 123456789}


def sent_lines() -> list[dict]:
    """Five real lines of the kinds that are sent: two moves of goods, a
    carrier's status, and the two construction sites' lists."""
    return real_lines("carrier-journal-samples.jsonl")[:3] + samples()[3:]


def test_only_kinds_the_site_takes_and_only_once_the_commander_is_known():
    out, _ = sender(Site())
    reader = plugin.Reader(out)
    lines = samples()
    # Before the file says whose it is, nothing is queued.
    reader.line(json.dumps(lines[0]))
    reader.line(json.dumps(commander(MY_FID)))
    reader.line(json.dumps({"timestamp": "2025-04-11T07:59:00Z", "event": "FSDJump", "StarSystem": "Sol"}))
    reader.line(json.dumps(docked_at(lines[-2]["MarketID"])))
    for line in lines:
        reader.line(json.dumps(line))
    reader.line("not json")
    reader.line("[]")
    queued = [(item[1], item[2]["event"]) for item in out.items]
    # The three deliveries among the real lines are not sent: the site does nothing with them.
    assert [line["event"] for line in lines] == ["ColonisationContribution"] * 3 + [plugin.DEPOT] * 2
    assert queued == [(MY_FID, "Docked")] + [(MY_FID, plugin.DEPOT)] * 2
    # Each event goes with the last docking before it, and none after leaving.
    assert all(item[3]["event"] == "Docked" for item in list(out.items)[1:])
    reader.line(json.dumps({"timestamp": "2025-04-11T09:00:00Z", "event": "Undocked"}))
    reader.line(json.dumps(lines[-1]))
    assert out.items[-1][3] is None


def located(docked: bool, market_id: int = 3700000007) -> dict:
    """The game's Location line, with the fields it really writes that the plugin must not send."""
    line = {"timestamp": "2025-04-11T07:00:30Z", "event": "Location", "Docked": docked, "Taxi": False,
            "Multicrew": False, "StarSystem": "Test System", "SystemAddress": 10477373803,
            "StarPos": [1.0, 2.0, 3.0], "SystemEconomy": "$economy_None;", "Population": 0,
            "Factions": [{"Name": "Test Faction"}], "Body": "Test A 1", "BodyID": 3, "BodyType": "Planet"}
    if docked:
        line.update({"StationName": "AAA-000", "StationType": "FleetCarrier", "MarketID": market_id,
                     "StationServices": ["dock"], "StationEconomies": [], "DistFromStarLS": 12.5})
    return line


def test_a_location_line_is_sent_cut_down_and_says_where_the_ship_is_docked():
    out, _ = sender(Site())
    reader = plugin.Reader(out)
    reader.line(json.dumps(commander(MY_FID)))
    reader.line(json.dumps(located(True)))
    reader.line(json.dumps({"timestamp": "2025-04-11T07:01:00Z", "event": "MarketBuy", "Type": "steel", "Count": 5}))
    items = list(out.items)
    sent = items[0][2]
    assert sent == {"timestamp": "2025-04-11T07:00:30Z", "event": "Location", "Docked": True,
                    "StationName": "AAA-000", "StationType": "FleetCarrier", "SystemAddress": 10477373803,
                    "MarketID": 3700000007}
    # What follows goes with that docking, and carries nothing else of the Location line.
    assert items[1][3] == sent
    # Brought back in space: no longer docked.
    reader.line(json.dumps(located(False)))
    reader.line(json.dumps({"timestamp": "2025-04-11T07:02:00Z", "event": "MarketBuy", "Type": "steel", "Count": 5}))
    assert list(out.items)[-1][3] is None
    # Not docked, it does not say which system the ship is in: that is the member's choice.
    assert list(out.items)[-2][2] == {"timestamp": "2025-04-11T07:00:30Z", "event": "Location", "Docked": False}


def test_the_games_beta_journals_are_never_read(tmp_path):
    (tmp_path / "JournalBeta.2025-04-11T070000.01.log").write_text(json.dumps(commander(MY_FID)) + "\n")
    (tmp_path / "Journal.2025-04-11T070000.01.log").write_text(json.dumps(commander(MY_FID)) + "\n")
    assert [path.name for path in plugin.journal_files(tmp_path)] == ["Journal.2025-04-11T070000.01.log"]


def test_whose_journal_it_is_goes_with_the_batch_and_nothing_else_about_the_player():
    out, _ = sender(Site())
    reader = plugin.Reader(out)
    reader.line(json.dumps({"timestamp": "2025-04-11T07:00:00Z", "event": "LoadGame", "FID": MY_FID,
                            "Commander": "Test Pilot", "Credits": 123456789, "Loan": 0, "ShipName": "Test"}))
    reader.line(json.dumps({"timestamp": "2025-04-11T07:00:01Z", "event": "Commander", "FID": MY_FID,
                            "Name": "Test Pilot"}))
    (item,) = out.items
    assert item[1] == MY_FID and item[2] == {"timestamp": "2025-04-11T07:00:00Z", "event": "LoadGame"}


HAUL_LINES = ROOT / "tests" / "fixtures" / "haul"


def real_lines(name: str, stamp: str = "2025-04-11T07:58:00Z") -> list[dict]:
    """The game's own lines; the two from BGS-Tally's tests have no time and get one."""
    return [{"timestamp": stamp, **json.loads(line)}
            for line in (HAUL_LINES / name).read_text(encoding="utf-8").splitlines()]


def what_the_site_reads() -> "list[tuple[str, list[dict], object]]":
    """For each kind the site reads something of: real lines, and the site's own reading of one."""
    def moment(event):
        return readings.when(event)

    def dock(event):
        at = carrier.carrier_dock(event)
        return moment(event), readings.site_of(event), at, carrier_place.docked_at(event, at)
    status = [line for line in real_lines("carrier-journal-samples.jsonl") if line["event"] == "CarrierStats"]
    where = real_lines("eddi-carrier-whereabouts.jsonl")
    at_carrier = {**colonisation_ship(), "StationType": "FleetCarrier", "StationName": "AAA-000"}
    goods = plugin.fleet_carrier_event(a_carriers_list(), "2026-11-08T12:00:00Z")
    return [
        (plugin.DEPOT, samples()[3:], readings.reading_of),
        ("Docked", [colonisation_ship(), at_carrier], dock),
        ("Location", [located(True)], dock),
        ("ColonisationSystemClaim", real_lines("bgs-tally-system-claim.jsonl"),
         lambda event: (moment(event), claims.claim_of(event))),
        # The same two fields, by jixxed/ed-journal-schemas; we have no whole real line.
        (claims.RELEASE, [{**line, "event": claims.RELEASE} for line in real_lines("bgs-tally-system-claim.jsonl")],
         lambda event: (moment(event), claims.claim_of(event))),
        ("Loadout", loadouts(), lambda event: (moment(event), readings.hold_size_of(event))),
        ("CargoTransfer", [line for line in real_lines("carrier-journal-samples.jsonl")
                           if line["event"] == "CargoTransfer"],
         lambda event: (moment(event), carrier.transfers_of(event))),
        ("CarrierStats", status, lambda event: (moment(event), carrier.stats_of(event))),
        ("CapiFleetCarrier", [goods], lambda event: (moment(event), carrier.snapshot_of(event))),
        ("CarrierLocation", where[:1], lambda event: carrier_place.located(event, moment(event))),
        ("CarrierJumpRequest", where[1:2], lambda event: carrier_place.jump_of(event, moment(event))),
        ("CarrierJumpCancelled", where[3:4], lambda event: carrier_place.jump_of(event, moment(event))),
    ]


def fields_of(kind: str, line: dict) -> "list[tuple]":
    """Every field the plugin sends of a line, those inside others with the way there."""
    out = []
    for field in plugin.SLIM[kind]:
        name, inside = field if isinstance(field, tuple) else (field, ())
        out += [(name, one) for one in inside] or [(name,)]
    return [way for way in out if way[0] in line]


def without(line: dict, way: tuple) -> dict:
    line = copy.deepcopy(line)
    if len(way) == 1:
        del line[way[0]]
        return line
    records = line[way[0]] if isinstance(line[way[0]], list) else [line[way[0]]]
    for record in records:
        record.pop(way[1], None)
    return line


def test_the_site_makes_the_same_of_the_cut_line_as_of_the_whole_one():
    """So the new plugin works with every site that took the old one's lines."""
    tried = set()
    for kind, lines, reads in what_the_site_reads():
        assert lines, kind
        for line in lines:
            assert line["event"] == kind
            if kind == "Location":
                # Never sent, in 0.8.0 either: the site knows the carrier's system by its number.
                line = {name: value for name, value in line.items() if name != "StarSystem"}
            assert reads(plugin.slim(line)) == reads(line), kind
        tried.add(kind)
    # The rest say only that they happened.
    assert {kind for kind, keep in plugin.SLIM.items() if keep == ("timestamp", "event")} == (
        set(plugin.SLIM) - tried) == {"CarrierBuy", "MarketBuy", "LoadGame"}


def test_every_field_that_is_sent_is_one_the_site_reads():
    """Take any one away and the site reads something else, or refuses the line."""
    for kind, lines, reads in what_the_site_reads():
        cut = plugin.slim(lines[-1])
        for way in fields_of(kind, cut):
            if way == ("event",):
                continue                        # what kind of line it is; without it nothing is read
            try:
                still = reads(without(cut, way)) == reads(cut)
            except readings.Refused:
                still = False
            assert not still, (kind, way)


def test_a_carriers_bank_balance_and_the_rest_of_the_games_lines_stay_on_this_pc():
    site = Site()
    out, _ = sender(site)
    reader = plugin.Reader(out)
    reader.line(json.dumps(commander(MY_FID)))
    whole = [line for name in ("carrier-journal-samples.jsonl", "bgs-tally-colonisation-ship-docked.jsonl",
                               "eddi-colonisation-samples.jsonl", "eddi-loadout-samples.jsonl")
             for line in real_lines(name)]
    # The recorded lines have the carrier's bank balance taken out, so one is made up.
    for line in whole:
        if line["event"] == "CarrierStats":
            line["Finance"] = {"CarrierBalance": 1234567891, "ReserveBalance": 5, "TaxRate_refuel": 9}
    whole += [
        {"timestamp": "2026-11-08T12:00:00Z", "event": "MarketBuy", "MarketID": 3700000009, "Type": "steel",
         "Count": 1232, "BuyPrice": 4321, "TotalCost": 5323472},
        {"timestamp": "2026-11-08T12:00:01Z", "event": "CarrierBuy", "CarrierID": 3700000007, "Price": 4875000000,
         "Location": "Test System"},
        {"timestamp": "2026-11-08T12:00:02Z", "event": "Cargo", "Vessel": "Ship", "Inventory": [{"Name": "gold"}]}]
    for line in whole:
        reader.line(json.dumps(line))
    # Each line waits with the docking before it, which goes with the first of a batch.
    sent = json.dumps([item[2:4] for item in out.items])
    out.send_waiting()
    sent += json.dumps([body for _, body, _ in site.posted])
    assert '"CarrierStats"' in sent and '"MarketBuy"' in sent and '"CarrierBuy"' in sent
    for private in ("Finance", "Balance", "1234567891", "TaxRate", "Crew", "4875000000", "5323472", "4321",
                    "3700000009", "gold", "ShipName", "Modules", "Rebuy", "HullValue", "StationFaction",
                    "StationServices", "Localised", "Contributions", "Test Pilot"):
        assert private not in sent, private


def test_a_batch_is_one_the_sites_address_accepts():
    items = [(n, MY_FID, line, docked_at(1)) for n, line in enumerate(samples(), start=1)]
    (batch,) = plugin.batches(items)
    body = plugin_events.PluginBatch(**batch.body())
    assert body.fid == MY_FID and body.plugin_version == plugin.VERSION and len(body.events) == len(items)


def test_batches_are_one_commander_and_at_most_500_events_each():
    line = samples()[0]
    items = [(n, MY_FID, line, None) for n in range(1, 502)] + [(502, OTHER_FID, line, docked_at(7))]
    out = plugin.batches(items)
    assert [(batch.fid, len(batch.events), batch.last) for batch in out] == [
        (MY_FID, 500, 500), (MY_FID, 1, 501), (OTHER_FID, 1, 502)]
    assert out[2].body()["docked"]["MarketID"] == 7 and "docked" not in out[0].body()


def test_a_batch_that_starts_with_the_carriers_list_takes_its_docking_from_the_first_journal_line():
    """Frontier's list is made by EDMC's hook, which cannot say where the ship
    is docked: the batch's docking is that before its first journal line."""
    here = docked_at(3700000007)
    capi = {"timestamp": "2025-04-11T07:00:00Z", "event": plugin.CAPI_CARRIER, "Callsign": "AAA-000", "Cargo": []}
    transfer = {"timestamp": "2025-04-11T07:00:02Z", "event": "CargoTransfer", "Transfers": []}
    (batch,) = plugin.batches([(1, MY_FID, capi, None), (2, MY_FID, transfer, here), (3, MY_FID, transfer, here)])
    assert batch.docked is here and "docked" in batch.body()
    # A list alone, or a list before lines of a ship that was not docked, places nothing.
    (alone,) = plugin.batches([(1, MY_FID, capi, None)])
    assert alone.docked is None
    (undocked,) = plugin.batches([(1, MY_FID, capi, None), (2, MY_FID, transfer, None), (3, MY_FID, transfer, here)])
    assert undocked.docked is None
    # A batch that starts with a journal line keeps that line's docking.
    (first,) = plugin.batches([(1, MY_FID, transfer, here), (2, MY_FID, capi, None)])
    assert first.docked is here


# -- what is done with each answer ------------------------------------------------------------


def test_sent_events_leave_the_queue_and_the_key_goes_with_them():
    site = Site(200)
    out, told = sender(site)
    for line in samples():
        out.add(MY_FID, line, None)
    out.send_waiting()
    ((url, body, key),) = site.posted
    assert url == "https://ed-finder.test/api/v1/plugin/events" and key == "edfp_key"
    assert len(body["events"]) == 5 and not out.items and told[-1].startswith("Sent ")


AHEAD = "event 0: the event's time is more than a day ahead of the site's clock"


class Answer:
    """What EDMC's web session gives back: a status and a JSON body (or an error from ``json()``)."""

    def __init__(self, status, body, headers=None):
        self.status_code, self.body, self.headers = status, body, headers or {}

    def json(self):
        if isinstance(self.body, Exception):
            raise self.body
        return self.body


class Session:
    """Stands in for EDMC's web session: each ``post`` gives the next answer."""

    def __init__(self, *answers):
        self.answers = list(answers)

    def post(self, url, json=None, headers=None, timeout=None):
        return self.answers.pop(0)


def receipt(refused: int, reasons: list) -> dict:
    """The site's answer to a batch, as ``routers/plugin_events.py`` makes it."""
    return {"received": 3, "kept": 3 - refused, "repeated": 0, "left_for_later": 0,
            "refused": refused, "reasons": reasons}


def test_events_the_site_refused_are_said_in_the_window_and_written_to_the_log(caplog):
    """A refused event is never sent again, so a window that said only "Sent"
    (a PC whose clock is days fast: every event refused) would hide the loss."""
    site = Site((200, receipt(3, [AHEAD, AHEAD.replace("event 0", "event 1"), AHEAD.replace("event 0", "event 2"),
                                  "event 3: one more reason, a fourth, left out"])))
    out, told = sender(site)
    for line in samples()[:3]:
        out.add(MY_FID, line, None)
    with caplog.at_level("WARNING"):
        out.send_waiting()
    assert not out.items, "refused events are not sent again"
    assert out.sent == 0, "none of them counts as sent"
    assert told[-1].startswith("Sent ") and told[-1].endswith("· 3 lines refused, see EDMC's log")
    assert "the site refused 3 of 3 events" in caplog.text
    assert "more than a day ahead of the site's clock" in caplog.text
    assert "a fourth" not in caplog.text, "the first three reasons are enough for the log"


def test_only_the_events_the_site_kept_are_counted_as_sent():
    site = Site((200, receipt(1, ["event 1: a good's name is not one the game writes"])))
    out, told = sender(site)
    for line in samples()[:3]:
        out.add(MY_FID, line, None)
    out.send_waiting()
    assert out.sent == 2 and told[-1].startswith("Sent ") and told[-1].endswith(" · 1 line refused, see EDMC's log")


def test_a_receipt_without_a_usable_count_is_a_plain_sent(caplog):
    """An older site's answer has no count; a wrong one must never stop the sending."""
    for answer in (200, (200, {}), (200, None), (200, []), (200, "ok"),
                   (200, {"refused": 0}), (200, {"refused": "many"}), (200, {"refused": True}),
                   (200, {"refused": -3}), (200, {"refused": 1.5})):
        site = Site(answer)
        out, told = sender(site)
        out.add(MY_FID, samples()[0], None)
        with caplog.at_level("WARNING"):
            out.send_waiting()
        assert not out.items and out.sent == 1, answer
        assert told[-1].startswith("Sent ") and "refused" not in told[-1], answer
    assert "refused" not in caplog.text


def test_a_refusal_in_an_early_batch_is_still_said_after_the_later_batches():
    """"Send past journals" is many batches and the window shows only the last line
    said, so a note about one batch would be gone as soon as the next was answered."""
    site = Site((200, receipt(1, ["event 0: a reason"])), (200, receipt(0, [])), (200, receipt(0, [])))
    out, told = sender(site)
    for line in samples()[:2]:
        out.add(MY_FID, line, None)
    out.add(OTHER_FID, samples()[2], None)
    out.add("F1000023", samples()[3], None)
    out.send_waiting()
    assert len(site.posted) == 3 and not out.items
    assert out.sent == 3 and out.refused == 1
    assert told[0].startswith("Sent ") and told[0].endswith("· 1 line refused, see EDMC's log")
    assert told[-1].startswith("Sent ") and told[-1].endswith("· 1 line refused, see EDMC's log")


def test_a_count_larger_than_the_batch_is_held_to_the_batch():
    site = Site((200, receipt(99, [])))
    out, told = sender(site)
    out.add(MY_FID, samples()[0], None)
    out.send_waiting()
    assert out.sent == 0 and told[-1].endswith("· 1 line refused, see EDMC's log")


def test_the_receipt_is_read_from_a_200_that_has_a_json_object_and_from_no_other():
    original = plugin._session
    try:
        plugin._session = Session(
            Answer(200, {"refused": 2}), Answer(200, ValueError("not JSON")), Answer(200, ["a", "list"]),
            Answer(429, {"refused": 2}), Answer(401, {"detail": "no"}))
        assert plugin._post("https://ed-finder.test/x", {}, "edfp_key") == (200, {"refused": 2})
        assert plugin._post("https://ed-finder.test/x", {}, "edfp_key") == 200
        assert plugin._post("https://ed-finder.test/x", {}, "edfp_key") == 200
        assert plugin._post("https://ed-finder.test/x", {}, "edfp_key") == 429
        assert plugin._post("https://ed-finder.test/x", {}, "edfp_key") == 401
    finally:
        plugin._session = original


def test_a_batch_the_site_could_not_take_now_is_kept_and_sent_again(monkeypatch):
    monkeypatch.setattr(plugin, "RETRY_SECONDS", (0,))
    site = Site(503, ConnectionError("no network"), 200)
    out, told = sender(site)
    out.add(MY_FID, samples()[0], None)
    out.send_waiting()
    assert len(out.items) == 1 and "busy or not ready" in told[-1]
    out.send_waiting()
    assert len(out.items) == 1 and "can't be reached" in told[-1]
    out.send_waiting()
    assert not out.items and len(site.posted) == 3


def test_every_server_side_or_not_ready_answer_keeps_the_batch_for_the_next_try(monkeypatch):
    """The site is behind a tunnel: with the machine down or restarting, the
    answer may be a status that is not in a short list (Cloudflare's 530)."""
    monkeypatch.setattr(plugin, "RETRY_SECONDS", (0,))
    for status in (408, 425, 429, 500, 502, 503, 504, 520, 522, 524, 530):
        site = Site(status, 200)
        out, told = sender(site)
        out.add(MY_FID, samples()[0], None)
        out.send_waiting()
        assert len(out.items) == 1 and "busy or not ready" in told[-1], status
        out.send_waiting()
        assert not out.items, status
    # A refusal of the batch itself is not retried.
    for status in (400, 403, 404, 413, 422):
        site = Site(status)
        out, _ = sender(site)
        out.add(MY_FID, samples()[0], None)
        out.send_waiting()
        assert not out.items, status


def test_the_site_is_left_alone_for_as_long_as_it_asks_up_to_a_limit(monkeypatch):
    """A busy site may say how long to wait (Retry-After). The plugin's own
    wait grows with each failure in a row; the longer of the two is waited,
    and never more than the limit."""
    waited = []
    for asked, expected in ((120, 120), (2, 5), (None, 5), (10 ** 6, plugin.RETRY_AFTER_MAX_SECONDS)):
        site = Site(503 if asked is None else (503, asked), 200)
        out, told = sender(site)
        monkeypatch.setattr(out.again, "wait", waited.append)
        out.add(MY_FID, samples()[0], None)
        out.send_waiting()
        assert len(out.items) == 1 and "busy or not ready" in told[-1]
        assert waited[-1] == expected, asked
        out.send_waiting()
        assert not out.items


def test_the_wait_the_site_asks_for_is_read_from_its_answer():
    original = plugin._session
    try:
        plugin._session = Session(
            Answer(503, {}, {"Retry-After": "120"}), Answer(429, {}, {"Retry-After": " 7 "}),
            Answer(503, {}, {"Retry-After": "Wed, 21 Oct 2026 07:28:00 GMT"}), Answer(503, {}, {"Retry-After": "-5"}),
            Answer(503, {}), Answer(200, {"refused": 0}, {"Retry-After": "120"}))
        assert plugin._post("https://ed-finder.test/x", {}, "edfp_key") == (503, 120)
        assert plugin._post("https://ed-finder.test/x", {}, "edfp_key") == (429, 7)
        # A date, or anything that is not a whole number of seconds, is not read.
        assert plugin._post("https://ed-finder.test/x", {}, "edfp_key") == 503
        assert plugin._post("https://ed-finder.test/x", {}, "edfp_key") == 503
        assert plugin._post("https://ed-finder.test/x", {}, "edfp_key") == 503
        # A 200 keeps its receipt whatever else it says.
        assert plugin._post("https://ed-finder.test/x", {}, "edfp_key") == (200, {"refused": 0})
    finally:
        plugin._session = original


def test_the_key_is_only_sent_to_an_https_address_or_one_on_this_pc():
    for good in ("https://ed-finder.app", "https://ed-finder.test/", " HTTPS://Example.test:8443/x ",
                 "http://localhost:8000", "http://127.0.0.1:8000/", "http://[::1]:8000", "http://site.localhost"):
        assert plugin.safe_address(good), good
    for bad in ("http://ed-finder.app", "http://example.test", "ed-finder.app", "ftp://ed-finder.app", "",
                "https://", "http://localhost.example.test", "http://127.0.0.1.example.test", "//ed-finder.app",
                "http://[not an address"):
        assert not plugin.safe_address(bad), bad


def test_nothing_is_sent_to_an_address_that_is_not_https_and_the_window_says_so():
    site = Site()
    told = []
    address = ["http://ed-finder.test/"]
    out = plugin.Sender(site.post, lambda: ("edfp_key", address[0]), told.append)
    out.add(MY_FID, samples()[0], None)
    out.send_waiting()
    out.send_waiting()
    # Kept, nothing posted, and said once.
    assert len(out.items) == 1 and not site.posted
    assert told == [plugin.NOT_HTTPS] and "https://" in told[0]
    # Put right in Settings, it goes.
    address[0] = "https://ed-finder.test/"
    out.settings_changed()
    out.send_waiting()
    assert not out.items and len(site.posted) == 1 and told[-1].startswith("Sent ")


def test_testing_the_connection_refuses_an_address_that_is_not_https(settings_tab, monkeypatch):
    config, out = settings_tab
    said = []
    monkeypatch.setitem(plugin._ui, "site_var", Box("http://ed-finder.test"))
    monkeypatch.setattr(plugin, "_say_in_prefs", said.append)
    monkeypatch.setattr(plugin, "_post", lambda *args: pytest.fail("the key was sent"))
    monkeypatch.setitem(plugin._last_fid, "fid", MY_FID)
    plugin._test_connection("Test Pilot")
    assert said == ["The address must start with https://, so the key is not sent in the open."]


def test_a_refused_key_keeps_the_events_until_the_key_is_put_right():
    site = Site(401, 200)
    out, told = sender(site)
    out.add(MY_FID, samples()[0], None)
    out.send_waiting()
    assert out.key_refused and len(out.items) == 1 and "did not accept the key" in told[-1]
    out.send_waiting()
    assert len(site.posted) == 1
    out.settings_changed()
    out.send_waiting()
    assert not out.items and len(site.posted) == 2


def test_a_batch_the_site_refused_is_dropped_and_said():
    site = Site(403, 422)
    out, told = sender(site)
    out.add(OTHER_FID, samples()[0], None)
    out.add(MY_FID, samples()[1], None)
    out.send_waiting()
    assert not out.items
    assert "not linked" in told[0] and "refused some events (422)" in told[1]


def test_without_a_key_nothing_is_sent_and_the_window_says_so():
    site = Site()
    out, told = sender(site, key="")
    out.send_waiting()
    assert told == []
    out.add(MY_FID, samples()[0], None)
    out.send_waiting()
    out.send_waiting()
    assert site.posted == [] and len(out.items) == 1 and told == [plugin.NO_KEY]
    # Once more events wait (after "Past journals queued", say), it is said again.
    out.add(MY_FID, samples()[1], None)
    out.send_waiting()
    assert told == [plugin.NO_KEY, plugin.NO_KEY]


def test_after_a_refused_key_the_window_keeps_saying_nothing_is_sent():
    site = Site(401)
    out, told = sender(site)
    out.add(MY_FID, samples()[0], None)
    out.send_waiting()
    out.add(MY_FID, samples()[1], None)
    out.send_waiting()
    assert len(site.posted) == 1 and told[-1] == plugin.KEY_REFUSED and len(out.items) == 2


def test_an_error_while_sending_is_said_and_the_next_round_tries_again(monkeypatch):
    monkeypatch.setattr(plugin, "RETRY_SECONDS", (0,))
    readings_of_settings = []

    def settings():
        readings_of_settings.append(1)
        if len(readings_of_settings) == 1:
            raise ValueError("the settings could not be read")
        return "edfp_key", "https://ed-finder.test/"

    site, told = Site(200), []
    out = plugin.Sender(site.post, settings, told.append)
    out.add(MY_FID, samples()[0], None)
    out.one_round()
    assert told == ["Not sending: an error (ValueError), see EDMC's log; will try again"] and out.items
    out.one_round()
    assert not out.items and told[-1].startswith("Sent ")


class FakeConfig:
    """Stands in for EDMC's settings."""
    default_journal_dir = None
    shutting_down = False

    def __init__(self, **saved):
        self.saved = dict(saved)

    def get_str(self, name):
        return self.saved.get(name)

    def set(self, name, value):
        self.saved[name] = value


class Box:
    """Stands in for a text box in the ED-Finder tab."""

    def __init__(self, text):
        self.text = text

    def get(self):
        return self.text


@pytest.fixture
def settings_tab(monkeypatch):
    """The ED-Finder tab with a new key typed in but OK not yet pressed, and
    a sender stopped by the old key."""
    config = FakeConfig(**{plugin.KEY_SETTING: "edfp_old"})
    monkeypatch.setattr(plugin, "_config", lambda: config)
    monkeypatch.setitem(plugin._ui, "key_var", Box(" edfp_new "))
    monkeypatch.setitem(plugin._ui, "site_var", Box(""))
    out, _ = sender(Site())
    out.key_refused = True
    monkeypatch.setattr(plugin, "_sender", out)
    return config, out


def test_testing_the_connection_saves_and_tests_the_key_that_will_be_used(settings_tab, monkeypatch):
    config, out = settings_tab
    posted, done = [], threading.Event()

    def post(url, body, key):
        posted.append((url, body, key))
        done.set()
        return 200

    monkeypatch.setattr(plugin, "_post", post)
    monkeypatch.setitem(plugin._last_fid, "fid", MY_FID)
    plugin._test_connection("Test Pilot")
    assert done.wait(5)
    assert plugin._settings() == ("edfp_new", plugin.DEFAULT_SITE) and not out.key_refused
    assert posted == [(plugin.DEFAULT_SITE + plugin.ADDRESS,
                       {"fid": MY_FID, "plugin_version": plugin.VERSION, "events": []}, "edfp_new")]


def test_testing_the_connection_says_the_answer_when_the_site_gives_its_receipt(settings_tab, monkeypatch):
    """The site answers an empty batch with 200 and its receipt, an object, which the real
    ``_post`` gives as ``(200, receipt)``. The testing thread must still say the answer: an
    error in it leaves the settings tab at "Testing…" for good."""
    monkeypatch.setitem(plugin._last_fid, "fid", MY_FID)
    for answer, said in ((Answer(200, receipt(0, [])), "Connected to ED-Finder"),
                         (Answer(200, ValueError("not JSON")), "Connected to ED-Finder"),
                         (Answer(401, {"detail": "no"}), "ED-Finder did not accept the key"),
                         (Answer(403, {"detail": "no"}), "This commander is not linked to your ED-Finder account"),
                         (Answer(503, {"detail": "no"}), "ED-Finder is not ready for the plugin yet"),
                         (Answer(418, {}), "ED-Finder answered 418")):
        told, done = [], threading.Event()

        def tell(text, told=told, done=done):
            told.append(text)
            done.set()

        monkeypatch.setattr(plugin, "_tell", tell)
        monkeypatch.setattr(plugin, "_session", Session(answer))
        plugin._test_connection("Test Pilot")
        assert done.wait(5), said
        assert told == [said]


def test_sending_past_journals_saves_the_key_they_go_with(settings_tab, tmp_path):
    config, out = settings_tab
    config.saved["journaldir"] = str(tmp_path)
    write(tmp_path / "Journal.2025-04-11T070000.01.log", loaded(MY_FID), sent_lines()[0])
    plugin._send_past_journals()
    deadline = time.monotonic() + 5
    while out.past_last is None and time.monotonic() < deadline:
        time.sleep(0.01)
    # The move of goods goes in its own order, with the line that starts its session once more.
    assert [item[2]["event"] for item in out.items] == ["LoadGame", "LoadGame", "CargoTransfer"]
    assert plugin._settings()[0] == "edfp_new" and not out.key_refused


def test_the_past_journals_thread_waits_while_the_queue_is_too_full():
    out, _ = sender(Site())
    for _ in range(5):
        out.add(MY_FID, samples()[0], None)
    done = threading.Event()

    def wait():
        out.wait_for_room(2)
        done.set()

    threading.Thread(target=wait, daemon=True).start()
    assert not done.wait(0.3)
    out.forget(4)
    assert done.wait(5)


def test_a_full_queue_says_in_the_log_when_it_drops_events(monkeypatch, caplog):
    monkeypatch.setattr(plugin, "QUEUE_MAX", 1)
    out, _ = sender(Site())
    with caplog.at_level("WARNING"):
        out.add(MY_FID, samples()[0], None)
        out.add(MY_FID, samples()[1], None)
    assert out.dropped == 1 and "1 events have been dropped" in caplog.text


def test_items_dropped_from_a_full_queue_never_remove_unsent_ones(monkeypatch):
    monkeypatch.setattr(plugin, "QUEUE_MAX", 3)
    site = Site(200)
    out, _ = sender(site)
    for line in samples():
        out.add(MY_FID, line, None)
    assert [item[0] for item in out.items] == [3, 4, 5] and out.dropped == 2
    out.send_waiting()
    assert not out.items


# -- past journals ---------------------------------------------------------------------------


def test_past_journals_go_with_their_own_files_commander_and_docking(tmp_path):
    lines = samples()
    mine = [{"timestamp": "2025-04-11T07:00:00Z", "event": "Commander", "FID": MY_FID, "Name": "Test Pilot"},
            docked_at(lines[3]["MarketID"]), *lines[3:]]
    theirs = [{"timestamp": "2025-04-12T07:00:00Z", "event": "LoadGame", "FID": OTHER_FID}, lines[4]]
    nobody = [lines[0]]
    (tmp_path / "Journal.2025-04-11T070000.01.log").write_text("\n".join(map(json.dumps, mine)) + "\n")
    (tmp_path / "Journal.2025-04-12T070000.01.log").write_text("\n".join(map(json.dumps, theirs)) + "\nnot json\n")
    (tmp_path / "Journal.2025-04-10T070000.01.log").write_text("\n".join(map(json.dumps, nobody)) + "\n")
    (tmp_path / "Market.json").write_text("{}")
    out, told = sender(Site())
    # The Commander line says whose journal it is, and is not sent itself.
    assert plugin.queue_past_journals(tmp_path, out, told.append) == len(mine) - 1 + len(theirs)
    queued = [(item[1], item[2]["event"], item[3] and item[3]["event"]) for item in out.items]
    assert queued == (
        [(MY_FID, "Docked", None)]
        + [(MY_FID, line["event"], "Docked") for line in lines[3:]]
        + [(OTHER_FID, "LoadGame", None), (OTHER_FID, plugin.DEPOT, None)])
    assert told[-1] == "Past journals queued: 5 events from 3 files"


def journal_of(folder: Path, day: int, *lines: dict, fid: str = MY_FID) -> Path:
    path = folder / ("Journal.2025-05-%02dT070000.01.log" % day)
    start = {"timestamp": "2025-05-%02dT07:00:00Z" % day, "event": "Commander", "FID": fid}
    path.write_text("\n".join(json.dumps(line) for line in (start, *lines)) + "\n", encoding="utf-8")
    return path


def a_line(day: int, kind: str, minute: int = 1, **fields) -> dict:
    return {"timestamp": "2025-05-%02dT07:%02d:00Z" % (day, minute), "event": kind, **fields}


def test_the_newest_past_journals_go_first_and_no_batch_mixes_the_times(tmp_path, monkeypatch):
    monkeypatch.setattr(plugin, "PAST_FILES_TOGETHER", 3)
    for day in range(1, 9):
        journal_of(tmp_path, day, a_line(day, "Docked", MarketID=day), a_line(day, "Loadout", 2, CargoCapacity=day))
    site = Site(200)
    out, told = sender(site)
    plugin.queue_past_journals(tmp_path, out, told.append)
    assert [item[2]["MarketID"] for item in out.items if item[2]["event"] == "Docked"] == [6, 7, 8, 3, 4, 5, 1, 2]
    out.one_round()
    # The site takes a batch by its lines' times, so within one they never go back.
    times = [[event["timestamp"] for event in body["events"]] for _, body, _ in site.posted]
    assert len(times) == 3 and all(one == sorted(one) for one in times)


def test_what_is_added_up_goes_in_its_own_order_and_with_where_the_ship_was(tmp_path):
    """A move of goods, or a claim given up, that came before an older one of the
    same would lose the older one (haul/carrier.py, haul/claims.py)."""
    for day in (1, 30):
        journal_of(tmp_path, day, a_line(day, "Docked", MarketID=day, StationType="FleetCarrier"),
                   a_line(day, "CargoTransfer", 2, Transfers=[]), a_line(day, plugin.DEPOT, 3, MarketID=day))
    for day in range(2, 30):
        journal_of(tmp_path, day, a_line(day, "Loadout", CargoCapacity=8))
    journal_of(tmp_path, 15, a_line(15, "ColonisationSystemClaimRelease", SystemAddress=5))
    out, told = sender(Site())
    plugin.queue_past_journals(tmp_path, out, told.append)
    kinds = [(item[2]["event"], item[2]["timestamp"][8:10]) for item in out.items]
    assert kinds.index(("Loadout", "29")) < kinds.index(("Loadout", "02"))
    assert kinds[-5:] == [("Docked", "01"), ("CargoTransfer", "01"), ("ColonisationSystemClaimRelease", "15"),
                          ("Docked", "30"), ("CargoTransfer", "30")]
    assert [one for one in kinds[:-5] if one[0] in plugin.IN_ORDER] == []
    # Each knows where the ship was docked by then, for the batch it may start.
    moved = [item for item in out.items if item[2]["event"] == "CargoTransfer"]
    assert [item[3]["MarketID"] for item in moved] == [1, 30]


def test_the_window_says_when_all_of_the_past_is_sent_and_how_much_was_new(tmp_path, monkeypatch):
    monkeypatch.setattr(plugin, "BATCH_MAX", 2)
    for day in (1, 2, 3):
        journal_of(tmp_path, day, a_line(day, "Loadout", CargoCapacity=8))
    receipt = {"received": 2, "kept": 602, "repeated": 0, "refused": 0, "reasons": []}
    site = Site((200, receipt), 503)
    out, told = sender(site)
    monkeypatch.setattr(out.again, "wait", lambda seconds: False)
    plugin.queue_past_journals(tmp_path, out, told.append)
    out.one_round()
    # The second batch was not taken yet.
    assert not [text for text in told if text.startswith("Done")]
    site.answers = [(200, {**receipt, "kept": 602, "refused": 1})]
    out.one_round()
    assert told[-1] == "Done: 1,204 new lines sent · 1 line refused, see EDMC's log"
    # It is said once, and not of what is played after it.
    out.add(MY_FID, samples()[0], None)
    out.one_round()
    assert len([text for text in told if text.startswith("Done")]) == 1
    # The same again: nothing is new.
    out.refused, site.answers = 0, [(200, {**receipt, "kept": 0})] * 2
    plugin.queue_past_journals(tmp_path, out, told.append)
    out.one_round()
    assert told[-1] == "Done: ED-Finder has all of it already"
    # Whose lines the site would not have is said at the end too: the next line took its place.
    journal_of(tmp_path, 1, a_line(1, "Loadout", CargoCapacity=8), fid=OTHER_FID)
    site.answers = [403, (200, {**receipt, "kept": 1})]
    plugin.queue_past_journals(tmp_path, out, told.append)
    out.one_round()
    assert told[-1] == "Done: 1 new line sent · one commander is not linked to your ED-Finder account"


def test_the_past_is_read_once_at_a_time(monkeypatch, tmp_path):
    out, told = sender(Site())
    out.past_begins()
    monkeypatch.setattr(plugin, "_sender", out)
    monkeypatch.setattr(plugin, "_journal_folder", lambda: tmp_path)
    assert plugin._queue_past_journals(told.append) is False
    assert told == ["Your past journals are being read already."]


# -- what EDMC's window shows -----------------------------------------------------------------


def test_the_window_shows_the_games_own_figures_for_the_site():
    real = depot()
    first, second = plugin.site_summary(real, "Construction site")
    left = sorted(((good["RequiredAmount"] - good["ProvidedAmount"], good.get("Name_Localised") or "")
                   for good in real["ResourcesRequired"]), key=lambda item: (-item[0], item[1]))
    total = sum(amount for amount, _ in left if amount > 0)
    assert first == "Construction site: %d%% done, %s t still to deliver" % (
        int(real["ConstructionProgress"] * 100), "{:,}".format(total))
    assert second == " · ".join("%s %s" % (name, "{:,}".format(amount)) for amount, name in left[:3])
    assert plugin.site_summary({**real, "ConstructionComplete": True}, "X") == ("X: finished", "")


def colonisation_ship() -> dict:
    """The game's real Docked line at a system's colonisation ship (from
    BGS-Tally's tests), given a time."""
    docked = json.loads(SHIP_DOCKED.read_text(encoding="utf-8"))
    return {"timestamp": "2025-04-11T07:58:00Z", **docked}


def test_a_colonisation_ship_is_shown_by_its_own_name_not_the_games_key():
    watcher = plugin.Watcher()
    docked = colonisation_ship()
    assert docked["StationName"].startswith("$EXT_PANEL_ColonisationShip;")
    assert docked["StationType"] == "SurfaceStation"
    watcher.entry(docked)
    watcher.entry({**depot(), "MarketID": docked["MarketID"]})
    assert watcher.site_lines[0].startswith("Judson Depot: ")
    # A construction site is shown by its own name (a real one, from BGS-Tally's tests).
    assert plugin.shown_name("Orbital Construction Site: Womack Landing") == "Womack Landing"
    # A plain name, as another real station in that test journal has, is kept.
    assert plugin.shown_name("Citroen Arsenal") == "Citroen Arsenal"
    assert plugin.shown_name(None) is None and plugin.shown_name("$EXT_PANEL_ColonisationShip;") is None


def test_batches_stay_well_under_the_web_servers_one_megabyte(monkeypatch):
    # 500 real construction-site lists come to about 1.4 MB.
    lines = [{**depot(), "timestamp": "2025-04-11T08:%02d:%02dZ" % divmod(n, 60)} for n in range(1, 501)]
    items = [(n, MY_FID, line, colonisation_ship()) for n, line in enumerate(lines, start=1)]
    assert len(json.dumps(lines)) > 1_000_000
    out = plugin.batches(items)
    assert len(out) >= 3 and [event for batch in out for event in batch.events] == lines
    assert all(len(json.dumps(batch.body())) < 600_000 for batch in out)
    assert [batch.last for batch in out][-1] == 500


def test_a_batch_too_big_for_the_site_is_said():
    site = Site(413)
    out, told = sender(site)
    out.add(MY_FID, samples()[0], None)
    out.send_waiting()
    assert told[-1] == "ED-Finder found some events too big to take (413)"


def test_the_window_names_the_site_from_the_docking_and_clears_on_leaving():
    watcher = plugin.Watcher()
    real = depot()
    watcher.entry(docked_at(real["MarketID"]))
    assert watcher.entry(real) is True
    assert watcher.site_lines[0].startswith("Construction site: ")
    assert watcher.entry({"timestamp": "2025-04-11T09:00:00Z", "event": "Undocked"}) is True
    assert watcher.site_lines == ("", "")
    # The game's beta is not shown.
    assert watcher.entry(real, is_beta=True) is False


def test_a_ship_that_was_docked_already_is_known_to_be():
    """The game writes no Docked line for it: a session that starts at the site, EDMC started later
    than the game, and a carrier that jumped with the ship on it."""
    real = depot()
    site = docked_at(real["MarketID"])
    for kind in ("Location", "StartUp", "CarrierJump"):
        watcher = plugin.Watcher()
        watcher.entry({**site, "event": kind, "Docked": True})
        watcher.entry(real)
        assert watcher.in_dock and watcher.site_lines[0].startswith("Construction site: "), kind
        # Back somewhere else after the game was shut.
        watcher.entry({"event": kind, "Docked": False})
        assert not watcher.in_dock and watcher.site_lines == ("", ""), kind
    # In a station's halls: the ship has not moved.
    watcher.entry(site)
    watcher.entry(real)
    watcher.entry({**site, "event": "Location", "OnFoot": True, "Docked": False})
    assert watcher.site_lines[0].startswith("Construction site: ")


def test_the_window_says_how_many_trips_the_site_needs_in_the_ship_flown():
    # Two real Loadout lines: a Viper with 6 t of hold and a Lakon miner with 257 t.
    viper, lakon = loadouts()
    watcher = plugin.Watcher()
    real = depot()
    watcher.entry(docked_at(real["MarketID"]))
    watcher.entry(real)
    still = sum(good["RequiredAmount"] - good["ProvidedAmount"] for good in real["ResourcesRequired"])
    assert still > 257 and "trip" not in watcher.site_lines[0]
    assert watcher.entry(lakon) is True
    assert watcher.site_lines[0].endswith(", %s trips in this ship" % "{:,}".format(-(-still // 257)))
    assert watcher.entry(viper) is True
    assert watcher.site_lines[0].endswith(", %s trips in this ship" % "{:,}".format(-(-still // 6)))
    # Away from a site, a new ship changes nothing shown.
    watcher.entry({"timestamp": "2025-04-11T09:00:00Z", "event": "Undocked"})
    assert watcher.entry(lakon) is False and watcher.site_lines == ("", "")
    assert plugin.site_summary({**real, "ResourcesRequired": [{**real["ResourcesRequired"][0],
                                                               "RequiredAmount": 10, "ProvidedAmount": 0}]},
                               "X", hold=257)[0] == "X: %d%% done, 10 t still to deliver, 1 trip in this ship" % int(
        real["ConstructionProgress"] * 100)


def test_the_haul_page_button_opens_the_members_own_ed_finder():
    assert plugin.haul_page("") == "https://ed-finder.app/haul"
    assert plugin.haul_page(" https://ed-finder.app/ ") == "https://ed-finder.app/haul"


def test_the_main_windows_send_button_keeps_a_key_typed_but_not_saved_out(settings_tab, tmp_path, monkeypatch):
    """A key typed in the settings tab and left with Cancel is not saved by
    the main window's button; the journals wait for the key that was saved."""
    config, out = settings_tab
    config.saved["journaldir"] = str(tmp_path)
    write(tmp_path / "Journal.2025-04-11T070000.01.log", loaded(MY_FID), sent_lines()[0])
    told = []
    monkeypatch.setattr(plugin, "_tell", told.append)
    plugin._send_past_journals_now()
    deadline = time.monotonic() + 5
    while out.past_last is None and time.monotonic() < deadline:
        time.sleep(0.01)
    # The move of goods goes in its own order, with the line that starts its session once more.
    assert [item[2]["event"] for item in out.items] == ["LoadGame", "LoadGame", "CargoTransfer"]
    assert plugin._settings()[0] == "edfp_old"
    assert told[0] == "Reading past journals…"


def test_a_closed_settings_window_is_not_written_to(monkeypatch):
    class Gone:
        def __setitem__(self, key, value):
            raise RuntimeError('invalid command name ".!frame.!label"')
    monkeypatch.setitem(plugin._ui, "prefs_status", Gone())
    plugin._say_in_prefs("Reading past journals…")
    assert "prefs_status" not in plugin._ui


# -- the game's lines about planets (test_plugin_life.py tests what the window says of them) ------


def planet_line(event: str, **wanted) -> dict:
    """The one real journal line of EDDI's (tests/fixtures/eddn_bodies) with these fields."""
    return copy.deepcopy(eddn_bodies.line(event, **wanted))


HOME = "Flyae Drye HT-X b48-1"
HOME_ADDRESS = 9999999999999


def scanned(planet: str = "A 4", number: int = 13, walked=False, **changes) -> dict:
    """A scan of a planet that can be landed on and has an atmosphere.

    CHANGED in the fields that matter: no real line at hand has them. It is the
    game's real scan of an airless planet, with an atmosphere put on it, the
    system's name put back (EDDI's authors had replaced it) and ``WasFootfalled``
    added (``walked=None`` leaves it out, as the real line does).
    """
    line = {**planet_line("Scan"), "StarSystem": HOME, "BodyName": "%s %s" % (HOME, planet), "BodyID": number,
            "AtmosphereType": "SulphurDioxide", "Atmosphere": "thin sulfur dioxide atmosphere"}
    if walked is not None:
        line["WasFootfalled"] = walked
    return {**line, **changes}


def counted(number: int = 13, life=3, event: str = "FSSBodySignals") -> dict:
    """The game's real count of a body's signals (geological alone), moved to the
    planet scanned, with a biological count put in it unless ``life`` is None."""
    line = {**planet_line("FSSBodySignals"), "event": event, "SystemAddress": HOME_ADDRESS, "BodyID": number}
    if life is not None:
        line["Signals"] = [{"Type": "$SAA_SignalType_Biological;", "Type_Localised": "Biological", "Count": life},
                           *line["Signals"]]
    return line


def jumped(system: int = 10477373803, event: str = "FSDJump", name: str = "Next System", **changes) -> dict:
    """An arrival. MADE UP from the game's own field names: the repo has no real
    line of a jump. Nothing else a real one holds is read or sent."""
    return {"timestamp": "2026-12-22T10:00:00Z", "event": event, "StarSystem": name, "SystemAddress": system,
            "StarPos": [1.0, 2.0, 3.0], "Body": name, "BodyID": 0, "BodyType": "Star", **changes}


# -- two games at once on one PC ---------------------------------------------------------------


class Clock:
    def __init__(self, now: float):
        self.now = now

    def __call__(self) -> float:
        return self.now


def write(path, *entries, end="\n"):
    with path.open("a", encoding="utf-8") as handle:
        handle.write("\n".join(json.dumps(entry) for entry in entries) + end)


def test_both_games_on_one_pc_are_followed_each_as_its_own_loaded(tmp_path):
    """Two journal files written at once, as two games on one PC write them:
    each line is sent once, with its own file's commander and docking, as soon
    as the game has finished writing it."""
    lines = sent_lines()
    mine = tmp_path / "Journal.2025-04-11T070000.01.log"
    theirs = tmp_path / "Journal.2025-04-11T070100.01.log"
    write(mine, loaded(MY_FID), docked_at(lines[3]["MarketID"]))
    write(theirs, loaded(OTHER_FID, "2025-04-11T07:01:00Z"))
    out, _ = sender(Site())
    follower = plugin.Follower(lambda: tmp_path, out, clock=Clock(mine.stat().st_mtime + 5))
    assert follower.look() == 3

    # The game is part way through writing a line: it waits for the next look.
    write(mine, lines[3])
    write(theirs, lines[4])
    with mine.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(lines[1])[:40])
    assert follower.look() == 2
    with mine.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(lines[1])[40:] + "\n")
    assert follower.look() == 1
    assert follower.look() == 0

    sent = [(item[1], item[2]["event"], item[3] and item[3]["MarketID"]) for item in out.items]
    assert sent == [
        (MY_FID, "LoadGame", None), (MY_FID, "Docked", None), (OTHER_FID, "LoadGame", None),
        (MY_FID, plugin.DEPOT, lines[3]["MarketID"]), (OTHER_FID, plugin.DEPOT, None),
        (MY_FID, lines[1]["event"], lines[3]["MarketID"])]


def test_files_from_before_the_plugin_started_and_files_left_alone(tmp_path):
    lines = sent_lines()
    old = tmp_path / "Journal.2025-04-10T070000.01.log"
    recent = tmp_path / "Journal.2025-04-11T070000.01.log"
    write(old, loaded(MY_FID), lines[0])
    write(recent, loaded(MY_FID), lines[1])
    now = recent.stat().st_mtime + 60
    os.utime(old, (now - plugin.FOLLOW_RECENT_SECONDS - 60,) * 2)
    clock = Clock(now)
    out, _ = sender(Site())
    follower = plugin.Follower(lambda: tmp_path, out, clock=clock)
    # A file written to lately is read from its start; an old one is left to
    # "Send past journals".
    assert follower.look() == 2
    assert [item[2]["timestamp"] for item in out.items] == ["2025-04-11T07:00:00Z", lines[1]["timestamp"]]
    assert follower.files[old.name].done
    # A file the game has stopped writing is no longer looked at.
    clock.now = now + plugin.FOLLOW_RECENT_SECONDS + 1
    assert follower.look() == 0 and follower.files[recent.name].done


def test_a_file_the_game_comes_back_to_after_hours_of_silence_is_read_again(tmp_path):
    """A game left open overnight, or a PC that slept, writes to the same file
    when it wakes: the lines after the silence must still be sent, with the
    commander and docking the file had before it."""
    lines = sent_lines()
    path = tmp_path / "Journal.2025-04-11T070000.01.log"
    write(path, loaded(MY_FID), docked_at(lines[3]["MarketID"]), lines[0])
    out, _ = sender(Site())
    clock = Clock(path.stat().st_mtime + 5)
    follower = plugin.Follower(lambda: tmp_path, out, clock=clock)
    assert follower.look() == 3
    clock.now += plugin.FOLLOW_RECENT_SECONDS + 1
    assert follower.look() == 0 and follower.files[path.name].done
    # Looked at only now and then while it is quiet.
    write(path, lines[1])
    assert follower.look() == 0
    clock.now += plugin.FOLLOW_IDLE_EVERY_SECONDS + 1
    assert follower.look() == 1
    assert not follower.files[path.name].done
    again = out.items[-1]
    assert (again[1], again[2]["event"], again[3]["MarketID"]) == (MY_FID, lines[1]["event"], lines[3]["MarketID"])
    # And once more after a second silence.
    clock.now += plugin.FOLLOW_RECENT_SECONDS + 1
    assert follower.look() == 0 and follower.files[path.name].done
    write(path, lines[2])
    clock.now += plugin.FOLLOW_IDLE_EVERY_SECONDS + 1
    assert follower.look() == 1
    assert follower.look() == 0


def test_a_file_left_alone_at_the_start_is_read_whole_when_the_game_writes_to_it(tmp_path):
    """EDMC started after hours of silence in a game still open: the file was
    left alone, so nothing is known of whose it is until it is read from its start."""
    lines = sent_lines()
    path = tmp_path / "Journal.2025-04-11T070000.01.log"
    write(path, loaded(MY_FID), docked_at(lines[3]["MarketID"]), lines[0])
    now = path.stat().st_mtime + plugin.FOLLOW_RECENT_SECONDS + 600
    clock = Clock(now)
    out, _ = sender(Site())
    follower = plugin.Follower(lambda: tmp_path, out, clock=clock)
    assert follower.look() == 0 and follower.files[path.name].done and not out.items
    write(path, lines[1])
    clock.now += plugin.FOLLOW_IDLE_EVERY_SECONDS + 1
    # All four lines go (the site takes each event once), each as this commander's, and the
    # last with the docking the file's own lines gave.
    assert follower.look() == 4
    assert [item[2]["event"] for item in out.items][-1] == lines[1]["event"]
    assert out.items[-1][1] == MY_FID and out.items[-1][3]["MarketID"] == lines[3]["MarketID"]


def test_a_quiet_file_is_not_looked_at_every_time(tmp_path, monkeypatch):
    path = tmp_path / "Journal.2025-04-11T070000.01.log"
    write(path, commander(MY_FID))
    out, _ = sender(Site())
    clock = Clock(path.stat().st_mtime + plugin.FOLLOW_RECENT_SECONDS + 1)
    follower = plugin.Follower(lambda: tmp_path, out, clock=clock)
    follower.started = clock.now - 3 * plugin.FOLLOW_RECENT_SECONDS
    seen = []
    real_measure = plugin.measure

    def counting(measured):
        seen.append(measured.name)
        return real_measure(measured)

    monkeypatch.setattr(plugin, "measure", counting)
    for _ in range(5):
        follower.look()
        clock.now += 2
    # Seen to read it, and once more to learn that it is quiet; not again until a minute has gone.
    assert seen.count(path.name) == 2
    clock.now += plugin.FOLLOW_IDLE_EVERY_SECONDS
    follower.look()
    assert seen.count(path.name) == 3


def test_new_lines_are_read_while_windows_still_gives_the_files_old_length(tmp_path, monkeypatch):
    """While the game holds a journal open, Windows can go on answering a
    question about the file's name with the length and time it had earlier.
    A finished build's last list was sent 14 minutes late that way (14 December
    2026). The plugin asks the open file, which says what is there now."""
    import pathlib

    lines = sent_lines()
    path = tmp_path / "Journal.2025-04-11T070000.01.log"
    write(path, loaded(MY_FID), docked_at(lines[3]["MarketID"]))
    out, _ = sender(Site())
    clock = Clock(path.stat().st_mtime + 5)
    follower = plugin.Follower(lambda: tmp_path, out, clock=clock)
    assert follower.look() == 2

    # From here on, asking by name gives what the file was like now.
    stale = path.stat()
    real_stat = pathlib.Path.stat
    monkeypatch.setattr(pathlib.Path, "stat",
                        lambda self, *args, **kwargs: stale if self == path else real_stat(self, *args, **kwargs))
    write(path, lines[3])
    assert path.stat().st_size == stale.st_size  # the name still gives the old length
    assert follower.look() == 1
    assert out.items[-1][2]["event"] == plugin.DEPOT
    # And again, for as long as the name's answer stays old.
    write(path, lines[1])
    assert follower.look() == 1
    assert follower.look() == 0


def test_a_file_that_keeps_growing_is_followed_closely_whatever_time_it_gives(tmp_path, monkeypatch):
    """A long session whose file gives an old time for its last change (Windows
    can be late with that too) is still looked at every time while it grows,
    not once a minute like a file the game has left."""
    lines = sent_lines()
    path = tmp_path / "Journal.2025-04-11T070000.01.log"
    write(path, loaded(MY_FID))
    started = path.stat().st_mtime
    real_measure = plugin.measure
    # The file's length is right, but its time stays where it was at the start.
    monkeypatch.setattr(plugin, "measure", lambda measured: (real_measure(measured)[0], started))
    out, _ = sender(Site())
    clock = Clock(started + 5)
    follower = plugin.Follower(lambda: tmp_path, out, clock=clock)
    assert follower.look() == 1
    # Three hours in, still being written to.
    clock.now = started + 3 * 60 * 60
    write(path, lines[0])
    assert follower.look() == 1
    clock.now += plugin.FOLLOW_EVERY_SECONDS
    assert follower.look() == 0 and not follower.files[path.name].done
    write(path, lines[1])
    clock.now += plugin.FOLLOW_EVERY_SECONDS
    assert follower.look() == 1


def test_a_file_that_cannot_be_opened_is_measured_by_its_name(tmp_path, monkeypatch):
    """If the file cannot be opened to be measured, the name's answer is
    better than none; a file that cannot be measured at all is skipped."""
    import pathlib

    path = tmp_path / "Journal.2025-04-11T070000.01.log"
    write(path, commander(MY_FID))
    size = path.stat().st_size
    real_open = pathlib.Path.open

    def refusing(self, *args, **kwargs):
        raise PermissionError("in use")

    monkeypatch.setattr(pathlib.Path, "open", refusing)
    assert plugin.measure(path)[0] == size
    monkeypatch.setattr(pathlib.Path, "open", real_open)
    with pytest.raises(OSError):
        plugin.measure(tmp_path / "Journal.2025-04-12T070000.01.log")
    # The follower carries on past a file it cannot measure.
    out, _ = sender(Site())
    follower = plugin.Follower(lambda: tmp_path, out, clock=Clock(path.stat().st_mtime + 5))

    def failing(measured):
        raise OSError("gone")

    monkeypatch.setattr(plugin, "measure", failing)
    assert follower.look() == 0 and not out.items


def test_nothing_is_read_while_edmc_does_not_know_the_journal_folder():
    out, _ = sender(Site())
    assert plugin.Follower(lambda: None, out).look() == 0 and not out.items


def test_a_file_that_became_shorter_is_read_again(tmp_path):
    lines = sent_lines()
    path = tmp_path / "Journal.2025-04-11T070000.01.log"
    write(path, loaded(MY_FID), lines[0], lines[1])
    out, _ = sender(Site())
    follower = plugin.Follower(lambda: tmp_path, out, clock=Clock(path.stat().st_mtime))
    assert follower.look() == 3
    path.write_text(json.dumps(loaded(MY_FID)) + "\n", encoding="utf-8")
    assert follower.look() == 1


# -- which system the member is in, only when they choose to say ------------------------------------

PLACE = "https://ed-finder.test" + plugin.PLACE_ADDRESS
FORGET = "https://ed-finder.test" + plugin.FORGET_ADDRESS
EVENTS = "https://ed-finder.test" + plugin.ADDRESS


class Settings(FakeConfig):
    """EDMC's settings on this PC, with the box as the member left it."""

    def __init__(self, ticked=None, **saved):
        super().__init__(**saved)
        if ticked is not None:
            self.tick(ticked)

    def tick(self, on: bool) -> None:
        plugin.PlaceChoice(lambda: self).choose(on)

    def held(self) -> bool:
        return plugin.PlaceChoice(lambda: self).must_forget()


def pc(tmp_path, site, config, *files):
    """The plugin on one PC: a journal file for each list of lines, read as the
    game writes them. Gives the sender, the follower, what was said and the clock."""
    for number, lines in enumerate(files, start=1):
        write(tmp_path / ("Journal.2026-12-22T0%d0000.01.log" % number), *lines)
    told, clock = [], Clock(1000.0)
    out = plugin.Sender(site.post, lambda: ("edfp_key", "https://ed-finder.test/"), told.append,
                        plugin.PlaceChoice(lambda: config), clock=clock)
    follower = plugin.Follower(lambda: tmp_path, out, clock=Clock(time.time()))
    follower.look()
    return out, follower, told, clock


def journal(tmp_path, number=1):
    return tmp_path / ("Journal.2026-12-22T0%d0000.01.log" % number)


def places_sent(site) -> list[dict]:
    return [body for url, body, _ in site.posted if url == PLACE]


def a_journey() -> list[dict]:
    """Every kind of line that says where a commander is, with everything the game writes in it."""
    return [commander(MY_FID), located(False), jumped(101), jumped(102, "CarrierJump", Docked=True, StationName="AAA-000",
            StationType="FleetCarrier", MarketID=3700000007), jumped(103, "Location"), scanned(), counted()]


def test_the_box_is_not_ticked_to_start_with():
    for config in (FakeConfig(), Settings(), Settings(False), FakeConfig(**{plugin.PLACE_SETTING: ""}),
                   FakeConfig(**{plugin.PLACE_SETTING: "0"}), FakeConfig(**{plugin.PLACE_SETTING: "True"})):
        choice = plugin.PlaceChoice(lambda config=config: config)
        assert choice.on() is False and choice.must_forget() is False
    assert plugin.PlaceChoice(lambda: Settings(True)).on() is True


@pytest.mark.parametrize("config", [None, FakeConfig(), Settings(False)], ids=["no choice", "never asked", "unticked"])
def test_off_sends_nothing_of_where_anyone_is(tmp_path, config):
    """Whatever the journey and however often the sending comes round: the
    system goes to no address, in no event, under no name."""
    site = Site()
    out, follower, told, clock = pc(tmp_path, site, config or FakeConfig(), a_journey(),
                                    [commander(OTHER_FID), jumped(201)])
    if config is None:
        out.choice = None
    for turn in range(5):
        out.one_round()
        write(journal(tmp_path), jumped(300 + turn, timestamp="2026-12-22T11:00:0%dZ" % turn))
        follower.look()
        clock.now += 1000
    out.settings_changed()
    out.one_round()
    assert {url for url, _, _ in site.posted} == {EVENTS}
    said = json.dumps([body for _, body, _ in site.posted])
    for secret in (*range(101, 104), 201, *range(300, 305), 10477373803, HOME_ADDRESS, "Next System", "Test System",
                   "StarPos", "FSDJump", "CarrierJump"):
        assert str(secret) not in said, secret
    assert not any("which system" in text or "you are in" in text for text in told)


def test_ticked_it_sends_the_system_and_the_time_and_nothing_else(tmp_path):
    site = Site()
    out, follower, told, _ = pc(tmp_path, site, Settings(True), a_journey()[:3])
    out.one_round()
    assert site.posted[-1] == (PLACE, {"fid": MY_FID, "system": 101, "at": "2026-12-22T10:00:00Z"}, "edfp_key")
    # Only the newest: the site keeps no other.
    assert len(places_sent(site)) == 1
    assert told[-1].startswith("Sent ")
    # Told once.
    out.one_round()
    assert len(places_sent(site)) == 1
    # A carrier's jump with the commander aboard, and the start of a session.
    for system, event in ((102, "CarrierJump"), (103, "Location")):
        write(journal(tmp_path), jumped(system, event, timestamp="2026-12-22T10:0%d:00Z" % (system - 100)))
        follower.look()
        out.one_round()
        assert places_sent(site)[-1] == {"fid": MY_FID, "system": system,
                                         "at": "2026-12-22T10:0%d:00Z" % (system - 100)}
    # And the jump lines themselves never go with the events.
    assert not {"FSDJump", "CarrierJump"} & {
        event["event"] for url, body, _ in site.posted if url == EVENTS for event in body["events"]}


def test_a_jump_wakes_the_sending_at_once_and_only_one_of_a_known_commander(tmp_path):
    out, follower, _, _ = pc(tmp_path, Site(), Settings(True), [jumped(100)])
    assert not out.wake.is_set() and out.places == {}
    write(journal(tmp_path), commander(MY_FID))
    follower.look()
    out.wake.clear()
    write(journal(tmp_path), jumped(101))
    follower.look()
    assert out.wake.is_set()


def test_past_journals_never_say_where_the_member_is(tmp_path):
    site = Site()
    out, _, _, _ = pc(tmp_path, site, Settings(True))
    write(journal(tmp_path), *a_journey())
    plugin.queue_past_journals(tmp_path, out, lambda text: None)
    out.one_round()
    assert {url for url, _, _ in site.posted} == {EVENTS} and out.places == {}


def test_two_commanders_on_one_pc_are_told_apart_and_one_box_is_for_both(tmp_path):
    site, config = Site(), Settings(True)
    out, follower, told, _ = pc(tmp_path, site, config, [commander(MY_FID), jumped(101)],
                                [commander(OTHER_FID), jumped(201)])
    out.one_round()
    assert {body["fid"]: body["system"] for body in places_sent(site)} == {MY_FID: 101, OTHER_FID: 201}
    # One jumps: only theirs is sent.
    write(journal(tmp_path, 2), jumped(202, timestamp="2026-12-22T10:05:00Z"))
    follower.look()
    out.one_round()
    assert [body["fid"] for body in places_sent(site)] == [MY_FID, OTHER_FID, OTHER_FID]
    # Unticked, neither's is, and the site is told once, for both.
    config.tick(False)
    for number, system in ((1, 102), (2, 203)):
        write(journal(tmp_path, number), jumped(system, timestamp="2026-12-22T10:06:00Z"))
    follower.look()
    out.one_round()
    out.one_round()
    assert len(places_sent(site)) == 3 and [url for url, _, _ in site.posted].count(FORGET) == 1


def test_a_commander_the_account_does_not_have_does_not_stop_the_other(tmp_path):
    site = Site()
    out, _, told, _ = pc(tmp_path, site, Settings(True), [commander(MY_FID), jumped(101)],
                         [commander(OTHER_FID), jumped(201)])
    out.items.clear()
    site.answers = [403, 200]
    out.one_round()
    out.one_round()
    assert [body["fid"] for body in places_sent(site)] == [MY_FID, OTHER_FID]
    assert told[0] == "This commander is not linked to your ED-Finder account" and told[1].startswith("Sent ")


def test_unticking_the_box_has_the_site_forget_and_say_so(tmp_path):
    site, config = Site(), Settings(True)
    out, follower, told, _ = pc(tmp_path, site, config, [commander(MY_FID), jumped(101)])
    out.one_round()
    config.tick(False)
    out.settings_changed()
    write(journal(tmp_path), jumped(102, timestamp="2026-12-22T10:05:00Z"))
    follower.look()
    out.one_round()
    # It says which member by the key alone, and no system.
    assert site.posted[-1] == (FORGET, {}, "edfp_key") and len(places_sent(site)) == 1
    assert told[-1] == "ED-Finder has forgotten which system you are in" and not config.held()
    posted = len(site.posted)
    out.one_round()
    assert len(site.posted) == posted
    # Ticked again: where they are now is sent.
    config.tick(True)
    out.settings_changed()
    out.one_round()
    assert places_sent(site)[-1]["system"] == 102


def test_forgetting_waits_for_the_site_and_for_the_next_start_of_edmc(tmp_path):
    site, config = Site(ConnectionError("no network"), 503, 404, 422, 200), Settings(True)
    config.tick(False)
    out, _, told, clock = pc(tmp_path, site, config)
    for wait in (6, 16, plugin.NO_SUCH_ADDRESS_SECONDS + 1, 301):
        out.one_round()
        assert config.held() and [url for url, _, _ in site.posted] == [FORGET] * len(site.posted)
        before = len(site.posted)
        out.one_round()
        assert len(site.posted) == before, "it is left alone for a while"
        clock.now += wait
    # EDMC is closed and started again: what is still to be done was kept.
    out, _, told, _ = pc(tmp_path, site, config)
    out.one_round()
    assert len(site.posted) == 5 and not config.held()
    assert told == ["ED-Finder has forgotten which system you are in"]


def test_unticking_while_a_system_is_on_its_way_still_has_it_forgotten(tmp_path):
    """The member unticks the box while the first of two systems is being sent:
    the second never goes, and the first is forgotten."""
    config, posted = Settings(True), []

    def post(url, body, key):
        posted.append(url)
        if url == PLACE:
            config.tick(False)
        return 200

    out, _, _, _ = pc(tmp_path, Site(), config, [commander(MY_FID), jumped(101)], [commander(OTHER_FID), jumped(201)])
    out.items.clear()
    out.post = post
    out.one_round()
    assert posted == [PLACE, FORGET] and not config.held()


def test_ticking_again_while_the_site_forgets_does_not_lose_the_next_forgetting(tmp_path):
    config, posted = Settings(True), []
    config.tick(False)

    def post(url, body, key):
        posted.append(url)
        if posted == [FORGET]:
            config.tick(True)
        return 200

    out, _, _, _ = pc(tmp_path, Site(), config, [commander(MY_FID), jumped(101)])
    out.items.clear()
    out.post = post
    out.one_round()
    out.one_round()
    assert posted == [FORGET, PLACE]
    config.tick(False)
    out.one_round()
    assert posted == [FORGET, PLACE, FORGET]


@pytest.mark.parametrize("answer", [404, 405, 503, (503, 120), ConnectionError("no network")])
def test_an_old_site_or_none_at_all_stops_nothing_else(tmp_path, answer, monkeypatch):
    """An ED-Finder without the address, without the table, or not there: said
    once, tried again later, and the events go on being sent meanwhile."""
    def post(url, body, key):
        posted.append(url)
        if url == EVENTS:
            return 200
        if isinstance(answer, Exception):
            raise answer
        return answer

    posted: list[str] = []
    out, follower, told, clock = pc(tmp_path, Site(), Settings(True), [loaded(MY_FID), jumped(101)])
    out.post = post
    monkeypatch.setattr(out, "wait_before_retry", lambda *_: pytest.fail("the events were held up"))
    for turn in range(4):
        write(journal(tmp_path), sent_lines()[0], jumped(102 + turn, timestamp="2026-12-22T10:05:0%dZ" % turn))
        follower.look()
        out.one_round()
    assert posted.count(EVENTS) == 4 and posted.count(PLACE) == 1 and not out.items
    assert len([text for text in told if not text.startswith("Sent")]) == 1
    # Later it is tried again, with the newest system alone, and works.
    clock.now += plugin.NO_SUCH_ADDRESS_SECONDS + 1
    site = Site()
    out.post = site.post
    out.one_round()
    assert [body["system"] for body in places_sent(site)] == [105]


def test_without_a_key_or_with_a_refused_one_no_system_is_sent(tmp_path):
    site = Site(200, 401)
    out, follower, told, _ = pc(tmp_path, site, Settings(True), [loaded(MY_FID), jumped(101)])
    out.one_round()
    assert out.key_refused and "did not accept the key" in told[-1]
    out.one_round()
    assert len(site.posted) == 2 and told[-1] == plugin.KEY_REFUSED
    out.settings_changed()
    out.one_round()
    assert len(places_sent(site)) == 2
    out.settings = lambda: ("", "https://ed-finder.test/")
    write(journal(tmp_path), jumped(102, timestamp="2026-12-22T10:05:00Z"))
    follower.look()
    out.one_round()
    assert len(site.posted) == 3 and told[-1] == plugin.NO_KEY
    # Nor to an address that is not https.
    out.settings = lambda: ("edfp_key", "http://ed-finder.test/")
    out.one_round()
    assert len(site.posted) == 3 and told[-1] == plugin.NOT_HTTPS


def test_an_older_line_never_replaces_a_newer_and_an_odd_one_says_nothing():
    out = plugin.Sender(Site().post, lambda: ("k", "https://x.test"), lambda text: None)
    reader = plugin.Reader(out, live=True)
    reader.line(json.dumps(commander(MY_FID)))
    reader.line(json.dumps(jumped(101)))
    for odd in (jumped(102, timestamp="2026-12-22T09:59:59Z"), jumped(True), jumped(0), jumped("103"),
                jumped(104, timestamp="tomorrow"), jumped(105, timestamp=None), jumped(106, event="FSDTarget"),
                jumped(107, event="StartJump")):
        reader.line(json.dumps(odd))
    assert out.places[MY_FID].system == 101


def test_ok_alone_keeps_the_choice_and_the_tabs_buttons_leave_it(settings_tab, monkeypatch):
    config, out = settings_tab
    monkeypatch.setitem(plugin._ui, "place_var", Box(1))
    monkeypatch.setattr(plugin, "_say_in_prefs", lambda text: None)
    monkeypatch.setitem(plugin._last_fid, "fid", None)
    plugin._test_connection("Test Pilot")
    assert plugin._choice().on() is False
    plugin.prefs_changed("Test Pilot", False)
    assert plugin._choice().on() is True and out.wake.is_set()
    monkeypatch.setitem(plugin._ui, "place_var", Box(0))
    plugin._test_connection("Test Pilot")
    assert plugin._choice().on() is True
    plugin.prefs_changed("Test Pilot", False)
    assert plugin._choice().on() is False and plugin._choice().must_forget()


def test_the_settings_and_the_guide_say_what_is_sent_who_sees_it_and_how_to_stop():
    guide = " ".join((PLUGIN.parent / "README.md").read_text(encoding="utf-8").split())
    assert plugin.TELL_PLACE in guide
    for said in ("the system and the time", "every commander you play on this PC", "Only you can see it", "untick",
                 "forgets"):
        assert said in plugin.TELL_PLACE_MEANS and said in guide, said


def test_the_settings_and_the_guide_say_all_that_goes_with_no_box_ticked():
    guide = " ".join((PLUGIN.parent / "README.md").read_text(encoding="utf-8").split())
    for said in ("bank balance", "Your credits", "never sent", "free space and fuel", "call sign", "the systems you claim"):
        assert said in plugin.ALWAYS_SENT, said
    for said in ("bank balance", "Never sent", "the fuel in its tank", "call sign", "You claim a system", "and nothing else"):
        assert said in guide, said
    # One row of the guide's table for each kind of line; a session's start is two lines, Location and LoadGame.
    table = guide[guide.index("| The game's line |"):guide.index("**Never sent:**")]
    rows = re.findall(r"\| (You [^|]+|Your [^|]+) \| [^|]+ (?=\|)", table)
    assert len(rows) == len(plugin.KINDS - {plugin.CAPI_CARRIER}) - 1, rows


# -- the download -----------------------------------------------------------------------------


def test_the_download_holds_the_plugin_its_licence_and_its_guide():
    import asyncio

    plugin_download.plugin_zip.cache_clear()
    answer = asyncio.run(plugin_download.download_plugin())
    assert answer.media_type == "application/zip"
    assert answer.headers["content-disposition"] == 'attachment; filename="EDFinder-plugin-%s.zip"' % plugin.VERSION
    with zipfile.ZipFile(io.BytesIO(answer.body)) as archive:
        # Every file there is, so that none is left behind on the site.
        assert sorted(archive.namelist()) == sorted(["load.py", *("EDFinder/%s" % name for name in (
            "LICENSE", "LICENSE-APACHE", "species_prices.json", "species_where.json", "likely_worth.json", "scan_values.json", "README.md", *CODE))])
        assert {"%s.py" % name for name in ("load", "tracker", "over_game", "route", *plugin.NEEDED)} == set(CODE) - {BESIDE}
        for name in archive.namelist():
            kept = "EDFinder/%s" % BESIDE if name == "load.py" else name
            assert archive.read(name) == (PLUGIN.parents[1] / kept).read_bytes(), name
        assert archive.read("EDFinder/LICENSE").startswith(b"MIT License")
        # The files of a version have a time of their own: one of the same length as the old one's is still another file.
        assert {file.date_time for file in archive.infolist()} == {
            (2026, 1, 1, *(int(part) for part in plugin.VERSION.split(".")[:2]), 2 * int(plugin.VERSION.split(".")[2]))}


def test_with_the_outer_folder_in_edmc_it_says_what_to_do(tmp_path, monkeypatch):
    """Windows puts a folder round what it unzips, and EDMC looks for load.py in the outer one only."""
    said = {}
    monkeypatch.setitem(sys.modules, "tkinter", types.SimpleNamespace(
        Label=lambda parent, **more: said.update(more) or "a label", W="w", LEFT="left"))
    plugin_download.plugin_zip.cache_clear()
    outer = tmp_path / ("EDFinder-plugin-%s" % plugin.VERSION)
    with zipfile.ZipFile(io.BytesIO(plugin_download.plugin_zip()[1])) as archive:
        archive.extractall(outer)
    load = load_file(outer / "load.py", "plugin_outer")
    assert load.plugin_start3(str(outer)) == "ED-Finder" and load.plugin_app(None) == "a label"
    assert "one folder too many" in said["text"] and "begins with EDFinder-plugin" in said["text"]
    assert not any(name.startswith("edfinder_") and getattr(sys.modules[name], "__file__", "").startswith(str(outer))
                   for name in list(sys.modules)), "nothing else of it is loaded"


# What EDMC calls of a plugin, by its name (its plug.py), of all that there is.
HOOKS = {"plugin_start3", "plugin_stop", "plugin_app", "plugin_prefs", "prefs_changed", "prefs_cmdr_changed",
         "journal_entry", "journal_entry_cqc", "dashboard_entry", "cmdr_data", "cmdr_data_legacy", "capi_fleetcarrier",
         "capi_squadron", "critical_error", "shipyard_url", "system_url", "station_url", "inara_notify_location",
         "inara_notify_ship", "edsm_notify_system"}
OURS = {"plugin_start3", "plugin_stop", "plugin_app", "plugin_prefs", "prefs_changed", "journal_entry", "dashboard_entry", "cmdr_data",
        "capi_fleetcarrier", "system_url"}


@pytest.fixture
def edmc(tmp_path, monkeypatch):
    """EDMC's plugins folder with the download put over an older version, and another
    plugin whose files have the names ours have. ``edmc(how)`` loads ours as EDMC does:
    by its folder's name, or by the file."""
    for name in [name for name in sys.modules if name.startswith(("edfinder_", "EDFinder"))]:
        monkeypatch.delitem(sys.modules, name)
    ours, other = tmp_path / "EDFinder", tmp_path / "Another"
    for folder in (ours, other):
        folder.mkdir()
        for name in (*CODE, "journal.py", "window.py", "sending.py"):
            (folder / name).write_text("raise AssertionError('not this one')", encoding="utf-8")
    plugin_download.plugin_zip.cache_clear()
    with zipfile.ZipFile(io.BytesIO(plugin_download.plugin_zip()[1])) as archive:
        archive.extractall(tmp_path)
    monkeypatch.setattr(sys, "path", [str(other), *sys.path, str(tmp_path), str(ours)])
    for name in ("tracker", "route", "over_game", "journal", "window"):
        monkeypatch.setitem(sys.modules, name, "another plugin's")

    def load(how="by name"):
        importlib.invalidate_caches()
        return importlib.import_module(".load", "EDFinder") if how == "by name" else load_file(ours / "load.py", "plugin_EDFinder")
    load.folder, load.other = ours, other
    yield load
    for name in [name for name in sys.modules if name.startswith(("edfinder_", "EDFinder"))]:
        del sys.modules[name]


@pytest.mark.parametrize("how", ["by name", "by the file"])
def test_the_download_put_over_an_older_version_is_loaded_whole_beside_other_plugins(edmc, how):
    load = edmc(how)
    whole = Whole(load)
    assert load.WHOLE and {Path(file.__file__).name for file in [*whole.files, load.tracker, load.over_game, load.route]} == set(CODE) - {BESIDE}
    assert {Path(file.__file__).parent for file in [*whole.files, load.tracker, load.over_game, load.route]} == {edmc.folder}
    # EDMC shows the version, and calls these and no others.
    assert load.VERSION == plugin.VERSION and {name for name in HOOKS if hasattr(load, name)} == OURS
    # What the others have under their names is still theirs.
    assert {sys.modules[name] for name in ("tracker", "route", "over_game", "journal", "window")} == {"another plugin's"}


def test_two_copies_of_the_plugin_each_have_their_own_files(edmc):
    """A member who renamed the old folder and left it there."""
    first = Whole(edmc("by the file"))
    second = Whole(edmc("by the file"))
    for one, other in zip(first.files, second.files, strict=True):
        assert one is not other and one.__name__ == other.__name__
    assert first.wiring is not second.wiring and first._ui is not second._ui
    assert first.window.wiring is first.wiring and first.settings_page.wiring is first.wiring
    assert first.NextTarget is not second.NextTarget and first.Watcher is first.wiring.Watcher


def test_no_other_plugin_finds_a_file_of_ours_when_it_looks_for_its_own():
    """EDMC puts every plugin's folder in the one list where Python looks for a file, in the
    order of their names: another plugin's ``import journal`` would get ours."""
    assert {name for name in CODE if not name.startswith("edfinder_")} == {
        "load.py", "tracker.py", "over_game.py", "route.py"}, "a new file is named edfinder_..."


def test_a_name_in_two_files_is_one_thing():
    """Or a test would put its stand-in in the place of both."""
    for name in {name for file in plugin.files for name in vars(file) if not name.startswith("__")} - {"plugin_name"}:
        found = plugin.having(name)
        if name not in OURS:
            assert all(vars(file)[name] is vars(found[0])[name] for file in found), name


def test_the_tests_have_one_plugin_and_take_its_files_from_it():
    """This file under its two names has the one plugin. And no test file asks Python for a file of
    the plugin by its name: that is whichever was loaded last, which the tests of a download put
    there and take away. They take it from ``plugin``."""
    for name in ("test_edmc_plugin", "tests.test_edmc_plugin"):
        assert name not in sys.modules or sys.modules[name].plugin is plugin, name
    for file in sorted((ROOT / "tests").glob("test_*.py")):
        code = file.read_text(encoding="utf-8")
        for asked in ('sys.modules["' + "edfinder_", 'import_module("' + "edfinder_", "\nimport " + "edfinder_", "\nfrom " + "edfinder_"):
            found = [line for line in code.split(asked)[1:] if not line.startswith(("api", "importer", "observe"))]
            assert not found, (file.name, asked, found[0][:40])


def test_with_files_missing_it_says_what_to_do_and_does_nothing_else(edmc, monkeypatch, caplog):
    """A member who copies load.py alone over an older version, or whose virus scanner took one away."""
    said = {}
    monkeypatch.setitem(sys.modules, "tkinter", types.SimpleNamespace(
        Label=lambda parent, **more: said.update(more) or "a label", W="w", LEFT="left"))
    (edmc.folder / "edfinder_past.py").unlink()
    load = edmc()
    assert load.WHOLE is False and {name for name in HOOKS if hasattr(load, name)} == {"plugin_start3", "plugin_app"}
    assert load.plugin_start3(str(edmc.folder)) == "ED-Finder"
    assert load.plugin_app(None) == "a label" and said["text"] == load.NOT_WHOLE
    assert "edfinder_past" not in sys.modules and "could not load edfinder_past.py" in caplog.text


def test_it_starts_works_and_stops_with_edmc(edmc, monkeypatch, tmp_path):
    """The whole plugin on its own threads, with only EDMC and ED-Finder stood in for."""
    whole, config, arrived = Whole(edmc()), FakeConfig(**{plugin.KEY_SETTING: "edfp_key"}), threading.Event()
    config.default_journal_dir = str(tmp_path / "journals")
    (tmp_path / "journals").mkdir()
    whole.FOLLOW_EVERY_SECONDS = 0.01
    posted = []

    class Connection:
        def post(self, url, json, headers, **_):
            posted.append((url, json, headers, threading.current_thread().name))
            if url.endswith(plugin.ADDRESS):
                arrived.set()
            return Answer(200, receipt(0, []) if url.endswith(plugin.ADDRESS) else {"route": None})
    monkeypatch.setitem(sys.modules, "config", types.SimpleNamespace(config=config))
    monkeypatch.setitem(sys.modules, "timeout_session", types.SimpleNamespace(new_session=Connection))
    before = set(threading.enumerate())
    assert whole.plugin_start3(str(edmc.folder)) == "ED-Finder"
    started = set(threading.enumerate()) - before
    try:
        assert {(thread.name, thread.daemon) for thread in started} == {(name, True) for name in (
            "ED-Finder sender", "ED-Finder journals", "ED-Finder next target", "ED-Finder tracker", "ED-Finder stops",
            "ED-Finder missed exploration")}
        whose = {"timestamp": "2025-04-11T07:59:00Z", "event": "Commander", "FID": MY_FID}
        (tmp_path / "journals" / "Journal.2025-04-11T075900.01.log").write_text(
            "".join(json.dumps(line) + "\n" for line in (whose, docked_at(depot()["MarketID"]), depot())), encoding="utf-8")
        assert arrived.wait(20)
        whole.journal_entry("Test Commander One", False, None, None, depot(), {"FID": MY_FID})
        assert whole.wiring._watcher.site_lines[0].startswith("This site: ")
        # While stops to buy at lead the way, or a trip, the next target waits.
        assert whole._target.on_trip == whole.wiring._route.leads
        # Both say how many jumps the route plotted in the game has left to what they name.
        assert whole._target.plotted == whole.wiring._route.plotted == whole.wiring._flight.jumps_to
        # And that the fuel does not last is said in the window, and over the game where there is an overlay.
        assert whole.wiring._flight.fuel_changed is whole.window._show_fuel and (whole.wiring._flight.on_note == whole.wiring._over.note)
        # And the stops hear what is sampled here, from the planets.
        assert whole.wiring._route.sampled() == {} and "stratum" in whole.wiring._route.kinds
        # What was mined is counted from every line that is read, and EDMC's count of the hold comes with each of its own.
        mined = whole.wiring._mining
        assert mined is whole.wiring._sender.mining and mined.on_note == whole.wiring._over.note and mined.fid == MY_FID
        assert mined.each[MY_FID].berth is not None and mined.folder() == tmp_path / "journals"
        assert mined.evening_from == whole.wiring._evenings.began and mined.sent_for == whole.wiring._route.words_in
        # What is sold of it goes to what sends, which asks the member's own box.
        assert mined.on_sales == whole.wiring._sender.mined.add and not whole.wiring._sender.mined.choice.on()
        # The hold of the game's beta is another.
        whole.journal_entry("Test Commander One", True, None, None, depot(), {"FID": OTHER_FID, "Cargo": {"platinum": 9}})
        assert mined.fid == MY_FID and OTHER_FID not in mined.counted
        whole.journal_entry("Test Commander One", False, None, None, depot(), {"FID": MY_FID})
        # From how many on a map is worth it is the member's own figure.
        assert whole.wiring._life.map_from() == 2_000_000
        config.set(plugin.MAP_SETTING, "0")
        assert whole.wiring._life.map_from() is None
        # A stop's own key ends that the place to sell at stays on the clipboard.
        whole.wiring._ui["to_sell_at"] = "Achenar"
        whole.wiring._route.on_copied()
        assert whole.wiring._ui["to_sell_at"] is None
        # Its page here, for the system's name in EDMC's window; of another system it knows none.
        assert whole.system_url("Sol") is None
        whole.journal_entry("Test Commander One", False, "Sol", None, jumped(name="Sol"), {"FID": MY_FID})
        assert whole.system_url("Sol") == plugin.DEFAULT_SITE + "/system?system=10477373803"
        assert whole.system_url("Achenar") is None and whole.system_url(None) is None
    finally:
        whole.plugin_stop()
    for thread in started:
        thread.join(20)
        assert not thread.is_alive(), thread.name
    (url, body, headers, thread), = [one for one in posted if one[0].endswith(plugin.ADDRESS)]
    assert (url, headers, thread) == (plugin.DEFAULT_SITE + plugin.ADDRESS, {"Authorization": "Bearer edfp_key"}, "ED-Finder sender")
    assert [event["event"] for event in body["events"]] == ["Docked", plugin.DEPOT] and body["fid"] == MY_FID


def test_the_download_says_so_when_the_plugin_is_missing(monkeypatch, tmp_path):
    import asyncio

    from fastapi import HTTPException

    monkeypatch.setattr(plugin_download, "PLACES", (tmp_path / "EDFinder",))
    plugin_download.plugin_zip.cache_clear()
    try:
        with pytest.raises(HTTPException) as refused:
            asyncio.run(plugin_download.download_plugin())
        assert refused.value.status_code == 404
    finally:
        plugin_download.plugin_zip.cache_clear()


# -- the goods on the member's fleet carrier, from EDMC's copy of Frontier's list -----------------


class CarrierData(dict):
    """Stands in for EDMC's CAPIData: a dict that also says which commander asked
    and which Frontier server answered."""

    def __init__(self, content, request_cmdr="Test Pilot", source_host="https://companion.orerve.net"):
        super().__init__(content)
        self.request_cmdr = request_cmdr
        self.source_host = source_host


def a_carriers_list() -> dict:
    """The shape EDMC's documentation and two published plugins read: the call sign
    in ``name``, a list of stacks in ``cargo``. Goods are real symbols the site's
    commodity list knows; the call sign is made up."""
    return {"name": {"callsign": "AAA-000", "vanityName": "54455354"},
            "timestamp": "2026-11-08T12:00:00Z",
            "cargo": [{"commodity": "steel", "qty": 1000, "stolen": False},
                      {"commodity": "steel", "qty": 232, "stolen": True},
                      {"commodity": "liquidoxygen", "qty": 77, "stolen": False},
                      {"commodity": "titanium", "qty": "300"}]}


def test_the_plugin_sends_the_goods_listed_on_the_carrier_as_a_line_the_site_takes():
    event = plugin.fleet_carrier_event(a_carriers_list(), "2026-11-08T12:00:00Z")
    # Stacks of one good are added together; a quantity in text is taken as a number.
    assert event == {"timestamp": "2026-11-08T12:00:00Z", "event": "CapiFleetCarrier", "Callsign": "AAA-000",
                     "Cargo": [{"Name": "liquidoxygen", "Count": 77}, {"Name": "steel", "Count": 1232},
                               {"Name": "titanium", "Count": 300}]}
    assert event["event"] in plugin.KINDS and event["event"] in readings.KINDS
    # And the site's own reading of it gives the same goods.
    shown = carrier.snapshot_of(event)
    assert (shown.callsign, shown.goods) == ("AAA-000", {"liquidoxygen": 77, "steel": 1232, "titanium": 300})


def test_a_list_that_is_not_a_carriers_is_not_sent():
    for data in (None, [], {}, {"name": {}, "cargo": []}, {"name": {"callsign": "AAA-000"}},
                 {"name": {"callsign": "AAA-000"}, "cargo": "steel"}, {"name": "AAA-000", "cargo": []},
                 {"name": {"callsign": 5}, "cargo": []}):
        assert plugin.fleet_carrier_event(data, "2026-11-08T12:00:00Z") is None, data
    # Stacks that are not goods are left out; an empty carrier is still a list (everything is nothing).
    odd = {"name": {"callsign": "AAA-000"}, "cargo": [
        "steel", {"commodity": "", "qty": 5}, {"commodity": "steel", "qty": -3}, {"commodity": "steel", "qty": True},
        {"commodity": "steel", "qty": 2.5}, {"commodity": "steel"}, {"qty": 4}]}
    assert plugin.fleet_carrier_event(odd, "2026-11-08T12:00:00Z")["Cargo"] == []


def test_the_carrier_hook_queues_the_list_for_the_commander_edmc_follows(monkeypatch):
    out, told = sender(Site())
    monkeypatch.setattr(plugin, "_sender", out)
    monkeypatch.setitem(plugin._last_fid, "fid", MY_FID)
    monkeypatch.setitem(plugin._last_fid, "cmdr", "Test Pilot")
    assert plugin.capi_fleetcarrier(CarrierData(a_carriers_list())) is None
    (item,) = out.items
    assert item[1] == MY_FID and item[3] is None
    assert item[2]["event"] == "CapiFleetCarrier" and item[2]["timestamp"] == "2026-11-08T12:00:00Z"
    # The list is made by Frontier at one moment: the time is Frontier's when it is one the site takes, else now.
    for stamp in ("yesterday", 5, None, "2026-11-08 12:00:00"):
        data = {**a_carriers_list(), "timestamp": stamp}
        assert re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", plugin._capi_time(data))
        assert plugin._capi_time(data) != stamp
    # Another commander's list, the game's beta, no commander known yet, and a list that is not one: nothing.
    out.items.clear()
    plugin.capi_fleetcarrier(CarrierData(a_carriers_list(), request_cmdr="Someone Else"))
    plugin.capi_fleetcarrier(CarrierData(a_carriers_list(), source_host="https://pts-companion.orerve.net"))
    plugin.capi_fleetcarrier(CarrierData({"name": {}}))
    monkeypatch.setitem(plugin._last_fid, "fid", None)
    plugin.capi_fleetcarrier(CarrierData(a_carriers_list()))
    assert not out.items
    # Before the plugin has started there is nobody to send to, and EDMC must never see a failure.
    monkeypatch.setattr(plugin, "_sender", None)
    assert plugin.capi_fleetcarrier(CarrierData(a_carriers_list())) is None
