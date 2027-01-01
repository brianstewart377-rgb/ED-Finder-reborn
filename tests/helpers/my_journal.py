"""A member's journals for the tests of "My samples", made from real lines.

Every line is one the game wrote (tests/fixtures/journal and
tests/fixtures/eddn_bodies). Few real ones follow on from each other, so most
are CHANGED: another time, another planet, and for a sample the species of a
line of the real sale. ``changed`` says so wherever it is done. The planets are
real ones of tests/fixtures/exobiology, and the two commanders are made up.

``read_from`` reads the lines as the site does, without a database: what is
kept of a line and its key by the site's own code, and the choosing that
my_samples.py leaves to PostgreSQL written a second time here.
tests/test_my_samples_database.py holds the two together.
"""
from __future__ import annotations

from collections.abc import Coroutine
from dataclasses import replace
from datetime import datetime, timedelta
import json
from pathlib import Path
import uuid
from typing import Any, TypeVar

from edfinder_api.exobiology import before_them, my_samples
from edfinder_api.journal import holes
from edfinder_api.journal.event_contract import strip_payload
from edfinder_api.journal.identity import event_identity
from tests.helpers.eddn_bodies import LINES as BODY_LINES, line as body_line, written_at

Found = TypeVar("Found")
JOURNALS = Path(__file__).resolve().parents[1] / "fixtures/journal"
LINES = [json.loads(text) for name in ("eddi-journal-samples.jsonl", "eddi-sales-scans-and-deaths.jsonl")
         for text in (JOURNALS / name).read_text(encoding="utf-8").splitlines()]


def real(event: str, at: str) -> dict[str, Any]:
    """The one real line of this event whose time begins so."""
    (found,) = [one for one in (*LINES, *BODY_LINES) if one["event"] == event and one["timestamp"].startswith(at)]
    return found


# 60 samples of a real sale, and a real one of two.
BIG_SALE, SMALL_SALE = real("SellOrganicData", "2023"), real("SellOrganicData", "2026")
SCANS_SOLD, OLD_SCANS_SOLD = real("MultiSellExplorationData", "2018"), real("SellExplorationData", "2016")
DIED, REBUY, RECOVER = real("Died", "2021"), real("Resurrect", "2016"), real("Resurrect", "2026")
PLANET, STAR = real("Scan", "2019-04-12T04:42"), real("Scan", "2019-04-12T04:49")
MAPPED = real("SAAScanComplete", "2018")
ANALYSED = body_line("ScanOrganic", ScanType="Analyse")

FIRST, SECOND = uuid.UUID(int=101), uuid.UUID(int=102)
NAMES = {FIRST: "Test Pilot", SECOND: "Second Pilot"}
FIDS = {FIRST: "F1000001", SECOND: "F1000003"}

# Real planets, by the game's own numbers.
YU_P_D4 = ("630496135763", 35, "NGC 3324 Sector YU-P d5-18", "D 4")
WU_F_A2 = ("371145512098", 19, "NGC 3324 Sector WU-F c11-1", "A 2")
WU_F_A3 = ("371145512098", 20, "NGC 3324 Sector WU-F c11-1", "A 3")
YR_U_3 = ("371145512106", 4, "Bleia Eork YR-U c19-1", "3")


def changed(line: dict[str, Any], at: str, **fields: Any) -> dict[str, Any]:
    """The real line at another time and with other fields; None takes one
    away."""
    return {key: value for key, value in {**line, "timestamp": at, **fields}.items() if value is not None}


def sold_entry(species: str) -> dict[str, Any]:
    """What the real sale says of one sample of a species."""
    return next(one for one in BIG_SALE["BioData"] if one["Species_Localised"] == species)


def sampled(species: str, place: tuple, at: str, stage: str = "Analyse", logged: bool | None = None) -> dict[str, Any]:
    """The real ``ScanOrganic`` line, CHANGED to another species, planet, time
    and stage, and with ``WasLogged`` where a test gives it."""
    names = {key: value for key, value in sold_entry(species).items() if key not in ("Value", "Bonus")}
    return changed(ANALYSED, at, **names, ScanType=stage, SystemAddress=int(place[0]), Body=place[1], WasLogged=logged)


