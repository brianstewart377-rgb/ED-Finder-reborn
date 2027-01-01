"""How long "My samples" may look for missing time, and what it keeps of it
(edfinder_api/exobiology/missing_time.py, and ``my_samples._taken`` that asks for the deaths).

No database: the searches are stand-ins that take as long as a test says. With PostgreSQL it is
tested in tests/test_my_samples_database.py.
"""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
import inspect
from pathlib import Path
import types
import uuid

import asyncpg
import pytest

from edfinder_api.exobiology import missing_time, my_samples
from edfinder_api.journal import store
from edfinder_api.journal.holes import END_OF_TIME, Hole
from edfinder_api.routers import plugin_journal, v3_journal
from tests.helpers import my_journal as j
from tests.test_my_samples import AGAIN, BACK, BOTH, DAY, DEAD, LATER

STRATUM, CONCHA, FRUTEXA = "Stratum Tectonicas", "Concha Labiata", "Frutexa Acus"
MINE, THEIRS = uuid.UUID(int=1), uuid.UUID(int=2)


def at(day: int, hour: int = 0) -> datetime:
    return datetime(2026, 12, day, hour, tzinfo=timezone.utc)


HOLE = Hole(at(2), at(2, 5))
SINCE, DIED = at(1), at(3)


class Connection:
    """Enough of one for a search: a transaction that says how it ended."""

    def __init__(self) -> None:
        self.undone = 0

    @asynccontextmanager
    async def transaction(self):
        try:
            yield
        except BaseException:
            self.undone += 1
            raise


class Searches:
    """A search that takes ``takes`` seconds of a clock that stands still otherwise."""

    def __init__(self, monkeypatch) -> None:
        self.now, self.takes, self.asked, self.finds = 1000.0, 0.0, [], HOLE
        self.connection = Connection()
        monkeypatch.setattr(missing_time, "time", types.SimpleNamespace(monotonic=lambda: self.now))

    async def search(self, connection, account_id, commander_id, since, until):
        self.asked.append(until)
        if self.takes == "too long":
            await asyncio.sleep(60)
        if self.takes == "the database ends it":
            self.now += 5
            raise asyncpg.QueryCanceledError("canceling statement due to statement timeout")
        self.now += self.takes
        return self.finds

    async def ask(self, looks: missing_time.Looks, until: datetime = DIED, commander: uuid.UUID = j.FIRST,
                  since: datetime = SINCE):
        try:
            return await looks.hole(self.connection, self.search, commander, since, until)
        except missing_time.NotLooked:
            return "not looked"


@pytest.fixture
def searches(monkeypatch):
    return Searches(monkeypatch)


def answers(*several) -> None:
    """Each of them one answer of the page, after the other."""
    async def run():
        for one in several:
            with missing_time.Looks(MINE) as looks:
                await one(looks)
    asyncio.run(run())


@pytest.mark.parametrize("takes", ["too long", "the database ends it"])
def test_after_a_search_that_ran_out_of_time_no_more_are_made(searches, monkeypatch, takes):
    monkeypatch.setattr(missing_time, "TOGETHER_SECONDS", 4.2 if takes != "too long" else 0.05)
    searches.takes = takes

    async def answer(looks):
        assert await searches.ask(looks) == "not looked"
        searches.takes = 0.0
        assert await searches.ask(looks, at(4)) == "not looked"
    answers(answer)
    assert searches.asked == [DIED] and searches.connection.undone == 1


def test_all_of_them_together_have_one_time_and_none_begins_late(searches, monkeypatch):
    searches.takes = 2.0

    async def answer(looks):
        # Two of them take four of the five seconds; the third takes the rest and more.
        assert [await searches.ask(looks, at(day)) for day in (9, 8, 7, 6)] == [HOLE, HOLE, HOLE, "not looked"]
    answers(answer)
    assert searches.asked == [at(9), at(8), at(7)]
    searches.asked.clear()
    searches.takes = 0.0

    async def after_slow_readings(looks):
        searches.now += missing_time.BEGUN_WITHIN
        assert await searches.ask(looks, at(6)) == "not looked"
    answers(after_slow_readings)
    assert searches.asked == []
    # The time is that of an answer: it ends before the whole of it does.
    assert missing_time.TOGETHER_SECONDS <= missing_time.BEGUN_WITHIN < my_samples.ANSWER_SECONDS


