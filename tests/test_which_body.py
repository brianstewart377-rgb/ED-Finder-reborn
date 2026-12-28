"""Which body a build of a colony is at, where no station's record says it
(edfinder_api/haul/which_body.py), for Plan's "Start from what stands here".

What must hold: the right body is never left out, and nothing is said to be
known that is not. How far a station is from the star is checked on every
station of twelve real systems (Spansh's records) whose planet the record
names, with the bodies as the nightly importer turns them into rows. The
journals' part is checked on lines MADE UP in the game's shape, at the building
sites of one of those systems, and kept by the site's own upload.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import hashlib
import json
import uuid

import pytest

from tests.helpers.system_bodies import rows_of
from tests.test_haul_page import database, the_apis_own_pool  # noqa: F401
from tests.test_haul_sellers import record_of, records
from tests.test_plugin_events import MINE, SITE_SYSTEM, THEIRS, events_database  # noqa: F401
from tests.test_ports_seen import galaxy_schema
from tests.test_what_stands import SITES, ask, colony, keeps  # noqa: F401

from edfinder_api.haul import which_body  # noqa: E402
from edfinder_api.haul.which_body import Journeys, Session, find, places  # noqa: E402
from edfinder_api.journal.store import import_journal_batch  # noqa: E402
from v3_spansh.adapter import SpanshAdapter  # noqa: E402
from v3_spansh.contracts import COPY_COLUMNS  # noqa: E402

PLAN_SYSTEM = 5076786292249
SOL, ACHENAR = 10477373803, 164098653
DAY = datetime(2026, 11, 3, 19, 0, tzinfo=timezone.utc)


def left_for(record: dict, distance: float, ground: bool | None = None) -> which_body.Found:
    return find([1], None, ground, [(distance, distance)], Journeys(), places(rows_of(record)))


def short(record: dict, found: which_body.Found) -> list[str]:
    return sorted(name.removeprefix(record["name"]).strip() for name in found.likely)


# -- how far from the star ----------------------------------------------------------------


def test_the_right_body_is_always_left_and_one_left_alone_is_the_right_one():
    checked = alone = flown_over = 0
    for record in records():
        everywhere = places(rows_of(record))
        for body in record["bodies"]:
            for station in body.get("stations") or []:
                if station.get("distanceToArrival") is None:
                    continue
                checked += 1
                far = station["distanceToArrival"]
                left = [one for one in everywhere if one.can_be(far, far)]
                assert body["name"] in [one.name for one in left], (record["name"], station["type"], far, left)
                alone += len(left) == 1
                # A colony's own are only ever built where a ship can land; some old ports are not.
                flown_over += not next(one.landable for one in left if one.name == body["name"])
    assert (checked, flown_over) == (255, 2)
    # Few are alone on their distance: most of these are on moons of one planet.
    assert alone >= 15


def test_a_body_by_itself_is_told_by_its_distance_and_a_moon_never():
    achenar, sol, plan = record_of(ACHENAR), record_of(SOL), record_of(PLAN_SYSTEM)
    far = {station["name"]: station["distanceToArrival"] for record in (achenar, sol, plan)
           for station in record["stations"] if station.get("distanceToArrival") is not None}
    assert [len(left_for(achenar, far[name]).likely) for name in ("Jones Dock", "Wilson Vision")] == [1, 1]
    assert left_for(sol, far["Mars High"]).likely == ["Mars"]
    assert left_for(sol, far["Burnell Station"]).likely == ["Venus"]
    # The Moon and the Earth are never told apart, and Titan City's nearest
    # body in the file is Enceladus: all the moons are left.
    assert set(left_for(sol, far["Galileo"]).likely) == {"Earth", "Moon"}
    titan = left_for(sol, far["Titan City"]).likely
    assert titan[0] != "Titan" and "Titan" in titan
    # Two pairs of planets that go round each other. The real plan of the
    # system has the Coriolis at 7 and the Dodecahedron at 6.
    coriolis, dodec = (one["distanceToArrival"] for one in plan["stations"])
    assert short(plan, left_for(plan, coriolis)) == ["7", "8"]
    assert short(plan, left_for(plan, dodec)) == ["5", "6"]


def test_a_second_docking_far_from_the_first_leaves_fewer():
    sol = record_of(SOL)
    everywhere = places(rows_of(sol))
    both = find([1], None, None, [(499.7, 499.7), (508.0, 508.0)], Journeys(), everywhere)
    assert set(both.likely) == {"Earth", "Moon"}
    assert find([1], None, None, [(499.7, 804.5)], Journeys(), everywhere).likely == []
    assert find([1], None, None, [], Journeys(), everywhere) == which_body.Found()


def test_near_the_star_it_may_circle_the_star():
    rows = rows_of(record_of(SITE_SYSTEM))
    (star,) = [row["name"] for row in rows if row["is_main_star"]]
    assert star in find([1], None, None, [(12.5, 12.5)], Journeys(), places(rows)).likely
    assert star not in find([1], None, True, [(12.5, 12.5)], Journeys(), places(rows)).likely
    # At a planet's own distance it is the planet's.
    planet = min((row for row in rows if row["kind"] == "planet"), key=lambda row: row["ls"])
    assert planet["ls"] < 40
    near = find([1], None, None, [(planet["ls"] + 0.2, planet["ls"] + 0.2)], Journeys(), places(rows)).likely
    assert planet["name"] in near and star not in near


def body(key: int, name: str, kind="planet", parent=None, **more) -> dict:
    return {"body_pk": key, "parent": parent, "name": name, "is_main_star": key == 1, "is_landable": True, "kind": kind,
            "radius_km": 1000.0, "axis_km": None, "eccentricity": 0.0, "ls": None, "body_class": None,
            "atmosphere": None, "source_updated_at": None, **more}


def test_an_orbit_that_is_not_known_leaves_the_body_in():
    ls = which_body.KM_PER_LS
    rows = [body(1, "Star", "star", ls=0.0), body(2, "1", parent=1, axis_km=100 * ls, eccentricity=0.1, ls=95.0),
            body(3, "1 a", parent=2, axis_km=5 * ls, ls=101.0),
            # No orbit; an orbit that does not go with where it was seen; never seen, and no orbit.
            body(4, "2", parent=1, ls=100.0), body(5, "3", parent=1, axis_km=ls, ls=120.0), body(6, "4", parent=1),
            body(7, "Belt", "belt cluster", parent=1, ls=100.0)]
    reach = {one.name: (round(one.least + 2, 3), round(one.most - 2, 3)) for one in places(rows) if one.name != "Star"}
    assert reach == {"1": (90, 110), "1 a": (85, 115), "2": (50, 150), "3": (60, 180), "4": (0, float("inf"))}
    # A circle of parents, or no main star, is no reason to stop.
    assert len(places([body(2, "1", parent=3, ls=5.0), body(3, "2", parent=2, ls=5.0)])) == 2


# -- the member's journals: the rules -------------------------------------------------------


ONE, TWO, THREE, FOUR = (uuid.UUID(int=number) for number in (1, 2, 3, 4))
HERE = [which_body.Place(name, 0, 100, 10.0, True) for name in ("X 1", "X 2", "X 3")]


def flown(*files, planets=None, landings=None, spans=(), numbers=(7,), name: str | None = "Test Site", ground=True):
    sessions = {7: [Session(one, "Journal.2026-11-03T190000.01.log", DAY) for one in files]}
    return find(numbers, name, ground, spans, Journeys(sessions, {}, planets or {}, landings or {}), HERE)


def test_the_planet_every_session_has_in_common_is_the_one():
    planets = {ONE: frozenset({"X 1", "X 2"}), TWO: frozenset({"X 2", "X 3"}), THREE: None, FOUR: frozenset()}
    assert flown(ONE, TWO, planets=planets).body == "X 2"
    # Where a session began at a planet the game did not name, it says nothing; nor does one with none.
    assert flown(ONE, TWO, THREE, FOUR, planets=planets).body == "X 2"
    several = flown(ONE, planets=planets)
    assert several.body is None and several.likely == ["X 1", "X 2"]
    assert flown(THREE, FOUR, planets=planets) == which_body.Found()


def test_sessions_that_do_not_agree_say_nothing():
    planets = {ONE: frozenset({"X 1"}), TWO: frozenset({"X 2"})}
    assert flown(ONE, TWO, planets=planets) == which_body.Found()


def test_a_planet_that_never_is_that_far_away_is_not_taken():
    planets = {ONE: frozenset({"X 1"})}
    assert flown(ONE, planets=planets, spans=[(50.0, 60.0)]).body == "X 1"
    assert flown(ONE, planets=planets, spans=[(150.0, 150.0)]) == which_body.Found()
    # One the galaxy file does not have cannot be put in a plan.
    assert flown(ONE, planets={ONE: frozenset({"Y 1"})}) == which_body.Found()


def test_a_landing_near_it_names_the_planet():
    landings = {"test site": frozenset({"X 3"})}
    assert flown(landings=landings).body == "X 3"
    assert flown(ONE, planets={ONE: frozenset({"X 1", "X 3"})}, landings=landings).body == "X 3"
    assert flown(ONE, planets={ONE: frozenset({"X 1"})}, landings=landings) == which_body.Found()
    # The same name on two planets: another build of that name.
    assert flown(landings={"test site": frozenset({"X 1", "X 3"})}).body is None
    assert flown(landings=landings, name=None) == which_body.Found()


def test_the_journals_say_nothing_of_one_in_orbit():
    assert flown(ONE, planets={ONE: frozenset({"X 1"})}, ground=False).body is None


@pytest.mark.parametrize("name, whole", [
    ("Journal.2026-11-03T190000.01.log", True), ("Journal.180601120000.01.log", True), ("mine.log", False),
    ("Journal.2026-11-03T190000.02.log", False), ("Journal.2026-11-03T190000.12.log", False), (None, False)])
def test_only_the_first_part_of_a_session_is_read(name, whole):
    assert which_body.whole_session(name) is whole


# -- the member's journals: kept by the site's own upload -------------------------------------


def line(event: str, minute: int, **fields) -> dict:
    return {"event": event, "SystemAddress": SITE_SYSTEM, "minute": minute, **fields}


def docks(site: dict, minute: int, ls: float, **more) -> dict:
    return line("Docked", minute, StationName=site["name"], StationType="PlanetaryConstructionDepot",
                MarketID=site["id"], DistFromStarLS=ls, **more)


def at(event: str, minute: int, planet: tuple[str, int], **more) -> dict:
    return line(event, minute, Body=planet[0], BodyID=planet[1], **more)


def upload(connection, account: uuid.UUID, files: dict[str, list[dict]]) -> None:
    """The lines as the upload page sends them, taken by the site's own code."""
    commander = connection.execute("SELECT commander_id FROM v3_identity.account_commander_access WHERE account_id = %s",
                                   (account,)).fetchone()[0]

    async def run():
        pool = await the_apis_own_pool(connection)
        try:
            for name, lines in files.items():
                text = json.dumps(lines)
                events = [{
                    "event_type": one["event"], "event_timestamp": DAY + timedelta(minutes=one["minute"]),
                    "source_record_hash": hashlib.sha256(json.dumps([name, one]).encode()).hexdigest(),
                    "source_file": name, "source_offset": place,
                    "payload": {key: value for key, value in one.items() if key not in ("event", "minute")},
                } for place, one in enumerate(lines)]
                await import_journal_batch(
                    pool, account_id=account, commander_id=commander, parser_version="test", events=events,
                    files=[{"name": name, "content_sha256": hashlib.sha256((name + text).encode()).hexdigest(),
                            "size_bytes": len(text), "line_count": len(lines), "event_count": len(lines)}])
        finally:
            await pool.close()
    asyncio.run(run())


