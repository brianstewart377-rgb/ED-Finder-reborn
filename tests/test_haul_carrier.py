"""A member's own fleet carrier, from their journal ("Haul — design", step 7):
edfinder_api/haul/carrier.py, through the plugin's address.

The journal lines are real (tests/fixtures/haul/carrier-journal-samples.jsonl:
five ``CargoTransfer`` lines and three ``CarrierStats`` lines the game wrote
on one morning, with the carrier's number, call sign and name replaced). The
``Docked`` lines are built here, at that made-up carrier, in a real system's
name taken from the Spansh records as tests/test_plugin_events.py does; this
file holds neither the system's name nor any player's.

What must hold: transfers add up to a figure for each good only while the
member is docked at their own carrier, which a status line has named; a new
game session forgets where the member was docked; sending the same journals
again changes nothing; a transfer that would take a good below nothing leaves
it at nothing and says it does not add up; the carrier's own total is kept
from its newest status line; and a line that is not what the game writes is
refused.

The game's own list of what is on a carrier (``CapiFleetCarrier``, which the
plugin makes from EDMC's copy of Frontier's ``/fleetcarrier`` answer) is the
starting figure for every good: goods on it are set, every other good of that
carrier is set to nothing, transfers after it are added on top and transfers
before it are in it already, the same list again changes nothing, and a list
for a carrier no status line has named, or one that is not what the plugin
sends, changes nothing. The goods in these lists are real (the ones the real
journal lines above move); the list's shape is the one EDMC's documentation and
two published plugins read (``name.callsign``, ``cargo[].commodity``, ``qty``).

Needs RATINGS_V4_VALIDATION_DATABASE_URL. CI sets EDF_DB_TESTS_REQUIRED=1 so
it cannot be skipped there.
"""
from __future__ import annotations

import copy
import json
from datetime import datetime, timezone
from pathlib import Path

import pytest

from tests.test_plugin_events import (  # noqa: F401  (events_database is a fixture)
    MINE, THEIRS, events_database, limiter, send, the_site, through_the_address)
from edfinder_api.cpe.cargo import good_names  # noqa: E402
from edfinder_api.haul import carrier  # noqa: E402

SAMPLES = Path(__file__).resolve().parent / "fixtures" / "haul" / "carrier-journal-samples.jsonl"
# The made-up carrier the real lines were given, and another one's number.
CARRIER = 3700000007
ANOTHER = 3700000009


def lines() -> list[dict]:
    return [json.loads(line) for line in SAMPLES.read_text(encoding="utf-8").splitlines()]


def docked_at_a_carrier(market_id: int, at: str) -> dict:
    """The game's Docked line at a fleet carrier, in a real system."""
    site = the_site()
    return {"timestamp": at, "event": "Docked", "StationName": "AAA-000", "StationType": "FleetCarrier",
            "StarSystem": site["system_name"], "SystemAddress": site["system_id64"], "MarketID": market_id}


def located_at_a_carrier(market_id: int, at: str, docked: bool = True) -> dict:
    """The line the game writes first when a session starts at a carrier (it writes no Docked line then),
    cut down as the plugin sends it, with the game's own field names."""
    site = the_site()
    line = {"timestamp": at, "event": "Location", "Docked": docked}
    if docked:
        line.update({"StationName": "AAA-000", "StationType": "FleetCarrier",
                     "SystemAddress": site["system_id64"], "MarketID": market_id})
    return line


def transfer(at: str, good: str, count: int, direction: str = "tocarrier") -> dict:
    return {"timestamp": at, "event": "CargoTransfer",
            "Transfers": [{"Type": good, "Count": count, "Direction": direction}]}


@pytest.fixture
def database(events_database):
    for table in ("haul_carrier_stock", "haul_carrier", "haul_site_reading"):
        events_database.execute("DELETE FROM v3_private.%s" % table)
    events_database.execute("DELETE FROM v3_identity.plugin_key")
    limiter.reset()
    return events_database


def stock(database) -> dict[str, tuple]:
    return {row[0]: (row[1], row[2], row[3]) for row in database.execute(
        "SELECT symbol, tonnes, source, does_not_add_up FROM v3_private.haul_carrier_stock "
        "ORDER BY symbol").fetchall()}


def run(database, *batches, docked=None):
    """Send each batch in turn; the receipts' bodies. Each call makes a key of its
    own, so the keys of earlier calls are cleared (a member may hold only a few)."""
    database.execute("DELETE FROM v3_identity.plugin_key")

    async def scenario(client, pool, key):
        return [(await send(client, key, batch, docked=docked)) for batch in batches]

    answers = through_the_address(database, scenario)
    assert [answer.status_code for answer in answers] == [200] * len(batches), [a.text for a in answers]
    return [answer.json() for answer in answers]


def the_morning() -> list[dict]:
    """Docked at the carrier, then the real lines in time order."""
    return [docked_at_a_carrier(CARRIER, "2026-11-08T09:34:11Z"), *lines()]


