"""The API's own background work says when it fails, and where (failures.py).

Two loops run inside the API for as long as it lives: the carrier reader and the
phone messages. Each catches whatever a pass raises and goes round again. Before
this, all that was left of a failed pass was one line in a log nobody reads, and
the line kept only the error's class. So either could fail at every pass for
weeks while the site looked well and every check was green.

Now the log line says which line of the code it was (never the error's own words,
which can hold a member's data), the API counts the passes that failed in a row
(/api/metrics), and the Pi's half-hourly check (deploy/eddn_check.py) reads that
count and fails its run, which sends the owner an email that names the loop.

No database is needed here.
"""
from __future__ import annotations

import asyncio
import importlib.util
import logging
import os
from pathlib import Path
import re

import pytest

os.environ.setdefault("CORS_ORIGINS", "https://background-failures-test.invalid")

from edfinder_api import failures  # noqa: E402
from edfinder_api.haul import carrier_runner  # noqa: E402
from edfinder_api.phones import sender  # noqa: E402
from edfinder_api.routers import meta as meta_route  # noqa: E402
from edfinder_api.state import metrics  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "apps" / "api" / "src" / "edfinder_api"
_spec = importlib.util.spec_from_file_location("eddn_check_for_loops", ROOT / "deploy" / "eddn_check.py")
check = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(check)


@pytest.fixture(autouse=True)
def counts_from_nought(monkeypatch):
    monkeypatch.setitem(metrics, "background", {})


class DatabaseSaysNo(Exception):
    sqlstate = "57014"


def caught(raiser) -> BaseException:
    try:
        raiser()
    except Exception as error:  # noqa: BLE001
        return error
    raise AssertionError("nothing was raised")


# -- where ---------------------------------------------------------------------------


def test_where_is_the_class_and_our_own_file_and_line_and_never_the_errors_words():
    # Raised inside ED-Finder's code: its own innermost line is named.
    error = caught(lambda: failures._plain(type("Odd", (), {"__str__": lambda self: 1 / 0})()))
    said = failures.where(error)
    assert re.fullmatch(r"ZeroDivisionError at failures\.py:\d+", said), said
    line = int(said.rsplit(":", 1)[1])
    assert "str(text)" in (SOURCE / "failures.py").read_text().splitlines()[line - 1]

    # Raised outside it, with words that could be a member's: only the class.
    error = caught(lambda: {}["Test Commander One's secret"])
    assert failures.where(error) == "KeyError"
    # The database's own code is kept, as the listener keeps it.
    assert failures.where(DatabaseSaysNo("relation v3_private.secret")) == "DatabaseSaysNo sqlstate=57014"


def test_no_log_line_of_the_api_keeps_only_the_class_of_an_error():
    """The places that had `type(error).__name__` alone in a log line now go
    through failures.where. The ones left print the error's words beside it,
    or are not about a caught error at all."""
    allowed = {"failures.py", "journal/identity.py", "routers/meta.py", "routers/find_economy.py", "find_economy.py"}
    found = {path.relative_to(SOURCE).as_posix() for path in SOURCE.rglob("*.py")
             if re.search(r"type\(\w+\)\.__name__", path.read_text(encoding="utf-8"))}
    assert found <= allowed, sorted(found - allowed)


# -- the two loops count -------------------------------------------------------------


def go_round(module, work, passes_wanted, one_pass):
    """Run a loop until it has made so many passes, then end it as a shutdown does."""
    made = []

    async def a_pass():
        made.append(1)
        await one_pass(len(made))

    class Stand:
        one_pass = read_one = staticmethod(a_pass)

    async def run():
        task = asyncio.create_task(module.run_forever(None, Stand()))
        while len(made) < passes_wanted:
            await asyncio.sleep(0.005)
        await asyncio.sleep(0.02)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
    asyncio.run(run())
    return metrics["background"][work]


@pytest.fixture(params=[(sender, failures.PHONE_MESSAGES, "Phone messages"),
                        (carrier_runner, failures.CARRIER_READER, "Carrier reader")],
                ids=["phone messages", "carrier reader"])
def loop(request, monkeypatch):
    module, work, in_the_log = request.param
    monkeypatch.setattr(module, "FIRST_PASS_SECONDS", 0)
    monkeypatch.setattr(module, "LOOP_SECONDS", 3600)  # no pass after the ones the test asks for
    return module, work, in_the_log


def test_passes_that_fail_one_after_another_are_counted_and_the_log_says_where(loop, monkeypatch, caplog):
    module, work, in_the_log = loop
    monkeypatch.setattr(module, "LOOP_SECONDS", 0.001)
    caplog.set_level(logging.WARNING, logger="ed_finder")
    stop = asyncio.Event

    async def always_fails(number):
        if number > 3:
            await stop().wait()  # the fourth pass never ends: three have failed in a row
        raise KeyError("Test Commander One's secret")

    counts = go_round(module, work, 4, always_fails)
    assert counts["in_a_row"] == 3 and counts["total"] == 3
    assert re.fullmatch(r"KeyError at (phones/sender|haul/carrier_runner)\.py:\d+", counts["last"]), counts["last"]
    assert "%s: a pass failed (%s)" % (in_the_log, counts["last"]) in caplog.text
    assert "secret" not in caplog.text and "Commander" not in caplog.text


def test_a_pass_that_goes_through_ends_the_row_and_keeps_the_total(loop, monkeypatch):
    module, work, _ = loop
    monkeypatch.setattr(module, "LOOP_SECONDS", 0.001)
    stop = asyncio.Event

    async def twice_then_well(number):
        if number <= 2:
            raise ValueError("no")
        if number > 3:
            await stop().wait()

    counts = go_round(module, work, 4, twice_then_well)
    assert counts["in_a_row"] == 0 and counts["total"] == 2


