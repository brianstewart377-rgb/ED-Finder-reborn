"""How long the bank of a fleet carrier lasts (the plugin's edfinder_bank.py): worked out on the
member's PC.

What must hold: the money is never sent; the day of the figure is said, and "about"; nothing is said
while the bank lasts eight weeks, of a squadron's carrier, or with a service whose price is not known;
and a line it cannot read stops nothing.

The money here is MADE UP. The prices of the services are the game's, and the sums of two sets of
them are those that players report (14.6 and 16 million a week).
"""
from __future__ import annotations

import json

import pytest

from tests.test_edmc_plugin import MY_FID, FakeConfig, Site, loaded, plugin, sender
from tests.test_plugin_newer import edmc  # noqa: F401 - a fixture

bank = plugin.having("bank_of")[0]
seconds_of = plugin.having("seconds_of")[0].seconds_of
ALL_OPEN = {"Refuel", "Repair", "Rearm", "Exploration", "VistaGenomics", "Bartender"}
# A Friday.
AT = "2026-02-20T18:00:00Z"


def stats(balance, open_=ALL_OPEN, suspended=(), at=AT, **changes) -> dict:
    """MADE UP from the game's field names."""
    crew = [{"CrewRole": role, "Activated": True, "Enabled": role not in suspended, "CrewName": "Test Crew"}
            for role in ("Captain", "Commodities", "CarrierFuel", *sorted(open_))]
    crew.append({"CrewRole": "Shipyard" if "Shipyard" not in open_ else "Outfitting", "Activated": False})
    return {"timestamp": at, "event": "CarrierStats", "CarrierID": 3700000007, "Callsign": "ABC-011", "FuelLevel": 500,
            "Finance": {"CarrierBalance": balance, "ReserveBalance": 0, "AvailableBalance": balance}, "Crew": crew,
            "SpaceUsage": {"Cargo": 0, "FreeSpace": 25000}, **changes}


def at(text=AT, config=None):
    config = config if config is not None else FakeConfig()
    return bank.Banks(lambda: config, now=lambda: seconds_of(text))


def paid(balance, at="2026-02-21T18:00:00Z", **changes) -> dict:
    """MADE UP from the game's field names: money put into the bank."""
    return {"timestamp": at, "event": "CarrierBankTransfer", "CarrierID": 3700000007, "Deposit": 5, "PlayerBalance": 6, "CarrierBalance": balance, **changes}


@pytest.mark.parametrize("services, suspended, weekly", [
    (ALL_OPEN, (), 14.6), ({"Refuel", "Repair", "Rearm", "Shipyard"}, (), 16.0), (set(), (), 5.0),
    ({"Refuel", "Repair", "Rearm", "Shipyard"}, ("Shipyard", "Refuel"), 10.55)])
def test_the_weekly_sum_goes_by_the_services_the_carrier_has(services, suspended, weekly):
    assert bank.bank_of(stats(1_000_000, services, suspended)).weekly == pytest.approx(weekly)


def test_it_lasts_until_the_first_thursday_it_cannot_pay():
    one = at()
    one.line(stats(40_000_000))
    # Two payments: 26 February and 5 March.
    assert one.lines() == ["Your carrier's bank lasts until about 12 March. It held 40 M on 20 February, and the carrier costs 15 M a week, and 0.1 M for each jump"]
    one.line(stats(1_000_000))
    assert "until about 26 February. It held 1 M" in one.lines()[0]
    # Of two by their names.
    one.line(stats(40_000_000, CarrierID=3700000008, Callsign="ABC-012"))
    assert [line.split(" lasts")[0] for line in one.lines()] == ["Carrier ABC-011's bank", "Carrier ABC-012's bank"]


@pytest.mark.parametrize("weeks", range(1, 8))
def test_a_bank_that_holds_so_many_whole_weeks_pays_each_of_them(weeks):
    """78.3 divided by 26.1 is a little less than 3 in the computer's arithmetic."""
    services = {"Refuel", "Repair", "Rearm", "Exploration", "Bartender", "Shipyard", "Outfitting", "VistaGenomics"}
    one = bank.bank_of(stats(26_100_000 * weeks, services))
    assert one.weekly == pytest.approx(26.1)
    first = seconds_of("2026-02-26T07:00:00Z")
    assert (one.until() - first) / bank.WEEK == weeks
    assert (bank.bank_of(stats(26_100_000 * weeks - 1_000, services)).until() - first) / bank.WEEK == weeks - 1


