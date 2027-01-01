"""Where a commander went in some days, for the map's Exploring view (edfinder_api/journal/on_map.py).

What must hold: the jumps, the light years and the first discoveries are the year page's; a system is "not finished" only
where they opened the scanner, the game said how many bodies there are and some are in none of the member's scans, at any
time; a planet is worth a map only until somebody mapped it; more than the site reads at once is cut at a whole month and
said; and nobody reads another member's.

The journals are the flight log's (tests/helpers/my_flights.py): real systems, made-up flying, with the game's own count
of bodies PUT TOGETHER in the shape of its line. The parts marked "db" need RATINGS_V4_VALIDATION_DATABASE_URL.
"""
from __future__ import annotations

import asyncio
import datetime as dt
import json
from pathlib import Path
import uuid

from fastapi import FastAPI
import httpx
import pytest

from tests import test_journal_upload as upload  # noqa: E402 (sets the API's settings first)
from tests.test_can_claim import records  # noqa: E402
from tests.test_flight_log_database import MINUTES_APART, long_records  # noqa: E402, F401
from tests.test_journal_upload import database, journal_database  # noqa: E402, F401
from tests.test_journal_year import commander, read as read_year  # noqa: E402
from tests.test_my_samples_database import send, site  # noqa: E402, F401
from edfinder_api import changes  # noqa: E402
from edfinder_api.config import limiter  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.exobiology import scan_worth  # noqa: E402
from edfinder_api.journal import flight_log, on_map, trips  # noqa: E402
from edfinder_api.routers import journal_on_map as route, v3_journal as log_route  # noqa: E402
from tests.helpers import my_flights as f, my_journal as j  # noqa: E402
from tests.helpers.finder_seed import _prepared, plan_nodes  # noqa: E402

ADDRESS = "/api/v1/journal/on-map"
FIXTURE = Path(__file__).resolve().parents[1] / "apps/web/cypress/fixtures/journeys/exploring.json"
WATER = {"PlanetClass": "Water world", "TerraformState": "Terraformable", "MassEM": 1.0, "DistanceFromArrivalLS": 812.4}
FSS = {"ScanType": "Detailed"}
DECEMBER = on_map.Days(dt.date(2026, 12, 1), dt.date(2026, 12, 31))


def count(name: str, when: str, bodies: int, progress: float = 0.2) -> dict:
    return {"timestamp": when, "event": "FSSDiscoveryScan", "SystemName": name, "SystemAddress": f.BY_NAME[name]["id64"],
            "Progress": progress, "BodyCount": bodies, "NonBodyCount": 3}


def all_found(name: str, when: str, bodies: int) -> dict:
    return {"timestamp": when, "event": "FSSAllBodiesFound", "SystemName": name, "SystemAddress": f.BY_NAME[name]["id64"], "Count": bodies}


MINE = [*f.STORY[j.FIRST],
        # Eleven there, and they have the star and the seven planets of the evening.
        count(f.YU_P, "2026-12-20T19:15:00Z", 11), *(f.scan(f.YU_P, 31, "2026-12-20T19:25:00Z", **f.NEW, **FSS, **WATER),),
        # Only fuelled: the ship scanned the star by itself.
        count(f.UU_F, "2026-12-20T18:58:20Z", 9),
        # All of it.
        count(f.WU_F, "2026-12-20T20:23:00Z", 20), f.scan(f.WU_F, 21, "2026-12-20T20:25:00Z", **FSS),
        all_found(f.WU_F, "2026-12-20T20:30:00Z", 20)]


def chosen(lines: list[dict], days: on_map.Days, zone: str = "UTC") -> list[dict]:
    """The lines as ``LINES_SQL`` gives them: its choosing, a second time."""
    found = []
    for row in j.rows(lines):
        kept = row["payload"]
        if row["event_type"] not in on_map.KINDS or not days.first <= f.local_day(row, zone) <= days.last:
            continue
        world = row["event_type"] == "Scan" and (kept.get("TerraformState") == "Terraformable"
                                                 or str(kept.get("PlanetClass")).strip().lower() in scan_worth.WORLDS)
        found.append({
            **row, "payload": kept if row["event_type"] in flight_log.JUMPS else None,
            "body": bool({"StarType", "PlanetClass"} & set(kept)), "new": f.found_by_nobody(kept),
            "detailed": kept.get("ScanType") == "Detailed" and kept.get("DistanceFromArrivalLS") != 0,
            "star": kept.get("StarType") if kept.get("DistanceFromArrivalLS") == 0 else None, "star_type": kept.get("StarType"),
            "world": {"name": kept.get("BodyName"), "planet_class": kept.get("PlanetClass"),
                      "terraform_state": kept.get("TerraformState"), "earth_masses": kept.get("MassEM"),
                      "was_discovered": kept.get("WasDiscovered"), "was_mapped": kept.get("WasMapped"),
                      "arrival_ls": kept.get("DistanceFromArrivalLS")} if world else None})
    return found


