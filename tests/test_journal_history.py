"""What a member has done in a system, from their own journals: many systems at
once (``POST /api/v1/journal/systems/history``, journal/history.py) and one,
body by body (``GET /api/v1/journal/systems/{id}/firsts``, journal/firsts.py).

What must hold: arrivals are the visits, with their first and last day; bodies
are counted once, and belts not at all; "every body scanned" is the game's own
line, never a count that matches; a system the journals do not mention is left
out; no member sees another's; and however long a member's record is, only the
lines of the systems asked about are read.

The journal is the made-up commander's one of tests/test_journal_upload.py,
whose system and bodies are real. The last test makes rows up only to give the
tables a size: it looks at how they are read, not at what they say.

The database tests need RATINGS_V4_VALIDATION_DATABASE_URL, as theirs do.
"""
from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime

import pytest

from edfinder_api.journal import firsts, history
from tests.helpers import my_flights as f
from tests.helpers import my_journal as j
from tests.helpers.finder_seed import _prepared, plan_nodes
from tests.test_journal_upload import (  # noqa: F401
    FILE_NAME, MINE, MY_FID, RECORDED, THEIRS, as_the_page_sends_it, database, journal_database, me, sent, the_journal,
    them, through_the_routes, upload)
from tests.test_my_samples_database import send, site  # noqa: F401

HISTORY = "/api/v1/journal/systems/history"
SYSTEM = json.loads((RECORDED / "system.json").read_text())
BODIES = json.loads((RECORDED / "bodies.json").read_text())
LP_634_1 = str(SYSTEM["id64"])


def the_visit(*more: dict) -> tuple[dict, list[dict]]:
    """The jump and the scans, each scan with its body's real class, a belt's
    scan, and whatever else the test adds."""
    _, events = the_journal(MY_FID)
    lines = [{"timestamp": event["event_timestamp"], "event": event["event_type"], **event["payload"]}
             for event in events]
    for line, body in zip([line for line in lines if line["event"] == "Scan"], BODIES, strict=True):
        line["StarType" if body["body_type"] == "star" else "PlanetClass"] = body["body_class"]
    belt = at("Scan", "2026-11-15T18:04:00Z", BodyID=90, BodyName=SYSTEM["name"] + " A Belt Cluster 1")
    return as_the_page_sends_it([*lines, belt, *more])


def at(event: str, when: str, **fields) -> dict:
    return {"timestamp": when, "event": event, "StarSystem": SYSTEM["name"], "SystemAddress": int(LP_634_1), **fields}


# -- one system, with no database ----------------------------------------------------------


def row(event: str, day: int, body: str | None = None, **fields) -> dict:
    blank = dict.fromkeys(("body_name", "discovered", "mapped", "walked", "on_planet", "on_station",
                           "scan_type", "species", "star_type", "planet_class", "terraform_state", "earth_masses", "arrival_ls"))
    return {**blank, "event_type": event, "event_timestamp": datetime(2026, 12, day, tzinfo=UTC), "body_id": body,
            **fields}


def test_visits_are_arrivals_and_any_other_line_proves_one():
    assert firsts.visits_from([]) == {
        "visits": 0, "first_visited_at": None, "last_visited_at": None, "every_body_scanned": False}
    came = firsts.visits_from([row("FSDJump", 1), row("Location", 3), row("CarrierJump", 5), row("Scan", 6, "1")])
    assert (came["visits"], came["first_visited_at"][:10], came["last_visited_at"][:10]) == (
        2, "2026-12-01", "2026-12-05")
    seen = firsts.visits_from([row("Scan", 6, "1")])
    assert (seen["visits"], seen["first_visited_at"][:10]) == (1, "2026-12-06")


def test_each_commander_has_visits_of_their_own_where_there_is_more_than_one():
    one, two = uuid.UUID(int=1), uuid.UUID(int=2)
    names = {str(one): "Test Commander One", str(two): "Test Commander Two"}
    rows = [row("FSDJump", 1, commander_id=one), row("FSDJump", 2, commander_id=None), row("Location", 3, commander_id=two),
            row("FSDJump", 5, commander_id=one), row("Scan", 6, "1", commander_id=one)]

    def told(names):
        return [(each["name"], each["visits"], each["first_visited_at"][8:10], each["last_visited_at"][8:10])
                for each in firsts.visits_by_commander(rows, names)]

    assert told(names) == [("Test Commander One", 2, "01", "05"), (None, 1, "02", "02"), ("Test Commander Two", 1, "03", "03")]
    # One who is linked no more has no name; and one commander alone is not told apart.
    assert told({str(two): "Test Commander Two", "x": "Somebody"})[0] == (None, 3, "01", "05")
    assert told({}) == []