@pytest.fixture
def journals(colony):  # noqa: F811
    """The colony with its real bodies and their orbits, and no journals yet."""
    schema = galaxy_schema(colony)
    source, run = colony.execute(f"SELECT source_id, source_run_id FROM {schema}.systems WHERE id64 = %s",
                                 (SITE_SYSTEM,)).fetchone()
    batch = SpanshAdapter(source_id=source, source_run_id=run).adapt_system(record_of(SITE_SYSTEM))
    kept = ("semi_major_axis_km", "eccentricity", "direct_parent_body_pk", "radius_km", "is_main_star", "is_landable",
            "distance_from_arrival_ls")
    clear = "TRUNCATE v3_private.private_import, v3_private.journal_event, v3_private.journal_import_file CASCADE"
    with colony.transaction():
        colony.execute(clear)
        colony.execute("SET LOCAL session_replication_role = replica")
        there = dict(colony.execute(f"SELECT name, body_pk FROM {schema}.bodies WHERE system_id64 = %s",
                                    (SITE_SYSTEM,)).fetchall())
        rows = [dict(zip(COPY_COLUMNS["bodies"], row, strict=True)) for row in batch.rows["bodies"]]
        keys = {row["body_pk"]: there.get(row["name"], row["body_pk"]) for row in rows}
        for row in rows:
            row["body_pk"] = keys[row["body_pk"]]
            row["direct_parent_body_pk"] = keys.get(row["direct_parent_body_pk"])
            if row["name"] in there:
                colony.execute(f"UPDATE {schema}.bodies SET {', '.join(f'{name} = %s' for name in kept)} "
                               "WHERE body_pk = %s", (*(row[name] for name in kept), row["body_pk"]))
            else:
                colony.execute(f"INSERT INTO {schema}.bodies ({', '.join(row)}) "
                               f"VALUES ({', '.join(['%s'] * len(row))})", tuple(row.values()))
    yield colony
    colony.execute(clear)