def done(lines: list[dict]) -> dict[str, on_map.Ever]:
    """What ``EVER_SQL`` says of every system in these journals."""
    return on_map.ever_from({
        "system_id64": row["system_id64"], "event_type": row["event_type"], "body_id": row["body_id"],
        "mapped": row["payload"].get("WasMapped") is True, "bodies": row["payload"].get("BodyCount")}
        for row in j.rows(lines) if row["event_type"] in on_map.DONE
        and (row["event_type"] != "Scan" or {"StarType", "PlanetClass"} & set(row["payload"])))


def read(lines: list[dict], days: on_map.Days = DECEMBER, zone: str = "UTC", everybodys: list[dict] | None = None) -> dict:
    taken, rows = on_map.Lines(), chosen(lines, days, zone)
    taken.take(rows)
    known_before = {(one["system_id64"], one["body_id"]) for one in j.rows(lines)
                    if one["event_type"] == "Scan" and rows and one["event_timestamp"] < rows[0]["event_timestamp"]}
    before = [one for one in j.rows(lines) if one["event_type"] in flight_log.JUMPS
              and taken.jumps and one["event_timestamp"] < taken.jumps[0]["event_timestamp"]]
    return on_map.found_from(taken, before[-1] if before else None, known_before, done(everybodys or lines))


def id_of(name: str) -> str:
    return str(f.BY_NAME[name]["id64"])


# -- without a database -------------------------------------------------------------------------


@pytest.mark.parametrize("zone", ["UTC", "Europe/London", "America/Los_Angeles"])
@pytest.mark.parametrize("who", [j.FIRST, j.SECOND])
def test_it_counts_as_the_year_page_does(who, zone):
    days = on_map.Days(dt.date(2026, 1, 1), dt.date(2026, 12, 31))
    found, year = read(f.STORY[who], days, zone), read_year(f.STORY[who], "2026", zone)
    assert (found["jumps"], found["carrier_jumps"], found["light_years"]) == (year.jumps, year.carrier_jumps, round(year.light_years))
    assert found["first"]["bodies"] == len(year.first_discoveries)
    assert found["gaps"] == len(year.lines) - 1


def test_what_they_had_scanned_before_those_days_is_not_found_again():
    """Until its scan is sold the game says at every visit that nobody had found it."""
    star, = {one["BodyID"] for one in MINE if one["event"] == "Scan" and one["StarSystem"] == f.UU_F}
    before = read([*MINE, f.scan(f.UU_F, star, "2026-10-02T10:00:00Z", **f.NEW)])["first"]
    assert read(MINE)["first"]["systems"] == 2 and before["systems"] == 1
    assert id_of(f.UU_F) not in {one["system_id64"] for one in before["shown"]}


def test_not_finished_is_where_the_scanner_was_opened_and_bodies_are_left():
    found = read(MINE)["unfinished"]
    # Star, seven planets of the evening, of the eleven the game counted.
    assert found == {"systems": 1, "not_counted": 0, "not_looked_up": 0,
                     "shown": [{"system_id64": id_of(f.YU_P), "bodies": 11, "left": 3}]}
    # Without the scanner it is only a stop on the way, whatever the ship scanned by itself.
    drove_by = [one for one in MINE if one.get("ScanType") != "Detailed"] + [
        {**one, "ScanType": "AutoScan"} for one in MINE if one.get("ScanType") == "Detailed"]
    assert read(drove_by)["unfinished"]["systems"] == 0
    # Mapping a planet has the game write one more such scan of it, in the same second or the next two: no use of the scanner.
    def mapped(second: int) -> dict:
        return {"timestamp": f"2026-12-20T19:25:0{second}Z", "event": "SAAScanComplete", **f.at(f.YU_P), "BodyID": 31, "BodyName": "x",
                "ProbesUsed": 4, "EfficiencyTarget": 6}
    only_mapped = [one for one in drove_by if one["timestamp"] != "2026-12-20T19:25:00Z"]
    for after in (0, 1, 2):
        scan = f.scan(f.YU_P, 31, f"2026-12-20T19:25:0{after}Z", **f.NEW, **FSS)
        assert read([*only_mapped, mapped(0), scan])["unfinished"]["systems"] == 0, after
    # Found with the scanner and mapped later: that is one.
    found_first = [*only_mapped, f.scan(f.YU_P, 31, "2026-12-20T19:16:31Z", **f.NEW, **FSS), mapped(0), f.scan(f.YU_P, 31, "2026-12-20T19:25:01Z", **FSS)]
    assert read(found_first)["unfinished"]["systems"] == 1
    # No count of bodies in the journals: that is said, and nothing is made up.
    uncounted = [one for one in MINE if one["event"] != "FSSDiscoveryScan"]
    assert read(uncounted)["unfinished"] == {"systems": 0, "not_counted": 1, "not_looked_up": 0, "shown": []}


