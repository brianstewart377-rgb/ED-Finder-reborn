"""A year or a month of a member's own (edfinder_api/journal/year.py).

What must hold: it says what the days of the flight log say together, and what a
trip over the same days says; two commanders are one member, and a system both were
at is one; a gap in the journals is a gap in the line; and nobody reads another
member's.

The journals are the flight log's (tests/helpers/my_flights.py): real systems,
made-up flying. The last part looks only at how PostgreSQL goes about it.

The parts marked "db" need RATINGS_V4_VALIDATION_DATABASE_URL, like the other
database tests.
"""
from __future__ import annotations

import asyncio
from datetime import date
import json
from pathlib import Path
import uuid

from fastapi import FastAPI
import httpx
import pytest

from tests import test_journal_upload as upload  # noqa: E402 (sets the API's settings first)
from tests.test_flight_log_database import MINUTES_APART, long_records  # noqa: E402, F401
from tests.test_journal_upload import database, journal_database  # noqa: E402, F401
from tests.test_my_samples_database import FIDS, send, site  # noqa: E402, F401
from edfinder_api import changes  # noqa: E402
from edfinder_api.config import limiter  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.exobiology import before_them, my_samples  # noqa: E402
from edfinder_api.exobiology.codex_pictures import Picture  # noqa: E402
from edfinder_api.journal import flight_log, year  # noqa: E402
from edfinder_api.routers import journal_year as route, v3_journal as log_route  # noqa: E402
from edfinder_api.routers.exobiology_codex_pictures import said  # noqa: E402
from tests.helpers import my_flights as f, my_journal as j  # noqa: E402
from tests.helpers.finder_seed import _prepared, plan_nodes  # noqa: E402

YEAR = "/api/v1/journal/year/"
FIXTURE = Path(__file__).resolve().parents[1] / "apps/web/cypress/fixtures/journeys/year.json"
MINE, SECONDS = f.STORY[j.FIRST], f.STORY[j.SECOND]


def chosen(lines: list[dict], days: year.Days, zone: str = "UTC") -> list[dict]:
    """The lines as ``LINES_SQL`` gives them: its choosing, a second time."""
    found = []
    for row in j.rows(lines):
        day, kept = f.local_day(row, zone), row["payload"]
        if row["event_type"] in year.KINDS and days.first <= day <= days.last:
            found.append({
                **row, "day": day, "body": bool({"StarType", "PlanetClass"} & set(kept)),
                "new": f.found_by_nobody(kept),
                "payload": None if row["event_type"] in ("Scan", "SAAScanComplete") else kept})
    return found


def planets(lines: list[dict], places: set[year.Place]) -> list[dict]:
    """What ``before_them.WALKED_SQL`` gives for the planets they stood on."""
    found = []
    for system, body in sorted(places):
        here = [one for one in j.rows(lines) if (one["system_id64"], one["body_id"]) == (system, body)]
        words = [one for one in here if one["event_type"] == "Scan" and isinstance(one["payload"].get("WasFootfalled"), bool)]
        down = [one for one in here if one["event_type"] in ("ScanOrganic", "Touchdown") or (
            one["event_type"] == "Disembark" and one["payload"].get("OnPlanet") is True)]
        found.append({"system_id64": system, "body_id": body,
                      "was_walked": words[0]["payload"]["WasFootfalled"] if words else None,
                      "was_walked_at": words[0]["event_timestamp"] if words else None,
                      "been_down_at": down[0]["event_timestamp"] if down else None})
    return found


def read(lines: list[dict], period: str, zone: str = "UTC") -> year.Part:
    """What ``year._read`` gives for these journals."""
    days, taken = year.days_of(period), year.Lines()
    known_before: set[year.Place] = set()
    for month in year.months(days):
        rows = chosen(lines, month, zone)
        begun = taken.read_to
        taken.take(rows)
        if rows and begun is None:
            known_before = {(one["system_id64"], one["body_id"]) for one in j.rows(lines)
                            if one["event_type"] == "Scan" and one["event_timestamp"] < rows[0]["event_timestamp"]}
    before = [one for one in j.rows(lines) if one["event_type"] in flight_log.JUMPS
              and taken.jumps and one["event_timestamp"] < taken.jumps[0]["event_timestamp"]]
    walked = planets(lines, taken.stood)
    worth = my_samples.Read({}, {}, {}, (), walked=before_them.walked_from(walked))
    samples = [(one, my_samples.worth_of([one], worth), my_samples.is_least([one], worth))
               for one in my_samples.carried(taken.organic).samples]
    return year.part_from(taken, before[-1] if before else None, known_before, samples, walked, days)