def scanned(place: tuple, at: str, line: dict[str, Any] = PLANET, **fields: Any) -> dict[str, Any]:
    """The real scan, CHANGED to another place and time."""
    return changed(line, at, SystemAddress=int(place[0]), BodyID=place[1], StarSystem=place[2],
                   BodyName=f"{place[2]} {place[3]}", **fields)


def mapped(place: tuple, at: str, **fields: Any) -> dict[str, Any]:
    return changed(MAPPED, at, SystemAddress=int(place[0]), BodyID=place[1], BodyName=f"{place[2]} {place[3]}", **fields)


def sale(species: list[str], at: str) -> dict[str, Any]:
    """The real sale, CHANGED to only some of its samples and another time."""
    return changed(BIG_SALE, at, BioData=[sold_entry(one) for one in species])


# The journey's member. The first commander has sold for months, died on foot
# once, and is out in the black; the second has one sample on board.
STORY: dict[uuid.UUID, list[dict[str, Any]]] = {
    FIRST: [
        BIG_SALE,
        changed(OLD_SCANS_SOLD, "2023-08-29T19:20:00Z"),
        SMALL_SALE,
        changed(SCANS_SOLD, "2026-05-02T18:00:00Z"),
        sale(["Stratum Tectonicas", "Frutexa Acus"], "2026-08-14T20:10:00Z"),
        scanned(YR_U_3, "2026-09-03T19:00:00Z", WasDiscovered=False, WasMapped=False),
        sampled("Tubus Compagibus", YR_U_3, "2026-09-03T19:40:00Z", logged=False),
        changed(DIED, "2026-09-03T20:00:00Z"),
        changed(RECOVER, "2026-09-03T20:01:00Z"),
        sale(["Concha Labiata"], "2026-11-20T21:00:00Z"),
        changed(SCANS_SOLD, "2026-11-20T21:05:00Z"),
        scanned((YU_P_D4[0], 2, YU_P_D4[2], "A"), "2026-12-18T19:00:00Z", STAR, WasDiscovered=False),
        scanned(YU_P_D4, "2026-12-18T19:02:00Z", WasDiscovered=False, WasMapped=False,
                TerraformState="Terraformable"),
        mapped(YU_P_D4, "2026-12-18T19:20:00Z"),
        sampled("Stratum Tectonicas", YU_P_D4, "2026-12-18T19:45:00Z", "Log", logged=False),
        sampled("Stratum Tectonicas", YU_P_D4, "2026-12-18T19:55:00Z", "Sample", logged=False),
        sampled("Stratum Tectonicas", YU_P_D4, "2026-12-18T20:05:00Z", logged=False),
        scanned(WU_F_A2, "2026-12-19T19:02:00Z", WasMapped=False),
        sampled("Frutexa Acus", WU_F_A2, "2026-12-19T19:30:00Z", logged=True),
        scanned(WU_F_A3, "2026-12-21T19:02:00Z", WasMapped=False),
        sampled("Concha Labiata", WU_F_A3, "2026-12-21T19:30:00Z"),
        sampled("Tussock Cultro", WU_F_A3, "2026-12-21T19:50:00Z", "Log", logged=False),
        sampled("Tussock Cultro", WU_F_A3, "2026-12-21T20:00:00Z", "Sample", logged=False),
    ],
    SECOND: [
        sale(["Bacterium Aurasus", "Fungoida Setisis"], "2026-10-11T17:00:00Z"),
        changed(SCANS_SOLD, "2026-10-11T17:05:00Z"),
        scanned(YR_U_3, "2026-11-30T12:00:00Z"),
        sampled("Osseus Spiralis", YR_U_3, "2026-11-30T12:30:00Z", logged=False),
    ],
}