def test_what_was_finished_at_another_time_or_by_their_other_commander_is_finished():
    later = [f.scan(f.YU_P, body, f"2027-02-01T10:00:{body:02}Z", **FSS) for body in (36, 38, 39)]
    assert read(MINE, everybodys=[*MINE, *later[:2]])["unfinished"]["shown"][0]["left"] == 1
    assert read(MINE, everybodys=[*MINE, *later])["unfinished"]["systems"] == 0
    said = all_found(f.YU_P, "2027-02-01T10:01:00Z", 11)
    assert read(MINE, everybodys=[*MINE, said])["unfinished"]["systems"] == 0


def test_worth_a_map_until_somebody_mapped_it():
    found = read(MINE)["worth"]
    assert found["planets"] == 1
    one, = found["shown"]
    assert (one["system_id64"], one["planet_class"], one["terraformable"]) == (id_of(f.YU_P), "Water world", True)
    assert one["body_name"].startswith(f.YU_P) and round(one["adds_cr"], -4) == 2_810_000
    mapped = {"timestamp": "2026-12-20T19:40:00Z", "event": "SAAScanComplete", **f.at(f.YU_P), "BodyID": 31, "BodyName": "x",
              "ProbesUsed": 4, "EfficiencyTarget": 6}
    assert read([*MINE, mapped])["worth"]["planets"] == 0
    after = {**mapped, "timestamp": "2027-01-20T19:40:00Z"}
    assert read(MINE, everybodys=[*MINE, after])["worth"]["planets"] == 0
    # By their newest scan, in those days and after them.
    had = f.scan(f.YU_P, 31, "2026-12-21T09:00:00Z", **{**WATER, **FSS, "WasDiscovered": True, "WasMapped": True})
    assert read([*MINE, had])["worth"]["planets"] == 0
    assert read(MINE, everybodys=[*MINE, {**had, "timestamp": "2027-01-21T09:00:00Z"}])["worth"]["planets"] == 0


# Thaile HW-V e2-7, a real system: its star is a neutron star, and its planet 6 is earth-like.
THAILE = records()[31639717276]
THERE = {"StarSystem": THAILE["name"], "SystemAddress": THAILE["id64"]}


def came_to(when: str, **more) -> dict:
    """PUT TOGETHER: a jump to it."""
    return {"timestamp": when, "event": "FSDJump", **THERE, "StarPos": [THAILE["coords"][axis] for axis in "xyz"],
            "JumpDist": 30.1, "FuelUsed": 1.9, "FuelLevel": 14.1, **more}


def scanned(kind: str, when: str, **more) -> dict:
    """The real scan of a star or a planet, CHANGED to the body of this kind there."""
    body = next(one for one in THAILE["bodies"] if one.get("subType") == kind)
    return j.changed(j.STAR if body["type"] == "Star" else j.PLANET, when, **{
        **THERE, "BodyID": body["bodyId"], "BodyName": body["name"], "DistanceFromArrivalLS": body["distanceToArrival"],
        "WasDiscovered": True, "WasMapped": True, **more})


NEUTRON = scanned("Neutron Star", "2026-12-20T23:10:10Z", StarType="N")
EARTH_LIKE = scanned("Earth-like world", "2026-12-20T23:12:00Z", PlanetClass="Earthlike body", TerraformState="")