def test_every_body_scanned_is_only_the_games_own_line():
    assert not firsts.visits_from([row("Scan", 1, str(body)) for body in range(40)])["every_body_scanned"]
    assert firsts.visits_from([row("FSSAllBodiesFound", 1)])["every_body_scanned"]


def test_what_was_done_at_a_body():
    def done(*rows) -> dict:
        (body,) = firsts.bodies_from(rows)
        return body["done"]

    assert done(row("Scan", 1, "4")) == {"scanned": True, "mapped": False, "landed": False, "sampled": []}
    assert done(row("SAAScanComplete", 1, "4"))["mapped"] and done(row("Touchdown", 1, "4"))["landed"]
    assert done(row("Disembark", 1, "4", on_planet=True, on_station=False))["landed"]
    # Stepping out in a port in orbit is no landing on the body it is at.
    assert not done(row("Disembark", 1, "4", on_planet=False, on_station=True))["landed"]
    sample = {"species": "Ostrinum Brain Tree"}
    assert done(*(row("ScanOrganic", 1, "4", scan_type=kind, **sample) for kind in ("Log", "Sample")))["sampled"] == []
    assert done(*(row("ScanOrganic", day, "4", scan_type="Analyse", **sample) for day in (1, 2)))["sampled"] == [
        "Ostrinum Brain Tree"]


def test_a_planet_worth_a_map_is_named_until_it_is_mapped():
    def said(*rows) -> dict | None:
        (body,) = firsts.bodies_from(rows)
        return body["worth_mapping"]

    water = {"planet_class": "Water world", "terraform_state": "Terraformable", "earth_masses": 1.0, "arrival_ls": 812.4,
             "discovered": False, "mapped": False}
    found = said(row("Scan", 1, "4", **water))
    assert found and (found["planet_class"], found["terraformable"], round(found["adds_cr"], -4)) == ("Water world", True, 2_810_000)
    # They mapped it since, or somebody had: nothing to go back for.
    assert said(row("Scan", 1, "4", **water), row("SAAScanComplete", 2, "4")) is None
    assert said(row("Scan", 1, "4", **water), row("Scan", 2, "4", **{**water, "mapped": True})) is None
    # By the newest scan: once somebody had found it the map adds less, and it is still worth it.
    later = said(row("Scan", 1, "4", **water), row("Scan", 2, "4", **{**water, "discovered": True}))
    assert later and 2_000_000 < later["adds_cr"] < found["adds_cr"]
    # A scan of a kind that pays little, one that does not say, and a star.
    for other in ({"planet_class": "Icy body", "terraform_state": ""}, {"mapped": None}, {"earth_masses": None},
                  {"planet_class": None, "star_type": "K"}):
        assert said(row("Scan", 1, "4", **{**water, **other})) is None
    # A belt has a number among the bodies, and is none.
    belt, star = firsts.bodies_from([row("Scan", 1, "7"), row("Scan", 1, "0", star_type="K")])
    assert (belt["star_or_planet"], star["star_or_planet"]) == (False, True)


def test_a_sample_says_that_they_stood_there():
    """The plugin sends samples and no landings, so it can be all there is."""
    def walked(*rows) -> str | None:
        (body,) = firsts.bodies_from(rows)
        return body["walked"] and body["walked"]["state"]

    free, taken = row("Scan", 1, "4", walked=False), row("Scan", 3, "4", walked=True)
    sample = row("ScanOrganic", 2, "4", scan_type="Log")
    assert walked(free) == "nobody_yet" and walked(free, sample) == "first"
    # Said after they had been there: that may be them.
    assert walked(taken) == "already" and walked(sample, taken) is None
    (body,) = firsts.bodies_from([sample])
    assert body["done"]["landed"]