# -- without a database -------------------------------------------------------------------------


@pytest.mark.parametrize("zone", ["UTC", "Europe/London", "America/Los_Angeles"])
@pytest.mark.parametrize("lines", [MINE, SECONDS], ids=["first", "second"])
def test_a_year_says_what_a_trip_over_the_same_days_says(lines, zone):
    found, trip = read(lines, "2026", zone), f.read_trip(lines, "2026-01-01", "2026-12-31", zone)
    assert (found.jumps, len(found.systems)) == (trip["jumps"], trip["systems"])
    assert (round(found.light_years, 1), round(found.carried_ly, 1)) == (trip["light_years"], trip["carried_ly"])
    assert found.carrier_jumps == trip["carrier_jumps"] == sum(one["event"] == "CarrierJump" for one in lines)
    assert (found.bodies, len(found.first_discoveries)) == (trip["bodies_scanned"], trip["first_discoveries"])
    assert (len(found.samples), sum(one[3] for one in found.samples)) == (trip["samples"], trip["sampled_cr"])
    assert found.sold_samples_cr + found.sold_scans_cr == trip["earned_cr"] > 0


def test_the_months_of_a_year_are_the_year_and_a_day_is_in_one_of_them():
    months = [read(MINE, f"2026-{month:02}") for month in range(1, 13)]
    whole = read(MINE, "2026")
    assert sum(one.jumps for one in months) == whole.jumps == months[-1].jumps == 9
    days = [day for month in year.months(year.days_of("2024")) for day in (month.first, month.last)]
    assert days[:4] == [date(2024, 1, 1), date(2024, 1, 31), date(2024, 2, 1), date(2024, 2, 29)]
    assert len(days) == 24 and days[-1] == date(2024, 12, 31)
    assert year.days_of("2026-12") == (date(2026, 12, 1), date(2026, 12, 31))


def test_the_best_day_is_the_one_with_the_most_worth_of_samples_and_else_the_farthest_flown():
    day, came_to = year.best_day(read(MINE, "2026").days)
    # Six jumps that day, and one of them was the carrier's.
    assert (day, came_to.samples, came_to.jumps) == (date(2026, 12, 20), 3, 5)
    assert came_to.worth_cr == 5 * 19_010_800 + 7_774_700 + 2_352_400
    short, long = year.Day(light_years=40.0, jumps=9), year.Day(light_years=900.0, jumps=2)
    assert year.best_day({date(2026, 5, 1): short, date(2026, 5, 2): long})[0] == date(2026, 5, 2)
    assert year.best_day({}) is None


def test_what_a_carrier_carried_them_is_apart_and_makes_no_day_the_best():
    flying = [f.jump(f.ETA, f.UU_F, "2026-02-10T18:00:00Z"), f.jump(f.UU_F, f.JO_N, "2026-02-10T18:10:00Z")]
    # The day after they rode a carrier, much farther than they had flown, and flew one jump.
    away = {**f.carrier_jump(f.ETA, "2026-02-11T12:00:00Z"), "StarSystem": "Away", "SystemAddress": 7,
            "StarPos": [x + 200 for x in f.place(f.ETA)]}
    aboard = [away, f.carrier_jump(f.ETA, "2026-02-11T14:00:00Z")]
    last = f.jump(f.ETA, f.UU_F, "2026-02-11T19:00:00Z")
    both = read([*flying, *aboard, last], "2026-02")
    flown = sum(one["JumpDist"] for one in (*flying, last))
    assert (both.jumps, both.carrier_jumps) == (5, 2)
    assert both.light_years == pytest.approx(flown) and both.carried_ly > 600 > both.light_years
    day, came_to = year.best_day(both.days)
    assert (day, came_to.jumps) == (date(2026, 2, 10), 2)
    assert both.days[date(2026, 2, 11)].jumps == 1
    # A month in which they only rode: no light year flown, and no best day.
    only = read(aboard, "2026-02")
    assert (only.jumps, only.carrier_jumps, only.light_years) == (2, 2, 0) and only.carried_ly > 300
    assert year.best_day(only.days) is None
    told = year.answer("2026-02", "UTC", [], None, {"one": both, "two": only}, {}, None)
    assert (told["jumps"], told["carrier_jumps"]) == (7, 4)
    assert (told["light_years"], told["carried_ly"]) == (round(flown), round(both.carried_ly + only.carried_ly))
    # A day with a sample and no flying is as good as any.
    sampled = read([*aboard, j.sampled("Stratum Tectonicas", j.YU_P_D4, "2026-02-11T20:00:00Z")], "2026-02")
    assert year.best_day(sampled.days)[1].samples == 1