def test_a_rare_star_or_an_earth_like_they_scanned_is_named_with_its_place():
    assert read(MINE)["rare"] == {"systems": 0, "shown": []}
    ours = str(THAILE["id64"])
    found = read([*MINE, came_to("2026-12-20T23:10:00Z"), NEUTRON, EARTH_LIKE])
    assert found["rare"] == {"systems": 1, "shown": [{"system_id64": ours, "kinds": [
        {"kind": "neutron", "many": 1, "arrival": True}, {"kind": "earth-like", "many": 1, "arrival": False}]}]}
    assert (found["places"][ours]["name"], found["places"][ours]["star"]) == (THAILE["name"], "N")
    # A second one, far from where they arrive, and the same one scanned again.
    further = {**NEUTRON, "timestamp": "2026-12-20T23:13:00Z", "BodyID": 9, "DistanceFromArrivalLS": 900.5, "StarType": "DA"}
    again = {**NEUTRON, "timestamp": "2026-12-20T23:14:00Z"}
    assert read([*MINE, came_to("2026-12-20T23:10:00Z"), NEUTRON, further, again])["rare"]["shown"][0]["kinds"] == [
        {"kind": "neutron", "many": 1, "arrival": True}, {"kind": "white-dwarf", "many": 1, "arrival": False}]
    # The class that the jump gives says it too, with no scan. An ordinary star is none.
    assert read([*MINE, came_to("2026-12-20T23:10:00Z", StarClass="H")])["rare"]["shown"] == [
        {"system_id64": ours, "kinds": [{"kind": "black-hole", "many": 1, "arrival": True}]}]
    assert read([*MINE, came_to("2026-12-20T23:10:00Z", StarClass="K")])["rare"]["systems"] == 0


def test_no_more_rare_stars_than_the_map_can_show_and_the_last_first(monkeypatch):
    monkeypatch.setattr(on_map, "SHOWN_MAX", 1)
    other = {**f.arrival(f.ETA, "2026-12-20T22:16:00Z", "D")}
    found = read([*MINE, other, came_to("2026-12-20T23:10:00Z"), NEUTRON])["rare"]
    assert found["systems"] == 2 and [one["system_id64"] for one in found["shown"]] == [str(THAILE["id64"])]


def test_each_system_that_has_a_sign_has_its_place_and_star():
    found = read(MINE)
    signs = {one["system_id64"] for kind in ("first", "unfinished", "worth") for one in found[kind]["shown"]}
    assert signs == set(found["places"]) == {id_of(f.UU_F), id_of(f.YU_P)}
    place = found["places"][id_of(f.YU_P)]
    assert (place["name"], place["x"], place["star"]) == (f.YU_P, f.place(f.YU_P)[0], "F")
    # Nobody knows the way to a system with no jump to it in the journals: it is counted, and has no place.
    lost = [one for one in MINE if not (one["event"] == "FSDJump" and one["StarSystem"] == f.YU_P)]
    told = read(lost)
    assert told["unfinished"]["systems"] == 1 and id_of(f.YU_P) not in told["places"]


def test_the_way_has_times_and_a_gap_where_the_journals_have_one():
    found = read(MINE)
    assert found["gaps"] == len(found["way"]) - 1 > 0
    times = [point[3] for line in found["way"] for point in line]
    assert times == sorted(times) and times[0] == int(dt.datetime(2026, 12, 17, 21, 40, tzinfo=dt.UTC).timestamp())
    stop = flight_log.Stop
    many = on_map.way([stop(str(n), "x", dt.datetime(2026, 1, 1, tzinfo=dt.UTC) + dt.timedelta(minutes=n), "jump", 5.0,
                            (float(n % 97) * 40, float(n % 13), float(n % 89) * 40), joined=n > 0) for n in range(20_000)])
    assert 2 < sum(map(len, many)) <= on_map.POINTS_MAX
    short = on_map.way([stop(str(n), "x", None, "jump", 5.0, (float(n), 0.0, float(n)), joined=False) for n in range(20_000)])
    assert 0 < sum(map(len, short)) <= on_map.POINTS_MAX
    assert on_map.way([]) == []


def test_it_gives_the_map_no_more_signs_than_it_can_show(monkeypatch):
    monkeypatch.setattr(on_map, "SHOWN_MAX", 1)
    found = read(MINE)
    assert found["first"]["systems"] == 2 and [one["system_id64"] for one in found["first"]["shown"]] == [id_of(f.YU_P)]
    monkeypatch.setattr(on_map, "ASKED_MAX", 0)
    assert read(MINE)["unfinished"] == {"systems": 0, "not_counted": 0, "not_looked_up": 1, "shown": []}


