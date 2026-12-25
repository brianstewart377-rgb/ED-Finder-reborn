"""A part of the nightly work that fails must be heard of.

Each part is told apart from the others, so that one going wrong does not stop
the rest. But the run then has to end with a failure (that is what sends the
email, deploy/report_in.py), and name the part last, because the email holds
only the last lines. And the guards against a count that is suddenly far
smaller (spansh_delta.far_fewer) have to be able to get out by themselves.

No database is needed here.
"""
from __future__ import annotations

from datetime import date
import importlib.util
from pathlib import Path

import pytest

from spansh_delta import apply as galaxy
from spansh_delta import (
    claim_sellers,
    commodities,
    economy_facts,
    economy_top,
    far_fewer,
    find_rows,
    haul_markets,
    reach,
)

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
        sellers=claim_sellers.SellersReport(failed=claim_sellers.why_refused(
            98_765, 150_123, ". If the next 2 nights count about the same, it is taken as true")),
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
    monkeypatch.setattr(haul_markets, "_keep_population_history", lambda _connection: [])
    monkeypatch.setattr(haul_markets, "keep", lambda *_args, **_options: haul_markets.MarketsReport(
        whole_file=True, commodities=commodities.CommoditiesReport(failed=WHY)))
    assert haul_markets.main(["apply", str(stations)]) == 1
    said = capsys.readouterr().out.rstrip().splitlines()
    assert said[-1] == f"  Haul's list of goods is not up to date: {WHY}."
    assert ("  The factions' history is not up to date: x." in said) == history


# -- a count that is far smaller than before -----------------------------------------------------

NOTE = far_fewer.Note("test-refused.json")


@pytest.fixture
def night(monkeypatch, tmp_path):
    """What is made of a count on a day, where there were 150,000 before."""
    monkeypatch.setenv(far_fewer.FOLDER, str(tmp_path))

    def judge(day: int, found: int, note: far_fewer.Note = NOTE) -> far_fewer.Verdict:
        monkeypatch.setattr(far_fewer, "today", lambda: date(2026, 12, day))
        return note.judge(found, 150_000)
    return judge


def test_three_nights_that_agree_are_enough_and_two_runs_of_a_day_are_one_night(night, tmp_path):
    # The update runs twice a day; within 5% of the first is the same.
    first, again, second, third = (night(day, found) for day, found in (
        (24, 100_000), (24, 104_900), (25, 95_100), (26, 99_000)))
    assert not first.taken and first == again
    assert first.then == ". If the next 2 nights count about the same, it is taken as true"
    assert not second.taken and second.then.endswith("if the next one does too, it is taken as true")
    assert third == far_fewer.Verdict(taken=True, far_fewer=True)
    # The night broke off before all was written: it is still true on the next. Then it is forgotten.
    assert night(27, 99_000).taken
    NOTE.forget()
    assert list(tmp_path.iterdir()) == [] and night(28, 99_000).then == first.then


@pytest.mark.parametrize("between", [150_000, 0, 120_000], ids=["as many as before", "none", "a third number"])
def test_only_nights_in_a_row_count(night, between):
    night(24, 100_000)
    night(25, 100_000)
    assert night(26, between).taken == (between == 150_000)
    assert not night(27, 100_000).taken and not night(28, 100_000).taken and night(29, 100_000).taken


def test_a_count_that_goes_on_falling_is_not_taken_until_it_stays(night):
    # Each is near the one before it, but the third not near the first.
    assert [night(day, found).taken for day, found in (
        (24, 100_000), (25, 96_000), (26, 92_000), (27, 91_000), (28, 90_000))] == [False, False, False, False, True]


def test_none_at_all_is_never_taken_as_true_and_a_little_less_always_is(night):
    assert {night(day, 0) for day in range(1, 10)} == {far_fewer.Verdict(taken=False, far_fewer=True)}
    assert night(10, 135_000) == far_fewer.Verdict()


def test_each_count_has_a_note_of_its_own(night):
    others = (claim_sellers.NOTE, reach.ANCHORS_NOTE, reach.SYSTEMS_NOTE)
    assert len({note.name for note in others}) == 3
    for day in (24, 25):
        night(day, 100_000)
    assert not any(night(26, 100_000, note).taken for note in others) and night(26, 100_000).taken


@pytest.mark.parametrize("text", ["", "[]", '{"found": null, "days": []}', '{"found": 5}', "not json"])
def test_a_note_that_cannot_be_read_is_the_first_night_again(night, text):
    NOTE.path().write_text(text)
    assert "next 2 nights" in night(24, 100_000).then and "the next one" in night(25, 100_000).then


def test_with_nowhere_to_note_it_down_it_is_refused_and_says_so(night, monkeypatch, tmp_path):
    for folder in ("", str(tmp_path / "no such folder")):
        monkeypatch.setenv(far_fewer.FOLDER, folder)
        assert all("could not be noted down" in night(day, 100_000).then for day in range(24, 30))
    NOTE.forget()


def test_what_the_sellers_say_of_it(night):
    refused = claim_sellers.why_refused(90_000, 150_000, night(24, 90_000).then)
    assert "only 90,000 systems sell claims" in refused and "against 150,000 before" in refused
    assert refused.endswith("If the next 2 nights count about the same, it is taken as true")
    said = claim_sellers.SellersReport(sellers=90_000, down_from=150_000).lines()
    assert "That is far fewer than the 150,000 before." in "\n".join(said)