def test_transfers_at_the_members_own_carrier_are_added_up_from_the_real_lines(database):
    (receipt,) = run(database, the_morning())
    # Five transfers took effect; of the three status lines the newest is
    # kept and the two before it are spent.
    assert receipt == {"received": 9, "kept": 6, "repeated": 2, "left_for_later": 0, "refused": 0,
                       "reasons": []}
    # Steel: +1232, -1232, then 512 more taken than ever arrived: nothing left
    # and it does not add up. Titanium: two lots of 1232 and 661 taken off.
    # Polymers and food cartridges were only ever taken off.
    assert stock(database) == {
        "steel": (0, "transfers", True),
        "titanium": (1232 * 2 - 661, "transfers", False),
        "polymers": (0, "transfers", True),
        "foodcartridges": (0, "transfers", True),
    }
    newest = [line for line in lines() if line["event"] == "CarrierStats"][-1]
    assert database.execute(
        "SELECT owner_account_id, carrier_id, callsign, total_cargo_t, total_seen_at "
        "FROM v3_private.haul_carrier").fetchall()[0][:4] == (
            MINE, CARRIER, "AAA-000", newest["SpaceUsage"]["Cargo"])


def test_sending_the_same_journals_again_changes_nothing(database):
    first, again = run(database, the_morning(), the_morning())
    assert first["kept"] == 6
    # Every transfer and the carrier's total are already there.
    assert (again["kept"], again["repeated"], again["refused"]) == (0, 8, 0)
    assert stock(database)["titanium"] == (1232 * 2 - 661, "transfers", False)
    assert database.execute("SELECT count(*) FROM v3_private.haul_carrier").fetchone()[0] == 1


def test_past_journals_sent_after_newer_ones_do_not_move_a_figure_back(database):
    morning = the_morning()
    late = transfer("2026-11-08T12:00:00Z", "titanium", 100)
    run(database, [morning[0], *lines()[:3], late])
    # An older transfer than the one already applied is left out, not added.
    before = stock(database)
    older = transfer("2026-11-08T09:40:00Z", "titanium", 500)
    (receipt,) = run(database, [morning[0], older])
    assert receipt["kept"] == 0
    assert stock(database) == before


def test_past_journals_newest_first_end_where_the_same_in_order_do(database, tmp_path, monkeypatch):
    """The plugin sends the newest files first ("Send past journals"). What the site
    adds up, and a claim that was given up later, come out as if it had not."""
    from tests.test_edmc_plugin import plugin
    from tests.test_plugin_events import ADDRESS, MY_FID
    stats = next(line for line in lines() if line["event"] == "CarrierStats")
    system = {"StarSystem": the_site()["system_name"], "SystemAddress": the_site()["system_id64"]}
    days = {
        "2026-11-07": [
            {**stats, "timestamp": "2026-11-07T09:00:00Z"}, docked_at_a_carrier(CARRIER, "2026-11-07T09:01:00Z"),
            transfer("2026-11-07T09:02:00Z", "steel", 700), transfer("2026-11-07T09:03:00Z", "copper", 50),
            {"timestamp": "2026-11-07T09:04:00Z", "event": "ColonisationSystemClaim", **system}],
        "2026-11-08": the_morning(),
        "2026-11-09": [
            {"timestamp": "2026-11-09T09:00:00Z", "event": "ColonisationSystemClaimRelease", **system},
            located_at_a_carrier(CARRIER, "2026-11-09T09:01:00Z"), transfer("2026-11-09T09:02:00Z", "steel", 100)]}
    for day, events in days.items():
        start = {"timestamp": day + "T07:00:00Z", "event": "Commander", "FID": MY_FID}
        (tmp_path / ("Journal.%sT070000.01.log" % day)).write_text(
            "\n".join(map(json.dumps, [start, *events])) + "\n", encoding="utf-8")

    def ends_as(send_them) -> tuple:
        for table in ("haul_carrier_stock", "haul_carrier", "haul_system_claim"):
            database.execute("DELETE FROM v3_private.%s" % table)
        send_them()
        return stock(database), database.execute(
            "SELECT released_at > claimed_at FROM v3_private.haul_system_claim").fetchall()

    def by_the_plugin():
        monkeypatch.setattr(plugin, "PAST_FILES_TOGETHER", 1)
        bodies = []
        out = plugin.Sender(lambda url, body, key: bodies.append(body) or 200,
                            lambda: ("a key", "https://ed-finder.test"), lambda text: None)
        plugin.queue_past_journals(tmp_path, out, lambda text: None)
        out.one_round()
        assert bodies[0]["events"][0]["timestamp"].startswith("2026-11-09") and len(bodies) > 3
        database.execute("DELETE FROM v3_identity.plugin_key")

        async def scenario(client, pool, key):
            return [await client.post(ADDRESS, json=body, headers={"Authorization": "Bearer %s" % key}) for body in bodies]
        assert {answer.status_code for answer in through_the_address(database, scenario)} == {200}

    in_order = ends_as(lambda: run(database, *days.values()))
    assert in_order[0]["copper"] == (50, "transfers", False) and in_order[1] == [(True,)]
    assert ends_as(by_the_plugin) == in_order


