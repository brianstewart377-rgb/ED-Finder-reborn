"""Who runs members' systems, as of the last player who came by
(apps/eddn_v3 system_seen.py, migration 062).

What must hold: a message is taken whole or not at all, and says word for word
what Spansh's file says of the same moment; only the systems on the list are
read, and whose they are is not told to the listener; one row for each, written
at once for news, else at most every hour, and never back; and nothing that goes
wrong here, the table missing least of all, costs a sighting.

What the site makes of it, and that nobody can tell from it that a member has a
system, is in tests/test_factions.py.

The arrivals are real (tests/fixtures/eddn_arrivals). The database tests need
PostgreSQL 18 (CI).
"""
from __future__ import annotations

from dataclasses import replace
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path

import pytest

from tests.test_eddn_v3_worker import WINDOW, compress, docked_frame
from tests.test_factions import LYNCIS, RECORDS, claimed, database, factions_database  # noqa: F401

from edfinder_observe.config import WorkerConfig
from edfinder_observe.eddn_docked import Filtered, parse_timestamp
from edfinder_observe.metrics import Metrics
from edfinder_observe.sightings import OBSERVER_ROLE, SightingRejected, WriteResult, configure_observer_session
from edfinder_observe.system_seen import LIST_SECONDS, REFRESH, SystemPicture, SystemSeen, normalise_arrival, worth_writing
from edfinder_observe.worker import Worker

ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "sql/v3/migrations/062_v3_observe_system_seen.sql"
ARRIVALS = {line["why"]: line for line in map(json.loads, (
    ROOT / "tests/fixtures/eddn_arrivals/arrivals.jsonl").read_text(encoding="utf-8").splitlines())}
AT_LYNCIS = "the reading the file has, on starting the game"
IN_A_WAR = "the reading the file has, in a war"
AT = datetime(2026, 12, 21, 12, 0, tzinfo=timezone.utc)
MINUTE = timedelta(minutes=1)


def sent_at(frame: dict) -> datetime:
    return parse_timestamp(frame["header"]["gatewayTimestamp"])


def changed(why: str = AT_LYNCIS, **message) -> dict:
    return {**ARRIVALS[why], "message": {**ARRIVALS[why]["message"], **message}}


def read(frame: dict) -> SystemPicture:
    return normalise_arrival(frame, received_at=sent_at(frame), **WINDOW)


def with_one(**odd) -> dict:
    """The real message with its first faction made odd."""
    first, *others = ARRIVALS[AT_LYNCIS]["message"]["Factions"]
    return changed(Factions=[{**first, **odd}, *others])


# -- what an arrival says -------------------------------------------------------------------------


@pytest.mark.parametrize("why, name", [(AT_LYNCIS, "32 Lyncis"), (IN_A_WAR, "HR 5295")])
def test_it_says_word_for_word_what_spanshs_file_has_of_the_same_second(why, name):
    one, record = read(ARRIVALS[why]), RECORDS[name]

    def names(listed) -> list[str]:
        return sorted(state["state"] for state in listed or [])
    assert (one.system_id64, one.at, one.population, one.controlling) == (
        record["id64"], parse_timestamp(record["timestamps"]["factions"]), record["population"],
        record["controllingFaction"]["name"])
    assert json.loads(one.factions) == sorted((
        {"name": faction["name"], "allegiance": faction["allegiance"], "government": faction["government"],
         "influence": faction["influence"], "active": names(faction.get("activeStates")),
         "coming": names(faction.get("pendingStates")), "ending": names(faction.get("recoveringStates"))}
        for faction in record["factions"]), key=lambda faction: faction["name"])
    # Nothing else is taken: not who came by, not in what.
    assert set(one.__slots__) == {"system_id64", "at", "population", "controlling", "factions"}


@pytest.mark.parametrize("why, word", [
    ("a state of two words", "Pirate Attack"), ("where there is terrorism", "Terrorist Attack"),
    ("a carrier arrives", "Prison Colony"), ("a carrier arrives", "Expansion")])
def test_the_words_are_those_of_the_nightly_file(why, word):
    said = {part for faction in json.loads(read(ARRIVALS[why]).factions)
            for part in (faction["government"], faction["allegiance"], *faction["active"])}
    assert word in said


@pytest.mark.parametrize("frame, reason", [
    (ARRIVALS["nobody lives there"], "nobody_there"), (changed(Factions=[]), "nobody_there"),
    ({**changed(), "header": {**changed()["header"], "gameversion": "3.8.0.407"}}, "legacy")])
def test_what_says_nothing_of_a_system_people_live_in_is_left_out(frame, reason):
    with pytest.raises(Filtered, match=reason):
        read(frame)


FACTIONS = ARRIVALS[AT_LYNCIS]["message"]["Factions"]


