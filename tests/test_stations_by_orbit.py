"""Which body a station is at where the galaxy file does not say: worked out
from how far it was from the arrival star that day, and where every body was
then (which_body.by_orbit, for the system map: GET /api/v1/systems/{id}/stations).

Until this the page took the body nearest to the station's distance in the
record. The record has the two from different days, and moons move: it was the
wrong one about as often as the right one.

On twelve real systems (Spansh's records). The route is asked on PostgreSQL 18
with every migration applied; that needs RATINGS_V4_VALIDATION_DATABASE_URL,
like the other database tests.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import uuid

from psycopg.conninfo import conninfo_to_dict
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://stations-by-orbit-test.invalid")

from tests.helpers.system_bodies import rows_of
from tests.test_galaxy_scores import galaxy, template  # noqa: E402,F401
from tests.test_galaxy_update import SOL, Galaxy, run  # noqa: E402
from tests.test_haul_sellers import record_of, records  # noqa: E402

from edfinder_api.haul.which_body import by_orbit, places  # noqa: E402
from edfinder_api.orbits import Orbits  # noqa: E402
from v3_spansh.adapter import SpanshAdapter  # noqa: E402
from v3_spansh.contracts import COPY_COLUMNS  # noqa: E402

MAIA = 8216113749
# What the system map's own tests read: the route's answer for these stations.
OF_THE_MAP = Path(__file__).resolve().parents[1] / "apps/web/src/lib/system-map/fixtures/stations-worked-out.json"

# Every station of the twelve systems that the galaxy file gives no body, and where it can be at, the best first.
# Every member can look the ones in Sol up in the game: Galileo is at the Moon, Titan City at Titan.
FOUND = {
    "Alioth": {
        "Melbourne Park": ["Miller Rock"], "Gotham Park": ["Argent's Claim"], "Aachen Town": ["Wicca's World"],
        "Golden Gate": ["Bifrost"], "The Witness Odysseus": ["Alioth 1"], "Laird Dock": ["Alioth 1 a"],
        # 10 radii and more from the middle of the nearest planet: farther than one that was built by players is.
        "Irkutsk": [], "Donaldson": [], "Rescue Ship - Donaldson": []},
    "Col 285 Sector BW-U c3-5": {
        # An asteroid base 5.6 ls from the star, which has a belt there. No planet has a ring.
        "Alcala Legacy": ["Col 285 Sector BW-U c3-5"],
        # Three moons whose place that day cannot be worked out, and nothing else can be that far.
        "Lebesgue Barracks": [f"Col 285 Sector BW-U c3-5 12 {moon}" for moon in "egf"]},
    "Sol": {
        "Galileo": ["Moon"], "M.Gorbachev": ["Earth"], "Li Qing Jao": ["Earth"], "Rescue Ship - Li Qing Jao": ["Earth"],
        "Mars High": ["Mars"], "Burnell Station": ["Venus"], "Columbus": ["Io", "Jupiter"],
        "Titan City": ["Titan", "Saturn"], "Daedalus": [], "Abraham Lincoln": []},
    "Achenar": {
        "Bell Terminal": ["New World"], "Rescue Ship - Dawes Hub": ["Capitol"], "Dawes Hub": ["Capitol"],
        "Fairfax Vision": ["Achenar 1"], "Jones Dock": ["Achenar 3"], "Wilson Vision": ["Achenar 5"],
        "Peters City": ["Achenar 7"], "Kagawa Station": ["Achenar 8"], "Baker Terminal": [], "Macmillan Terminal": []},
    "Deriv-Dar": {
        **{name: [f"Deriv-Dar {body}"] for name, body in {
            "Sharman Orbital": "C 3", "Thomas Gateway": "C 4", "Kekule City": "AB 3", "Yaping Port": "C 1",
            "Duckworth City": "C 2", "Davy Terminal": "C 7", "Siemens Station": "C 8", "Nespoli Orbital": "AB 7",
            "Ukah Chemical Works": "AB 4 d", "Dhaenens Chemical Productions": "AB 4 d",
            "Riquelme's Productions": "AB 4 c"}.items()}},
    "Borann": {"Garay Works": ["Borann A 4"], "Sullivan Terminal": ["Borann A 5"]},
    # The real plan of the system has the Coriolis at 7 and the Dodecahedron at 6.
    "Praea Euq WV-W b2-2": {
        "Uncle Touchy's Puzzle Basement": ["Praea Euq WV-W b2-2 7"],
        "The Cornucopia": ["Praea Euq WV-W b2-2 5", "Praea Euq WV-W b2-2 6"]},
    "Wregoe ZN-X c28-28": {
        "Orbital Construction Site: Confessor Prospect": ["Wregoe ZN-X c28-28 A 7 d", "Wregoe ZN-X c28-28 A 7 c"],
        "Orbital Construction Site: McKeown City": ["Wregoe ZN-X c28-28 A 4"],
        "Mackenzie Shirilla Driving School": ["Wregoe ZN-X c28-28 A 5"],
        # 12.5 ls from the star, where no planet was: it goes round the star itself.
        "Matsubayashi Town": ["Wregoe ZN-X c28-28 A"]},
    "Maia": {
        "Obsidian Orbital": ["Maia A 2 a"], "Moni's Hub": ["Maia A 3 a"], "Bright Sentinel": ["Maia A 1"],
        "Rescue Ship - Obsidian Orbital": ["Maia A 2 a", "Maia A 2 b"],
        "Abraxas KJ35": ["Maia B 3 e", "Maia B 5 a", "Maia B 3"]},
}


def stations_of(record: dict) -> list[dict]:
    """The system's stations but the carriers, as the importer turns them into
    rows, with the body the record gives them and the type in Spansh's word."""
    batch = SpanshAdapter(source_id=1, source_run_id=uuid.UUID(int=1)).adapt_system(record)
    bodies = {row["station_pk"]: row["body_pk"] for row in
              (dict(zip(COPY_COLUMNS["station_placement"], row, strict=True))
               for row in batch.rows.get("station_placement", ()))}
    kinds = {one["id"]: one.get("type") for body in [record, *record["bodies"]] for one in body.get("stations") or []}
    rows = (dict(zip(COPY_COLUMNS["stations"], row, strict=True)) for row in batch.rows.get("stations", ()))
    return [{**row, "body_pk": bodies[row["station_pk"]], "kind": kinds[row["market_id"]]} for row in rows
            if not row["is_fleet_carrier"] and row["distance_from_arrival_ls"] is not None]


