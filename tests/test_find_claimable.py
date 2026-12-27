"""Find's "Only what I can claim now": the systems that sell claims
(spansh_delta.claim_sellers, migration 054), the second set of ranked lists
made from them (spansh_delta.economy_top) and the search with the switch on
(edfinder_api/find_economy.py).

The systems are real: the sixteen of tests/test_can_claim.py, put in the
galaxy, given their facts and listed by the nightly work's own code. What it
keeps and what Find answers must be what the same records give when they are
read here, the slow way; and every system Find then shows must be one that the
line "You can claim it now" is said of.

The last part looks only at how PostgreSQL goes about the search at the Pi's
sizes, on made-up rows.

Runs on PostgreSQL 18 with every migration applied; needs
RATINGS_V4_VALIDATION_DATABASE_URL, like the other database tests.
"""
from __future__ import annotations

from dataclasses import replace
from datetime import date, datetime, timedelta, timezone
import json
import math
import os

from fastapi import HTTPException
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://find-claimable-test.invalid")

from edfinder_api import can_claim, feed_news, find_economy, find_numbers  # noqa: E402
from edfinder_api.claim_rule import CLAIM_REACH_LY  # noqa: E402
from spansh_delta import claim_sellers, economy_top, far_fewer  # noqa: E402
from tests.helpers.finder_seed import apply_migration, as_if_it_held, plan_nodes  # noqa: E402
from tests.test_can_claim import (  # noqa: E402
    GUARDIANS,
    IN_REACH,
    OUTPOST_NEAR_THEM,
    WREGOE,
    ask as ask_for_the_line,
    asked_for,
    place,
    records,
    that_sell,
)
from tests.test_feed_news import NOW, SHIP, seen  # noqa: E402
from tests.test_find_band import band, production_lists  # noqa: E402,F401
from tests.test_find_economy import (  # noqa: E402,F401
    ask,
    pi_plan,
    production_sized,
    reach_database,
    request,
    under_a_subplan,
)
from tests.test_galaxy_scores import template  # noqa: E402,F401
from tests.test_galaxy_update import run  # noqa: E402
from tests.test_reach import copy_of, inhabit, waiting, work_out  # noqa: E402

CLAIMABLE_FROM = find_numbers.CLAIMABLE_LISTS_FROM
RECORDED = datetime(2026, 12, 22, 23, 45, tzinfo=timezone.utc)
# Two free systems within 250 ly of it, one of them in reach of a claim.
BORANN = 5070611621289


def at(id64: int) -> dict:
    return dict(zip("xyz", place(records()[id64]), strict=True))




def the_nights_work(galaxy, directory):
    for record in records().values():
        if record.get("population"):
            inhabit(galaxy, record["id64"], *place(record), population=record["population"])
    work_out(galaxy)
    run(galaxy, directory, list(records().values()), made_at=RECORDED)
    return waiting(galaxy)


@pytest.fixture(scope="module")
def claimed(template, tmp_path_factory):  # noqa: F811
    """The galaxy after one night's work, for the tests that only read it."""
    with copy_of(template) as galaxy:
        yield galaxy, the_nights_work(galaxy, tmp_path_factory.mktemp("claimable"))


@pytest.fixture
def tonight(template, tmp_path):  # noqa: F811
    """The same, for a test that changes it."""
    with copy_of(template) as galaxy:
        the_nights_work(galaxy, tmp_path)
        yield galaxy


def selling() -> set[int]:
    return {id64 for id64, record in records().items() if record.get("population") and that_sell(record)}


def in_reach() -> set[int]:
    """Nobody lives there, and a claim reaches it."""
    everything = records()
    return {id64 for id64, record in everything.items() if not record.get("population") and any(
        math.dist(place(record), place(everything[seller])) <= CLAIM_REACH_LY for seller in selling())}


def kept(galaxy) -> set[int]:
    return {row[0] for row in galaxy.all("SELECT system_id64 FROM v3_state.claim_seller")}


def test_the_real_systems_have_both_kinds():
    """Read by eye, once: two empty systems are in reach, and one of them has
    Guardian ruins."""
    assert in_reach() == {IN_REACH, GUARDIANS}


# -- a request, with no database ----------------------------------------------------------------