@pytest.mark.parametrize("frame", [
    # One faction missing, or there twice: a picture of no one moment.
    changed(Factions=FACTIONS[:-1]), changed(Factions=[*FACTIONS, {**FACTIONS[0], "Influence": 0}]),
    with_one(Influence=None), with_one(Influence="0.07"), with_one(Influence=True), with_one(Influence=1.2),
    with_one(Influence=-0.07), with_one(Influence=float("nan")), with_one(Influence=0.5),
    with_one(Name=None), with_one(Name=" "), with_one(Name=7), with_one(Government=7), with_one(Allegiance="x" * 200),
    with_one(ActiveStates="War"), with_one(ActiveStates=["War"]), with_one(PendingStates=[{"State": None}]),
    with_one(RecoveringStates=[{}] * 21), changed(Factions={"Name": "x"}), changed(Factions=["x"]),
    changed(Factions=FACTIONS * 11), changed(Population=None), changed(Population=-1), changed(Population="many"),
    changed(SystemFaction="The Armory Coalition"), changed(SystemFaction={"Name": 7}),
    changed(timestamp="2026-12-01T00:00:00Z")])
def test_one_odd_value_leaves_the_whole_message_out(frame):
    with pytest.raises(SightingRejected):
        read(frame)
    metrics = Metrics()
    seen = ready(metrics)
    seen.offer(frame, sent_at(frame))
    assert metrics.arrivals_total["rejected"] == 1 and not seen._waiting


def test_a_system_nobody_is_said_to_run_is_kept_as_that():
    assert read(changed(SystemFaction=None)).controlling is None


# -- when it is worth a write ---------------------------------------------------------------------

HELD = SystemPicture(1, AT, 1000, "One", "[]")


@pytest.mark.parametrize("minutes, news, write", [
    (1, {}, False), (9, {}, False), (10, {}, True), (1, {"controlling": "Two"}, True), (1, {"population": 1001}, True),
    (1, {"factions": "[1]"}, True), (0, {"factions": "[1]"}, False), (-90, {"controlling": "Two"}, False)])
def test_a_system_is_written_for_news_and_otherwise_every_ten_minutes_and_never_back(minutes, news, write):
    assert worth_writing(HELD, replace(HELD, at=AT + minutes * MINUTE, **news)) is write
    # Longer than the list takes would tell who is new on it that it was there already.
    assert worth_writing(None, HELD) and REFRESH == 10 * MINUTE == timedelta(seconds=LIST_SECONDS)


# -- only what is on the list, and it cannot cost a sighting --------------------------------------


def ready(metrics: Metrics, *systems: int) -> SystemSeen:
    """As after its first batch with the table there."""
    seen = SystemSeen(metrics)
    seen._wanted = frozenset(systems or {one["message"]["SystemAddress"] for one in ARRIVALS.values()})
    return seen


def test_a_jump_into_any_other_system_is_let_go_unread_and_a_later_one_takes_an_earlier_ones_place():
    metrics = Metrics()
    seen = ready(metrics, RECORDS["HR 5295"]["id64"])
    now = sent_at(ARRIVALS[IN_A_WAR])
    for why in (IN_A_WAR, "before the reading the file has", AT_LYNCIS, "a state of two words"):
        seen.offer(ARRIVALS[why], now)
    seen.offer(changed(SystemAddress=[1]), now)
    assert list(seen._waiting.values()) == [read(ARRIVALS[IN_A_WAR])]
    assert metrics.arrivals_total == {"read": 2, "elsewhere": 2, "not_yet": 0, "nobody_there": 0, "legacy": 0, "rejected": 1}


def test_until_the_table_is_there_nothing_is_read_and_the_health_line_says_so():
    metrics = Metrics()
    seen = SystemSeen(metrics)
    seen.offer(ARRIVALS[AT_LYNCIS], sent_at(ARRIVALS[AT_LYNCIS]))
    assert metrics.arrivals_total["not_yet"] == 1 and not seen._waiting
    metrics.arrivals_saved(None)
    assert metrics.stations().endswith("waiting for migration 062.")
    metrics.arrivals_saved(2)
    said = metrics.render()
    assert "062" not in metrics.stations() and "edfinder_eddn_v3_system_rows_written_total 2" in said
    assert 'edfinder_eddn_v3_arrivals_total{result="not_yet"} 1' in said


class Broken:
    def __init__(self, sqlstate=None):
        self.sqlstate = sqlstate

    def transaction(self):
        error = RuntimeError("no connection, with a secret in it")
        error.sqlstate = self.sqlstate
        raise error


def test_what_goes_wrong_is_counted_and_no_system_is_named(caplog):
    caplog.set_level("DEBUG")
    metrics = Metrics()
    seen = ready(metrics)
    for frame in (ARRIVALS[AT_LYNCIS], with_one(Influence=9)):
        seen.offer(frame, sent_at(frame))
    seen.record(Broken(), [])
    assert metrics.system_failures_total == 1 and len(seen._waiting) == 1
    seen.record(Broken("23514"), [])
    assert metrics.system_failures_total == 2 and not seen._waiting
    assert all(word not in caplog.text + metrics.render() for word in ("secret", str(LYNCIS), "Lyncis", "Armory"))