def test_the_best_day_says_when_its_samples_may_pay_more():
    def is_least(**said) -> bool:
        lines = [j.sampled("Stratum Tectonicas", j.YU_P_D4, "2025-03-01T12:30:00Z", **said)]
        return year.best_day(read(lines, "2025").days)[1].is_least
    # In 2025 the game did not say whether the first-time bonus was there.
    assert is_least() and not is_least(logged=False) and not is_least(logged=True)


def test_the_samples_are_from_the_planets_they_were_taken_on_and_from_no_other():
    walks = [{"timestamp": f"2026-03-01T1{hour}:00:00Z", "event": "Disembark", **f.at(f.YU_P), "BodyID": body,
              "OnPlanet": True, "OnStation": False} for hour, body in enumerate((33, 34, 37))]
    lines = [*walks, j.sampled("Stratum Tectonicas", j.YU_P_D4, "2026-03-01T18:00:00Z"),
             j.sampled("Bacterium Aurasus", j.YU_P_D4, "2026-03-01T18:30:00Z"),
             # Begun and not finished.
             j.sampled("Frutexa Acus", j.WU_F_A2, "2026-03-01T19:00:00Z", "Log")]
    mine = read(lines, "2026")
    assert (len(mine.samples), len(mine.sampled_on), len(mine.walked)) == (2, 1, 5)
    # Two commanders on one planet were on one planet.
    told = year.answer("2026", "UTC", [], None, {"one": mine, "two": read(lines, "2026-03")}, {}, None)
    assert (told["samples"], told["sampled_on"], told["walked"]) == (4, 1, 5)


def test_in_an_old_system_nothing_was_first_found():
    found = read(f.an_old_system("2026-01-20"), "2026-01")
    assert (found.bodies, found.first_discoveries) == (3, set())


def test_the_farthest_place_is_from_sol_and_one_they_flew_to():
    far = read(MINE, "2026").farthest
    reached = {f.ETA, f.UU_F, f.JO_N, f.YU_P, f.WU_F, f.YR_U}
    away = {name: sum(axis * axis for axis in f.place(name)) ** 0.5 for name in reached}
    assert far.system_name == max(away, key=away.__getitem__) and far.light_years == pytest.approx(away[far.system_name])


def test_a_scan_from_the_year_before_is_no_first_discovery_of_this_one():
    again = [j.changed(one, one["timestamp"].replace("2026-12", "2027-01")) for one in MINE if one["event"] in ("Scan", "FSDJump")]
    assert read(again, "2027").first_discoveries == read(MINE, "2026").first_discoveries
    assert len(read(MINE, "2026").first_discoveries) == 9
    assert read([*MINE, *again], "2027").first_discoveries == set()