def worked_out(record: dict, station: dict) -> list[str]:
    rows = rows_of(record)
    return [place.name for place in by_orbit(
        [(station["distance_from_arrival_ls"], station["source_updated_at"])], places(rows), Orbits(rows),
        ring=station["kind"] == "Asteroid base")]


def test_the_body_of_every_station_the_file_gives_none():
    found = {}
    for record in records():
        each = {row["name"]: worked_out(record, row) for row in stations_of(record) if row["body_pk"] is None}
        found.update({record["name"]: each} if each else {})
    assert found == FOUND


def test_where_the_file_does_name_the_body_the_sum_finds_the_same():
    """The ports on the ground: Spansh names their planet. Not the
    settlements: the day in their record is not that of their distance."""
    right, several, none, wrong = [], [], [], []
    for record in records():
        names = {row["body_pk"]: row["name"] for row in rows_of(record)}
        for row in stations_of(record):
            if row["body_pk"] is None or row["kind"] == "Settlement":
                continue
            left, true = worked_out(record, row), names[row["body_pk"]]
            (none if not left else wrong if true not in left else right if len(left) == 1 else several).append(row["name"])
    assert (len(right), len(several), len(none), wrong) == (26, 4, 5, ["Einstein Keep"])


def test_an_asteroid_base_is_only_at_a_body_with_a_ring_or_a_belt():
    record = record_of(SOL)
    rows = rows_of(record)
    everywhere, orbits = places(rows), Orbits(rows)
    assert {place.name for place in everywhere if place.ringed} == {"Sol", "Jupiter", "Saturn", "Uranus", "Neptune"}
    at = datetime(2026, 9, 8, 19, 40, 15, tzinfo=timezone.utc)
    seen = [(4724.136961, at)]
    assert [place.name for place in by_orbit(seen, everywhere, orbits)] == ["Titan", "Saturn"]
    assert [place.name for place in by_orbit(seen, everywhere, orbits, ring=True)] == ["Saturn"]


