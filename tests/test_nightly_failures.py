"""A part of the nightly work that fails must be heard of.

Each part is told apart from the others, so that one going wrong does not stop
the rest. But the run then has to end with a failure (that is what sends the
email, deploy/report_in.py), and name the part last, because the email holds
only the last lines. And the guard on the systems that sell claims has to be
able to get out by itself.

No database is needed here.
"""
from __future__ import annotations

from datetime import date
import importlib.util
from pathlib import Path

import pytest

from spansh_delta import apply as galaxy
from spansh_delta import claim_sellers, commodities, economy_facts, economy_top, find_rows, haul_markets

ROOT = Path(__file__).resolve().parents[1]
WHY = "canceling statement due to statement timeout"


class APretendConnection:
    def __enter__(self):
        return self

    def __exit__(self, *_):
        return None


def report(**parts) -> find_rows.ApplyReport:
    """A night that went well, but for the parts given."""
    well = {"facts": economy_facts.FactsReport(changed=4_000), "sellers": claim_sellers.SellersReport(sellers=9),
            "lists": economy_top.ListsReport(lists=36, claimable=5), "systems_read": 4_000,
            "commodities": commodities.CommoditiesReport(in_file=444)}
    return find_rows.ApplyReport(**{**well, **parts})


def ends(monkeypatch, capsys, night: find_rows.ApplyReport) -> tuple[int, list[str]]:
    monkeypatch.setattr(find_rows.galaxy, "connect", APretendConnection)
    monkeypatch.setattr(find_rows, "apply_waiting", lambda *_args, **_options: night)
    code = find_rows.main(["apply"])
    return code, capsys.readouterr().out.rstrip().splitlines()


def test_a_night_with_nothing_wrong_ends_well(monkeypatch, capsys):
    code, said = ends(monkeypatch, capsys, report())
    assert code == 0 and said[-1] == "DONE"


# A part that is not there yet (its migration has not been applied) is no failure.
def test_a_part_this_database_does_not_keep_is_no_failure(monkeypatch, capsys):
    night = report(facts=economy_facts.FactsReport(skipped=economy_facts.NOT_KEPT), sellers=None, lists=None,
                   commodities=commodities.CommoditiesReport(skipped=commodities.NOT_KEPT))
    assert ends(monkeypatch, capsys, night)[0] == 0
    night = report(sellers=claim_sellers.SellersReport(skipped=claim_sellers.NOT_KEPT),
                   lists=economy_top.ListsReport(skipped=economy_top.NOT_YET))
    assert ends(monkeypatch, capsys, night)[0] == 0


@pytest.mark.parametrize("parts,words", [
    ({"commodities": commodities.CommoditiesReport(failed=WHY)}, "Haul's list of goods is not up to date"),
    ({"facts": economy_facts.FactsReport(tidy_failed=WHY)}, "Find's facts are not in order on disk"),
    ({"sellers": claim_sellers.SellersReport(failed=WHY)}, "The systems that sell claims are not up to date"),
    ({"lists": economy_top.ListsReport(failed=WHY)}, "Find's lists across the band are not up to date"),
    ({"lists": economy_top.ListsReport(lists=36, claimable_failed=WHY)},
     "Find's lists of what can be claimed now were not made"),
], ids=["goods", "order", "sellers", "lists", "claimable"])
def test_a_part_that_failed_ends_the_run_with_a_failure_and_is_named_last(monkeypatch, capsys, parts, words):
    code, said = ends(monkeypatch, capsys, report(**parts))
    assert code == 1 and "DONE" not in said
    assert said[-2] == "Everything else is done and kept. This part went wrong:"
    assert said[-1] == f"  {words}{', so searches near a system are slow' if 'order' in words else ''}: {WHY}."


def test_everything_that_failed_is_in_what_the_email_holds(monkeypatch, capsys):
    spec = importlib.util.spec_from_file_location("report_in_for_the_night", ROOT / "deploy" / "report_in.py")
    report_in = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(report_in)
    odd = {number: "LookupError: the galaxy tables do not say where it is" for number in range(4_000)}
    night = report(
        commodities=commodities.CommoditiesReport(failed=WHY),
        facts=economy_facts.FactsReport(failed=odd, tidy_failed=WHY),
        sellers=claim_sellers.SellersReport(failed=claim_sellers.why_refused(98_765, 150_123, 1)),
        lists=economy_top.ListsReport(lists=36, claimable_failed=WHY), not_written=odd)
    night.not_written_reasons.update(odd.values())
    code, said = ends(monkeypatch, capsys, night)
    failures = night.failures()
    assert code == 1 and len(failures) == 6
    # The launcher's own line comes after (deploy/galaxy_update.py, finished).
    said.append("FAILED: the Find-row update ended with code 1; its own messages are above.")
    held = "\n".join(said[-report_in.TAIL_LINES:])[-report_in.TAIL_CHARACTERS:]
    assert all(line in held for line in failures) and "These 6 parts went wrong:" in held