def test_a_loop_that_has_only_gone_well_says_nought(loop):
    module, work, _ = loop

    async def well(number):
        return None

    assert go_round(module, work, 1, well) == {"in_a_row": 0, "total": 0, "last": ""}


# -- what the API says, and what the Pi's check makes of it ---------------------------


def what_the_api_says() -> bytes:
    return asyncio.run(meta_route.metrics_endpoint()).encode()


def the_check(known=(), said=None, code=200) -> dict:
    asked = []

    def get(address):
        asked.append(address)
        return code, what_the_api_says() if said is None else said
    wrong = check.api_loops(set(known), get)
    assert asked == [check.SITE_HERE + "/api/metrics"]
    return wrong


def fail_a_pass(work, times=1):
    for _ in range(times):
        failures.pass_failed(work, caught(lambda: failures._plain(type("Odd", (), {"__str__": lambda self: 1 / 0})())))


def test_the_metrics_name_each_loop_with_its_row_its_total_and_where():
    fail_a_pass(failures.PHONE_MESSAGES, 3)
    failures.pass_went_well(failures.CARRIER_READER)
    said = what_the_api_says().decode()
    assert 'ed_finder_background_failing_passes{work="phone messages"} 3\n' in said
    assert 'ed_finder_background_failing_passes{work="carrier reader"} 0\n' in said
    assert 'ed_finder_background_failures_total{work="phone messages"} 3\n' in said
    assert re.search(r'ed_finder_background_last_failure_info\{work="phone messages",'
                     r'where="ZeroDivisionError at failures\.py:\d+"\} 1\n', said)
    assert "last_failure_info{work=\"carrier reader\"" not in said
    # What was counted before is still said.
    assert "ed_finder_errors_total " in said and "ed_finder_uptime_seconds " in said


def test_three_failed_passes_in_a_row_fail_the_check_with_a_sentence_that_names_the_loop():
    fail_a_pass(failures.PHONE_MESSAGES, 2)
    failures.pass_went_well(failures.CARRIER_READER)
    assert the_check() == {}
    fail_a_pass(failures.PHONE_MESSAGES)
    wrong = the_check()
    assert list(wrong) == ["api phone messages"]
    where = metrics["background"][failures.PHONE_MESSAGES]["last"]
    assert wrong["api phone messages"] == (
        "The API's own work is failing (the phone messages): 3 passes in a row went wrong, the last one with "
        "%s. No phone is told anything while this lasts. To see more: "
        "sudo docker logs --since 1h edfinder-api 2>&1 | grep -i 'Phone messages' | tail -20" % where)

    fail_a_pass(failures.CARRIER_READER, 40)
    wrong = the_check()
    assert sorted(wrong) == ["api carrier reader", "api phone messages"]
    assert "(the carrier reader): 40 passes in a row went wrong" in wrong["api carrier reader"]
    assert "No fleet carrier is read from Frontier while this lasts." in wrong["api carrier reader"]
    assert "grep -i 'Carrier reader'" in wrong["api carrier reader"]


def test_a_loop_that_was_failing_is_well_again_only_when_a_pass_has_gone_through():
    fail_a_pass(failures.PHONE_MESSAGES, 3)
    known = set(the_check())
    failures.pass_went_well(failures.PHONE_MESSAGES)
    fail_a_pass(failures.PHONE_MESSAGES)
    # One failed pass would not start an email, and does not end one either.
    assert the_check() == {}
    assert "1 pass in a row went wrong" in the_check(known)["api phone messages"]
    failures.pass_went_well(failures.PHONE_MESSAGES)
    assert the_check(known) == {}


def test_what_went_wrong_inside_a_pass_that_went_on_is_counted_and_fails_nothing():
    for _ in range(50):
        assert failures.went_wrong(failures.PHONE_MESSAGES, ValueError("no")) == "ValueError"
    assert metrics["background"][failures.PHONE_MESSAGES] == {"in_a_row": 0, "total": 50, "last": "ValueError"}
    assert the_check() == {}


def test_an_api_from_before_it_counted_or_one_that_does_not_answer_is_not_called_failing():
    before = b"# TYPE ed_finder_errors_total counter\ned_finder_errors_total 0\n"
    assert the_check(said=before) == {}
    assert the_check(said=b"", code=0) == {} and the_check(said=b"", code=502) == {}
    # A loop that was failing is not called well because the API has gone quiet.
    wrong = the_check({"api phone messages", "heat"}, said=b"", code=502)
    assert wrong == {"api phone messages": "The API's own work was failing at the last look (the phone messages), "
                                           "and the API does not say how it is now."}


def test_a_line_that_is_not_the_apis_own_is_not_read_as_one():
    odd = (b'ed_finder_background_failing_passes{work="phone messages"} 3 trailing\n'
           b'x ed_finder_background_failing_passes{work="phone messages"} 3\n'
           b'ed_finder_background_failing_passes{work="$(reboot)"} 9\n')
    assert the_check(said=odd) == {}
    quoted = (b'ed_finder_background_failing_passes{work="phone messages"} 3\n'
              b'ed_finder_background_last_failure_info{work="phone messages",where="x\'; reboot; \'"} 1\n')
    assert "reboot" not in the_check(said=quoted)["api phone messages"]


def test_the_half_hourly_run_looks_at_the_loops_with_the_site_and_the_machine(monkeypatch):
    monkeypatch.setattr(check, "site_and_api", lambda: {})
    monkeypatch.setattr(check, "drives", lambda known: {})
    monkeypatch.setattr(check, "heat", lambda known: {})
    monkeypatch.setattr(check, "api_loops", lambda known: {"api phone messages": "said"})
    assert check.site_and_machine(set()) == {"api phone messages": "said"}