def test_a_second_day_tells_two_bodies_apart():
    rows = rows_of(record_of(SOL))
    everywhere, orbits = places(rows), Orbits(rows)
    keys = {row["name"]: row["body_pk"] for row in rows}
    at = datetime(2026, 9, 8, 19, 40, 15, tzinfo=timezone.utc)
    for body in ("Titan", "Saturn"):
        later = at + timedelta(days=5)
        seen = [(4724.136961, at), (orbits.away(keys[body], later), later)]
        assert [place.name for place in by_orbit(seen, everywhere, orbits)] == [body]


# -- the route ------------------------------------------------------------------------------


def ask(galaxy: Galaxy, system_id64: int) -> list[dict]:  # noqa: F811
    """The route's own function on a real asyncpg pool."""
    import asyncpg

    from edfinder_api.routers import v3

    settings = conninfo_to_dict(galaxy.conninfo)

    async def scenario():
        pool = await asyncpg.create_pool(
            host=settings.get("host"), port=int(settings.get("port", 5432)), user=settings.get("user"),
            password=settings.get("password"), database=settings.get("dbname"),
            min_size=1, max_size=2, statement_cache_size=0)
        try:
            return await v3.stations(str(system_id64), pool)
        finally:
            await pool.close()

    return [station.model_dump() for station in asyncio.run(scenario())]


def test_the_route_says_where_each_can_be(galaxy, tmp_path):  # noqa: F811
    run(galaxy, tmp_path, galaxy.records.values())
    answers = {}
    for system_id, record in galaxy.records.items():
        names = {str(key): name for key, name in galaxy.all(
            "SELECT body_pk, name FROM {s}.bodies WHERE system_id64 = %s", system_id)}
        answers[system_id] = ask(galaxy, system_id)
        for station in answers[system_id]:
            could_be_at = [names[key] for key in station["could_be_at"]]
            if station["body_id"] is not None or station["station_type"] == "fleet_carrier":
                assert could_be_at == []
            else:
                assert could_be_at == FOUND[record["name"]][station["name"]]
                assert station["source_updated_at"].startswith("20")
    kept = json.loads(OF_THE_MAP.read_text("utf-8"))
    for name, system_id in (("sol", SOL), ("maia", MAIA)):
        assert kept[name] == [{**station, "economies": []} for station in answers[system_id]
                              if station["body_id"] is None and station["station_type"] != "fleet_carrier"]


def test_nothing_more_is_read_where_the_file_names_every_body(monkeypatch):
    from edfinder_api.routers import v3

    class Pool:
        def fetch(self, *_):
            raise AssertionError("the bodies are read")

    known = {"station_pk": 1, "body_pk": 7, "is_fleet_carrier": False, "lifecycle_state": "ACTIVE",
             "distance_from_arrival_ls": 12.0, "source_updated_at": datetime(2026, 9, 8, tzinfo=timezone.utc),
             "station_type": "planetary_port"}
    open_one = {**known, "body_pk": None}
    for rows in ([], [known], [{**open_one, "is_fleet_carrier": True}], [{**open_one, "lifecycle_state": "RETIRED"}],
                 [{**open_one, "distance_from_arrival_ls": None}], [{**open_one, "source_updated_at": None}]):
        assert asyncio.run(v3._could_be_at(Pool(), "v3_gen_x", SOL, rows)) == {}
    with pytest.raises(AssertionError, match="the bodies are read"):
        asyncio.run(v3._could_be_at(Pool(), "v3_gen_x", SOL, [open_one]))