def test_who_was_first_to_walk_there_is_what_their_own_first_scan_says():
    # Nobody had been on one, somebody on another, and of the third the game did not say.
    lines = [j.scanned(j.YU_P_D4, "2026-03-01T12:00:00Z", WasFootfalled=False),
             j.sampled("Stratum Tectonicas", j.YU_P_D4, "2026-03-01T12:30:00Z"),
             j.scanned(j.YU_P_D4, "2026-03-02T12:00:00Z", WasFootfalled=True),
             j.scanned(j.WU_F_A2, "2026-03-03T12:00:00Z", WasFootfalled=True),
             j.sampled("Frutexa Acus", j.WU_F_A2, "2026-03-03T12:30:00Z"),
             j.scanned(j.YR_U_3, "2026-03-04T12:00:00Z", WasFootfalled=None),
             j.sampled("Concha Labiata", j.YR_U_3, "2026-03-04T12:30:00Z")]
    found = read(lines, "2026")
    assert found.walked_first == {j.YU_P_D4[:1] + (str(j.YU_P_D4[1]),)}
    assert found.walked_unknown == {j.YR_U_3[:1] + (str(j.YR_U_3[1]),)} and len(found.walked) == 3
    # Down there again the year after is no second first.
    more = [*lines, j.sampled("Bacterium Aurasus", j.YU_P_D4, "2027-03-01T12:30:00Z")]
    assert read(more, "2027").walked_first == set() and len(read(more, "2027").walked) == 1


def test_two_commanders_are_one_member_and_a_place_both_were_at_is_one():
    each = [read(lines, "2026") for lines in f.BOTH.values()]
    whole = year.together(each)
    assert whole.jumps == sum(one.jumps for one in each) == 11
    assert len(whole.systems) == 6 < sum(len(one.systems) for one in each)
    assert whole.days[date(2026, 12, 20)].jumps == sum(one.days[date(2026, 12, 20)].jumps for one in each)
    assert whole.read_to == max(one.read_to for one in each)
    assert year.together(each[:1]) is each[0]


def test_two_who_fly_side_by_side_find_a_star_once():
    # The game says to each of them that nobody had found it.
    mine, theirs = (year.Part(first_discoveries=set(found)) for found in (
        [("1", "0"), ("1", "4")], [("1", "4"), ("2", "0")]))
    assert year.together([mine, theirs]).first_discoveries == {("1", "0"), ("1", "4"), ("2", "0")}
    assert mine.first_discoveries == {("1", "0"), ("1", "4")}


def stops(*steps: tuple[float, float, bool]) -> list[flight_log.Stop]:
    return [flight_log.Stop(str(n), f"System {n}", None, "jump", 5.0, (x, 7.0, z), joined=joined)
            for n, (x, z, joined) in enumerate(steps)]


def test_a_gap_in_the_journals_is_a_gap_in_the_line_and_what_cannot_be_seen_is_left_out():
    assert year.lines_of(stops((0, 0, False), (100, 5, True), (9_000, 0, False), (9_100, 50, True))) == [
        [(0, 0), (100, 5)], [(9_000, 0), (9_100, 50)]]
    # Seven thousand light years wide: ten of them are less than a dot. The last is always there.
    line, = year.lines_of(stops((0, 0, False), (3, 4, True), (400, 0, True), (6_999, 0, True), (7_000, 0, True)))
    assert line == [(0, 0), (400, 0), (6_999, 0), (7_000, 0)] or line == [(0, 0), (400, 0), (7_000, 0)]
    many = year.lines_of(stops(*((float(n % 97) * 40, float(n % 89) * 40, n > 0) for n in range(20_000))))
    assert sum(map(len, many)) <= year.POINTS_MAX
    apart = year.lines_of(stops(*((float(n), float(n), False) for n in range(20_000))))
    assert 0 < sum(map(len, apart)) <= year.POINTS_MAX
    assert year.lines_of([]) == [] == year.lines_of([flight_log.Stop("1", "Nowhere", None, "jump")])


def picture(code: str) -> Picture:
    return Picture(code, "Test Photographer", "0" * 16)


def test_life_is_told_by_kind_with_a_picture_of_what_there_was_most_of():
    samples = [("stratum_07", "stratum_07_k", None, 95), ("stratum_07", "stratum_07_f", None, 95),
               ("stratum_07", "stratum_07_k", None, 95), ("stratum_02", "stratum_02_k", None, 2),
               ("bacterial_01", "bacterial_01_k", None, 1), ("", "", "Something new", 0)]
    told = year.life(samples, {one: picture(one) for one in ("stratum_07_f", "stratum_07_k", "stratum_02_k")})
    assert [(one["name"], one["samples"], one["worth_cr"]) for one in told] == [
        ("Stratum", 4, 287), ("Bacterium", 1, 1), ("Something", 1, 0)]
    assert told[0]["species"] == [{"name": "Stratum Tectonicas", "samples": 3}, {"name": "Stratum Paleas", "samples": 1}]
    assert told[0]["picture"].code == "stratum_07_k" and told[1]["picture"] is None
    # In another colour where there is none in theirs.
    assert year.life(samples, {"stratum_07_f": picture("stratum_07_f")})[0]["picture"].code == "stratum_07_f"


