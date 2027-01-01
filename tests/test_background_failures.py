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
from datetime import datetime, timezone
import importlib.util
import logging
import os
from pathlib import Path
import re
import uuid

import pytest

os.environ.setdefault("CORS_ORIGINS", "https://background-failures-test.invalid")

from edfinder_api import failures  # noqa: E402
from edfinder_api.haul import carrier_runner  # noqa: E402
from edfinder_api.phones import phones as phone_rows, sender  # noqa: E402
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


def break_inside():
    """An error raised two of ED-Finder's own lines deep: metric_lines, and _plain inside it."""
    held = dict(metrics["background"])
    metrics["background"] = {"odd": {"passes": 0, "tries": 0, "total": 0,
                                     "last": type("Odd", (), {"__str__": lambda self: 1 / 0})()}}
    try:
        failures.metric_lines()
    finally:
        metrics["background"] = held


def caught(raiser) -> BaseException:
    try:
        raiser()
    except Exception as error:  # noqa: BLE001
        return error
    raise AssertionError("nothing was raised")


# -- where ---------------------------------------------------------------------------


def test_where_is_the_class_and_our_own_file_and_line_and_never_the_errors_words():
    # Raised inside ED-Finder's code, two of our own lines deep (metric_lines calls
    # _plain): the innermost is named, the one where it went wrong.
    error = caught(break_inside)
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
    assert failures.in_a_row(work) == 3 and counts["total"] == 3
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
    assert failures.in_a_row(work) == 0 and counts["total"] == 2


def test_a_loop_that_has_only_gone_well_says_nought(loop):
    module, work, _ = loop

    async def well(number):
        return None

    counts = go_round(module, work, 1, well)
    assert failures.in_a_row(work) == 0 and (counts["total"], counts["last"]) == (0, "")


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
        failures.pass_failed(work, caught(break_inside))


def test_the_metrics_name_each_loop_with_its_row_its_total_and_where():
    fail_a_pass(failures.PHONE_MESSAGES, 3)
    failures.pass_went_well(failures.CARRIER_READER)
    said = what_the_api_says().decode()
    assert 'ed_finder_background_failing_in_a_row{work="phone messages"} 3\n' in said
    assert 'ed_finder_background_failing_in_a_row{work="carrier reader"} 0\n' in said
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
        "The API's own work is failing (the phone messages): its last 3 tries all went wrong, the latest with "
        "%s. No phone is told anything while this lasts. To see more: "
        "sudo docker logs --since 2h edfinder-api 2>&1 | grep -i 'Phone messages' | tail -20" % where)

    fail_a_pass(failures.CARRIER_READER, 40)
    wrong = the_check()
    assert sorted(wrong) == ["api carrier reader", "api phone messages"]
    assert "(the carrier reader): its last 40 tries all went wrong, the latest with " in wrong["api carrier reader"]
    assert "No fleet carrier is read from Frontier while this lasts." in wrong["api carrier reader"]
    assert "grep -i 'Carrier reader'" in wrong["api carrier reader"]


def test_a_loop_that_was_failing_is_well_again_only_when_a_pass_has_gone_through():
    fail_a_pass(failures.PHONE_MESSAGES, 3)
    known = set(the_check())
    failures.pass_went_well(failures.PHONE_MESSAGES)
    fail_a_pass(failures.PHONE_MESSAGES)
    # One failed pass would not start an email, and does not end one either.
    assert the_check() == {}
    assert "(the phone messages): its last try went wrong, the latest with " in the_check(known)["api phone messages"]
    failures.pass_went_well(failures.PHONE_MESSAGES)
    assert the_check(known) == {}


def test_what_went_wrong_inside_a_pass_that_went_on_is_counted_and_fails_nothing():
    for _ in range(50):
        assert failures.went_wrong(failures.PHONE_MESSAGES, ValueError("no")) == "ValueError"
    counts = metrics["background"][failures.PHONE_MESSAGES]
    assert failures.in_a_row(failures.PHONE_MESSAGES) == 0 and (counts["total"], counts["last"]) == (50, "ValueError")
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
    odd = (b'ed_finder_background_failing_in_a_row{work="phone messages"} 3 trailing\n'
           b'x ed_finder_background_failing_in_a_row{work="phone messages"} 3\n'
           b'ed_finder_background_failing_in_a_row{work="$(reboot)"} 9\n')
    assert the_check(said=odd) == {}
    quoted = (b'ed_finder_background_failing_in_a_row{work="phone messages"} 3\n'
              b'ed_finder_background_last_failure_info{work="phone messages",where="x\'; reboot; \'"} 1\n')
    assert "reboot" not in the_check(said=quoted)["api phone messages"]