def test_nobody_was_first_to_discover_what_was_known_since_the_game_began():
    def said(*rows) -> tuple[str | None, ...]:
        (body,) = firsts.bodies_from(rows)
        return tuple(body[fact] and body[fact]["state"] for fact in ("discovered", "mapped"))

    beacon = {"scan_type": "NavBeaconDetail"}
    old = dict(discovered=False, mapped=True)
    # A planet of an old system: "not discovered, yet mapped", whoever asks.
    assert said(row("Scan", 1, "6", **old, **beacon)) == ("already", "already")
    assert said(row("Scan", 1, "6", **old, scan_type="Detailed")) == ("already", "already")
    # The star there, which nobody can map: by a beacon it is not known.
    star = row("Scan", 1, "0", discovered=False, mapped=False, **beacon)
    assert said(star)[0] is None
    assert said(star, row("Scan", 2, "0", discovered=True, mapped=False))[0] is None
    # What a beacon says of a system found since is right.
    assert said(row("Scan", 1, "0", discovered=True, mapped=False, **beacon))[0] == "already"
    # And a find is still a find, whatever was scanned after it.
    new = row("Scan", 1, "4", discovered=False, mapped=False, scan_type="Detailed")
    assert said(new) == ("first", "nobody_yet") == said(new, row("Scan", 2, "4", **old))


# -- through the addresses -----------------------------------------------------------------


async def asked(client, headers: dict, *systems: str):
    return await client.post(HISTORY, json={"systems": list(systems)}, headers=headers)


def test_a_visitor_who_is_not_signed_in_is_told_nothing(database):  # noqa: F811
    async def scenario(client):
        return await asked(client, {}, LP_634_1)
    assert through_the_routes(database, scenario).status_code == 401


def test_a_member_sees_their_own_history_and_nobody_elses(database):  # noqa: F811
    file, events = the_visit(
        at("SAAScanComplete", "2026-11-15T18:05:00Z", BodyID=1, BodyName=BODIES[1]["name"]),
        at("FSDJump", "2026-11-20T10:00:00Z", StarPos=[1, 2, 3]))

    async def scenario(client):
        await sent(client, upload(file, events))
        mine = await asked(client, me(), LP_634_1, "42", LP_634_1)
        one = await client.get(f"/api/v1/journal/systems/{LP_634_1}/firsts", headers=me())
        others = await client.get(f"/api/v1/journal/systems/{LP_634_1}/firsts", headers=them())
        return mine, (await asked(client, them(), LP_634_1)).json(), one.json(), others.json()

    mine, theirs, one, others = through_the_routes(database, scenario)
    assert mine.headers["cache-control"] == "private, no-store"
    assert mine.json()["systems"] == [{
        "system_id64": LP_634_1, "visits": 2, "first_visited_at": "2026-11-15T18:02:10+00:00",
        "last_visited_at": "2026-11-20T10:00:00+00:00", "by_commander": [], "bodies_scanned": len(BODIES),
        "every_body_scanned": False}]
    assert one["by_commander"] == []
    assert theirs["systems"] == []
    assert (one["visits"], one["first_visited_at"], one["every_body_scanned"]) == (
        2, "2026-11-15T18:02:10+00:00", False)
    assert [body["frontier_body_id"] for body in one["bodies"] if body["done"]["mapped"]] == ["1"]
    # All but the belt. None is worth a map: the lines have no mass.
    assert [body["frontier_body_id"] for body in one["bodies"] if not body["star_or_planet"]] == ["90"]
    assert [body["worth_mapping"] for body in one["bodies"] if body["worth_mapping"]] == []
    assert (others["visits"], others["first_visited_at"], others["bodies"]) == (0, None, [])


def test_both_answers_say_who_of_two_commanders_was_there(site):  # noqa: F811
    send(site, f.BOTH)
    there: dict[str, dict[str, list[dict]]] = {}
    for commander, lines in f.BOTH.items():
        for line in lines:
            if line["event"] in firsts.TRAVEL:
                there.setdefault(str(line["SystemAddress"]), {}).setdefault(j.NAMES[commander], []).append(line)
    systems = sorted(there)
    assert {len(who) for who in there.values()} == {1, 2}

    async def scenario(client):
        many = (await asked(client, me(), *systems)).json()["systems"]
        return many, [(await client.get(f"/api/v1/journal/systems/{one}/firsts", headers=me())).json() for one in systems]

    many, each = through_the_routes(site, scenario)
    for answers in (many, each):
        told = {answer["system_id64"]: {one["name"]: one["visits"] for one in answer["by_commander"]} for answer in answers}
        assert told == {system: {name: max(sum(line["event"] in firsts.JUMPS for line in lines), 1)
                                 for name, lines in who.items()} for system, who in there.items()}
        for answer in answers:
            assert answer["last_visited_at"] == max(one["last_visited_at"] for one in answer["by_commander"])
            assert answer["first_visited_at"] == min(one["first_visited_at"] for one in answer["by_commander"])