def test_the_days_of_each_choice():
    today = dt.date(2026, 12, 20)
    trip = trips.Trip(uuid.uuid4(), uuid.uuid4(), "Out and back", dt.date(2026, 11, 8), None)
    assert on_map.days_of(on_map.THIRTY, today, None) == (dt.date(2026, 11, 21), today)
    assert on_map.days_of("2025", today, None) == (dt.date(2025, 1, 1), dt.date(2025, 12, 31))
    assert on_map.days_of("2026", today, None) == (dt.date(2026, 1, 1), dt.date(2026, 12, 21))
    assert on_map.days_of(str(trip.trip_id), today, trip) == (trip.first_day, today)


class Pool:
    """Answers the months it is asked with these, and the rest with nothing."""

    def __init__(self, answers: dict[dt.date, object], before: dict | None = None):
        self.answers, self.asked, self.before = answers, [], before
        self.looked_up: set[tuple[str, str]] = set()

    def acquire(self):
        return self

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return None

    async def fetch(self, statement, *values, timeout):
        if statement == flight_log.SCANNED_BEFORE_SQL:
            self.looked_up |= set(zip(values[2], values[3], strict=True))
        if statement != on_map.LINES_SQL:
            return []
        self.asked.append(values[3])
        answer = self.answers.get(values[3], [])
        if isinstance(answer, Exception):
            raise answer
        return answer

    async def fetchrow(self, statement, *values, timeout):
        return self.before if self.before and self.before["event_timestamp"] < values[3] else None


def test_more_than_is_read_at_once_is_cut_at_a_whole_month_from_the_newest_back(monkeypatch):
    november, december = on_map.Days(dt.date(2026, 11, 1), dt.date(2026, 11, 30)), DECEMBER
    both = {november.first: chosen([f.jump(f.HOME, f.ETA, "2026-11-20T10:00:00Z")], november), december.first: chosen(MINE, december)}
    days = on_map.Days(dt.date(2026, 10, 15), dt.date(2026, 12, 31))

    def asked(pool: Pool) -> on_map.Found:
        return asyncio.run(on_map._read(pool, uuid.uuid4(), uuid.uuid4(), days, "UTC"))

    pool = Pool(both)
    found = asked(pool)
    assert pool.asked == [december.first, november.first, days.first]
    jumps = read(MINE)["jumps"]
    assert (found.from_day, found.answer["jumps"]) == (days.first, jumps + 1)
    monkeypatch.setattr(on_map, "JUMPS_MAX", jumps)
    found = asked(Pool(both))
    assert (found.from_day, found.answer["jumps"]) == (december.first, jumps)
    monkeypatch.undo()
    # A month that takes too long: what was read before it stands.
    hurried = asked(Pool({**both, november.first: TimeoutError()}))
    assert hurried.from_day == december.first and hurried.hurried and not found.hurried
    monkeypatch.setattr(on_map, "ENOUGH_SECONDS", -1.0)
    pool = Pool(both)
    assert asked(pool).from_day == december.first and pool.asked == [december.first]
    monkeypatch.undo()
    with pytest.raises(TimeoutError):
        asked(Pool({december.first: TimeoutError()}))


def test_every_new_body_of_a_short_time_is_looked_up_whatever_month_it_is_in():
    """Thirty days can begin on the last day of a month: what was found before them may be scanned again in the next."""
    november, december = on_map.Days(dt.date(2026, 11, 30), dt.date(2026, 11, 30)), on_map.Days(dt.date(2026, 12, 1), dt.date(2026, 12, 29))
    pool = Pool({november.first: chosen([f.jump(f.HOME, f.ETA, "2026-11-30T20:00:00Z")], november), december.first: chosen(MINE, december)})
    asyncio.run(on_map._read(pool, uuid.uuid4(), uuid.uuid4(), on_map.Days(november.first, december.last), "UTC"))
    new = {(one["system_id64"], one["body_id"]) for one in chosen(MINE, december) if one["new"] and one["body"]}
    assert len(new) == 9 and pool.looked_up == new