def two_planets() -> tuple[tuple[str, int], tuple[str, int]]:
    """Two real landable bodies of the system, with the game's numbers."""
    first, second = [one for one in record_of(SITE_SYSTEM)["bodies"] if one.get("isLandable")][:2]
    return (first["name"], first["bodyId"]), (second["name"], second["bodyId"])


def a_ground_site(database, account) -> dict:  # noqa: F811
    """The member's own site on the ground that nobody else's record has."""
    site = {"id": 4399000001, "name": "Planetary Construction Site: Test Site"}
    keeps(database, account, site)
    database.execute("UPDATE v3_private.haul_site_reading SET site_type = 'PlanetaryConstructionDepot' "
                     "WHERE market_id = %s", (site["id"],))
    return site


def said(database, site: dict, who: str = "mine") -> tuple:  # noqa: F811
    (one,) = [one for one in ask(database, who)[0].json()["builds"] if one["site_id"] == site["id"]]
    return one["body"], one["likely"], one["distance_ls"]


@pytest.mark.db
def test_the_uploaded_journals_say_the_planet_of_a_site_on_the_ground(journals):
    site = a_ground_site(journals, MINE)
    here, there = two_planets()
    far = next(one["distanceToArrival"] for one in record_of(SITE_SYSTEM)["bodies"] if one["name"] == here[0])
    assert said(journals, site) == (None, [], None)
    # The first evening goes to both planets, there last. The site keeps one
    # "approached" line for each planet, so this one's line is of that evening
    # for good; only the files tell.
    upload(journals, MINE, {"Journal.2026-11-03T190000.01.log": [
        at("ApproachBody", 1, here), docks(site, 2, far), at("LeaveBody", 3, here), at("ApproachBody", 4, there)]})
    body_said, likely, distance = said(journals, site)
    assert body_said is None and here[0] in likely and set(likely) <= {here[0], there[0]}
    assert distance == pytest.approx(far)
    upload(journals, MINE, {"Journal.2026-11-04T190000.01.log": [
        at("ApproachBody", 1500, here), docks(site, 1501, far), docks(site, 1530, far)]})
    assert said(journals, site)[:2] == (here[0], [])
    # A taxi, and the second part of a session, say nothing.
    upload(journals, MINE, {
        "Journal.2026-11-05T190000.01.log": [at("ApproachBody", 3000, there), docks(site, 3001, far, Taxi=True)],
        "Journal.2026-11-06T190000.02.log": [at("ApproachBody", 4500, there), docks(site, 4501, far)]})
    assert said(journals, site)[:2] == (here[0], [])
    # One that does not agree takes the answer back. What is left is what the
    # distance says by itself, and that is only ever likely.
    upload(journals, MINE, {"Journal.2026-11-07T190000.01.log": [
        at("ApproachBody", 6000, there), docks(site, 6001, far)]})
    assert said(journals, site)[:2] == (None, left_for(record_of(SITE_SYSTEM), far, True).likely)