def test_weeks_later_it_is_still_known_and_a_day_that_has_passed_is_said_to_have():
    """The bank runs out in weeks in which nobody has Carrier Management open."""
    config = FakeConfig()
    at(config=config).line(stats(40_000_000))
    said = "Your carrier's bank %s. It held 40 M on 20 February, and the carrier costs 15 M a week, and 0.1 M for each jump"
    # EDMC was closed and started again, each time.
    assert at("2026-03-10T18:00:00Z", config).lines() == [said % "lasts until about 12 March"]
    assert at("2026-03-13T18:00:00Z", config).lines() == [said % "ran out about 12 March, unless you paid in since"]
    assert at("2026-05-08T18:00:00Z", config).lines() == []
    # Kept on this PC, in EDMC's settings, by this plugin alone.
    assert "ABC-011" in config.get_str(bank.SETTING)
    for odd in ("", "x", "[]", "5", '{"1": 5}', '{"1": ["ABC-011", "x", 1, 1]}', '{"1": ["ABC-011", 1, 1, 0]}'):
        config.set(bank.SETTING, odd)
        assert at(config=config).lines() == [], odd


def test_what_was_paid_in_counts_and_an_older_line_does_not():
    one = at()
    # Before the game has said what the services cost there is nothing to reckon with.
    one.line(paid(40_000_000))
    assert one.lines() == []
    one.line(stats(1_000_000))
    one.line(paid(40_000_000))
    assert one.lines() == ["Your carrier's bank lasts until about 12 March. It held 40 M on 21 February, and the carrier costs 15 M a week, and 0.1 M for each jump"]
    # A journal is read from its start when EDMC is started.
    one.line(stats(1_000_000))
    assert "40 M on 21 February" in one.lines()[0]
    one.line(paid(4_000_000_000, "2026-02-22T18:00:00Z"))
    assert one.lines() == []
    one.line(paid(40_000_000, "2026-02-23T18:00:00Z"))
    one.line({"timestamp": AT, "event": "CarrierDecommission", "CarrierID": 3700000007})
    assert one.lines()
    one.line({"timestamp": "2026-02-24T18:00:00Z", "event": "CarrierDecommission", "CarrierID": 3700000007})
    assert one.lines() == []


@pytest.mark.parametrize("line", [
    paid("much"), paid(True), paid(1, CarrierID=8), {"event": "CarrierBankTransfer"}, stats(14_600_000 * 8 + 1), stats(1, CarrierType="SquadronCarrier"), stats(1, {"Something new"}), stats("much"), stats(1, Finance=None),
    stats(1, Crew="none"), stats(1, timestamp=None), {"event": "CarrierStats"}], ids=str)
def test_nothing_is_said_where_there_is_time_or_it_is_not_known(line, caplog):
    one = at()
    one.line(line)
    assert one.lines() == [] and not caplog.records


def test_it_is_not_sent_and_a_line_it_cannot_read_stops_nothing(monkeypatch):
    """The whole way: the reader hands on every line, and what goes out has no money in it."""
    site = Site()
    out, _ = sender(site)
    out.banks = at()
    reader = plugin.Reader(out, live=True)
    for line in (loaded(MY_FID), stats(40_000_000)):
        reader.line(json.dumps(line))
    assert len(out.banks.lines()) == 1
    monkeypatch.setattr(bank, "bank_of", lambda _: 1 / 0)
    assert reader.line(json.dumps(stats(1))) is True
    out.send_waiting()
    sent = json.dumps(site.posted)
    assert '"CarrierStats"' in sent
    for word in ("Finance", "Balance", "40000000", "Crew"):
        assert word not in sent, word


def test_edmcs_window_has_it_and_the_guide_says_that_it_stays_here(edmc, monkeypatch):  # noqa: F811
    one = at()
    monkeypatch.setattr(plugin.wiring, "_banks", one)
    plugin._look_at_the_carriers()
    assert not edmc.ui["bank"].shown
    one.line(stats(40_000_000))
    plugin._look_at_the_carriers()
    assert edmc.ui["bank"].shown and edmc.ui["bank"]["text"].startswith("Your carrier's bank lasts until about 12 March")
    guide = " ".join((plugin.Path(plugin.__file__).parent / "README.md").read_text(encoding="utf-8").split())
    assert edmc.ui["bank"]["text"] in guide and "**It is not sent**, not even to ED-Finder" in guide
