"""A build whose port is standing is finished (edfinder_api/haul/standing.py).

What must hold: a site is finished once a station that is no building site has
been seen in its system since the member last read the site, under its market
number or under its name; a station that was there before, one with another
name, two of one name, and one the game still calls only what it is prove
nothing; and then the build leaves Haul's list, its total and the count of what
is under construction, is given apart with its last list, and is counted again
when the member asks for it.

The sites and the ports are real: the two orbital and two planetary building
sites and the five finished places of one system among the twelve real Spansh
records, and EDDI's real depot list. A port that has been finished since is the
real site's own record under the name and kind the game gives the port.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

from edfinder_api.haul import standing
from tests.test_haul_claims import listed
from tests.test_haul_page import database, haul, send, session  # noqa: F401
from tests.test_haul_sellers import record_of
from tests.test_plugin_events import (  # noqa: F401
    SITE_SYSTEM, depot_lists, docked_at, events_database, on_the_site, the_site)
from tests.test_ports_seen import galaxy_schema, put_the_stations_in

# After test_ports_seen, which puts the listener's folder on the path.
from edfinder_observe.sightings import build_sighting, configure_observer_session, record_sightings  # noqa: E402

READ = datetime(2026, 11, 20, 11, 1, tzinfo=timezone.utc)
SEEN = READ + timedelta(days=4)


def the_stations() -> list[dict]:
    """The system's stations as the look-ups give them."""
    record = record_of(SITE_SYSTEM)
    whole = [*record["stations"], *(one for body in record["bodies"] for one in body.get("stations") or [])]
    return [{"system_id64": SITE_SYSTEM, "market_id": one["id"], "name": one["name"],
             "station_type": one.get("type"), "seen_at": SEEN} for one in whole]


SITES = [one for one in the_stations() if "Construction Site: " in one["name"]]
PORTS = [one for one in the_stations() if "Construction Site: " not in one["name"]]
assert (len(SITES), len(PORTS)) == (4, 5)


def reading(site: dict, **changes) -> dict:
    return {"system_id64": SITE_SYSTEM, "market_id": site["market_id"], "site_name": site["name"], "read_at": READ,
            "complete": False, "failed": False, **changes}


def finished(site: dict, **changes) -> dict:
    """The port the site becomes: its own name, and in orbit a market number of its own."""
    return {**site, "name": site["name"].split(": ", 1)[1], "station_type": "Outpost",
            "market_id": 4_400_000_000, **changes}


def found(site: dict, *stations: dict, others: tuple = ()) -> dict:
    return standing.matched([reading(site)], [reading(site), *others], stations)


def test_no_real_site_is_finished_by_the_sites_and_ports_beside_it():
    readings = [reading(site) for site in SITES]
    assert standing.matched(readings, readings, [*SITES, *PORTS]) == {}


@pytest.mark.parametrize("site", SITES, ids=["orbital 1", "orbital 2", "planetary 1", "planetary 2"])
def test_a_site_is_finished_when_its_port_is_seen_by_name_or_by_number(site):
    assert found(site, *PORTS, finished(site)) == {site["market_id"]: SEEN}
    # On the ground the port keeps the number, whatever it is called by then.
    renamed = finished(site, market_id=site["market_id"], name="Another Name")
    assert found(site, *PORTS, renamed) == {site["market_id"]: SEEN}
    spaced = finished(site)
    assert found(site, {**spaced, "name": "  " + spaced["name"].upper() + " "}) == {site["market_id"]: SEEN}


def test_what_proves_nothing_leaves_a_build_listed():
    site = SITES[0]
    # Seen before the member's own reading: they have been there since.
    assert found(site, finished(site, seen_at=READ)) == {} == found(site, finished(site, seen_at=None))
    assert found(site, finished(site, system_id64=SITE_SYSTEM + 1)) == {}
    # Two ports of the name, or two sites of it: whose is it?
    assert found(site, finished(site), finished(site, market_id=5)) == {}
    twin = reading(site, market_id=6)
    assert found(site, finished(site), others=(twin,)) == {}
    # The two sources may both name the one port: the first sighting counts,
    # which is nearer to the day it was finished.
    later = finished(site, seen_at=SEEN + timedelta(days=1))
    assert found(site, later, finished(site)) == {site["market_id"]: SEEN}
    # One that stood there when the member's own list was unfinished is another
    # station of the name, however lately it was seen again.
    assert found(site, later, finished(site, seen_at=READ - timedelta(days=1))) == {}