# The same member on another evening: the first commander sampled on two planets of
# one system and on one of another, and died on foot four minutes before their
# newest line.
DIED_STORY: dict[uuid.UUID, list[dict[str, Any]]] = {
    FIRST: [
        sale(["Stratum Tectonicas", "Frutexa Acus"], "2026-08-14T20:10:00Z"),
        scanned(WU_F_A2, "2026-12-22T18:02:00Z", WasMapped=False),
        sampled("Frutexa Acus", WU_F_A2, "2026-12-22T18:30:00Z", logged=True),
        scanned(WU_F_A3, "2026-12-22T18:40:00Z", WasMapped=False),
        sampled("Concha Labiata", WU_F_A3, "2026-12-22T19:05:00Z", logged=False),
        scanned(YU_P_D4, "2026-12-22T19:20:00Z", WasDiscovered=False, WasMapped=False),
        sampled("Stratum Tectonicas", YU_P_D4, "2026-12-22T19:50:00Z", logged=False),
        changed(DIED, "2026-12-22T20:00:00Z"),
        changed(RECOVER, "2026-12-22T20:04:00Z"),
    ],
    SECOND: STORY[SECOND],
}


# And died once more that evening, before the first loss was all sampled again: one of
# its three was, and went with the second death, and with it one from a fourth planet.
DIED_TWICE_STORY: dict[uuid.UUID, list[dict[str, Any]]] = {
    FIRST: [
        *DIED_STORY[FIRST],
        sampled("Concha Labiata", WU_F_A3, "2026-12-22T20:40:00Z", logged=False),
        scanned(YR_U_3, "2026-12-22T20:55:00Z", WasMapped=False),
        sampled("Tubus Compagibus", YR_U_3, "2026-12-22T21:10:00Z", logged=False),
        changed(DIED, "2026-12-22T21:20:00Z"),
        changed(REBUY, "2026-12-22T21:24:00Z"),
    ],
    SECOND: STORY[SECOND],
}


# That evening for the map: in a third system they had sampled and sold in August, and after the
# death they sampled there again, so that one commander has something lost, sold and on board.
MAP_STORY: dict[uuid.UUID, list[dict[str, Any]]] = {
    FIRST: [
        sampled("Tubus Compagibus", YR_U_3, "2026-08-10T20:00:00Z", logged=False),
        sale(["Tubus Compagibus"], "2026-08-12T20:00:00Z"),
        *DIED_STORY[FIRST],
        scanned(YR_U_3, "2026-12-22T20:20:00Z", WasMapped=False),
        sampled("Osseus Spiralis", YR_U_3, "2026-12-22T20:30:00Z", logged=False),
    ],
    SECOND: STORY[SECOND],
}


def row(line: dict[str, Any], commander: uuid.UUID = FIRST) -> dict[str, Any]:
    """The line as ``EVENTS_SQL`` gives it."""
    fields = {key: value for key, value in line.items() if key not in ("timestamp", "event")}
    key = event_identity(line["event"], fields, bytes(32), event_timestamp=line["timestamp"])
    return {"commander_id": commander, "event_type": line["event"], "event_timestamp": written_at(line),
            "system_id64": key.get("SystemAddress"), "body_id": key.get("BodyID"),
            "payload": {} if line["event"] == "Died" else strip_payload(line["event"], fields)[0]}


def rows(lines: list[dict[str, Any]], commander: uuid.UUID = FIRST) -> list[dict[str, Any]]:
    return sorted((row(one, commander) for one in lines), key=lambda one: one["event_timestamp"])


def scan_row(line: dict[str, Any], commander: uuid.UUID = FIRST) -> dict[str, Any]:
    """The line as ``SCANS_SQL`` gives it."""
    return {"commander_id": commander, "system_id64": str(line["SystemAddress"]), "body_id": str(line["BodyID"]),
            "scanned_at": written_at(line), "system_name": line["StarSystem"],
            "planet_class": line.get("PlanetClass"), "terraform_state": line.get("TerraformState"),
            "earth_masses": line.get("MassEM"), "star_type": line.get("StarType"),
            "solar_masses": line.get("StellarMass"), "was_discovered": line.get("WasDiscovered"),
            "was_mapped": line.get("WasMapped")}