def test_the_games_own_line_says_that_every_body_was_scanned(database):  # noqa: F811
    file, events = the_visit(at("FSSAllBodiesFound", "2026-11-15T18:06:00Z", Count=len(BODIES)))

    async def scenario(client):
        await sent(client, upload(file, events))
        return (await asked(client, me(), LP_634_1)).json()

    (one,) = through_the_routes(database, scenario)["systems"]
    assert one["every_body_scanned"] is True and one["visits"] == 1


def test_it_says_how_many_bodies_the_site_knows_of(database):  # noqa: F811
    """As the game counts them: its stars and planets, and not the empty points
    that pairs circle, which the file lists among the bodies too. Every body of
    these systems is known, so the two counts are the same."""
    schema = the_galaxy(database)
    systems = database.execute(
        f"SELECT id64, source_body_count, loaded_body_count FROM {schema}.systems "
        "WHERE source_body_count IS NOT NULL").fetchall()

    async def scenario(client):
        return (await asked(client, me(), *(str(row[0]) for row in systems), "42", str(2 ** 64 - 1))).json()

    assert through_the_routes(database, scenario) == {
        "systems": [], "bodies_on_record": {str(system): of_the_game for system, of_the_game, _ in systems}}
    # Maia: 56 rows, six of them such points.
    assert (8216113749, 50, 56) in systems


@pytest.mark.parametrize("systems", [[], ["1"] * 501, ["-1"], ["01"], ["x"], [1]])
def test_only_one_to_500_systems_numbers_are_taken(database, systems):  # noqa: F811
    async def scenario(client):
        return await client.post(HISTORY, json={"systems": systems}, headers=me())
    assert through_the_routes(database, scenario).status_code == 422


# -- how it is read ------------------------------------------------------------------------


def the_galaxy(connection) -> str:
    return connection.execute(
        "SELECT relation_schema FROM v3_meta.current_canonical_generation JOIN v3_meta.canonical_generation "
        "USING (generation_id)").fetchone()[0]


@pytest.mark.parametrize("mode", ["force_generic_plan", "force_custom_plan"])
def test_only_the_lines_of_the_systems_asked_about_are_read(database, mode):  # noqa: F811
    """A long record: 60,000 lines each for two members, over 3,000 systems."""
    with database.transaction(force_rollback=True):
        database.execute("SET LOCAL session_replication_role = replica")
        database.execute(
            """INSERT INTO v3_private.journal_event
                   (journal_event_id, owner_account_id, private_import_id, journal_file_id, source_run_id,
                    event_type, event_key, event_payload, event_timestamp, source_record_hash)
               SELECT gen_random_uuid(), account, account, account, account,
                      (ARRAY['FSDJump', 'Scan', 'Scan', 'Scan', 'SAAScanComplete', 'FSSAllBodiesFound'])[mod(n, 6) + 1],
                      jsonb_build_object('SystemAddress', (1000 + mod(n / 6, 3000))::text, 'BodyID', n::text),
                      '{}', now() - n * interval '1 minute', decode(repeat('00', 32), 'hex')
                 FROM unnest(%s::uuid[]) account CROSS JOIN generate_series(1, 60000) n""", ([MINE, THEIRS],))
        database.execute("ANALYZE v3_private.journal_event")
        database.execute("SET LOCAL jit = off")
        database.execute("SELECT set_config('plan_cache_mode', %s, true)", (mode,))
        systems = [str(1000 + number) for number in range(history.MAX_SYSTEMS)]
        for statement, values in (
                (history.HISTORY_SQL, history.history_values(MINE, systems)),
                (firsts._SYSTEM_SQL, [MINE, list(firsts._EVENT_TYPES), "1000", firsts.MAX_EVENTS])):
            found = _prepared(database, statement, values, "EXPLAIN (FORMAT JSON) ")[0][0]
            nodes = list(plan_nodes((json.loads(found) if isinstance(found, str) else found)[0]["Plan"]))
            assert "Seq Scan" not in {node["Node Type"] for node in nodes}
            looks = [node for node in nodes if node.get("Index Name")]
            assert looks, [node["Node Type"] for node in nodes]
            for node in looks:
                assert node["Index Name"] in ("journal_event_system_idx", "journal_event_body_idx")
                assert "owner_account_id" in node["Index Cond"] and "SystemAddress" in node["Index Cond"]
