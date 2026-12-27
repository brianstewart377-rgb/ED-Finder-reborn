"""A member's travels for the tests of the flight log.

The systems, where they are, their stars and their bodies are real
(tests/fixtures/exobiology). Who flew there, and when, is made up. The scans,
samples and sales are lines the game wrote, CHANGED to these places and times
(tests/helpers/my_journal.py). There is no real jump in this repo, so a jump
here is PUT TOGETHER: the fields the game writes, between two real systems.

``read_day``, ``read_days`` and ``read_trip`` read the lines as the site does,
without a database: the choosing that journal/flight_log.py and
journal/trips.py leave to PostgreSQL is written a second time here.
tests/test_flight_log_database.py and tests/test_journal_trips.py hold them
together.
"""
from __future__ import annotations

import datetime as dt
import math
import uuid
from typing import Any
from zoneinfo import ZoneInfo

from edfinder_api.exobiology import my_samples
from edfinder_api.exobiology.my_samples import SALES, sale_income
from edfinder_api.journal import flight_log, holes, trips
from tests.helpers import exobiology_systems as galaxy, my_journal as j

SYSTEMS = galaxy.records()
BY_NAME = {one["name"]: one for one in SYSTEMS.values()}
ETA, UU_F, JO_N = "Eta Carinae", "NGC 3324 Sector UU-F c11-4", "NGC 3324 Sector JO-N b21-1"
YU_P, WU_F, YR_U = j.YU_P_D4[2], j.WU_F_A2[2], j.YR_U_3[2]
HOME, AWAY = "NGC 3324 Sector UU-F c11-2", "NGC 3324 Sector WP-F c11-4"


def place(name: str) -> tuple[float, float, float]:
    coords = BY_NAME[name]["coords"]
    return coords["x"], coords["y"], coords["z"]


def at(name: str) -> dict[str, Any]:
    return {"StarSystem": name, "SystemAddress": BY_NAME[name]["id64"]}


def at_time(when: str) -> dt.datetime:
    return dt.datetime.fromisoformat(when)


def jump(start: str, end: str, when: str, **fields: Any) -> dict[str, Any]:
    """PUT TOGETHER: a jump from one real system to another."""
    return {"timestamp": when, "event": "FSDJump", **at(end), "StarPos": list(place(end)),
            "JumpDist": round(math.dist(place(start), place(end)), 3), "FuelUsed": 1.9, "FuelLevel": 14.1, **fields}


def carrier_jump(end: str, when: str) -> dict[str, Any]:
    """PUT TOGETHER: a fleet carrier's jump, with the member aboard."""
    return {"timestamp": when, "event": "CarrierJump", "Docked": True, **at(end), "StarPos": list(place(end))}


def scan(name: str, body_id: int, when: str, **fields: Any) -> dict[str, Any]:
    """The real scan of a star or a planet, CHANGED to a real body."""
    body = next(one for one in BY_NAME[name]["bodies"] if one["bodyId"] == body_id)
    line = j.STAR if body["type"] == "Star" else j.PLANET
    return j.changed(line, when, **{**at(name), "BodyID": body_id, "BodyName": body["name"], **fields})


def arrival(name: str, when: str, star: str, first: bool = False) -> dict[str, Any]:
    """What the ship scans by itself on arriving: the star it arrives at."""
    body = next(one for one in BY_NAME[name]["bodies"] if one.get("mainStar"))
    return scan(name, body["bodyId"], when, DistanceFromArrivalLS=0.0, StarType=star, WasDiscovered=not first,
                WasMapped=False)


NEW = {"WasDiscovered": False, "WasMapped": False}
# What the game writes of a system people have lived in since it began: of a planet,
# however it was scanned, and of the star there in the list a navigation beacon gives.
OLD_PLANET = {"WasDiscovered": False, "WasMapped": True}
OLD_STAR = {**NEW, "ScanType": "NavBeaconDetail"}