@pytest.mark.db
def test_a_session_that_began_at_the_site_or_a_landing_beside_it_says_it_too(journals):
    site = a_ground_site(journals, MINE)
    here, there = two_planets()
    upload(journals, MINE, {"Journal.2026-11-03T190000.01.log": [
        at("Location", 1, here, BodyType="Planet", Docked=True, MarketID=site["id"], Latitude=1.5, Longitude=2.5),
        docks(site, 9, 0.0) | {"DistFromStarLS": None}]})
    assert said(journals, site)[0] == here[0]
    # Began docked where the game named no planet: that session is not used.
    upload(journals, MINE, {"Journal.2026-11-04T190000.01.log": [
        line("Location", 1500, Body=site["name"], BodyID=99, BodyType="Station", Docked=True, MarketID=site["id"],
             StationType="PlanetaryConstructionDepot"),
        docks(site, 1501, 0.0) | {"DistFromStarLS": None}, at("ApproachBody", 1502, there)]})
    assert said(journals, site)[0] == here[0]
    # A landing with the site nearest to it, on the other planet: they do not agree.
    upload(journals, MINE, {"Journal.2026-11-05T190000.01.log": [
        at("Touchdown", 3000, there, Latitude=1.0, Longitude=1.0, NearestDestination=site["name"])]})
    assert said(journals, site)[0] is None