def test_the_switch_names_the_second_set_of_lists_and_adds_a_rule_near_a_point():
    plain, only = (find_economy.prepare(band(("Refinery",), claimable=on)) for on in (False, True))
    assert only.list_no == plain.list_no + CLAIMABLE_FROM == plain.list_no + 36
    statement, _ = find_economy.page_query(find_economy.prepare(request(("Refinery",), claimable=True)))
    assert "v3_state.claim_seller" in statement and "body_signal_current" in statement
    without, _ = find_economy.page_query(find_economy.prepare(request(("Refinery",))))
    assert "claim_seller" not in without and "body_signal_current" not in without
    with pytest.raises(HTTPException):
        find_economy.prepare(request(("Refinery",), claimable="yes"))


def test_the_live_feed_is_asked_for_the_switch_alone_and_only_where_it_is_kept():
    for on, kept_here in ((True, True), (True, False), (False, True)):
        near, across = (replace(find_economy.prepare(ask_for(("Refinery",), claimable=on)), news=kept_here)
                        for ask_for in (request, band))
        for statement, _ in (find_economy.page_query(near), find_economy.count_query(near),
                             find_economy.band_page_query(across, 1, 9), find_economy.band_count_query(across, 1, 9)):
            assert statement.count("v3_observe.station_sighting") == (on and kept_here)


# -- what the nightly work keeps ----------------------------------------------------------------


@pytest.mark.db
def test_the_night_keeps_the_systems_with_a_station_that_sells(claimed):
    galaxy, report = claimed
    assert kept(galaxy) == selling() and len(selling()) >= 5
    assert (report.sellers.failed, report.sellers.sellers, report.sellers.added, report.sellers.removed) == (
        None, len(selling()), len(selling()), 0)
    assert report.lists.claimable == len(in_reach())
    said = "\n".join(report.lines())
    assert f"Systems that sell claims: {len(selling())} ({len(selling())} new, 0 gone)" in said
    assert "And of only what can be claimed now:" in said


@pytest.mark.db
def test_each_list_is_kept_again_of_only_what_can_be_claimed(claimed):
    galaxy, _ = claimed
    for number, expression in enumerate(find_numbers.list_expressions(), 1):
        slow = galaxy.all(
            f"SELECT system_id64, {expression} FROM v3_state.economy_facts WHERE {expression} > 0 "
            f"AND system_id64 = ANY(%s::bigint[]) ORDER BY {expression} DESC, bodies_known DESC, system_id64",
            list(in_reach()))
        stored = galaxy.all("SELECT system_id64, number FROM v3_state.economy_top WHERE list_no = %s ORDER BY place",
                            number + CLAIMABLE_FROM)
        assert stored == slow, number
    assert galaxy.one("SELECT max(list_no) FROM v3_state.economy_top") == (72,)


@pytest.mark.db
def test_a_second_night_writes_only_what_changed(tonight):
    again = claim_sellers.update(tonight.connection, tonight.schema)
    assert (again.failed, again.added, again.removed) == (None, 0, 0)
    # One system's ports sell no more, and it was the only one in reach.
    tonight.connection.execute(
        f"DELETE FROM {tonight.schema}.station_service_current WHERE station_pk IN "
        f"(SELECT station_pk FROM {tonight.schema}.stations WHERE system_id64 = %s)", (WREGOE,))
    later = claim_sellers.update(tonight.connection, tonight.schema)
    if len(selling()) - 1 < far_fewer.SHRINK_LIMIT * len(selling()):
        # So few systems here that one is more than a tenth of them.
        assert later.failed and kept(tonight) == selling()
        tonight.connection.execute("DELETE FROM v3_state.claim_seller WHERE system_id64 = %s",
                                   (min(selling() - {WREGOE}),))
        later = claim_sellers.update(tonight.connection, tonight.schema)
    assert "sell claims" in "\n".join(later.lines())


@pytest.mark.db
def test_a_night_that_was_stopped_is_finished_by_the_next(tonight, monkeypatch):
    """Written a few at a time, each kept as it is written."""
    left = sorted(selling())[:1]
    tonight.connection.execute("DELETE FROM v3_state.claim_seller WHERE system_id64 <> ALL(%s)", (left,))
    monkeypatch.setattr(claim_sellers, "BATCH", 2)
    report = claim_sellers.update(tonight.connection, tonight.schema)
    assert (report.failed, report.added, kept(tonight)) == (None, len(selling()) - 1, selling())