def an_old_system(on: str) -> list[dict[str, Any]]:
    """One of those, looked at with a beacon and then by the member."""
    return [jump(ETA, YU_P, f"{on}T10:00:00Z"), scan(YU_P, 2, f"{on}T10:05:00Z", **OLD_STAR),
            scan(YU_P, 35, f"{on}T10:05:01Z", **OLD_PLANET, ScanType="NavBeaconDetail"),
            scan(YU_P, 37, f"{on}T10:20:00Z", **OLD_PLANET, ScanType="Detailed")]

# The first commander: a long evening, and shorter ones round it.
STORY: dict[uuid.UUID, list[dict[str, Any]]] = {
    j.FIRST: [
        jump(HOME, ETA, "2026-12-17T21:40:00Z"),
        arrival(ETA, "2026-12-17T21:40:12Z", "B"),
        jump(ETA, UU_F, "2026-12-17T21:52:00Z"),
        arrival(UU_F, "2026-12-17T21:52:11Z", "K", first=True),
        # The journal between these two was lost: the jump is from somewhere
        # nearer than the last system it names.
        jump(HOME, ETA, "2026-12-19T23:50:00Z"),
        arrival(ETA, "2026-12-19T23:50:10Z", "B"),
        jump(ETA, UU_F, "2026-12-20T18:58:00Z"),
        arrival(UU_F, "2026-12-20T18:58:09Z", "K", first=True),
        jump(UU_F, JO_N, "2026-12-20T19:06:00Z"),
        jump(JO_N, YU_P, "2026-12-20T19:14:00Z"),
        arrival(YU_P, "2026-12-20T19:14:12Z", "F", first=True),
        *(scan(YU_P, body, f"2026-12-20T19:16:{body:02}Z", **NEW) for body in (4, 5, 31, 33, 34, 35, 37)),
        j.mapped(j.YU_P_D4, "2026-12-20T19:31:00Z"),
        j.sampled("Stratum Tectonicas", j.YU_P_D4, "2026-12-20T19:48:00Z", "Log", logged=False),
        j.sampled("Stratum Tectonicas", j.YU_P_D4, "2026-12-20T19:53:00Z", "Sample", logged=False),
        j.sampled("Stratum Tectonicas", j.YU_P_D4, "2026-12-20T19:59:00Z", logged=False),
        jump(YU_P, WU_F, "2026-12-20T20:22:00Z"),
        arrival(WU_F, "2026-12-20T20:22:08Z", "K"),
        *(scan(WU_F, body, f"2026-12-20T20:24:{body:02}Z") for body in (19, 20)),
        j.sampled("Frutexa Acus", j.WU_F_A2, "2026-12-20T20:41:00Z", logged=True),
        j.sampled("Concha Labiata", j.WU_F_A3, "2026-12-20T21:02:00Z"),
        jump(WU_F, YR_U, "2026-12-20T21:20:00Z"),
        arrival(YR_U, "2026-12-20T21:20:09Z", "K"),
        j.mapped(j.YR_U_3, "2026-12-20T21:33:00Z"),
        carrier_jump(ETA, "2026-12-20T22:15:00Z"),
        j.sale(["Stratum Tectonicas", "Frutexa Acus", "Concha Labiata"], "2026-12-20T22:21:00Z"),
        j.changed(j.SCANS_SOLD, "2026-12-20T22:24:00Z"),
    ],
    j.SECOND: [
        jump(AWAY, YU_P, "2026-11-30T12:00:00Z"),
        scan(YU_P, 2, "2026-11-30T12:00:10Z"),
        j.sale(["Bacterium Aurasus"], "2026-11-30T12:40:00Z"),
        # A ship lost with a sample and scans aboard, and the next flight from
        # wherever the commander came back.
        j.mapped(j.YU_P_D4, "2026-11-30T12:55:00Z"),
        scan(YU_P, 35, "2026-11-30T12:56:00Z", **NEW),
        j.sampled("Stratum Tectonicas", j.YU_P_D4, "2026-11-30T13:20:00Z", logged=False),
        j.changed(j.DIED, "2026-11-30T13:31:00Z"),
        j.changed(j.REBUY, "2026-11-30T13:32:00Z"),
        jump(HOME, ETA, "2026-11-30T14:05:00Z"),
    ],
}