def test_the_half_hourly_run_looks_at_the_loops_with_the_site_and_the_machine(monkeypatch):
    monkeypatch.setattr(check, "site_and_api", lambda: {})
    monkeypatch.setattr(check, "drives", lambda known: {})
    monkeypatch.setattr(check, "heat", lambda known: {})
    monkeypatch.setattr(check, "api_loops", lambda known: {"api phone messages": "said"})
    assert check.site_and_machine(set()) == {"api phone messages": "said"}


# -- a loop that is idle between its tries, and trouble that is everybody's ---------------


def test_what_the_api_says_cannot_be_broken_out_of_by_a_label():
    """A label is a class, a code, a file and a line; whatever else got into one is made plain."""
    failures.pass_went_well('phone messages"} 9\nbad{x="')
    failures._counts(failures.CARRIER_READER)["last"] = 'x"} 9\nbad{where="'
    said = what_the_api_says().decode()
    assert said.count('"') % 2 == 0 and "\nbad" not in said
    assert 'where="x__ 9_bad_where=_"} 1\n' in said and 'work="phone messages__ 9_bad_x=_"} 0\n' in said


class Carriers:
    """Stands in for the carrier reader, as carrier_runner.read_one goes about a pass:
    nobody due most minutes; when somebody is, a read that breaks or reaches an ending."""

    def __init__(self, passes: list) -> None:
        self.passes, self.made = list(passes), 0

    async def read_one(self):
        self.made += 1
        if not self.passes:
            await asyncio.Event().wait()  # the passes the test asked for are over; this one never ends
        what = self.passes.pop(0)
        if what == "database away":
            raise ConnectionError("before anybody was due")
        if what is None or what in (carrier_runner.PAUSED, carrier_runner.SKIPPED):
            return what
        failures.trying(failures.CARRIER_READER)  # as read_one does before it reads
        if what == "breaks":
            raise KeyError("Frontier's answer is not what it was")
        return what


def the_reader_goes(monkeypatch, passes: list) -> int:
    monkeypatch.setattr(carrier_runner, "FIRST_PASS_SECONDS", 0)
    monkeypatch.setattr(carrier_runner, "LOOP_SECONDS", 0)
    reader = Carriers(passes)

    async def run():
        task = asyncio.create_task(carrier_runner.run_forever(None, reader))
        while reader.made <= len(passes):
            await asyncio.sleep(0)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
    asyncio.run(run())
    return failures.in_a_row(failures.CARRIER_READER)


IDLE = [None] * 14  # a broken read puts its commander a quarter of an hour on


def test_a_carrier_reader_whose_every_read_breaks_is_told_though_idle_passes_lie_between(monkeypatch):
    assert the_reader_goes(monkeypatch, ["breaks", *IDLE, "breaks", *IDLE]) == 2
    assert the_check() == {}
    assert the_reader_goes(monkeypatch, ["breaks", *IDLE, carrier_runner.PAUSED, carrier_runner.SKIPPED]) == 3
    wrong = the_check()
    assert list(wrong) == ["api carrier reader"]
    assert "its last 3 tries all went wrong, the latest with KeyError at " in wrong["api carrier reader"]
    # One read that reaches an ending of its own, whichever, and it is over.
    assert the_reader_goes(monkeypatch, [None, carrier_runner.DOWN, None]) == 0
    assert the_check(wrong) == {}


@pytest.mark.parametrize("ending", [carrier_runner.KEPT, carrier_runner.NO_CARRIER, carrier_runner.REFUSED,
                                    carrier_runner.LIST_REFUSED, carrier_runner.DOWN])
def test_a_read_that_reaches_any_ending_of_its_own_ends_the_row(monkeypatch, ending):
    assert the_reader_goes(monkeypatch, ["breaks", None, "breaks", None, ending, None, "breaks"]) == 1


def test_a_database_that_was_away_and_is_back_is_not_left_failing_until_somebody_is_next_read(monkeypatch):
    assert the_reader_goes(monkeypatch, ["database away"] * 3) == 3
    known = the_check()
    assert list(known) == ["api carrier reader"]
    # Back, and nobody due since: the passes go through, and no read is needed to say so.
    assert the_reader_goes(monkeypatch, [None]) == 0
    assert the_check(known) == {}
    # And passes that failed before a read are no broken reads.
    assert the_reader_goes(monkeypatch, ["breaks", "database away", "database away", None]) == 1
    assert the_check() == {}