def test_the_listener_hands_an_arrival_on_and_a_docking_not_and_goes_on_whatever_comes():
    metrics, seen_frames = Metrics(), []
    worker = Worker(WorkerConfig(database_url="postgresql://x"), subscriber_factory=lambda url: None,
                    writer=lambda batch: WriteResult(1), metrics=metrics, wall_clock=lambda: sent_at(ARRIVALS[AT_LYNCIS]),
                    systems=(seen := ready(metrics)))
    offer = seen.offer
    seen.offer = lambda frame, at: (seen_frames.append(frame["message"].get("event")), offer(frame, at))
    for frame in (ARRIVALS[AT_LYNCIS], with_one(Influence="much"), changed(event="Scan"), docked_frame()):
        worker.handle(compress(frame))
    assert seen_frames == ["Location", "Location", "Scan"]
    assert metrics.arrivals_total["read"] == metrics.arrivals_total["rejected"] == 1


# -- on a database --------------------------------------------------------------------------------


def as_the_listener(connection):
    """A connection of its own, in the listener's own role."""
    import psycopg
    from psycopg.conninfo import make_conninfo

    observer = psycopg.connect(make_conninfo(
        os.environ["RATINGS_V4_VALIDATION_DATABASE_URL"], dbname=connection.info.dbname), autocommit=True)
    configure_observer_session(observer)
    return observer


@pytest.mark.db
def test_a_system_on_a_members_list_gets_one_row_that_is_written_over(database):  # noqa: F811
    from spansh_delta import faction_history
    from tests.test_factions import read as record, the_refresh

    database.execute("DELETE FROM v3_observe.system_seen")
    claimed(database, LYNCIS)
    the_refresh(database, record("32 Lyncis", 30))
    faction_history.keep(database)
    metrics, frame = Metrics(), ARRIVALS[AT_LYNCIS]
    seen = SystemSeen(metrics)

    def rows():
        return database.execute("SELECT system_id64, seen_at, population, controlling_faction, factions "
                                "FROM v3_observe.system_seen").fetchall()
    with as_the_listener(database) as observer:
        seen.offer(frame, sent_at(frame))
        seen.record(observer, [])
        assert seen._wanted == {LYNCIS} and rows() == [] and metrics.arrivals_total["not_yet"] == 1
        seen.offer(frame, sent_at(frame))
        seen.offer(ARRIVALS[IN_A_WAR], sent_at(ARRIVALS[IN_A_WAR]))
        seen.record(observer, [])
        one = read(frame)
        assert rows() == [(LYNCIS, one.at, one.population, one.controlling, json.loads(one.factions))]
        # Still so nine minutes later is no write; other shares are.
        later = {**changed(timestamp="2026-12-21T13:29:22Z"), "header": {**frame["header"], "gatewayTimestamp": "2026-12-21T13:29:23Z"}}
        seen.offer(later, sent_at(later))
        seen.record(observer, [])
        assert metrics.system_rows_written_total == 1 and rows()[0][1] == one.at
        swapped = [{**one, "Influence": share} for one, share in zip(FACTIONS, (0.073073, 0.444444, 0.482482), strict=True)]
        news = {**later, "message": {**later["message"], "Factions": swapped}}
        seen.offer(news, sent_at(news))
        seen.record(observer, [])
        assert metrics.system_rows_written_total == 2 and rows()[0][1] == parse_timestamp("2026-12-21T13:29:22Z")
        # And an older one sent late does not bring the shares back.
        seen.offer(frame, sent_at(later))
        seen.record(observer, [])
        assert metrics.system_rows_written_total == 2 and metrics.system_failures_total == 0


@pytest.mark.db
def test_the_listener_is_told_the_systems_and_not_whose_they_are(database):  # noqa: F811
    import psycopg

    sql = MIGRATION.read_text(encoding="utf-8")
    database.execute("DELETE FROM v3_observe.system_seen")
    database.execute("INSERT INTO v3_observe.system_seen VALUES (1, now(), 5, NULL, '[]')")
    # Run again, it leaves what is there alone.
    database.execute(sql)
    assert database.execute("SELECT count(*) FROM v3_observe.system_seen").fetchone() == (1,)
    database.execute("DELETE FROM v3_observe.system_seen")
    may = {right: database.execute("SELECT has_table_privilege(%s, 'v3_observe.system_seen', %s)",
                                   (OBSERVER_ROLE, right)).fetchone()[0]
           for right in ("SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE")}
    assert may == {"SELECT": True, "INSERT": True, "UPDATE": True, "DELETE": False, "TRUNCATE": False}
    with as_the_listener(database) as observer:
        assert observer.execute("SELECT * FROM v3_observe.systems_wanted()").fetchall() == []
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            observer.execute("SELECT * FROM v3_private.faction_watch")
    # Nobody else may ask: only the listener's role, and the owner who made it.
    grants = database.execute("SELECT proacl::text FROM pg_proc WHERE oid = 'v3_observe.systems_wanted()'::regprocedure").fetchone()[0]
    assert OBSERVER_ROLE + "=X/" in grants and "{=X/" not in grants and ",=X/" not in grants
    columns = {row[0] for row in database.execute(
        "SELECT column_name FROM information_schema.columns WHERE table_schema = 'v3_observe' "
        "AND table_name = 'system_seen'").fetchall()}
    assert columns == {"system_id64", "seen_at", "population", "controlling_faction", "factions"}