def test_only_the_members_own_carrier_counts(database):
    site_dock = docked_at_a_carrier(ANOTHER, "2026-11-08T09:00:00Z")
    stats = [line for line in lines() if line["event"] == "CarrierStats"][0]
    # Docked at a different carrier: the member's own is named, but this is not it.
    (elsewhere,) = run(database, [stats, site_dock, transfer("2026-11-08T09:05:00Z", "steel", 50)])
    assert elsewhere["left_for_later"] == 1 and stock(database) == {}
    # Not docked anywhere the journal has shown.
    (nowhere,) = run(database, [transfer("2026-11-08T09:06:00Z", "steel", 50)])
    assert nowhere["left_for_later"] == 1 and stock(database) == {}
    # A carrier the member's status lines have never named is not theirs.
    database.execute("DELETE FROM v3_private.haul_carrier")
    (unnamed,) = run(database, [docked_at_a_carrier(CARRIER, "2026-11-08T09:07:00Z"),
                                transfer("2026-11-08T09:08:00Z", "steel", 50)])
    assert unnamed["left_for_later"] == 1 and stock(database) == {}
    # Once a status line names it, the same lines count.
    (named,) = run(database, [stats, docked_at_a_carrier(CARRIER, "2026-11-08T09:07:00Z"),
                              transfer("2026-11-08T09:08:00Z", "steel", 50)])
    assert named["kept"] == 2 and stock(database) == {"steel": (50, "transfers", False)}
    # It is kept under the member whose key sent it, and no one else.
    assert database.execute(
        "SELECT DISTINCT owner_account_id FROM v3_private.haul_carrier_stock").fetchall() == [(MINE,)]


def test_a_new_game_session_forgets_where_the_member_was_docked(database):
    stats = [line for line in lines() if line["event"] == "CarrierStats"][0]
    session = {"timestamp": "2026-11-08T09:30:00Z", "event": "LoadGame"}
    (receipt,) = run(database, [stats, docked_at_a_carrier(CARRIER, "2026-11-08T09:10:00Z"), session,
                                transfer("2026-11-08T09:35:00Z", "steel", 50)])
    # Nothing in the new session says where the ship is, so the transfer
    # cannot be placed.
    assert receipt["left_for_later"] == 2 and stock(database) == {}


def test_a_session_that_starts_docked_at_the_carrier_is_placed_by_its_location_line(database):
    stats = [line for line in lines() if line["event"] == "CarrierStats"][0]
    session = {"timestamp": "2026-11-08T09:30:00Z", "event": "LoadGame"}
    (receipt,) = run(database, [stats, session, located_at_a_carrier(CARRIER, "2026-11-08T09:30:05Z"),
                                transfer("2026-11-08T09:35:00Z", "steel", 50)])
    # Only the LoadGame line itself is left for later.
    assert receipt["kept"] == 2 and receipt["left_for_later"] == 1
    assert stock(database) == {"steel": (50, "transfers", False)}


def test_a_location_line_at_another_carrier_or_in_space_places_nothing(database):
    stats = [line for line in lines() if line["event"] == "CarrierStats"][0]
    session = {"timestamp": "2026-11-08T09:30:00Z", "event": "LoadGame"}
    (elsewhere,) = run(database, [stats, session, located_at_a_carrier(ANOTHER, "2026-11-08T09:30:05Z"),
                                  transfer("2026-11-08T09:35:00Z", "steel", 50)])
    assert elsewhere["left_for_later"] == 2 and stock(database) == {}
    # Brought back in space after having been docked: no longer at the carrier.
    (in_space,) = run(database, [stats, docked_at_a_carrier(CARRIER, "2026-11-08T09:10:00Z"),
                                 located_at_a_carrier(CARRIER, "2026-11-08T09:30:05Z", docked=False),
                                 transfer("2026-11-08T09:35:00Z", "steel", 50)])
    assert in_space["left_for_later"] == 2 and stock(database) == {}


def test_the_plugins_last_location_line_places_the_first_transfer_of_a_batch(database):
    stats = [line for line in lines() if line["event"] == "CarrierStats"][0]
    where = located_at_a_carrier(CARRIER, "2026-11-08T09:30:05Z")
    (receipt,) = run(database, [stats, transfer("2026-11-08T09:35:00Z", "steel", 50)], docked=where)
    assert receipt["kept"] == 2 and stock(database) == {"steel": (50, "transfers", False)}


def test_the_plugins_last_docked_line_places_the_first_transfer_of_a_batch(database):
    stats = [line for line in lines() if line["event"] == "CarrierStats"][0]
    dock = docked_at_a_carrier(CARRIER, "2026-11-08T09:10:00Z")
    (receipt,) = run(database, [stats, transfer("2026-11-08T09:35:00Z", "steel", 50)], docked=dock)
    assert receipt["kept"] == 2 and stock(database) == {"steel": (50, "transfers", False)}


def test_goods_moved_in_the_same_second_are_added_together(database):
    stats = [line for line in lines() if line["event"] == "CarrierStats"][0]
    both = [transfer("2026-11-08T10:00:00Z", "steel", 100), transfer("2026-11-08T10:00:00Z", "steel", 50),
            transfer("2026-11-08T10:00:00Z", "steel", 30, "toship")]
    batch = [stats, docked_at_a_carrier(CARRIER, "2026-11-08T09:59:00Z"), *both]
    first, again = run(database, batch, batch)
    assert first["kept"] == 4 and stock(database) == {"steel": (120, "transfers", False)}
    assert again["kept"] == 0