def test_it_is_kept_for_the_day_and_an_hour_while_they_fly(monkeypatch):
    clock, asked = [1_000.0], []

    async def reads(pool, account_id, commander_id, days, zone):
        asked.append(days)
        return year.Part(jumps=len(asked))
    monkeypatch.setattr(year.time, "monotonic", lambda: clock[0])
    monkeypatch.setattr(year, "_read", reads)
    monkeypatch.setattr(year, "_kept", year.OrderedDict())
    who, one = uuid.uuid4(), uuid.uuid4()

    async def now(period="2026", flown=("2026-12-20", "2026-12-19")):
        return (await year._part(None, who, one, period, "UTC", flown)).jumps

    async def run():
        assert await asyncio.gather(now(), now()) == [1, 1]
        clock[0] += 3 * 3_600
        assert await now() == 1
        changes.tell(who, changes.FLOWN)
        assert await now() == 2
        # New lines every two minutes: the next time is in an hour.
        changes.tell(who, changes.FLOWN)
        clock[0] += 3_500
        assert await now() == 2
        clock[0] += 200
        assert await now() == 3
        clock[0] += 25 * 3_600
        assert await now() == 4
        assert await now("2025") == 5 and await now() == 4
        # Five minutes later they have uploaded what was missing: that is read at once.
        clock[0] += 300
        changes.tell(who, changes.FLOWN)
        more = ("2026-12-20", "2026-12-19", "2026-01-03")
        assert await now() == 4
        assert await now(flown=more) == 6 and await now(flown=more) == 6
    asyncio.run(run())


# -- what the page's own tests are given ---------------------------------------------------------

ZONE = "Europe/London"
# Real systems, and who lives there is made up as the builds are.
BUILT = {"builds": 5, "ports": 2, "tonnes": 214_330, "people": 1_284_500, "systems": [
    {"system_id64": "6131166483162", "system_name": "LP 634-1", "builds": 4, "ports": 2,
     "names": ["Test Site 1", "Test Site 2", "Test Site 3", "Test Site 4"], "people": 1_284_500},
    {"system_id64": "13865093965225", "system_name": "LHS 1047", "builds": 1, "ports": 0, "names": ["Test Site 5"], "people": None}]}


def recorded() -> dict:
    """The story's year, for both commanders and for the first, and a year with nothing in it."""
    commanders = [{"commander_id": str(who), "journal_fid": j.FIDS[who], "name": name,
                   "days": f.read_days(f.STORY[who], ZONE)}
                  for who, name in ((j.FIRST, "Test Commander One"), (j.SECOND, "Test Commander Two"))]

    def told(period: str, *whose: uuid.UUID) -> dict:
        found = year.answer(period, ZONE, commanders, whose[0] if len(whose) == 1 else None, {
            str(who): read(f.STORY[who], period, ZONE) for who in whose}, {}, BUILT if period == "2026" else None)
        return route.JournalYear(**{**found, "life": [{**one, "picture": said(one["picture"])} for one in found["life"]]}
                                 ).model_dump(mode="json")
    return {"everybody": told("2026", j.FIRST, j.SECOND), "first": told("2026", j.FIRST),
            "november": told("2026-11", j.SECOND)}


def test_the_pages_fixture_is_what_the_site_says():
    """To record it again:
    PYTHONPATH=apps/api/src:apps/importer/src python -m tests.test_journal_year
    and then Prettier over the file."""
    assert json.loads(FIXTURE.read_text(encoding="utf-8")) == recorded()


# -- through the address -------------------------------------------------------------------------