@pytest.mark.db
def test_damaged_stations_leave_everything_as_it_was(tonight):
    before = tonight.one("SELECT claimable_at FROM v3_state.economy_top_build WHERE is_current")
    tonight.connection.execute(f"TRUNCATE {tonight.schema}.station_service_current")
    report = claim_sellers.update(tonight.connection, tonight.schema)
    assert "something is wrong" in report.failed and report.worked_out_at is None
    assert kept(tonight) == selling()
    # The lists are made from what was known, and say how old that is.
    assert claim_sellers.last_time(tonight.connection) == before[0]


@pytest.mark.db
def test_far_fewer_that_stay_are_taken_as_true_on_the_third_night(tonight, tmp_path, monkeypatch):
    monkeypatch.setenv(far_fewer.FOLDER, str(tmp_path))
    note = claim_sellers.NOTE.path()

    def night(day: int) -> claim_sellers.SellersReport:
        monkeypatch.setattr(far_fewer, "today", lambda: date(2026, 12, day))
        return claim_sellers.update(tonight.connection, tonight.schema)
    left = set(sorted(selling())[:2])
    assert 0 < len(left) < far_fewer.SHRINK_LIMIT * len(selling())
    tonight.connection.execute(
        f"DELETE FROM {tonight.schema}.station_service_current WHERE station_pk IN "
        f"(SELECT station_pk FROM {tonight.schema}.stations WHERE system_id64 <> ALL(%s))", (list(left),))
    for day in (24, 24, 25):
        report = night(day)
        assert "something is wrong" in report.failed and kept(tonight) == selling()
        assert note.exists()
    report = night(26)
    assert (report.failed, report.sellers, report.down_from) == (None, 2, len(selling())) and kept(tonight) == left
    assert "taken as true" in "\n".join(report.lines()) and not note.exists()


# -- the search ---------------------------------------------------------------------------------


def found(galaxy, body: dict) -> list[int]:
    return [row["id64"] for row in ask(galaxy, body)["results"]]


@pytest.mark.db
@pytest.mark.parametrize("body", [
    band(("Refinery",), claimable=True), band(("HighTech",), "purest", claimable=True),
    band((), claimable=True), request(("Refinery",), centre=at(BORANN), claimable=True),
    request((), centre=at(BORANN), claimable=True)], ids=["band", "band-purest", "band-none", "near", "near-none"])
def test_only_what_can_be_claimed_is_found_and_the_line_says_the_same_of_it(claimed, body):
    galaxy, _ = claimed
    answer = ask(galaxy, body)
    # The other one in reach has signals the game refuses, players report.
    assert [row["id64"] for row in answer["results"]] == [IN_REACH] and answer["total"] == 1
    written = galaxy.one("SELECT claimable_at FROM v3_state.economy_top_build WHERE is_current")[0]
    assert datetime.fromisoformat(answer["claimable"]["worked_out_at"]) == written
    (line,) = ask_for_the_line(galaxy, asked_for(*(row["id64"] for row in answer["results"])))
    assert all(one["claims"] == 1 and one["special_signals"] == [] for one in line.json()["systems"])
    # With the switch off, the same search finds more, and says nothing of claims.
    everything = ask(galaxy, {**body, "claimable": False})
    assert IN_REACH in [row["id64"] for row in everything["results"]] and everything["total"] > 1
    assert everything["claimable"] is None


@pytest.mark.db
def test_near_a_system_what_has_signals_the_game_refuses_is_left_out(claimed):
    """In reach of a seller 2 ly away, and with Guardian ruins."""
    galaxy, _ = claimed
    near = request((), centre=at(OUTPOST_NEAR_THEM))
    assert found(galaxy, near) == [GUARDIANS]
    assert found(galaxy, {**near, "claimable": True}) == []


@pytest.fixture
def only_human(template, tmp_path):  # noqa: F811
    """The same system with its Guardian ruins forgotten: what is left are its
    three Human signals, the last of them seen on 22 December 2026."""
    with copy_of(template) as galaxy:
        the_nights_work(galaxy, tmp_path)
        schema = galaxy.one("SELECT relation_schema FROM v3_meta.current_canonical_generation "
                            "JOIN v3_meta.canonical_generation USING (generation_id)")[0]
        galaxy.connection.execute(
            f"DELETE FROM {schema}.body_signal_current WHERE body_pk IN "
            f"(SELECT body_pk FROM {schema}.bodies WHERE system_id64 = %s) AND signal_type_id = "
            "(SELECT signal_type_id FROM v3_vocab.signal_type WHERE display_name = 'Guardian')", (GUARDIANS,))
        yield galaxy