def test_lines_that_are_not_what_the_game_writes_are_refused(database):
    stats = [line for line in lines() if line["event"] == "CarrierStats"][0]
    no_usage = copy.deepcopy(stats)
    del no_usage["SpaceUsage"]
    odd_call_sign = {**copy.deepcopy(stats), "Callsign": "not a call sign", "timestamp": "2026-11-08T09:50:00Z"}
    batch = [
        stats, odd_call_sign, {**no_usage, "timestamp": "2026-11-08T09:51:00Z"},
        docked_at_a_carrier(CARRIER, "2026-11-08T09:52:00Z"),
        transfer("2026-11-08T10:00:00Z", "steel", 10, "sideways"),
        transfer("2026-11-08T10:00:01Z", "Liquid oxygen", 10),
        transfer("2026-11-08T10:00:02Z", "steel", -10),
        {"timestamp": "2026-11-08T10:00:03Z", "event": "CargoTransfer", "Transfers": []},
        transfer("2026-11-08T10:00:04Z", "steel", 10),
    ]
    (receipt,) = run(database, batch)
    assert receipt["refused"] == 5 and receipt["kept"] == 2
    assert any("neither to the carrier nor to the ship" in reason for reason in receipt["reasons"])
    assert any("space usage is missing" in reason for reason in receipt["reasons"])
    # The odd call sign is dropped, the figure is kept.
    assert database.execute("SELECT callsign FROM v3_private.haul_carrier").fetchall() == [(None,)]
    assert stock(database) == {"steel": (10, "transfers", False)}


def test_what_a_status_line_and_a_transfer_hold_is_checked_by_the_helpers():
    stats = [line for line in lines() if line["event"] == "CarrierStats"][0]
    usage = stats["SpaceUsage"]
    assert carrier.stats_of(stats) == carrier.Stats(
        CARRIER, "AAA-000", usage["Cargo"], usage["Cargo"] + usage["FreeSpace"], stats["FuelLevel"])
    assert carrier.transfers_of(lines()[-1]) == [
        ("steel", -512), ("titanium", -661), ("polymers", -44), ("foodcartridges", -15)]
    assert carrier.carrier_dock(docked_at_a_carrier(CARRIER, "2026-11-08T09:00:00Z")) == CARRIER
    assert carrier.carrier_dock({**docked_at_a_carrier(CARRIER, "x"), "StationType": "Coriolis"}) is None
    assert carrier.carrier_dock(None) is None


def test_a_typed_figure_is_the_starting_point_the_journals_later_transfers_add_to(database):
    """The journal never says what was aboard before its first transfer, so
    the member can type it. Transfers stamped before the figure was typed are
    in it already; later ones are added; sending the journals again changes
    nothing."""
    typed_at = datetime(2026, 11, 8, 12, 0, tzinfo=timezone.utc)
    after = [docked_at_a_carrier(CARRIER, "2026-11-08T12:59:00Z"),
             transfer("2026-11-08T13:00:00Z", "steel", 250),
             transfer("2026-11-08T13:01:00Z", "titanium", 40, "toship")]
    before = [docked_at_a_carrier(CARRIER, "2026-11-08T11:58:00Z"),
              transfer("2026-11-08T11:59:00Z", "steel", 999)]

    async def scenario(client, pool, key):
        await send(client, key, the_morning())
        async with pool.acquire() as conn:
            saved = await carrier.set_typed(conn, MINE, CARRIER, [("steel", 5000), ("titanium", 100)], typed_at)
        # The whole morning again, and then one transfer from before the figure was typed.
        await send(client, key, the_morning())
        await send(client, key, before)
        typed_only = stock(database)
        await send(client, key, after)
        return saved, typed_only

    saved, typed_only = through_the_address(database, scenario)
    assert saved == 2
    # Typed goods are set, and no longer flagged; the others are as they were.
    assert typed_only == {
        "steel": (5000, "typed", False),
        "titanium": (100, "typed", False),
        "polymers": (0, "transfers", True),
        "foodcartridges": (0, "transfers", True),
    }
    # Later transfers add to the typed figure and leave its source alone.
    assert stock(database)["steel"] == (5250, "typed", False)
    assert stock(database)["titanium"] == (60, "typed", False)
    row = database.execute(
        "SELECT source_at, changed_at FROM v3_private.haul_carrier_stock WHERE symbol = 'steel'").fetchone()
    assert row[0] == typed_at and row[1] == datetime(2026, 11, 8, 13, 0, tzinfo=timezone.utc)


def test_a_typed_figure_is_changed_again_and_never_passes_a_carriers_space(database):
    async def scenario(client, pool, key):
        await send(client, key, the_morning())
        async with pool.acquire() as conn:
            moment = datetime(2026, 11, 8, 12, 0, tzinfo=timezone.utc)
            await carrier.set_typed(conn, MINE, CARRIER, [("steel", 100)], moment)
            await carrier.set_typed(conn, MINE, CARRIER, [("steel", 40_000), ("copper", -5)],
                                    moment.replace(hour=13))
            return await carrier.mine_now(conn, MINE), await carrier.mine_now(conn, THEIRS)

    mine, nobodys = through_the_address(database, scenario)
    assert [one.carrier_id for one in mine] == [CARRIER] and nobodys == []
    assert stock(database)["steel"] == (carrier.CARRIER_CAPACITY_T, "typed", False)
    assert stock(database)["copper"] == (0, "typed", False)


def the_games_list(at: str, goods: dict[str, int], callsign: str = "AAA-000") -> dict:
    """The line the plugin makes from Frontier's list: one stack per good."""
    return {"timestamp": at, "event": "CapiFleetCarrier", "Callsign": callsign,
            "Cargo": [{"Name": name, "Count": count} for name, count in goods.items()]}