@pytest.mark.db
def test_a_planet_players_came_near_is_known_until_the_members_journals_say_another(journals):
    site = a_ground_site(journals, MINE)
    here, there = two_planets()
    journals.execute("INSERT INTO v3_observe.station_seen (market_id, system_id64, last_seen_at, planet) "
                     "VALUES (%s, %s, now(), %s)", (site["id"], SITE_SYSTEM, here[0]))
    try:
        # Nobody's docking or nightly file has the site; the number is enough.
        assert said(journals, site) == (here[0], [], None)
        nowhere = docks(site, 2, 0.0) | {"DistFromStarLS": None}
        upload(journals, MINE, {"Journal.2026-11-03T190000.01.log": [at("ApproachBody", 1, here), nowhere]})
        assert said(journals, site)[:2] == (here[0], [])
        upload(journals, THEIRS, {"Journal.2026-11-03T190000.01.log": [at("ApproachBody", 1, there), nowhere]})
        assert said(journals, site)[:2] == (here[0], [])
        journals.execute("UPDATE v3_observe.station_seen SET planet = %s WHERE market_id = %s", (there[0], site["id"]))
        assert said(journals, site)[:2] == (None, [there[0], here[0]])
    finally:
        journals.execute("DELETE FROM v3_observe.station_seen WHERE market_id = %s", (site["id"],))


@pytest.mark.db
def test_another_members_journals_say_nothing_to_this_one(journals):
    site = a_ground_site(journals, MINE)
    here, _ = two_planets()
    upload(journals, THEIRS, {"Journal.2026-11-03T190000.01.log": [
        at("ApproachBody", 1, here), docks(site, 2, 5.0)]})
    assert said(journals, site) == (None, [], None)


@pytest.mark.db
def test_a_port_in_orbit_has_the_bodies_its_distance_leaves(journals):
    keeps(journals, MINE, SITES[0])
    record = record_of(SITE_SYSTEM)
    (dodec,) = [one for one in record["stations"] if one["type"] == "Dodec Starport"]
    (found,) = [one for one in ask(journals, "mine")[0].json()["builds"] if one["port_id"] == dodec["id"]]
    assert found["body"] is None
    assert found["likely"] == left_for(record, dodec["distanceToArrival"]).likely


@pytest.mark.db
def test_each_question_is_for_one_system_by_an_index(journals):
    from tests.helpers.finder_seed import _prepared, plan_nodes
    ids = [uuid.UUID(int=1)]
    for query, values, index in (
            (which_body.DOCKINGS_SQL, [MINE, str(SITE_SYSTEM)], "journal_event_"),
            (which_body.LINES_SQL, [MINE, str(SITE_SYSTEM)], "journal_event_"),
            (which_body.LANDINGS_SQL, [MINE, str(SITE_SYSTEM)], "journal_event_"),
            (which_body.HEARD_IN_SQL, [ids, ids, MINE], "journal_file_event_"),
            (which_body.BODIES_SQL.format(schema=galaxy_schema(journals), limit=10), [SITE_SYSTEM], "bodies_")):
        with journals.transaction(force_rollback=True):
            journals.execute("SET LOCAL enable_seqscan = off")
            text = _prepared(journals, query, values, "EXPLAIN (FORMAT JSON) ")[0][0]
        plan = json.loads(text) if isinstance(text, str) else text
        nodes = list(plan_nodes(plan[0]["Plan"]))
        assert any((node.get("Index Name") or "").startswith(index) for node in nodes), nodes
        assert not any(node["Node Type"] == "Seq Scan" and node.get("Relation Name") in
                       ("journal_event", "journal_file_event", "bodies") for node in nodes)