@pytest.fixture
def flown(site, monkeypatch):  # noqa: F811
    monkeypatch.setattr(route, "get_request_user", lambda request: log_route.get_request_user(request))
    monkeypatch.setattr(year, "_kept", year.OrderedDict())
    monkeypatch.setattr(year, "_reading", asyncio.Lock())
    send(site, f.STORY)
    return site


def asked(connection, *questions: tuple[str, dict], headers=None) -> list:
    async def run():
        pool = await upload.the_apis_own_pool(connection)
        app = FastAPI()
        app.state.limiter = limiter
        app.include_router(route.router)
        app.dependency_overrides[get_pool] = lambda: pool
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://journal.test") as client:
                return [await client.get(YEAR + period, params=params, headers=upload.me() if headers is None else headers)
                        for period, params in questions]
        finally:
            await pool.close()
    return asyncio.run(run())


def commander(connection, who: uuid.UUID = j.FIRST) -> str:
    return str(connection.execute(
        "SELECT commander_id FROM v3_identity.commander_external_identity WHERE subject = %s", (FIDS[who],)).fetchone()[0])


@pytest.mark.db
@pytest.mark.parametrize("zone", ["UTC", "Europe/London", "America/Los_Angeles"])
def test_the_site_reads_what_the_same_lines_give_without_a_database(flown, zone):
    for who, lines in f.STORY.items():
        whose = commander(flown, who)
        got, = asked(flown, ("2026", {"commander_id": whose, "time_zone": zone}))
        assert got.status_code == 200 and got.headers["cache-control"] == "private, no-store", got.text
        days = [{"commander_id": whose, "journal_fid": FIDS[who], "name": "", "days": f.read_days(lines, zone)}]
        want = year.answer("2026", zone, days, uuid.UUID(whose), {whose: read(lines, "2026", zone)}, {}, None)
        want = route.JournalYear(**{**want, "life": [{**one, "picture": None} for one in want["life"]]}).model_dump(mode="json")
        told = got.json()
        assert len(told["commanders"]) == 2 and told["periods"] == ["2026-12", "2026-11", "2026"]
        for name in want.keys() - {"commanders", "periods", "built"}:
            assert told[name] == want[name], name
        # Nothing was built, and Haul is there to say so.
        assert told["built"] == {"builds": 0, "ports": 0, "tonnes": 0, "people": 0, "systems": []}


@pytest.mark.db
def test_the_site_finds_nothing_new_in_an_old_system(flown):
    send(flown, {j.FIRST: [*f.an_old_system("2026-01-20"), f.scan(f.YU_P, 33, "2026-01-20T10:30:00Z", **f.NEW)]})
    told = asked(flown, ("2026-01", {}))[0].json()
    assert (told["bodies"], told["first_discoveries"]) == (4, 1)


@pytest.mark.db
def test_what_is_uploaded_after_the_first_look_is_there_at_the_next(flown):
    before, = asked(flown, ("2026", {}))
    earlier = [j.changed(one, one["timestamp"].replace("2026-12", "2026-03")) for one in MINE if one["event"] == "FSDJump"]
    send(flown, {j.FIRST: earlier})
    after, = asked(flown, ("2026", {}))
    assert (before.json()["first_day"], before.json()["jumps"]) == ("2026-11-30", 11)
    assert after.json()["first_day"].startswith("2026-03") and after.json()["jumps"] == 11 + len(earlier) > 11


@pytest.mark.db
def test_with_nobody_named_it_is_everybodys_and_nobody_elses(flown):
    everybody, november, none = asked(flown, ("2026", {}), ("2026-11", {}), ("2025", {}))
    assert everybody.json()["jumps"] == 11 and len(everybody.json()["routes"]) == 2
    assert (november.json()["jumps"], november.json()["first_day"]) == (2, "2026-11-30")
    assert (none.json()["jumps"], none.json()["first_day"], none.json()["life"]) == (0, None, [])
    theirs, not_theirs = asked(flown, ("2026", {}), ("2026", {"commander_id": commander(flown)}), headers=upload.them())
    assert (theirs.json()["jumps"], theirs.json()["samples"], theirs.json()["periods"]) == (0, 0, [])
    assert not_theirs.status_code == 404
    nobody, = asked(flown, ("2026", {}), headers={"X-Test-Account": ""})
    assert nobody.status_code == 401
    assert [one.status_code for one in asked(flown, ("26", {}), ("2026-13", {}), ("1999", {}))] == [422] * 3