def unsold_scans(lines: list[dict[str, Any]], mine: my_samples.Carried, commander: uuid.UUID = FIRST,
                 before: datetime | None = None) -> list[dict[str, Any]]:
    """What ``SCANS_SQL`` finds in one commander's lines, or with ``before``
    what ``SCANS_BEFORE_SQL`` does."""
    first, last = {}, {}
    for one in sorted((one for one in lines if one["event"] == "Scan"), key=written_at):
        if one.get("ScanType") != "NavBeaconDetail" and (before is None or written_at(one) < before):
            place = (str(one["SystemAddress"]), str(one["BodyID"]))
            first.setdefault(place, one)
            last[place] = written_at(one)
    found = []
    for place, one in first.items():
        sold = mine.sold.get(one["StarSystem"])
        if last[place] > (mine.ship_lost_at or my_samples.BEFORE_ANY_JOURNAL) and (
                sold is None or sold < written_at(one)) and (
                mine.cleared_at is None or mine.cleared_at < written_at(one)):
            found.append(scan_row(one, commander))
    return found


def hole_rows(lines: list[dict[str, Any]], uploaded: bool = True) -> list[dict[str, Any]]:
    """The lines as holes.py's statements give them. One with ``by_plugin`` came
    from the plugin, whatever the others did."""
    found = []
    for line in lines:
        fields = {key: value for key, value in line.items() if key not in ("timestamp", "event", "by_plugin")}
        payload = strip_payload(line["event"], fields)[0]
        found.append({
            "event_type": line["event"], "event_timestamp": written_at(line),
            "system_id64": event_identity(line["event"], fields, bytes(32), event_timestamp=line["timestamp"]
                                          ).get("SystemAddress"),
            "star_pos": payload.get("StarPos"), "jump_dist": payload.get("JumpDist"),
            "station_type": payload.get("StationType"), "station_name": payload.get("StationName"),
            "on_planet": {True: "true", False: "false"}.get(payload.get("OnPlanet")),
            "uploaded": uploaded and not line.get("by_plugin")})
    return sorted(found, key=lambda one: one["event_timestamp"])


def holes_from(lines: list[dict[str, Any]], since: datetime, until: datetime = holes.END_OF_TIME, most: int = 1,
               jumps_before: int = 0, uploaded: bool = True, doubtful: bool = False) -> list[holes.Hole]:
    """What holes.py finds in one commander's lines, the newest first."""
    kept = [one for one in hole_rows(lines, uploaded) if one["event_type"] != "FSDTarget"]
    jumps = [one for one in kept if one["event_type"] in holes.JUMPS and one["event_timestamp"] <= until]
    earlier = [one for one in jumps if one["event_timestamp"] < since]
    places = [*earlier[-1 - jumps_before:], *jumps[len(earlier):]]

    async def around(first: datetime, last: datetime) -> list[dict[str, Any]]:
        return [one for one in kept if first <= one["event_timestamp"] <= last]
    return _at_once(holes._holes([holes.place_of(one) for one in places], around, since, until, most, doubtful))


def _at_once(work: Coroutine[Any, Any, Found]) -> Found:
    """It waits for nothing here, so it needs no loop: some tests run in one."""
    try:
        work.send(None)
    except StopIteration as done:
        return done.value
    raise AssertionError("it waited for something")


def hole_of(lines: list[dict[str, Any]], mine: my_samples.Carried, scans: list[dict[str, Any]],
            until: datetime = holes.END_OF_TIME, uploaded: bool = True) -> holes.Hole | None:
    """The one that matters for what is on board, as ``my_samples`` asks for it."""
    board = [one for one in (mine.since, *(row["scanned_at"] for row in scans)) if one is not None]
    return next(iter(holes_from(lines, min(board), until, uploaded=uploaded)), None) if board else None


def with_the_time(lines: list[dict[str, Any]], sale: my_samples.Unseen, uploaded: bool = True) -> my_samples.Unseen:
    """What ``my_samples._when_missing`` makes of a sale of samples never seen here."""
    return replace(sale, hole=holes.the_only(holes_from(
        lines, my_samples.looked_from(sale), sale.sold_at, 2, uploaded=uploaded, doubtful=True), sale.sold_at))