def test_the_games_list_sets_every_good_and_later_transfers_are_added_on_top(database):
    # The morning's transfers leave steel, polymers and food cartridges at nothing
    # (flagged: more was taken off than the journal saw arrive) and titanium at 1803.
    run(database, the_morning())
    listed = the_games_list("2026-11-08T12:00:00Z", {"steel": 1200, "titanium": 300, "liquidoxygen": 77})
    (receipt,) = run(database, [listed])
    assert receipt == {"received": 1, "kept": 1, "repeated": 0, "left_for_later": 0, "refused": 0, "reasons": []}
    at = datetime(2026, 11, 8, 12, 0, tzinfo=timezone.utc)
    # Listed goods are set, flags cleared; goods not on the list are set to nothing too.
    assert stock(database) == {
        "steel": (1200, "frontier", False),
        "titanium": (300, "frontier", False),
        "liquidoxygen": (77, "frontier", False),
        "polymers": (0, "frontier", False),
        "foodcartridges": (0, "frontier", False),
    }
    # Sending the same list again, or the whole morning again, changes nothing.
    again, morning = run(database, [listed], the_morning())
    assert again["kept"] == 0 and again["repeated"] == 1
    assert morning["kept"] == 0
    assert stock(database)["steel"] == (1200, "frontier", False)
    # A transfer after the list is added to it; one before it is in it already.
    after = [docked_at_a_carrier(CARRIER, "2026-11-08T12:59:00Z"),
             transfer("2026-11-08T13:00:00Z", "steel", 250),
             transfer("2026-11-08T13:01:00Z", "titanium", 40, "toship"),
             transfer("2026-11-08T11:59:00Z", "steel", 999)]
    run(database, after)
    assert stock(database)["steel"] == (1450, "frontier", False)
    assert stock(database)["titanium"] == (260, "frontier", False)
    row = database.execute(
        "SELECT source_at, changed_at FROM v3_private.haul_carrier_stock WHERE symbol = 'steel'").fetchone()
    assert row == (at, datetime(2026, 11, 8, 13, 0, tzinfo=timezone.utc))
    # A list is applied good by good, and only where it is newer than all that is known of the good:
    # one older than everything kept changes nothing; one between changes only the untouched goods.
    (older,) = run(database, [the_games_list("2026-11-08T11:00:00Z", {"steel": 5})])
    assert older["kept"] == 0 and stock(database)["steel"] == (1450, "frontier", False)
    (between,) = run(database, [the_games_list("2026-11-08T12:30:00Z", {"steel": 5})])
    assert between["kept"] == 1
    assert stock(database)["steel"] == (1450, "frontier", False) and stock(database)["liquidoxygen"][0] == 0
    (newer,) = run(database, [the_games_list("2026-11-08T14:00:00Z", {"steel": 5})])
    assert newer["kept"] == 1
    assert stock(database)["steel"] == (5, "frontier", False)
    assert stock(database)["titanium"] == (0, "frontier", False)


def test_a_list_and_the_status_line_that_names_its_carrier_can_come_in_one_batch(database):
    stats = [line for line in lines() if line["event"] == "CarrierStats"][0]
    # No status line has been seen: the list waits for one.
    (waits,) = run(database, [the_games_list("2026-11-08T12:00:00Z", {"steel": 10})])
    assert waits["left_for_later"] == 1 and stock(database) == {}
    (together,) = run(database, [the_games_list("2026-11-08T12:00:00Z", {"steel": 10}), stats])
    assert together["kept"] == 2 and stock(database) == {"steel": (10, "frontier", False)}


def test_a_list_for_a_carrier_that_is_not_the_members_changes_nothing(database):
    run(database, [[line for line in lines() if line["event"] == "CarrierStats"][0]])
    (other,) = run(database, [the_games_list("2026-11-08T12:00:00Z", {"steel": 10}, callsign="ZZZ-999")])
    assert other["left_for_later"] == 1 and stock(database) == {}


def test_a_list_that_is_not_what_the_plugin_sends_is_refused(database):
    run(database, [[line for line in lines() if line["event"] == "CarrierStats"][0]])
    good = the_games_list("2026-11-08T12:00:00Z", {"steel": 10})
    too_much = the_games_list("2026-11-08T12:01:00Z", {"steel": 20_000, "titanium": 6_000})
    batch = [
        {**good, "timestamp": "2026-11-08T12:02:00Z", "Callsign": "not a call sign"},
        {**good, "timestamp": "2026-11-08T12:03:00Z", "Cargo": "steel"},
        {**good, "timestamp": "2026-11-08T12:04:00Z", "Cargo": [{"Name": "steel", "Count": -4}]},
        {**good, "timestamp": "2026-11-08T12:05:00Z", "Cargo": [{"Name": "steel", "Count": "10"}]},
        {**good, "timestamp": "2026-11-08T12:06:00Z", "Cargo": ["steel"]},
        too_much,
    ]
    (receipt,) = run(database, batch)
    assert receipt["refused"] == 6 and receipt["kept"] == 0
    assert any("more than a carrier can hold" in reason for reason in receipt["reasons"])
    assert stock(database) == {}


def test_what_a_list_holds_is_checked_by_the_helper():
    shown = carrier.snapshot_of({"event": "CapiFleetCarrier", "Callsign": "AAA-000", "Cargo": [
        {"Name": "steel", "Count": 100}, {"Name": "Steel", "Count": 20},
        {"Name": "$titanium_name;", "Count": 5}, {"Name": "Liquid oxygen", "Count": 7},
        {"Name": "Ancient Key!!", "Count": 0}, {"Name": "", "Count": 3}, {"Name": None, "Count": 3},
    ]})
    # Stacks of one good are added; a name with spaces is the symbol without them;
    # names that are nothing the game writes are left out, not refused.
    assert shown.callsign == "AAA-000"
    assert shown.goods == {"steel": 120, "titanium": 5, "liquidoxygen": 7, "ancientkey": 0}