def test_of_more_than_62_days_it_says_from_when_on_a_body_may_have_been_known(monkeypatch):
    """What they scanned after that is not looked up, so that a year is not one look for each body."""
    year = on_map.Days(dt.date(2026, 10, 1), dt.date(2026, 12, 31))
    first, last = on_map.Days(year.first, dt.date(2026, 10, 31)), on_map.Days(dt.date(2026, 12, 1), year.last)
    def ask(began: str, *more: dict) -> dict:
        begun = chosen([f.jump(f.HOME, f.ETA, began)], first)
        answers = {first.first: begun, last.first: chosen([*MINE, *more], last)}
        return asyncio.run(on_map._read(Pool(answers), uuid.uuid4(), uuid.uuid4(), year, "UTC")).answer["first"]
    assert ask("2026-10-10T20:00:00Z")["looked_up_to"] == dt.datetime(2026, 12, 11, 20, tzinfo=dt.UTC)
    # Every new body is of the first 62 days: each was looked up, so nothing has to be said.
    assert ask("2026-10-30T20:00:00Z")["looked_up_to"] is None
    # Nor of one that was looked up and is scanned a second time later.
    assert ask("2026-10-30T20:00:00Z", f.scan(f.YU_P, 33, "2026-12-31T20:30:00Z", **f.NEW))["looked_up_to"] is None


def test_with_no_jump_in_those_days_they_are_where_the_last_one_took_them():
    days = on_map.Days(dt.date(2026, 12, 21), dt.date(2026, 12, 21))
    here = chosen([f.scan(f.YU_P, 33, "2026-12-21T10:00:00Z", **f.NEW, **FSS)], days)
    last, = [one for one in j.rows([f.jump(f.ETA, f.YU_P, "2026-12-20T23:00:00Z")])]
    answer = asyncio.run(on_map._read(Pool({days.first: here}, last), uuid.uuid4(), uuid.uuid4(), days, "UTC")).answer
    assert (answer["jumps"], answer["way"], answer["first"]["systems"]) == (0, [], 1)
    assert answer["places"][id_of(f.YU_P)]["name"] == f.YU_P


def test_a_trip_is_read_for_whoever_flew_it(monkeypatch):
    first, second = uuid.uuid4(), uuid.uuid4()
    both = [{"commander_id": first, "journal_fid": j.FIDS[j.FIRST]}, {"commander_id": second, "journal_fid": j.FIDS[j.SECOND]}]
    trip = trips.Trip(uuid.uuid4(), second, "One evening", dt.date(2026, 11, 30), dt.date(2026, 11, 30))
    read_for = []

    async def mine(*_):
        return both

    async def listed(*_):
        return [trip]

    async def ready(_):
        return True

    async def in_zone(_, zone, statement, values):
        return zone, [{"today": dt.date(2026, 12, 20), "first_day": dt.date(2026, 11, 1), "last_day": dt.date(2026, 12, 20)}]

    async def found(_, key):
        read_for.append((key[1], key[2]))
        return on_map.Found(key[2].first, {})
    monkeypatch.setattr(on_map, "verified_commanders", mine)
    monkeypatch.setattr(trips, "listed", listed)
    monkeypatch.setattr(trips, "ready", ready)
    monkeypatch.setattr(flight_log, "_in_zone", in_zone)
    monkeypatch.setattr(on_map, "_found", found)

    def ask(span: str, commander: str) -> dict:
        return asyncio.run(on_map.on_map(Pool({}), uuid.uuid4(), span, commander, "UTC"))
    # The page goes by the first one, and the trip is the second one's.
    told = ask(str(trip.trip_id), j.FIDS[j.FIRST])
    assert told["commander"] == j.FIDS[j.SECOND] and read_for == [(second, (trip.first_day, trip.last_day))]
    assert [one["trip_id"] for one in told["trips"]] == [str(trip.trip_id)]
    # Any other days are those of the one that is asked for, without the other's trips.
    told = ask(on_map.THIRTY, j.FIDS[j.FIRST])
    assert (told["commander"], told["trips"], read_for[-1][0]) == (j.FIDS[j.FIRST], [], first)