@pytest.mark.db
def test_a_system_whose_only_signals_are_human_is_found_and_the_line_says_what_was_seen(only_human):
    near = request((), centre=at(OUTPOST_NEAR_THEM), claimable=True)
    assert found(only_human, near) == [GUARDIANS]
    assert set(found(only_human, band((), claimable=True))) == {IN_REACH, GUARDIANS}
    (line,) = ask_for_the_line(only_human, asked_for(GUARDIANS))
    (one,) = line.json()["systems"]
    assert (one["claims"], one["special_signals"], one["placed_site"]) == (1, [], None)
    assert one["seen_signals"] == [{"signal": "Human", "seen_at": "2026-12-22T22:01:05Z"}]


@pytest.mark.db
def test_thargoid_signals_hide_a_system_only_if_seen_since_players_could_claim(only_human, monkeypatch):
    """The Human signals that are there, taken for Thargoid ones: the newest is
    of December 2026, so they hide it; with claims beginning in 2027 they are
    all from before, and do not."""
    monkeypatch.setattr(can_claim, "SPECIAL_SIGNALS", ("Guardian", "Human", "Other"))
    monkeypatch.setattr(can_claim, "THARGOID", "Human")
    near = request((), centre=at(OUTPOST_NEAR_THEM), claimable=True)
    assert found(only_human, near) == []
    monkeypatch.setattr(can_claim, "CLAIMS_BEGAN", datetime(2027, 1, 1, tzinfo=timezone.utc))
    assert found(only_human, near) == [GUARDIANS]


@pytest.mark.db
def test_a_system_where_the_game_put_a_site_is_hidden_by_its_number(claimed, monkeypatch):
    """None of the systems on the list is among the test's. With the one that
    can be claimed here put on it, the search leaves it out and the line says why."""
    galaxy, _ = claimed
    searches = [band((), claimable=True), request((), centre=at(WREGOE), claimable=True)]
    assert [found(galaxy, body) for body in searches] == [[IN_REACH], [IN_REACH]]
    monkeypatch.setattr(can_claim, "PLACED_SITES", {**can_claim.PLACED_SITES, IN_REACH: "generation_ship"})
    assert [found(galaxy, body) for body in searches] == [[], []]
    (line,) = ask_for_the_line(galaxy, asked_for(IN_REACH))
    (one,) = line.json()["systems"]
    assert (one["claims"], one["special_signals"], one["placed_site"]) == (1, [], "generation_ship")
    # With the switch off it is found as before.
    assert IN_REACH in found(galaxy, {**searches[1], "claimable": False})


@pytest.mark.db
def test_a_system_claimed_since_the_lists_were_made_is_not_shown(tonight):
    record = records()[IN_REACH]
    tonight.connection.execute(
        "INSERT INTO v3_state.system_state (system_id64, name, x_ly, y_ly, z_ly, station_count, system_updated_at, "
        "stations_updated_at, content_hash, source) VALUES (%s, %s, %s, %s, %s, 1, now(), now(), 'test', 'test')",
        (IN_REACH, record["name"], *place(record)))
    assert found(tonight, band(("Refinery",), claimable=True)) == []
    assert found(tonight, request(("Refinery",), centre=at(WREGOE), claimable=True)) == []


@pytest.fixture
def two_in_reach(template, tmp_path):  # noqa: F811
    """The other one's ruins forgotten, so that two real systems can be claimed."""
    with copy_of(template) as galaxy:
        the_nights_work(galaxy, tmp_path)
        schema = galaxy.one("SELECT relation_schema FROM v3_meta.current_canonical_generation "
                            "JOIN v3_meta.canonical_generation USING (generation_id)")[0]
        galaxy.connection.execute(
            f"DELETE FROM {schema}.body_signal_current WHERE body_pk IN "
            f"(SELECT body_pk FROM {schema}.bodies WHERE system_id64 = %s)", (GUARDIANS,))
        yield galaxy


# Half way between the two, 149 ly from each.
BETWEEN = {axis: (at(IN_REACH)[axis] + at(GUARDIANS)[axis]) / 2 for axis in "xyz"}
A_PAGE_OF_ONE = [band((), claimable=True, size=1), request((), centre=BETWEEN, claimable=True, size=1)]