def test_a_list_that_names_goods_as_the_game_shows_them_gives_their_symbols():
    names = good_names()
    shown = carrier.snapshot_of({"event": "CapiFleetCarrier", "Callsign": "AAA-000",
                                 "Cargo": [{"Name": name, "Count": 1} for name in names.values()]})
    # Each of the 55 construction goods, named as the sheet shows it, is its own symbol.
    assert shown.goods == {symbol: 1 for symbol in names}
    # Five are shown under a name that is not their symbol: a list that names them so
    # must not make a good no build asks for.
    five = {"Agri-Medicines": "agriculturalmedicines", "H.E. Suits": "hazardousenvironmentsuits",
            "Microbial Furnaces": "heliostaticfurnaces", "Muon Imager": "mutomimager",
            "Land Enrichment Systems": "terrainenrichmentsystems"}
    assert {name: symbol for symbol, name in names.items() if name in five} == {
        name: symbol for name, symbol in five.items()}
    # Either name is the same good, and so is the game's own spelling of the symbol.
    both = carrier.snapshot_of({"event": "CapiFleetCarrier", "Callsign": "AAA-000", "Cargo": [
        {"Name": "H.E. Suits", "Count": 10}, {"Name": "hazardousenvironmentsuits", "Count": 5},
        {"Name": "$mutomimager_name;", "Count": 20}, {"Name": "Muon Imager", "Count": 4},
        {"Name": "Ancient Key", "Count": 3}]})
    assert both.goods == {"hazardousenvironmentsuits": 15, "mutomimager": 24, "ancientkey": 3}


def test_a_list_naming_a_good_by_its_shown_name_sets_that_goods_figure(database):
    stats = [line for line in lines() if line["event"] == "CarrierStats"][0]
    (receipt,) = run(database, [stats, the_games_list(
        "2026-11-08T12:00:00Z", {"H.E. Suits": 40, "Agri-Medicines": 7, "Liquid oxygen": 3})])
    assert receipt["kept"] == 2 and receipt["refused"] == 0
    assert stock(database) == {
        "hazardousenvironmentsuits": (40, "frontier", False),
        "agriculturalmedicines": (7, "frontier", False),
        "liquidoxygen": (3, "frontier", False),
    }


def test_an_older_transfer_of_a_good_the_games_list_leaves_out_adds_nothing(database):
    """The list holds every good aboard, so a good it does not name is at nothing from the
    list's time on. A transfer from before it (sent again by "Send past journals") is in that
    nothing already, even for a good that has no figure yet to hold it back."""
    stats = [line for line in lines() if line["event"] == "CarrierStats"][0]
    before = [docked_at_a_carrier(CARRIER, "2026-11-08T10:59:00Z"),
              transfer("2026-11-08T11:00:00Z", "liquidoxygen", 300),
              transfer("2026-11-08T11:01:00Z", "polymers", 80, "toship")]
    after = [docked_at_a_carrier(CARRIER, "2026-11-08T12:59:00Z"),
             transfer("2026-11-08T13:00:00Z", "liquidoxygen", 40)]
    run(database, [stats, the_games_list("2026-11-08T12:00:00Z", {"steel": 1200})])
    assert stock(database) == {"steel": (1200, "frontier", False)}
    (old,) = run(database, before)
    assert (old["kept"], old["repeated"]) == (0, 2)
    assert stock(database) == {"steel": (1200, "frontier", False)}
    # One after the list is added, and the old ones sent again still change nothing.
    (new,) = run(database, after)
    assert new["kept"] == 1
    (again,) = run(database, before)
    assert again["kept"] == 0
    assert stock(database) == {"steel": (1200, "frontier", False), "liquidoxygen": (40, "transfers", False)}


EMPTY = the_games_list("2026-11-08T12:00:00Z", {})
NOTHING = ("frontier", False)


def moved(minute: str, good: str, tonnes: int, direction: str = "tocarrier") -> list[dict]:
    """Docked at the carrier, and goods moved half a minute after."""
    return [docked_at_a_carrier(CARRIER, "2026-11-08T%s:00Z" % minute),
            transfer("2026-11-08T%s:30Z" % minute, good, tonnes, direction)]


def test_a_list_with_nothing_on_it_is_a_list_and_goods_put_on_later_count_from_nothing(database):
    stats = [line for line in lines() if line["event"] == "CarrierStats"][0]
    (receipt,) = run(database, [stats, EMPTY])
    assert receipt["kept"] == 2 and stock(database) == {"tritium": (0, *NOTHING)}
    before, after, taken, again = run(
        database, moved("11:00", "steel", 300), moved("12:10", "steel", 700), moved("12:20", "steel", 50, "toship"),
        [*moved("11:00", "steel", 300), EMPTY, *moved("12:10", "steel", 700)])
    # What was moved before the list is in its nothing already, and nothing sent again counts twice.
    assert (before["kept"], after["kept"], taken["kept"], again["kept"]) == (0, 1, 1, 0)
    assert stock(database) == {"tritium": (0, *NOTHING), "steel": (650, "transfers", False)}
    # The next lists take over: one with goods, and one with none again.
    run(database, [the_games_list("2026-11-08T13:00:00Z", {"steel": 640})])
    assert stock(database) == {"tritium": (0, *NOTHING), "steel": (640, *NOTHING)}
    (emptied,) = run(database, [the_games_list("2026-11-08T14:00:00Z", {})])
    assert emptied["kept"] == 1 and stock(database) == {"tritium": (0, *NOTHING), "steel": (0, *NOTHING)}