def test_a_time_in_the_past_is_searched_once_for_each_member_and_commander(searches):
    async def answer(looks):
        assert await searches.ask(looks) == HOLE

    async def nothing_missing(looks):
        searches.finds = None
        assert await searches.ask(looks, at(4)) is None
    answers(answer, answer, nothing_missing, nothing_missing)
    assert searches.asked == [DIED, at(4)]

    async def others(looks):
        assert await searches.ask(looks, commander=j.SECOND) is None
        assert await searches.ask(looks, since=at(2)) is None
        with missing_time.Looks(THEIRS) as theirs:
            assert await searches.ask(theirs) is None
        assert await searches.ask(looks) == HOLE
    answers(others)
    assert searches.asked == [DIED, at(4), DIED, DIED, DIED]


@pytest.mark.parametrize("whose, came, again", [
    (MINE, [at(5), at(2)], True),
    # At its very end: the time searched has its last moment in it.
    (MINE, [DIED], True),
    (MINE, [DIED + timedelta(seconds=1), at(9)], False),
    (MINE, [], False),
    (THEIRS, [at(2)], False),
], ids=["from before", "at its end", "from after", "nothing", "another member's"])
def test_a_line_from_before_the_end_throws_it_away_and_no_other(searches, whose, came, again):
    async def answer(looks):
        await searches.ask(looks)
    answers(answer)
    missing_time.came_in(whose, came)
    answers(answer)
    assert len(searches.asked) == (2 if again else 1)


def test_what_has_no_end_yet_is_searched_again_after_any_line(searches):
    async def answer(looks):
        await searches.ask(looks, END_OF_TIME)
    answers(answer, answer)
    assert len(searches.asked) == 1
    missing_time.came_in(MINE, [at(30)])
    answers(answer)
    assert len(searches.asked) == 2


def test_what_came_in_while_it_was_searched_is_not_in_it_so_it_is_not_kept(searches):
    """The answer sees the database as it was when its reading began."""
    async def meanwhile(looks):
        missing_time.came_in(MINE, [at(2)])
        assert await searches.ask(looks) == HOLE

    async def answer(looks):
        missing_time.came_in(MINE, [at(4)])
        missing_time.came_in(THEIRS, [at(2)])
        await searches.ask(looks)
    answers(meanwhile, answer, answer)
    assert len(searches.asked) == 2
    assert missing_time._open == []


def test_one_that_ran_out_of_nearly_all_of_it_lets_the_others_go_first_for_an_hour(searches):
    searches.takes = "the database ends it"

    async def slow(looks):
        assert await searches.ask(looks) == "not looked"

    async def both(looks):
        assert await searches.ask(looks) == "not looked"
        assert await searches.ask(looks, at(4)) == HOLE
    answers(slow)
    searches.takes = 0.0
    # Newer lines do not bring it back sooner: while they fly some come all the time.
    missing_time.came_in(MINE, [at(1)])
    answers(both)
    assert searches.asked == [DIED, at(4)]
    searches.now += missing_time.AFTER_TROUBLE

    async def later(looks):
        assert await searches.ask(looks) == HOLE
    answers(later)


def test_one_that_had_only_the_rest_of_the_time_is_tried_in_the_next_answer(searches):
    async def squeezed(looks):
        searches.takes = 2.0
        await searches.ask(looks, at(4))
        searches.takes = "the database ends it"
        assert await searches.ask(looks) == "not looked"

    async def after_it(looks):
        searches.takes = 0.0
        assert await searches.ask(looks) == HOLE
    answers(squeezed, after_it)


def test_no_more_is_kept_than_so_many_and_none_for_more_than_a_day(searches, monkeypatch):
    monkeypatch.setattr(missing_time, "KEPT_MAX", 2)

    async def answer(looks):
        for day in (4, 5, 6):
            await searches.ask(looks, at(day))
    answers(answer)
    assert [key.until for key in missing_time._kept] == [at(5), at(6)]
    searches.asked.clear()
    searches.now += missing_time.LASTS

    async def newest(looks):
        await searches.ask(looks, at(6))
    answers(newest)
    assert searches.asked == [at(6)]


def test_both_ways_in_say_so_once_it_is_in_the_database():
    """The store is called by no other address, and it cannot say so itself: the transaction is the caller's."""
    for route, says in ((v3_journal.create_verified_journal_import, "missing_time.coming_in("),
                        (plugin_journal.send_plugin_journal, "missing_time.came_in(")):
        code = inspect.getsource(route)
        assert code.count("import_journal_batch(") == code.count(says) == 1
    callers = {path.name for path in Path(store.__file__).parents[1].rglob("*.py")
               if ".import_journal_batch(" in path.read_text(encoding="utf-8")}
    assert callers == {"v3_journal.py", "plugin_journal.py"}