def carried_by(lines: list[dict[str, Any]], commander: uuid.UUID = FIRST, uploaded: bool = True,
               said: tuple[datetime, ...] = ()) -> my_samples.Carried:
    """One commander's, with the hole in their journals if there is one, and
    when they ``said`` that nothing was on board."""
    died = my_samples.late_deaths(rows(lines, commander))
    mine = my_samples.carried(rows(lines, commander), died, said=said)
    hole = hole_of(lines, mine, unsold_scans(lines, mine, commander), uploaded=uploaded)
    return my_samples.carried(rows(lines, commander), died, hole=hole, said=said) if hole else mine


def taken_from(lines: list[dict[str, Any]], mine: my_samples.Carried, read_to: datetime | None,
               commander: uuid.UUID = FIRST, uploaded: bool = True,
               said: tuple[datetime, ...] = (), looked: list[datetime] | None = None) -> list[my_samples.Taken]:
    """What ``my_samples._taken`` makes of one commander's deaths; ``looked`` is filled
    with those before which it looked for a hole."""
    late = my_samples.LateDeaths(rows(lines, commander), mine, read_to, said)
    if looked is not None:
        looked.extend(late.took)
    found = [late.with_hole(died, hole_of(lines, mine.until[died], [], died - timedelta(microseconds=1), uploaded))
             for died in late.took]
    return [one for one in found if one is not None]


def walked_on(lines: list[dict[str, Any]]) -> frozenset[tuple[str, str]]:
    """The planets that somebody had walked on before the member, by the lines of
    all of their commanders: the choosing of ``before_them.WALKED_SQL`` a second time."""
    planets: dict[tuple[str, str], dict[str, Any]] = {}
    for one in sorted((one for one in lines if one["event"] in ("Scan", "ScanOrganic", "Touchdown", "Disembark")),
                      key=written_at):
        line = row(one)
        said, down = line["payload"].get("WasFootfalled"), line["event_type"] != "Scan" and (
            line["event_type"] != "Disembark" or line["payload"].get("OnPlanet") is True)
        found = planets.setdefault((line["system_id64"], line["body_id"]), {
            "system_id64": line["system_id64"], "body_id": line["body_id"], "was_walked": None, "was_walked_at": None,
            "been_down_at": None})
        if isinstance(said, bool) and found["was_walked"] is None:
            found.update(was_walked=said, was_walked_at=line["event_timestamp"])
        if down and found["been_down_at"] is None:
            found["been_down_at"] = line["event_timestamp"]
    return before_them.walked_from(list(planets.values()))


def read_from(story: dict[uuid.UUID, list[dict[str, Any]]], lived_in: frozenset[str] = frozenset(),
              uploaded: bool = True, said: dict[uuid.UUID, tuple[datetime, ...]] | None = None,
              where_sold: bool = False) -> my_samples.Read:
    """What ``my_samples.read`` gives for these journals."""
    carried = {commander: carried_by(lines, commander, uploaded, (said or {}).get(commander, ()))
               for commander, lines in story.items()}
    read_to = {one: max(map(written_at, lines), default=None) for one, lines in story.items()}
    unseen = {one: with_the_time(lines, sale, uploaded) for one, lines in story.items()
              if (sale := my_samples.to_tell(carried[one], read_to[one]))}
    scans, names = [], {}
    for commander, lines in story.items():
        for one in sorted((one for one in lines if one["event"] == "Scan"), key=written_at):
            names[(str(one["SystemAddress"]), str(one["BodyID"]))] = (one["BodyName"], one["StarSystem"])
        scans += unsold_scans(lines, carried[commander], commander)
    went = {one: lost for one, lines in story.items() if (lost := taken_from(
        lines, carried[one], read_to[one], one, uploaded, (said or {}).get(one, ())))}
    return my_samples.Read(
        {one: NAMES[one] for one in story}, read_to, carried, scans, names, lived_in,
        {one: FIDS[one] for one in story}, unseen=unseen, walked=walked_on([one for lines in story.values() for one in lines]),
        taken=went, sold_in={one: my_samples.sold_systems(rows(lines, one), carried[one].samples, (said or {}).get(one, ()))
                             for one, lines in story.items()} if where_sold else {})