def test_an_empty_list_that_comes_behind_a_movement_leaves_it_alone(database):
    """The list is up to a quarter of an hour old: goods, and tritium, were put on since."""
    stats = [line for line in lines() if line["event"] == "CarrierStats"][0]
    run(database, [stats, *moved("12:05", "steel", 700), *moved("12:06", "tritium", 90)])
    (late, again) = run(database, [EMPTY], [EMPTY])
    assert (late["kept"], again["kept"]) == (1, 0)
    assert stock(database) == {"advancedcatalysers": (0, *NOTHING), "steel": (700, "transfers", False),
                               "tritium": (90, "transfers", False)}


def test_transfers_from_both_sides_of_an_empty_list_wait_for_the_next_one(database):
    """300 t were put on and are gone again, unseen, by the time of the list. What was added
    up of them and of the 700 t since is not what is aboard, so it goes on counting for nothing."""
    stats = [line for line in lines() if line["event"] == "CarrierStats"][0]
    run(database, [stats, *moved("11:00", "steel", 300), *moved("12:05", "steel", 700)])
    (late,) = run(database, [EMPTY])
    assert late["kept"] == 0 and stock(database) == {"steel": (1000, "transfers", False)}


def test_an_older_transfer_in_the_same_batch_as_a_newer_list_adds_nothing(database):
    stats = [line for line in lines() if line["event"] == "CarrierStats"][0]
    (receipt,) = run(database, [
        stats, docked_at_a_carrier(CARRIER, "2026-11-08T10:59:00Z"),
        transfer("2026-11-08T11:00:00Z", "liquidoxygen", 300),
        the_games_list("2026-11-08T12:00:00Z", {"steel": 5})])
    assert receipt["refused"] == 0
    assert stock(database) == {"steel": (5, "frontier", False)}


def test_a_typed_figure_is_not_a_list_of_everything_aboard(database):
    """A typed figure is for the goods typed only: an older transfer of another good still adds up."""
    stats = [line for line in lines() if line["event"] == "CarrierStats"][0]
    old = [docked_at_a_carrier(CARRIER, "2026-11-08T10:59:00Z"), transfer("2026-11-08T11:00:00Z", "liquidoxygen", 300)]

    async def scenario(client, pool, key):
        await send(client, key, [stats])
        async with pool.acquire() as conn:
            await carrier.set_typed(conn, MINE, CARRIER, [("steel", 100)],
                                    datetime(2026, 11, 8, 12, 0, tzinfo=timezone.utc))
        await send(client, key, old)

    through_the_address(database, scenario)
    assert stock(database) == {"steel": (100, "typed", False), "liquidoxygen": (300, "transfers", False)}


# -- whose carrier it is, and how much it can hold (migration 039) ---------------------------

MIGRATION_039 = Path(__file__).resolve().parents[1] / "sql" / "v3" / "migrations" / "039_v3_haul_carrier_owner_and_room.sql"


def the_carrier_row(database):
    return database.execute(
        "SELECT journal_fid, cargo_capacity_t, cargo_capacity_at, total_cargo_t "
        "FROM v3_private.haul_carrier WHERE carrier_id = %s", (CARRIER,)).fetchone()


def test_the_status_line_gives_what_the_carrier_can_hold_and_the_sender_owns_it(database):
    from tests.test_plugin_events import MY_FID
    status = [line for line in lines() if line["event"] == "CarrierStats"][-1]
    usage = status["SpaceUsage"]
    assert usage["FreeSpace"] == 1703 and usage["Cargo"] == 18777  # the real line this rests on
    run(database, the_morning())
    owner, capacity, seen, total = the_carrier_row(database)
    # Free space plus the cargo aboard in the same line: what moves only when services or packs do.
    assert (owner, capacity, total) == (MY_FID, 1703 + 18777, 18777)
    assert seen == datetime.fromisoformat(status["timestamp"].replace("Z", "+00:00"))


def test_a_status_line_without_free_space_keeps_what_the_row_had(database):
    run(database, the_morning())
    before = the_carrier_row(database)
    newer = copy.deepcopy([line for line in lines() if line["event"] == "CarrierStats"][-1])
    newer["timestamp"] = "2026-11-08T11:00:00Z"
    del newer["SpaceUsage"]["FreeSpace"]
    newer["SpaceUsage"]["Cargo"] = 100
    run(database, [newer])
    after = the_carrier_row(database)
    assert after[3] == 100, "the newer total is kept"
    assert after[:3] == before[:3], "but no capacity is made up from a line that gave no free space"


def test_sending_the_same_journals_again_fills_in_room_a_row_kept_before_migration_039_lacks(database):
    """A row whose total was kept before migration 039 has no room and no
    owner. Its newest status line is not newer than that total, so sending the
    journals again changed nothing: the heading said no "t free" until the game
    wrote another status line."""
    from tests.test_plugin_events import MY_FID
    run(database, the_morning())
    full = the_carrier_row(database)
    database.execute(
        "UPDATE v3_private.haul_carrier SET journal_fid = NULL, cargo_capacity_t = NULL, "
        "cargo_capacity_at = NULL WHERE carrier_id = %s", (CARRIER,))
    assert the_carrier_row(database)[:3] == (None, None, None)
    run(database, the_morning())
    assert the_carrier_row(database) == full and full[:2] == (MY_FID, 1703 + 18777)