def test_a_few_odd_systems_are_no_failure_and_a_great_many_are():
    def night(wrong: int, reason: str) -> list[str]:
        odd = dict.fromkeys(range(wrong), reason)
        found = report(not_written=odd, facts=economy_facts.FactsReport(changed=4_000 - wrong, failed=odd))
        found.not_written_reasons.update(odd.values())
        return found.failures()

    # 4,000 systems: up to 2% of them, as the update before this goes by.
    assert night(80, "it is odd") == [] and len(night(81, "it is odd")) == 2
    # Known to wait for the next update that lists them, however many.
    assert len(night(3_000, find_rows.UNKNOWN_CLASS)) == 1
    assert not galaxy.too_many(25, 25) and galaxy.too_many(26, 26)


@pytest.mark.parametrize("history", [False, True])
def test_the_markets_say_when_the_list_of_goods_failed(monkeypatch, capsys, tmp_path, history):
    stations = tmp_path / "galaxy_stations.json.gz"
    stations.write_bytes(b"")
    monkeypatch.setattr(haul_markets.galaxy, "connect", APretendConnection)
    monkeypatch.setattr(haul_markets, "_keep_faction_history", lambda _connection: (
        ["The factions' history is not up to date: x."] if history else []))
    monkeypatch.setattr(haul_markets, "keep", lambda *_args, **_options: haul_markets.MarketsReport(
        whole_file=True, commodities=commodities.CommoditiesReport(failed=WHY)))
    assert haul_markets.main(["apply", str(stations)]) == 1
    said = capsys.readouterr().out.rstrip().splitlines()
    assert said[-1] == f"  Haul's list of goods is not up to date: {WHY}."
    assert ("  The factions' history is not up to date: x." in said) == history


# -- the systems that sell claims: far fewer than before ---------------------------------------


def nights(monkeypatch, folder, *counts: tuple[int, int]) -> list[int]:
    monkeypatch.setenv(claim_sellers.NOTES_FOLDER, str(folder))
    return [claim_sellers.nights_counted(found, date(2026, 12, day)) for day, found in counts]


def test_three_nights_that_agree_are_enough_and_two_runs_of_a_day_are_one_night(monkeypatch, tmp_path):
    # The update runs twice a day; within 5% of the first is the same.
    assert nights(monkeypatch, tmp_path, (24, 100_000), (24, 100_000), (25, 104_900), (25, 95_100), (26, 99_000)) == [
        1, 1, 2, 2, 3]
    assert claim_sellers.NIGHTS == 3
    claim_sellers.forget_the_note()
    assert list(tmp_path.iterdir()) == []
    assert nights(monkeypatch, tmp_path, (27, 100_000)) == [1]


def test_a_night_that_counts_something_else_starts_afresh(monkeypatch, tmp_path):
    # Each is near the one before it, but not near the first: still falling.
    assert nights(monkeypatch, tmp_path, (24, 100_000), (25, 96_000), (26, 92_000), (27, 91_000), (28, 90_000)) == [
        1, 2, 1, 2, 3]


@pytest.mark.parametrize("note", ["", "[]", '{"found": null, "days": []}', '{"found": 5}', "not json"])
def test_a_note_that_cannot_be_read_is_the_first_night_again(monkeypatch, tmp_path, note):
    (tmp_path / claim_sellers.NOTE).write_text(note)
    assert nights(monkeypatch, tmp_path, (24, 100_000), (25, 100_000)) == [1, 2]


def test_with_nowhere_to_note_it_down_it_is_refused_and_says_so(monkeypatch, tmp_path):
    monkeypatch.delenv(claim_sellers.NOTES_FOLDER, raising=False)
    assert claim_sellers.nights_counted(5, date(2026, 12, 24)) == 0
    assert nights(monkeypatch, tmp_path / "no such folder", (24, 5)) == [0]
    claim_sellers.forget_the_note()
    assert "could not be noted down" in claim_sellers.why_refused(5, 100, 0)


def test_what_a_refused_night_says_comes_next():
    first, second = (claim_sellers.why_refused(90_000, 150_000, night) for night in (1, 2))
    assert "only 90,000 systems sell claims" in first and "against 150,000 before" in first
    assert first.endswith("If the next 2 nights count about the same, it is taken as true")
    assert second.endswith("if the next one does too, it is taken as true")
    assert "taken as true" not in claim_sellers.why_refused(0, 150_000, 0)
    report_ = claim_sellers.SellersReport(sellers=90_000, down_from=150_000)
    assert "That is far fewer than the 150,000 before." in "\n".join(report_.lines())