# A day on which both of them flew: the second went to where the first had been,
# and on, while the first was on the way.
BOTH = {j.FIRST: STORY[j.FIRST], j.SECOND: [
    jump(HOME, ETA, "2026-12-20T18:40:00Z"),
    jump(ETA, UU_F, "2026-12-20T19:02:00Z"),
    scan(UU_F, 1, "2026-12-20T19:03:00Z"),
    j.sale(["Bacterium Aurasus"], "2026-12-20T21:30:00Z"),
]}


def found_by_nobody(kept: dict[str, Any]) -> bool:
    """What ``firsts.NOBODY_HAD_FOUND_SQL`` asks of a scan."""
    return (kept.get("WasDiscovered") is False and kept.get("WasMapped") is not True
            and kept.get("ScanType") != "NavBeaconDetail")


def rows(lines: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The lines the log is made of, as ``EVENTS_SQL`` gives them."""
    return [one for one in j.rows(lines) if one["event_type"] in flight_log._EVENT_TYPES]


def local_day(row: dict[str, Any], zone: str) -> dt.date:
    return row["event_timestamp"].astimezone(ZoneInfo(zone)).date()


def read_days(lines: list[dict[str, Any]], zone: str = "UTC") -> list[str]:
    return [day.isoformat() for day in sorted({local_day(one, zone) for one in rows(lines)}, reverse=True)]


def known(systems: set[str]) -> list[dict[str, Any]]:
    """What the galaxy tables say of the systems it has."""
    found = []
    for one in SYSTEMS.values():
        if str(one["id64"]) in systems:
            star = next((body for body in one["bodies"] if body.get("mainStar")), {})
            found.append({"id64": one["id64"], "name": one["name"], "spectral_class": star.get("spectralClass"),
                          **{f"{axis}_ly": one["coords"][axis] for axis in "xyz"}})
    return found


def losses(lines: list[dict[str, Any]], deaths: list[dt.datetime], commander: uuid.UUID = j.FIRST,
           lived_in: frozenset[str] = frozenset(),
           said: tuple[dt.datetime, ...] = ()) -> dict[dt.datetime, my_samples.Lost | None]:
    """What ``my_samples.lost_in`` gives for these journals."""
    until = my_samples.carried(j.rows(lines, commander), deaths, said=said).until
    found = {}
    for at, mine in until.items():
        scans = j.unsold_scans(lines, mine, commander, at)
        hole = j.hole_of(lines, mine, scans, at - dt.timedelta(microseconds=1))
        if hole:
            mine = my_samples.carried(j.rows(lines, commander), [at], hole, said).until[at]
        found[at] = my_samples.lost(mine, scans, lived_in, j.walked_on(lines))
    return found


def holes_of(lines: list[dict[str, Any]], first: dt.datetime, last: dt.datetime, uploaded: bool = True) -> list[holes.Hole]:
    """What ``holes.holes_in`` gives for a day with these first and last lines,
    less what no sale proves (``my_samples.proven``)."""
    following = [j.written_at(one) for one in lines if one["event"] in flight_log.JUMPS and j.written_at(one) > last]
    found = j.holes_from(lines, first, min(following, default=holes.END_OF_TIME), holes.LOOKS_MAX, holes.JUMPS_BEFORE,
                         uploaded, True)
    sales = my_samples.sales_after(my_samples.unseen_sales(j.rows(lines)), found)
    told = {j.with_the_time(lines, sale, uploaded).hole for sale in sales}
    return [one for one in reversed(found) if one.start <= last and (one.sure or one in told)]


def read_day(lines: list[dict[str, Any]], day: str, zone: str = "UTC",
             commander: uuid.UUID = j.FIRST, uploaded: bool = True) -> dict[str, Any]:
    """What ``flight_log.one_day`` gives for these journals."""
    every = rows(lines)
    wanted = [one for one in every if local_day(one, zone).isoformat() == day]
    stops = []
    if wanted:
        first_at = wanted[0]["event_timestamp"]
        earlier = [one for one in every if one["event_timestamp"] < first_at]
        jumps = [one for one in earlier if one["event_type"] in flight_log.JUMPS]
        stops = flight_log.stops_from(wanted, jumps[-1] if jumps else None)
        flight_log.only_first_scans(stops, frozenset(
            (one["system_id64"], one["body_id"]) for one in earlier if one["event_type"] == "Scan"))
        flight_log.tell_what_was_lost(stops, losses(lines, [at for stop in stops for at in stop.deaths], commander))
        flight_log.tell_the_holes(stops, holes_of(lines, first_at, wanted[-1]["event_timestamp"], uploaded))
    flight_log.fill_in(stops, known({stop.system_id64 or "" for stop in stops}))
    return {"commander_id": str(commander), "time_zone": zone, "day": day, **flight_log.day_from(stops, commander)}


def read_everybodys_day(story: dict[uuid.UUID, list[dict[str, Any]]], day: str, zone: str = "UTC") -> dict[str, Any]:
    """The same for all of a member's commanders together."""
    each = [read_day(lines, day, zone, commander) for commander, lines in story.items()]
    return {"commander_id": None, "time_zone": zone, "day": day, **flight_log.everybodys(each)}


def read_trip(lines: list[dict[str, Any]], first_day: str, last_day: str | None = None, zone: str = "UTC",
              planned: list[str] | None = None) -> dict[str, Any]:
    """What ``trips.one_trip`` gives for these journals, but whose it is.
    ``planned``: the systems of the planned trip it was."""
    every = rows(lines)
    on_it = [one for one in every if first_day <= local_day(one, zone).isoformat() <= (last_day or "9999")]
    jumps = [one for one in on_it if one["event_type"] in flight_log.JUMPS]
    before = [one for one in every if one["event_type"] in flight_log.JUMPS
              and jumps and one["event_timestamp"] < jumps[0]["event_timestamp"]]
    scans = [one for one in on_it if one["event_type"] == "Scan" and {"StarType", "PlanetClass"} & set(one["payload"])]

    def body(row: dict[str, Any]) -> tuple[str, str]:
        return row["system_id64"], row["body_id"]

    known = {body(one) for one in every if one["event_type"] == "Scan" and on_it
             and one["event_timestamp"] < on_it[0]["event_timestamp"]}
    new = {body(one) for one in scans if found_by_nobody(one["payload"])}
    sums = trips.sums_from(jumps, before[-1] if before else None)
    finished = my_samples.carried([one for one in on_it if one["event_type"] == "ScanOrganic"]).samples
    walked = my_samples.Read({}, {}, {}, (), walked=j.walked_on(lines))
    return {
        "time_zone": zone,
        **sums,
        "bodies_scanned": len({body(one) for one in scans}),
        "first_discoveries": len(new - known),
        "samples": len({(*body(one), one["payload"]["Species"]) for one in on_it
                        if one["event_type"] == "ScanOrganic" and one["payload"]["ScanType"] == "Analyse"}),
        "sampled_cr": my_samples.worth_of(finished, walked),
        "sampled_is_least": my_samples.is_least(finished, walked),
        "stops_planned": None if planned is None else len(planned),
        "stops_visited": trips.visited(planned, jumps, sums["route"]),
        "earned_cr": sum(sale_income(one["event_type"], one["payload"]) for one in on_it if one["event_type"] in SALES),
    }