def test_it_is_kept_for_the_day_and_five_minutes_or_an_hour_while_they_fly(monkeypatch):
    clock, asked, hurry = [1_000.0], [], [False]

    async def reads(pool, *key):
        asked.append(key)
        return on_map.Found(key[2].first, {"jumps": len(asked)}, hurry[0])
    monkeypatch.setattr(on_map.time, "monotonic", lambda: clock[0])
    monkeypatch.setattr(on_map, "_read", reads)
    monkeypatch.setattr(on_map, "_kept", on_map.OrderedDict())
    who, one = uuid.uuid4(), uuid.uuid4()
    month, year = (on_map.Days(dt.date(2026, 12, 20) - dt.timedelta(days=days), dt.date(2026, 12, 20)) for days in (29, 353))

    async def now(days):
        return (await on_map._found(None, (who, one, days, "UTC"))).answer["jumps"]

    async def run():
        monkeypatch.setattr(on_map, "_reading", asyncio.Lock())
        assert await asyncio.gather(now(month), now(month)) == [1, 1]
        assert await now(year) == 2
        clock[0] += 3_000
        assert (await now(month), await now(year)) == (1, 2)
        changes.tell(who, changes.FLOWN)
        assert (await now(month), await now(year)) == (3, 2)
        clock[0] += 700
        assert await now(year) == 4
        # Cut for taking too long: five minutes, though nothing is new.
        hurry[0] = True
        assert await now(DECEMBER) == 5
        clock[0] += 200
        assert await now(DECEMBER) == 5
        clock[0] += 200
        assert await now(DECEMBER) == 6
    asyncio.run(run())


def test_it_never_takes_longer_than_its_limit(monkeypatch):
    async def reads(pool, *key):
        await asyncio.sleep(5)
    monkeypatch.setattr(on_map, "_read", reads)
    monkeypatch.setattr(on_map, "_kept", on_map.OrderedDict())
    monkeypatch.setattr(on_map, "ALL_SECONDS", 0.01)

    async def run():
        monkeypatch.setattr(on_map, "_reading", asyncio.Lock())
        with pytest.raises(TimeoutError):
            await on_map._found(None, (uuid.uuid4(), uuid.uuid4(), DECEMBER, "UTC"))
        # And the next one is let in.
        assert not on_map._reading.locked() and not on_map._kept
    asyncio.run(run())


# -- what the page's own tests are given ---------------------------------------------------------


def recorded() -> dict:
    """The evening as the map is given it, in a trip of the same days."""
    return route.JournalOnMap(
        span=on_map.THIRTY, commander=j.FIDS[j.FIRST], years=[2026],
        trips=[{"trip_id": "00000000-0000-4000-8000-000000000021", "name": "Out to Eta Carinae", "first_day": "2026-12-17", "last_day": None}],
        found={"first_day": "2026-11-21", "last_day": "2026-12-20", "from_day": "2026-11-21", **read(MINE)},
    ).model_dump(mode="json")


def test_the_pages_fixture_is_what_the_site_says():
    """To record it again:
    PYTHONPATH=apps/api/src:apps/importer/src python -m tests.test_journal_on_map
    and then Prettier over the file."""
    assert json.loads(FIXTURE.read_text(encoding="utf-8")) == recorded()


# -- through the address -------------------------------------------------------------------------


@pytest.fixture
def flown(site, monkeypatch):  # noqa: F811
    monkeypatch.setattr(route, "get_request_user", lambda request: log_route.get_request_user(request))
    monkeypatch.setattr(on_map, "_kept", on_map.OrderedDict())
    monkeypatch.setattr(on_map, "_reading", asyncio.Lock())
    send(site, {j.FIRST: MINE, j.SECOND: f.STORY[j.SECOND]})
    return site


def asked(connection, *questions: dict, headers=None) -> list:
    async def run():
        pool = await upload.the_apis_own_pool(connection)
        app = FastAPI()
        app.state.limiter = limiter
        app.include_router(route.router)
        app.dependency_overrides[get_pool] = lambda: pool
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://journal.test") as client:
                return [await client.get(ADDRESS, params=params, headers=upload.me() if headers is None else headers)
                        for params in questions]
        finally:
            await pool.close()
    return asyncio.run(run())


@pytest.mark.db
@pytest.mark.parametrize("zone", ["UTC", "Europe/London", "America/Los_Angeles"])
def test_the_site_reads_what_the_same_lines_give_without_a_database(flown, zone):
    year = on_map.Days(dt.date(2026, 1, 1), dt.date(2026, 12, 31))
    everybodys = [*MINE, *f.STORY[j.SECOND]]
    for who, lines in ((j.FIRST, MINE), (j.SECOND, f.STORY[j.SECOND])):
        got, = asked(flown, {"span": "2026", "commander": j.FIDS[who], "time_zone": zone})
        assert got.status_code == 200 and got.headers["cache-control"] == "private, no-store", got.text
        told = got.json()
        assert (told["commander"], told["years"][0], told["trips"]) == (j.FIDS[who], 2026, [])
        want = route.OnMapFound(first_day=year.first, last_day=year.last, from_day=year.first,
                                **read(lines, year, zone, everybodys)).model_dump(mode="json")
        for name in want.keys() - {"last_day"}:
            assert told["found"][name] == want[name], name