def test_the_room_is_from_the_newest_line_that_gives_it_whatever_order_the_lines_come_in(database):
    status = [line for line in lines() if line["event"] == "CarrierStats"][-1]
    run(database, the_morning())
    newest = the_carrier_row(database)

    def a_line(at: str, free: int, cargo: int) -> dict:
        line = copy.deepcopy(status)
        line["timestamp"] = at
        line["SpaceUsage"].update(FreeSpace=free, Cargo=cargo)
        return line

    # An older line, sent later (past journals), changes neither the total nor the room.
    run(database, [a_line("2026-11-01T10:00:00Z", 5000, 1000)])
    assert the_carrier_row(database) == newest
    # A newer line with no free space moves the total on and keeps the room and its date...
    blind = a_line("2026-11-09T10:00:00Z", 0, 200)
    del blind["SpaceUsage"]["FreeSpace"]
    run(database, [blind])
    assert the_carrier_row(database) == (*newest[:3], 200)
    # ...so a line between the two, newer than the room but older than the total, gives its room.
    run(database, [a_line("2026-11-08T23:00:00Z", 9000, 3000)])
    owner, capacity, seen, total = the_carrier_row(database)
    assert (owner, capacity, total) == (newest[0], 12000, 200)
    assert seen == datetime(2026, 11, 8, 23, 0, tzinfo=timezone.utc)


def test_a_free_space_no_carrier_could_have_gives_no_capacity():
    base = {"event": "CarrierStats", "CarrierID": CARRIER, "Callsign": "AAA-000"}
    usage = {"Cargo": 20000, "FreeSpace": 5001}
    assert carrier.stats_of({**base, "SpaceUsage": usage}).capacity_t is None
    assert carrier.stats_of({**base, "SpaceUsage": {**usage, "FreeSpace": 5000}}).capacity_t == 25000
    for free in (-1, 1.5, "1703", True, None):
        assert carrier.stats_of({**base, "SpaceUsage": {**usage, "FreeSpace": free}}).capacity_t is None


def test_the_carrier_is_noted_as_the_senders_when_the_plugin_sends_its_list_of_goods(database):
    from tests.test_plugin_events import MY_FID
    status = [line for line in lines() if line["event"] == "CarrierStats"][-1]
    # A list for a carrier a status line has named, from another commander's plugin on the same account
    # (here the same member sending as the second commander).
    database.execute(
        "INSERT INTO v3_private.haul_carrier (owner_account_id, carrier_id, callsign) VALUES (%s, %s, 'AAA-000')",
        (MINE, CARRIER))
    listing = {"timestamp": "2026-11-08T12:00:00Z", "event": "CapiFleetCarrier", "Callsign": "AAA-000",
               "Cargo": [{"Name": "steel", "Count": 5}]}
    run(database, [listing])
    assert the_carrier_row(database)[0] == MY_FID
    assert status["event"] == "CarrierStats"


def test_a_build_that_is_live_before_the_migration_keeps_working_and_the_migration_can_be_run_again(
        database, monkeypatch):
    for column in ("journal_fid", "cargo_capacity_t", "cargo_capacity_at"):
        database.execute("ALTER TABLE v3_private.haul_carrier DROP COLUMN %s" % column)
    monkeypatch.setattr(carrier, "_OWNER_AND_ROOM", False)
    try:
        (receipt,) = run(database, the_morning())
        assert receipt["kept"] == 6 and receipt["refused"] == 0
        assert database.execute(
            "SELECT total_cargo_t FROM v3_private.haul_carrier WHERE carrier_id = %s", (CARRIER,)).fetchone() == (18777,)
    finally:
        database.execute(MIGRATION_039.read_text(encoding="utf-8"))
        monkeypatch.setattr(carrier, "_OWNER_AND_ROOM", False)
    # Applied again on a table that has the columns: nothing changes and nothing fails.
    database.execute(MIGRATION_039.read_text(encoding="utf-8"))
    # A row written before the migration has no room figure until the next status line, which is newer.
    assert the_carrier_row(database)[:3] == (None, None, None)
    newer = copy.deepcopy([line for line in lines() if line["event"] == "CarrierStats"][-1])
    newer["timestamp"] = "2026-11-08T11:00:00Z"
    run(database, [newer])
    from tests.test_plugin_events import MY_FID
    assert the_carrier_row(database)[:2] == (MY_FID, 1703 + 18777)


def test_the_migration_only_adds_three_empty_columns_to_the_carrier_table():
    import re
    text = MIGRATION_039.read_text(encoding="utf-8")
    code = "\n".join(line.split("--", 1)[0] for line in text.splitlines())
    assert text.lstrip().startswith("--")
    assert "\nBEGIN;\n" in text and text.rstrip().endswith("COMMIT;")
    assert "SET LOCAL lock_timeout = '5s';" in text
    assert b"\r\n" not in MIGRATION_039.read_bytes()
    assert re.findall(r"ALTER TABLE (\S+)", code) == ["v3_private.haul_carrier"]
    assert re.findall(r"ADD COLUMN IF NOT EXISTS (\w+)", code) == ["journal_fid", "cargo_capacity_t", "cargo_capacity_at"]
    for word in ("INSERT", "UPDATE", "DELETE", "TRUNCATE", "COPY", "DROP", "SELECT"):
        assert not re.search(r"\b%s\b" % word, code), word