@pytest.mark.db
@pytest.mark.parametrize("body", A_PAGE_OF_ONE, ids=["band", "near"])
def test_one_that_somebody_started_on_an_hour_ago_makes_room_for_the_next(two_in_reach, body):
    def pages() -> list[tuple[list[int], int]]:
        answers = [ask(two_in_reach, {**body, "from": start}) for start in (0, 1)]
        return [([row["id64"] for row in answer["results"]], answer["total"]) for answer in answers]

    ((first,), _), ((second,), _) = before = pages()
    assert {first, second} == {IN_REACH, GUARDIANS} and [total for _, total in before] == [2, 2]
    # None of these says that it is taken: a megaship, a rescue ship, and what was there 31 days ago.
    connection, hour_ago = two_in_reach.connection, NOW - timedelta(hours=1)
    seen(connection, 4400000001, first, "Test Vessel", "MegaShip", hour_ago)
    seen(connection, feed_news.NOT_A_STATION[0], first, "Rescue Ship", "SurfaceStation", hour_ago)
    seen(connection, 4400000002, first, SHIP, "SurfaceStation", NOW - timedelta(days=31))
    assert pages() == before
    seen(connection, 4400000003, first, SHIP, "SurfaceStation", hour_ago)
    # The page is still full, with the next one, and the count leaves it out too.
    assert pages() == [([second], 1), ([], 1)]
    (line,) = ask_for_the_line(two_in_reach, asked_for(first, second))
    assert [one["status"] for one in line.json()["systems"]] == ["being_claimed", "free"]
    # With the switch off it is listed, as before: its own line says it.
    assert first in found(two_in_reach, {**body, "claimable": False, "size": 10})


@pytest.mark.db
@pytest.mark.parametrize("body", A_PAGE_OF_ONE, ids=["band", "near"])
def test_where_the_feed_is_not_kept_the_switch_works_without_it(tonight, monkeypatch, body):
    seen(tonight.connection, 4400000003, IN_REACH, SHIP, "SurfaceStation", NOW)
    assert found(tonight, body) == []
    monkeypatch.setattr(feed_news, "READY_SQL", "SELECT false")
    assert found(tonight, body) == [IN_REACH]


@pytest.mark.db
def test_before_the_migration_the_night_and_find_go_on_and_the_switch_says_so(tonight, tmp_path):
    connection = tonight.connection
    connection.execute("DROP TABLE v3_state.claim_seller")
    connection.execute("DELETE FROM v3_state.economy_top WHERE list_no > 36")
    connection.execute("ALTER TABLE v3_state.economy_top_build DROP COLUMN claimable_at")
    report = waiting(tonight)
    assert report.sellers.skipped == claim_sellers.NOT_KEPT and report.lists.failed is None
    assert (report.lists.claimable, report.lists.claimable_failed) == (None, None)
    assert found(tonight, band(("Refinery",)))
    for body in (band(("Refinery",), claimable=True), request(("Refinery",), claimable=True)):
        with pytest.raises(HTTPException) as refused:
            ask(tonight, body)
        assert refused.value.status_code == 503 and refused.value.detail == find_economy.NO_CLAIMABLE
    # The line on a system goes by the inhabited systems, as before.
    (line,) = ask_for_the_line(tonight, asked_for(IN_REACH))
    assert line.json()["systems"][0]["claims"] == 1
    # Applied afterwards, and twice: the next night makes it all.
    apply_migration(connection, 54)
    apply_migration(connection, 54)
    with pytest.raises(HTTPException):
        ask(tonight, band(("Refinery",), claimable=True))
    assert waiting(tonight).lists.claimable == len(in_reach())
    assert found(tonight, band(("Refinery",), claimable=True)) == [IN_REACH]


@pytest.mark.db
def test_lists_that_cannot_be_made_do_not_take_the_others_with_them(tonight, monkeypatch):
    monkeypatch.setattr(economy_top, "_FACTS_COLUMNS", "no_such_column")
    report = waiting(tonight).lists
    assert report.failed is None and report.lists == 36 and "no_such_column" in report.claimable_failed
    assert found(tonight, band(("Refinery",)))
    with pytest.raises(HTTPException) as refused:
        ask(tonight, band(("Refinery",), claimable=True))
    assert refused.value.status_code == 503