# -- the deaths ------------------------------------------------------------------------


def taken(monkeypatch, searches, story: dict[uuid.UUID, list[dict]], read_to: datetime = at(6)):
    """What ``_taken`` tells of these journals, by commander: the day of each death with what it
    took, and the days of those not known."""
    monkeypatch.setattr(my_samples, "last_hole", searches.search)
    late = {}
    for number, lines in story.items():
        rows = j.rows(lines, number)
        late[number] = my_samples.LateDeaths(rows, my_samples.carried(rows, my_samples.late_deaths(rows)), read_to)

    async def run():
        with missing_time.Looks(MINE) as looks:
            return await my_samples._taken(searches.connection, looks, late)
    told, not_known = asyncio.run(run())
    return ({number: [(one.death.at.day, [my_samples.PRICES[each.species]["name"] for each in one.samples]) for one in each]
             for number, each in told.items()},
            {number: [one.day for one in each] for number, each in not_known.items()})


TWICE = [*BOTH, DEAD, BACK, LATER, AGAIN]


def test_the_newest_death_is_looked_into_first_whoever_died(monkeypatch, searches):
    searches.finds = None
    story = {j.FIRST: TWICE, j.SECOND: [j.sampled("Osseus Spiralis", j.YR_U_3, DAY(1)), j.changed(j.DIED, DAY(4))]}
    told, not_known = taken(monkeypatch, searches, story)
    assert [one.day for one in searches.asked] == [5, 4, 3] and not_known == {}
    assert told == {j.FIRST: [(5, [FRUTEXA]), (3, [CONCHA, STRATUM])], j.SECOND: [(4, ["Osseus Spiralis"])]}
    # Each from the oldest sample it took, to the moment before it.
    (_, _, _, since, until), *_ = [tuple(key) for key in missing_time._kept]
    assert (since, until) == (j.written_at(LATER), j.written_at(AGAIN) - timedelta(microseconds=1))


def test_a_death_there_was_no_time_for_is_not_known_and_is_no_figure(monkeypatch, searches):
    searches.takes = "the database ends it"
    assert taken(monkeypatch, searches, {j.FIRST: TWICE}) == ({}, {j.FIRST: [5, 3]})
    assert [one.day for one in searches.asked] == [5]
    # Asked again: the older one has its turn, and then both are not asked about any more.
    searches.takes, searches.finds = 0.0, None
    assert taken(monkeypatch, searches, {j.FIRST: TWICE}) == ({j.FIRST: [(3, [CONCHA, STRATUM])]}, {j.FIRST: [5]})
    assert [one.day for one in searches.asked] == [5, 3]
    searches.now += missing_time.AFTER_TROUBLE
    assert taken(monkeypatch, searches, {j.FIRST: TWICE})[1] == {}
    assert [one.day for one in searches.asked] == [5, 3, 5]


def test_what_was_kept_is_the_missing_time_alone_so_a_sample_taken_again_is_ticked_at_once(monkeypatch, searches):
    """The flight log and the target list say the same: tests/test_my_samples.py."""
    searches.finds = Hole(at(1, 13), at(1, 20))
    told, _ = taken(monkeypatch, searches, {j.FIRST: [*BOTH, DEAD, BACK]})
    # What was on board before the missing time may have been sold in it.
    assert told == {j.FIRST: [(3, [STRATUM])]}
    told, not_known = taken(monkeypatch, searches, {
        j.FIRST: [*BOTH, DEAD, BACK, j.sampled(STRATUM, j.YU_P_D4, DAY(5))]})
    assert (told, not_known, len(searches.asked)) == ({}, {}, 1)


def test_the_page_is_told_of_them_by_name_and_the_newest_first():
    read = my_samples.Read(
        {j.FIRST: "Test Pilot", j.SECOND: "Second Pilot"}, {}, {}, (), fids=j.FIDS,
        not_known={j.FIRST: [at(5), at(3)], j.SECOND: [at(4)]}, not_checked={j.SECOND})
    together, first, second = my_samples.views(read)
    assert [(one.commander, one.journal_fid, one.at.day) for one in together.not_known] == [
        ("Test Pilot", j.FIDS[j.FIRST], 5), ("Second Pilot", j.FIDS[j.SECOND], 4), ("Test Pilot", j.FIDS[j.FIRST], 3)]
    assert [len(one.not_known) for one in (first, second)] == [2, 1]
    assert [one.not_checked for one in (together, first, second)] == [True, False, True]