@pytest.mark.db
def test_a_trip_is_read_by_its_own_days_and_commander(flown):
    trip = uuid.uuid4()
    flown.execute(
        "INSERT INTO v3_private.trip (trip_id, owner_account_id, commander_id, name, first_day, last_day) "
        "VALUES (%s, %s, %s, 'One evening', '2026-12-20', '2026-12-20')", (trip, upload.MINE, commander(flown)))
    # Whoever the page goes by: it is the first one's trip.
    got, thirty = asked(flown, {"span": str(trip), "commander": j.FIDS[j.SECOND]}, {"span": "30-days"})
    told = got.json()
    assert (told["commander"], told["found"]["first_day"], told["found"]["last_day"]) == (j.FIDS[j.FIRST], "2026-12-20", "2026-12-20")
    day = on_map.Days(dt.date(2026, 12, 20), dt.date(2026, 12, 20))
    assert told["found"]["jumps"] == read(MINE, day)["jumps"] > 0
    assert told["trips"] == [{"trip_id": str(trip), "name": "One evening", "first_day": "2026-12-20", "last_day": "2026-12-20"}]
    assert thirty.status_code == 200
    # Nobody else can open it, nor learn that it is there.
    assert [one.status_code for one in asked(flown, {"span": str(trip)}, headers=upload.them())] == [404]


@pytest.mark.db
def test_nobody_reads_another_members(flown):
    theirs, not_theirs = asked(flown, {"span": "2026"}, {"span": "2026", "commander": j.FIDS[j.FIRST]}, headers=upload.them())
    told = theirs.json()
    assert theirs.status_code == 200 and (told["found"] is None or told["found"]["jumps"] == 0)
    assert not_theirs.status_code == 404
    nobody, = asked(flown, {"span": "2026"}, headers={"X-Test-Account": ""})
    assert nobody.status_code == 401
    assert [one.status_code for one in asked(flown, {"span": "26"}, {"span": "1999"}, {"span": "x" * 36}, {"commander": "me"})] == [422] * 4


@pytest.mark.db
@pytest.mark.parametrize("mode", ["force_generic_plan", "force_custom_plan"])
def test_only_those_days_and_those_systems_are_read(long_records, mode):  # noqa: F811
    """60,000 lines each of two members: a day reads its own, and a system only what was done there."""
    long_records.execute("SELECT set_config('plan_cache_mode', %s, true)", (mode,))
    me, day = upload.MINE, dt.date(2026, 6, 15)
    by_time = {"journal_event_commander_time_idx", "journal_event_owner_time_idx"}
    by_system = {"journal_event_system_idx", "journal_event_body_idx"}
    systems = [str(1_000 + n) for n in range(40, 140)]
    for statement, values, indexes, most in (
            (on_map.LINES_SQL, [me, me, list(on_map.KINDS), day, day, "Europe/London", 130_001, list(scan_worth.WORLDS)],
             by_time, 27 * 60 // MINUTES_APART + 20),
            (on_map.WHEN_SQL, [me, me, "Europe/London"], by_time, 20),
            # Seven lines in each of these systems.
            (on_map.EVER_SQL, [me, systems, list(on_map.DONE)], by_system, 7 * len(systems) + 20)):
        found = _prepared(long_records, statement, values, "EXPLAIN (ANALYZE, FORMAT JSON) ")[0][0]
        nodes = list(plan_nodes((json.loads(found) if isinstance(found, str) else found)[0]["Plan"]))
        assert "Seq Scan" not in {node["Node Type"] for node in nodes}
        looks = [node for node in nodes if node.get("Index Name")]
        assert looks and {node["Index Name"] for node in looks} <= indexes, looks
        read_ = sum((node["Actual Rows"] + node.get("Rows Removed by Filter", 0)) * node["Actual Loops"] for node in looks)
        assert 0 < read_ <= most, (read_, looks)


if __name__ == "__main__":
    FIXTURE.write_text(json.dumps(recorded(), indent=2) + "\n", encoding="utf-8")