def test_the_real_reader_marks_its_try_just_before_the_read():
    source = (SOURCE / "haul" / "carrier_runner.py").read_text(encoding="utf-8")
    marked, read = source.index("failures.trying(failures.CARRIER_READER)"), source.index("return await self._read(row)")
    assert 0 < read - marked < 80 and source.index("row = await _claim(conn)") < marked


# -- the phone messages: one member's trouble, and everybody's ----------------------------

A_MOMENT = datetime(2026, 12, 30, 20, 0, tzinfo=timezone.utc)


class NoDatabase:
    """Stands in for the pool: what is asked of it is answered by the stand-ins below."""

    def acquire(self):
        return self

    async def __aenter__(self):
        return self

    async def __aexit__(self, *why):
        return False


@pytest.fixture
def members(monkeypatch):
    """Three members with a phone each, none with anything due. ``broken`` names the
    members whose rows cannot be read; the test fills it."""
    theirs = [phone_rows.Phone(phone_id=uuid.uuid4(), owner_account_id=uuid.uuid4(), name="a phone", carrier=True, claim=True,
                               says_little=False, push_address="https://push.invalid/made-up", phone_key=b"k",
                               phone_secret=b"s", added_at=A_MOMENT, signed_in_at=A_MOMENT, told_until=A_MOMENT,
                               reached_at=None) for _ in range(3)]
    theirs.sort(key=lambda one: one.owner_account_id)
    broken: set[uuid.UUID] = set()

    async def answer(value):
        return value

    async def of_member(conn, account_id, *more):
        if account_id in broken:
            raise LookupError("Test Commander One's rows")
        return []
    monkeypatch.setattr(sender.push, "site_key", lambda: object())
    monkeypatch.setattr(sender.phones, "ready", lambda conn: answer(True))
    monkeypatch.setattr(sender.phones, "forget_long_over", lambda conn: answer(None))
    monkeypatch.setattr(sender.phones, "everybodys", lambda conn: answer(list(theirs)))
    monkeypatch.setattr(sender, "current_generation_schema", lambda pool: answer("a_galaxy"))
    monkeypatch.setattr(sender, "verified_commanders", lambda conn, account_id: answer([]))
    monkeypatch.setattr(sender.due, "of_member", of_member)
    return [one.owner_account_id for one in theirs], broken


def phone_passes(times: int) -> int:
    """So many passes of the real loop over the real Sender; how often in a row it has failed after them."""
    one, made = sender.Sender(NoDatabase()), []
    whole = one.one_pass

    async def a_pass():
        made.append(1)
        if len(made) > times:
            await asyncio.Event().wait()
        await whole(A_MOMENT)
    one.one_pass = a_pass

    async def run():
        task = asyncio.create_task(sender.run_forever(None, one))
        while len(made) <= times:
            await asyncio.sleep(0)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
    asyncio.run(run())
    return failures.in_a_row(failures.PHONE_MESSAGES)


@pytest.fixture
def quick(monkeypatch):
    monkeypatch.setattr(sender, "FIRST_PASS_SECONDS", 0)
    monkeypatch.setattr(sender, "LOOP_SECONDS", 0)


def test_when_no_members_rows_can_be_read_the_pass_has_failed_and_three_of_them_are_told(members, quick, caplog):
    accounts, broken = members
    broken.update(accounts)
    caplog.set_level(logging.WARNING, logger="ed_finder")
    assert phone_passes(2) == 2 and the_check() == {}
    assert phone_passes(1) == 3
    wrong = the_check()
    assert list(wrong) == ["api phone messages"]
    # Where it went wrong is the line that read the rows, not the line that gave up on the pass.
    where = metrics["background"][failures.PHONE_MESSAGES]["last"]
    line = int(where.rsplit(":", 1)[1])
    assert where.startswith("LookupError at phones/sender.py:")
    assert "due.of_member(" in (SOURCE / "phones" / "sender.py").read_text().splitlines()[line - 1]
    assert "its last 3 tries all went wrong, the latest with %s. No phone is told anything" % where in wrong["api phone messages"]
    assert "Phone messages: a pass failed (%s)" % where in caplog.text and "Commander" not in caplog.text
    # One pass in which the rows can be read again, and it is over.
    broken.clear()
    assert phone_passes(1) == 0 and the_check(wrong) == {}


def test_one_members_trouble_among_others_who_went_through_is_counted_and_fails_no_pass(members, quick):
    accounts, broken = members
    broken.update(accounts[:2])
    assert phone_passes(5) == 0
    assert metrics["background"][failures.PHONE_MESSAGES]["total"] == 10
    assert the_check() == {}