@pytest.mark.db
def test_what_was_built_is_the_members_own_and_of_those_days(flown):
    def built(market: int, at: str, system: int, complete: bool, account=upload.MINE) -> None:
        flown.execute(
            "INSERT INTO v3_private.haul_site_reading (owner_account_id, market_id, read_at, system_id64, site_name, "
            "progress, complete, failed, needs) VALUES (%s, %s, %s, %s, 'Womack Landing', 1, %s, false, "
            """'[{"symbol": "steel", "required": 700, "provided": 700, "payment": 1}]'::jsonb)""",
            (account, market, at, system, complete))
    here = int(f.BY_NAME[f.ETA]["id64"])
    built(1, "2026-06-01T12:00:00Z", here, True)
    built(2, "2026-06-02T12:00:00Z", here, False)
    built(3, "2025-06-02T12:00:00Z", here, True)
    built(4, "2026-06-02T12:00:00Z", here, True, upload.THEIRS)
    try:
        flown.execute(
            """INSERT INTO v3_state.system_state (system_id64, name, x_ly, y_ly, z_ly, population, station_count,
                                                 construction_site_count, system_updated_at, content_hash, source)
               VALUES (%s, 'x', 0, 0, 0, 1000, 1, 0, now(), 'test', 'test')""", (here,))
        told = [one.json()["built"] for one in asked(flown, ("2026", {}), ("2026-06", {}), ("2026-07", {}))]
        assert [(one["builds"], one["tonnes"], one["people"]) for one in told] == [(1, 700, 1000), (1, 700, 1000), (0, 0, 0)]
        assert told[0]["systems"][0]["names"] == ["Womack Landing"]
    finally:
        flown.execute("DELETE FROM v3_private.haul_site_reading")
        flown.execute("DELETE FROM v3_state.system_state")


@pytest.mark.db
def test_a_wait_that_is_too_long_and_a_month_that_is_too_full_are_said(flown, monkeypatch):
    monkeypatch.setattr(year, "MONTH_MAX", 3)
    full, = asked(flown, ("2026", {}))
    monkeypatch.setattr(year, "MONTH_MAX", 100)
    monkeypatch.setattr(flight_log, "QUERY_TIMEOUT_SECONDS", 0.3)
    monkeypatch.setattr(year, "LINES_SQL", year.LINES_SQL.replace("ORDER BY", "AND pg_sleep(1) IS NOT NULL ORDER BY"))
    slow, = asked(flown, ("2026", {}))
    assert (full.status_code, slow.status_code) == (422, 503) and "try again" in slow.text


@pytest.mark.db
@pytest.mark.parametrize("mode", ["force_generic_plan", "force_custom_plan"])
def test_a_month_reads_its_own_lines_once_however_long_the_record_is(long_records, mode):  # noqa: F811
    long_records.execute("SELECT set_config('plan_cache_mode', %s, true)", (mode,))
    me = upload.MINE
    values = [me, me, list(year.KINDS), date(2026, 11, 1), date(2026, 11, 30), "Europe/London", year.MONTH_MAX + 1]
    found = _prepared(long_records, year.LINES_SQL, values, "EXPLAIN (ANALYZE, FORMAT JSON) ")[0][0]
    nodes = list(plan_nodes((json.loads(found) if isinstance(found, str) else found)[0]["Plan"]))
    assert "Seq Scan" not in {node["Node Type"] for node in nodes}
    looks = [node for node in nodes if node.get("Index Name")]
    assert {node["Index Name"] for node in looks} <= {"journal_event_commander_time_idx", "journal_event_owner_time_idx"}
    read_ = sum((node["Actual Rows"] + node.get("Rows Removed by Filter", 0)) * node["Actual Loops"] for node in looks)
    assert 0 < read_ <= 30 * 24 * 60 // MINUTES_APART + 40


if __name__ == "__main__":
    FIXTURE.write_text(json.dumps(recorded(), indent=2) + "\n", encoding="utf-8")
