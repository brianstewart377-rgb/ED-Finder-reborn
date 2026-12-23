"""A claim's clock and a build's pace (edfinder_api/haul/first_port.py and
pace.py, on ``GET /api/v1/haul``, ``/haul/sites`` and
``/haul/builds/{market_id}/pace``).

What must hold: a claim is due four weeks after it was made while nothing says
its first port is finished; a site finished there, a site of another kind than
the colonisation ship, or people living there say it is; a reading from before a
newer claim says nothing of that claim; readings a few seconds apart are one
delivery, and a list that shows nothing new is none; and no member is told of
another's claims or deliveries.

The claim line, the colonisation ship and the depot lists are the real ones
tests/test_haul_claims.py uses. The rules are checked without a database.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

from edfinder_api.haul import first_port, pace
from tests.test_haul_claims import CLAIM, CLAIMED, SHIP, claim_at, claimed, two_builds  # noqa: F401
from tests.test_haul_page import database, haul, send, session  # noqa: F401
from tests.test_plugin_events import MY_FID, depot_lists, events_database, on_the_site  # noqa: F401

DAY = datetime(2026, 12, 20, 19, 0, tzinfo=timezone.utc)
SHIP_NAME = SHIP["StationName"]


# -- the rules, with no database -------------------------------------------------------------


def reading(after: timedelta = timedelta(hours=1), name: str | None = SHIP_NAME, kind: str = "SurfaceStation",
            complete: bool = False, failed: bool = False, system: int = CLAIMED) -> dict:
    return {"system_id64": system, "site_name": name, "site_type": kind, "read_at": DAY + after,
            "complete": complete, "failed": failed}


def one_port(*readings: dict) -> first_port.FirstPort:
    (found,) = first_port.first_ports(
        [{"system_id64": CLAIMED, "system_name": CLAIM["StarSystem"], "claimed_at": DAY, "journal_fid": MY_FID}],
        readings)
    return found


def test_a_claim_with_nothing_read_there_is_due_four_weeks_after_it():
    found = one_port()
    assert (found.standing, found.due_at) == ("waiting", datetime(2027, 1, 17, 19, 0, tzinfo=timezone.utc))
    # A site in another system says nothing of this one.
    assert one_port(reading(system=CLAIMED + 1, complete=True)) == found


@pytest.mark.parametrize("name", [SHIP_NAME, "System Colonisation Ship"])
def test_the_colonisation_ship_is_the_first_port_being_built(name):
    found = one_port(reading(name=name))
    assert found.standing == "building" and found.due_at == DAY + timedelta(days=28)


@pytest.mark.parametrize("seen", [
    reading(complete=True),
    # Nothing else can be placed before the first port is finished.
    reading(name="Orbital Construction Site: Somewhere", kind="SpaceConstructionDepot"),
    reading(name="Planetary Construction Site: Somewhere", kind="PlanetaryConstructionDepot", failed=True),
])
def test_a_finished_ship_or_any_other_site_says_the_first_port_is_finished(seen):
    found = one_port(reading(), seen)
    assert (found.standing, found.due_at) == ("finished", None)


def test_a_first_port_that_failed_has_no_clock():
    assert (one_port(reading(failed=True)).standing, one_port(reading(failed=True)).due_at) == ("failed", None)


def test_what_was_read_before_the_newest_claim_says_nothing_of_it():
    before = timedelta(days=-40)
    assert one_port(reading(before, failed=True), reading(before, complete=True)).standing == "waiting"
    # The ship of the new claim is another one: the newer reading counts.
    assert one_port(reading(timedelta(days=1), failed=True), reading(timedelta(days=2))).standing == "building"


@pytest.mark.parametrize("name, kind, over", [
    (SHIP_NAME, "SurfaceStation", True), ("System Colonisation Ship", "SurfaceStation", True),
    # Any other site has no time to be finished in.
    ("Orbital Construction Site: Somewhere", "SpaceConstructionDepot", False), (None, None, False)])
def test_a_first_port_not_read_for_four_weeks_is_finished_or_lost(name, kind, over):
    shown = first_port.builds.shown_site(name, kind)
    assert first_port.claim_over(*shown, DAY, DAY + timedelta(days=29)) is over
    assert not first_port.claim_over(*shown, DAY, DAY + timedelta(days=28))


def rises(*steps: tuple[float, float]) -> list[tuple[int, float]]:
    """What was delivered, in whole minutes after the start and in points."""
    found = pace.deliveries((DAY + timedelta(minutes=minutes), share) for minutes, share in steps)
    return [(round((one.at - DAY).total_seconds() / 60), round(one.share, 6)) for one in found]


def test_the_first_reading_is_where_the_count_starts():
    assert rises() == rises((0, 0.4)) == []


def test_each_rise_is_a_delivery_and_one_unloading_is_one():
    assert rises((0, 0.1), (20, 0.12), (45, 0.15)) == [(20, 0.02), (45, 0.03)]
    # Good after good from one hold, half a minute apart.
    assert rises((0, 0.1), (20, 0.12), (20.5, 0.13), (21, 0.15)) == [(21, 0.05)]


def test_a_list_that_shows_nothing_new_or_less_is_no_delivery():
    assert rises((0, 0.1), (20, 0.1), (40, 0.09), (60, 0.1), (80, 0.11)) == [(80, 0.01)]


# -- through the addresses -------------------------------------------------------------------

AS_ME = {"X-Test-Account": "mine"}


def lived_in(connection) -> None:
    connection.execute(
        """INSERT INTO v3_state.system_state (system_id64, name, x_ly, y_ly, z_ly, population, station_count,
                                             construction_site_count, system_updated_at, content_hash, source)
           VALUES (%s, 'x', 0, 0, 0, 1000, 1, 0, now(), 'test', 'test')""", (CLAIMED,))


def test_a_claim_has_its_clock_before_any_docking_until_people_live_there(claimed):  # noqa: F811
    async def scenario(client, key):
        await send(client, key, [claim_at("2026-11-14T01:51:22Z")])
        before = (await haul(client)).json(), (await client.get("/api/v1/haul/sites", headers=AS_ME)).json()
        lived_in(claimed)
        after = (await haul(client)).json(), (await client.get("/api/v1/haul/sites", headers=AS_ME)).json()
        return before, after, (await haul(client, "theirs")).json()

    try:
        (page, sites), (page_after, sites_after), theirs = session(claimed, scenario)
    finally:
        claimed.execute("DELETE FROM v3_state.system_state")
    clock = {"system_id64": str(CLAIMED), "system_name": CLAIM["StarSystem"], "journal_fid": MY_FID,
             "claimed_at": "2026-11-14T01:51:22Z", "first_port": "waiting", "due_at": "2026-12-12T01:51:22Z"}
    assert page["first_ports"] == sites["claims"] == [clock]
    assert page["builds"] == sites["sites"] == []
    # It is still their claim, with nothing left to wait for.
    assert page_after["first_ports"] == []
    assert sites_after["claims"] == [{**clock, "first_port": "finished", "due_at": None}]
    assert theirs["first_ports"] == []


def test_the_clock_goes_when_the_ship_s_list_says_it_is_complete(claimed):  # noqa: F811
    events, ship, _ = two_builds()
    done = on_the_site({**depot_lists()[1], "ConstructionComplete": True, "ConstructionProgress": 1.0},
                       {"id": ship}, "2026-11-25T20:00:00Z")

    async def scenario(client, key):
        await send(client, key, [claim_at("2026-11-14T01:51:22Z"), *events])
        first = (await haul(client)).json()["first_ports"]
        await send(client, key, [done])
        return first, (await haul(client)).json()["first_ports"]

    first, then = session(claimed, scenario)
    assert [(one["first_port"], one["due_at"]) for one in first] == [("building", "2026-12-12T01:51:22Z")]
    assert then == []


def test_a_first_port_goes_on_counting_only_as_long_as_its_claim_can_last(claimed):  # noqa: F811
    """A commander who claimed a system, hauled to its first port and has not played since."""
    ship = {"id": SHIP["MarketID"]}
    now = datetime.now(timezone.utc).replace(microsecond=0)

    def then(days: int) -> str:
        return (now - timedelta(days=days)).isoformat().replace("+00:00", "Z")

    async def scenario(client, key):
        found = []
        for days, share in ((29, 0.1), (27, 0.2)):
            await send(client, key, [claim_at(then(days)), {**SHIP, "timestamp": then(days)},
                                     on_the_site({**depot_lists()[1], "ConstructionProgress": share}, ship,
                                                 then(days))])
            (build,) = (await haul(client)).json()["builds"]
            (site,) = (await client.get("/api/v1/haul/sites", headers=AS_ME)).json()["sites"]
            found.append([(one["becomes_port"], one["still_on"], one["claim_over"]) for one in (build, site)])
        return found

    lost, on = session(claimed, scenario)
    assert lost == [(True, False, True)] * 2
    assert on == [(True, True, False)] * 2


def test_the_pace_is_the_member_s_own_readings_of_one_build(claimed):  # noqa: F811
    ship = {"id": SHIP["MarketID"]}
    now = datetime.now(timezone.utc).replace(microsecond=0)
    shares = ((40 * 24, 0.05), (50, 0.1), (26, 0.2), (3, 0.25), (2, 0.4))

    async def scenario(client, key):
        await send(client, key, [
            on_the_site({**depot_lists()[1], "ConstructionProgress": share}, ship,
                        (now - timedelta(hours=hours)).isoformat().replace("+00:00", "Z"))
            for hours, share in shares])
        path = "/api/v1/haul/builds/%d/pace" % ship["id"]
        return (await client.get(path, headers=AS_ME), await client.get(path, headers={"X-Test-Account": "theirs"}),
                await client.get(path))

    mine, theirs, nobody = session(claimed, scenario)
    # The reading of 40 days ago is too old to count from.
    assert [round(one["share"], 4) for one in mine.json()["deliveries"]] == [0.1, 0.05, 0.15]
    assert [datetime.fromisoformat(one["at"]) for one in mine.json()["deliveries"]] == [
        now - timedelta(hours=hours) for hours, _ in shares[2:]]
    assert theirs.json() == {"market_id": ship["id"], "deliveries": []}
    assert nobody.status_code == 401