# -- how the database is asked to do it ---------------------------------------------------------


@pytest.fixture(scope="module")
def sized(production_lists):  # noqa: F811
    """One made-up system in five sells claims, and the galaxy's bodies and
    signals plan as the Pi's."""
    connection, build_id = production_lists
    schema = connection.execute(
        "SELECT relation_schema FROM v3_meta.current_canonical_generation JOIN v3_meta.canonical_generation "
        "USING (generation_id)").fetchone()[0]
    connection.execute("INSERT INTO v3_state.claim_seller (system_id64, position) SELECT system_id64, "
                       "cube(array[x_ly, y_ly, z_ly]) FROM v3_state.economy_facts WHERE mod(system_id64, 5) = 0")
    as_if_it_held(connection, "v3_state", "claim_seller", 150_000)
    as_if_it_held(connection, schema, "bodies", 599_000_000)
    as_if_it_held(connection, schema, "body_signal_current", 100_000_000)
    connection.execute(
        "INSERT INTO v3_observe.station_sighting (source, market_id, system_id64, station_name, station_type, "
        "economies, services, state_sha256, source_record_ts, observed_at) "
        "SELECT 'eddn', n, system_id64, 'Plan Probe', 'Coriolis', '[]', '{}', sha256(n::text::bytea), "
        "now() - make_interval(mins => n::int), now() "
        "FROM (SELECT system_id64, row_number() OVER (ORDER BY system_id64) AS n FROM v3_state.economy_facts) made_up")
    as_if_it_held(connection, "v3_observe", "station_sighting", 5_000_000)
    return connection, build_id, schema


@pytest.mark.db
@pytest.mark.parametrize("mode", ["force_generic_plan", "force_custom_plan"])
@pytest.mark.parametrize("scope", ["near", "band"])
def test_at_the_pis_sizes_every_rule_is_a_look_up_for_one_system(sized, scope, mode):
    connection, build_id, schema = sized
    body = request(("Extraction",), claimable=True) if scope == "near" else band(("Extraction",), claimable=True)
    search = replace(find_economy.prepare(body), schema=schema, news=True)
    page = (find_economy.page_query(search) if scope == "near"
            else find_economy.band_page_query(search, build_id, 20_000))
    count = (find_economy.count_query(search) if scope == "near"
             else find_economy.band_count_query(search, build_id, 20_000))
    for statement in (page, count):
        plan = pi_plan(connection, *statement, mode)
        steps = list(plan_nodes(plan))
        big = {"bodies", "body_signal_current", "claim_seller", "economy_facts", "economy_top", "station_sighting",
               "system_search"}
        whole = [step["Relation Name"] for step in steps if step["Node Type"] == "Seq Scan"]
        assert not set(whole) & big, whole
        if scope == "near":
            sellers = [step for step in steps if step.get("Relation Name") == "claim_seller"]
            assert {json.dumps(step.get("Index Name")) for step in sellers} == {'"claim_seller_position"'}
        # The feed is asked of one system at a time, by the index; and not
        # where a table is read, before the other rules have been asked.
        (feed,) = [step for step in steps if step.get("Relation Name") == "station_sighting"]
        assert feed["Index Name"] == "station_sighting_system_idx"
        (asking,) = [step for step in steps if any(
            child.get("Parent Relationship") == "SubPlan" and feed in list(plan_nodes(child))
            for child in step.get("Plans", []))]
        assert "Relation Name" not in asking, asking["Node Type"]
    # A full page ends the look-ups: each rule stands under the sorted systems.
    steps = list(plan_nodes(plan := pi_plan(connection, *page, mode)))
    for table in ("bodies", "body_signal_current", "station_sighting", *(["claim_seller"] if scope == "near" else [])):
        scans = [step for step in steps if step.get("Relation Name") == table]
        assert scans and all(under_a_subplan(plan, step) for step in scans), table


def test_the_line_and_the_switch_go_by_the_same_signals():
    rule = can_claim.no_special_signals_sql("v3_gen_x", "s.system_id64")
    for one in can_claim.SPECIAL_SIGNALS:
        assert f"'{one}'" in rule
    # A Human signal is said behind the line, and hides nothing.
    assert "'Human'" not in rule and "Human" in can_claim.SEEN_SIGNALS