def test_the_ship_a_first_port_is_built_from_is_never_that_port():
    """The game once called every one of them this and nothing else, with a kind like a station's."""
    ship = {**SITES[0], "name": "System Colonisation Ship", "station_type": "SurfaceStation"}
    assert found(ship, ship, {**ship, "market_id": 7}) == {}
    # Spansh still has some so, where the member's own line has the ship's key and its port's name.
    named = {**ship, "name": "$EXT_PANEL_ColonisationShip; Test Port"}
    assert found(named, {**ship, "station_type": "planetary_outpost"}) == {}
    port = finished({**named, "name": "Orbital Construction Site: Test Port"})
    assert found(named, ship, port) == {named["market_id"]: SEEN}


# -- through the address ---------------------------------------------------------------------


@pytest.fixture
def docked_there(database):
    """The galaxy file's stations of the system."""
    put_the_stations_in(database, record_of(SITE_SYSTEM))
    database.execute("DELETE FROM v3_private.haul_system_claim")
    return database


def the_port_stands(connection, site: dict, at: datetime) -> None:
    """The nightly file of a later day: the site's own row is the port now."""
    connection.execute(
        f"UPDATE {galaxy_schema(connection)}.stations SET name = %s, source_updated_at = %s, station_type_id = "
        "(SELECT station_type_id FROM v3_vocab.station_type WHERE display_name = 'Outpost') WHERE market_id = %s",
        (site["name"].split(": ", 1)[1], at, site["id"]))


def test_a_finished_build_leaves_the_list_and_comes_back_when_it_is_asked_for(docked_there):
    site = the_site()
    lines = [docked_at(site, "2026-11-20T11:00:00Z"), on_the_site(depot_lists()[0], site, "2026-11-20T11:01:00Z")]
    asked_for = {"headers": {"X-Test-Account": "mine"}}

    async def scenario(client, key):
        await send(client, key, lines)
        before = (await haul(client)).json()
        the_port_stands(docked_there, site, SEEN)
        gone = (await haul(client)).json()
        back = (await client.get("/api/v1/haul", params={"counted": site["id"]}, **asked_for)).json()
        sites = (await client.get("/api/v1/haul/sites", **asked_for)).json()["sites"]
        colonies = (await client.get("/api/v1/haul/colonies", **asked_for)).json()["colonies"]
        # They dock again after that, and the site still wants goods: it was not finished.
        await send(client, key, [on_the_site(depot_lists()[0], site, "2026-11-28T11:01:00Z")])
        return before, gone, back, sites, colonies, (await haul(client)).json()

    before, gone, back, (one,), (colony,), again = session(docked_there, scenario)
    assert listed(before) == {site["id"]} and before["finished"] == [] and before["together"]["left_t"] > 0
    assert gone["builds"] == [] and gone["together"]["left_t"] == 0
    (build,) = gone["finished"]
    assert build["standing_at"] == "2026-11-24T11:01:00Z"
    assert {**build, "standing_at": None} == {**before["builds"][0], "standing_at": None}
    assert back["together"] == before["together"] and back["builds"] == []
    assert (one["state"], one["left_t"], one["progress"], one["finished_at"]) == (
        "complete", 0, 1.0, "2026-11-24T11:01:00Z")
    assert (colony["building"], colony["complete"], colony["left_t"]) == (0, 1, 0)
    assert listed(again) == {site["id"]} and again["finished"] == []


def test_somebody_docking_at_the_port_is_enough_before_the_nightly_file_has_it(docked_there):
    # The system's other site in orbit: what the feed saw is never deleted, so it would finish the first one
    # for the tests beside this.
    site = {**the_site(), "id": SITES[1]["market_id"], "name": SITES[1]["name"]}
    configure_observer_session(docked_there)
    try:
        record_sightings(docked_there, [build_sighting(
            source="eddn", market_id=4_400_000_000, system_id64=SITE_SYSTEM, station_name=finished(SITES[1])["name"],
            station_type="Outpost", economies=[], services=["dock"], landing_pads=None, source_record_ts=SEEN,
            observed_at=SEEN)])
    finally:
        for setting in ("ROLE", "lock_timeout", "statement_timeout"):
            docked_there.execute(f"RESET {setting}")

    async def scenario(client, key):
        await send(client, key, [docked_at(site, "2026-11-20T11:00:00Z"),
                                 on_the_site(depot_lists()[0], site, "2026-11-20T11:01:00Z")])
        return (await haul(client)).json(), (await haul(client, "theirs")).json()
    mine, theirs = session(docked_there, scenario)
    assert mine["builds"] == [] and [one["market_id"] for one in mine["finished"]] == [site["id"]]
    assert theirs["builds"] == theirs["finished"] == []
