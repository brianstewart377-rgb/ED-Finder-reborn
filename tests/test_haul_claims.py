"""The systems a member has claimed, and which builds are theirs
(migration 037, edfinder_api/haul/claims.py).

Any commander can dock at any construction site, and the game's depot line
never says whose site it is, so Haul would list other commanders' sites. The
game does write ``ColonisationSystemClaim`` when a commander claims a system;
Haul keeps it, and marks a build as the member's own when its system is one
they have claimed.

What must hold: a claim is kept for the member, once, and the newest time
wins however the journals arrive; a line that is not what the game writes is
refused; a build in a claimed system is the member's own and one in another
system is not; until a member has any claim kept every build is theirs, and
a build whose system is not known yet is never marked as someone else's;
another member's claims change nothing; and until the migration is applied
claims are left unread and nothing is hidden. And a claim the member gives up
(``ColonisationSystemClaimRelease``, migration 053) is theirs no longer, until
they claim the system again.

The claim line is real: tests/fixtures/haul/bgs-tally-system-claim.jsonl, from
BGS-Tally's test journal; it has no time, so the tests give it one. The two
sites are real too: the colonisation ship the same test journal docks at, in
the system that line claims, and the real construction site among the twelve
real Spansh records, in another. The lists are EDDI's real depot lists.

Needs RATINGS_V4_VALIDATION_DATABASE_URL. CI sets EDF_DB_TESTS_REQUIRED=1 so
it cannot be skipped there.
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from edfinder_api.haul import claims
from tests.test_haul_page import database, haul, send, session  # noqa: F401
from tests.test_plugin_events import (  # noqa: F401
    MINE, THEIRS, depot_lists, docked_at, events_database, on_the_site, the_site)

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "haul"
MIGRATION_053 = Path(__file__).resolve().parents[1] / "sql" / "v3" / "migrations" / "053_v3_haul_claim_released.sql"
CLAIM = json.loads((FIXTURES / "bgs-tally-system-claim.jsonl").read_text(encoding="utf-8"))
SHIP = json.loads((FIXTURES / "bgs-tally-colonisation-ship-docked.jsonl").read_text(encoding="utf-8"))
# The system the real claim line names, and the colonisation ship's market in it.
CLAIMED = CLAIM["SystemAddress"]
assert SHIP["SystemAddress"] == CLAIMED


def claim_at(at: str, **changes) -> dict:
    return {**CLAIM, "timestamp": at, **changes}


@pytest.fixture
def claimed(database):
    database.execute("DELETE FROM v3_private.haul_system_claim")
    return database


def rows(connection, account=MINE):
    return connection.execute(
        "SELECT system_id64, system_name, claimed_at FROM v3_private.haul_system_claim "
        "WHERE owner_account_id = %s", (account,)).fetchall()


def two_builds(first="2026-11-20T10:00:00Z"):
    """Docked at the real colonisation ship (in the claimed system) and at the
    real construction site (in another system), and a depot list at each."""
    ship = {"id": SHIP["MarketID"]}
    site = the_site()
    return [
        {**SHIP, "timestamp": first},
        on_the_site(depot_lists()[1], ship, "2026-11-20T10:01:00Z"),
        docked_at(site, "2026-11-20T11:00:00Z"),
        on_the_site(depot_lists()[0], site, "2026-11-20T11:01:00Z"),
    ], ship["id"], site["id"]


def answer_for(connection, events):
    async def scenario(client, key):
        for batch in events:
            await send(client, key, batch)
        return await haul(client)
    response = session(connection, scenario)
    assert response.status_code == 200
    return response.json()


def listed(answer) -> set[int]:
    """The market ids of the builds the answer lists."""
    return {build["market_id"] for build in answer["builds"]}


# -- keeping the claims ---------------------------------------------------------------------


def test_the_real_claim_line_is_kept_for_the_member(claimed):
    async def scenario(client, key):
        return await send(client, key, [claim_at("2026-11-14T01:51:22Z")])
    receipt = session(claimed, scenario)
    assert (receipt["kept"], receipt["repeated"], receipt["refused"]) == (1, 0, 0)
    ((system, name, at),) = rows(claimed)
    assert (system, name) == (CLAIMED, CLAIM["StarSystem"])
    assert at.isoformat() == "2026-11-14T01:51:22+00:00"
    assert rows(claimed, THEIRS) == []


def test_sending_a_claim_again_changes_nothing_and_the_newest_time_wins(claimed):
    async def scenario(client, key):
        return [await send(client, key, [claim_at(at)]) for at in (
            "2026-11-14T01:51:22Z",   # first
            "2026-11-14T01:51:22Z",   # the same journal again
            "2026-11-10T08:00:00Z",   # an older journal, sent late
            "2026-11-20T09:30:00Z",   # claimed again later
        )]
    first, again, older, later = session(claimed, scenario)
    assert [(one["kept"], one["repeated"]) for one in (first, again, older, later)] == [
        (1, 0), (0, 1), (0, 1), (1, 0)]
    ((_, _, at),) = rows(claimed)
    assert at.isoformat() == "2026-11-20T09:30:00+00:00"


def test_claims_in_one_batch_are_taken_by_time_not_by_place(claimed):
    async def scenario(client, key):
        return await send(client, key, [claim_at("2026-11-20T09:30:00Z"), claim_at("2026-11-14T01:51:22Z")])
    receipt = session(claimed, scenario)
    # The older is written first, then the newer replaces it: whichever came
    # first in the batch, the newest time is what is kept.
    assert (receipt["kept"], receipt["repeated"]) == (2, 0)
    assert rows(claimed)[0][2].isoformat() == "2026-11-20T09:30:00+00:00"


@pytest.mark.parametrize("changes", [
    {"SystemAddress": 0}, {"SystemAddress": -5}, {"SystemAddress": True}, {"SystemAddress": "1458040738922"},
    {"SystemAddress": 2 ** 63}, {"StarSystem": ""}, {"StarSystem": "  "}, {"StarSystem": 7},
    {"StarSystem": "x" * 201},
])
def test_a_claim_line_that_is_not_what_the_game_writes_is_refused(claimed, changes):
    async def scenario(client, key):
        return await send(client, key, [claim_at("2026-11-14T01:51:22Z", **changes)])
    receipt = session(claimed, scenario)
    assert (receipt["kept"], receipt["refused"]) == (0, 1)
    assert rows(claimed) == []


def test_a_line_with_no_system_at_all_is_refused(claimed):
    line = claim_at("2026-11-14T01:51:22Z")
    del line["SystemAddress"], line["StarSystem"]

    async def scenario(client, key):
        return await send(client, key, [line])
    receipt = session(claimed, scenario)
    assert receipt["refused"] == 1 and rows(claimed) == []


# -- which builds are the member's ----------------------------------------------------------


def test_with_no_claim_kept_every_build_is_listed_and_the_page_is_told_no_claim_is_known(claimed):
    events, ship, site = two_builds()
    answer = answer_for(claimed, [events])
    assert answer["claims_known"] is False
    assert listed(answer) == {ship, site}


def test_only_a_build_in_a_claimed_system_is_listed_and_added_up(claimed):
    """A member who helps a friend build does not want the friend's site in
    their own list: it is left out of the answer and out of the total."""
    events, ship, site = two_builds()
    answer = answer_for(claimed, [events, [claim_at("2026-11-14T01:51:22Z")]])
    assert answer["claims_known"] is True
    assert listed(answer) == {ship}
    (build,) = answer["builds"]
    assert "mine" not in build
    # With nothing ticked, the total is that one build's, not both.
    assert answer["together"]["left_t"] == build["needs"]["left_t"] > 0


def test_a_claim_sent_before_the_dockings_counts_the_same(claimed):
    events, ship, site = two_builds()
    answer = answer_for(claimed, [[claim_at("2026-11-14T01:51:22Z")], events])
    assert listed(answer) == {ship}


def test_asking_to_count_a_build_in_another_system_adds_nothing(claimed):
    """A browser may still hold a tick for a build that is no longer listed."""
    events, ship, site = two_builds()

    async def scenario(client, key):
        for batch in ([claim_at("2026-11-14T01:51:22Z")], events):
            await send(client, key, batch)
        return ((await haul(client)).json(),
                (await client.get("/api/v1/haul", params={"counted": "%d,%d" % (ship, site)},
                                  headers={"X-Test-Account": "mine"})).json())
    plain, asked = session(claimed, scenario)
    assert listed(asked) == {ship}
    assert asked["together"] == plain["together"]


def test_a_build_whose_system_is_not_known_is_left_out_once_a_claim_is_known(claimed):
    ship = {"id": SHIP["MarketID"]}
    # A depot list with no Docked line before it: its system is not known.
    lone = [on_the_site(depot_lists()[1], ship, "2026-11-20T10:01:00Z")]
    # With no claim known it is listed like any other...
    answer = answer_for(claimed, [lone])
    assert answer["claims_known"] is False
    (build,) = answer["builds"]
    assert build["system_id64"] is None
    # ...and once a claim is known it is not, because it cannot be placed.
    answer = answer_for(claimed, [[claim_at("2026-11-14T01:51:22Z", SystemAddress=the_site()["system_id64"] + 1,
                                            StarSystem="Elsewhere")]])
    assert answer["claims_known"] is True
    assert answer["builds"] == []
    assert answer["together"]["left_t"] == 0


def test_another_members_claims_change_nothing_for_the_member(claimed):
    claimed.execute(
        "INSERT INTO v3_private.haul_system_claim (owner_account_id, system_id64, system_name, claimed_at) "
        "VALUES (%s, %s, %s, now())", (THEIRS, the_site()["system_id64"], "Anywhere"))
    events, ship, site = two_builds()
    answer = answer_for(claimed, [events])
    assert answer["claims_known"] is False
    assert listed(answer) == {ship, site}


# -- before the migration ---------------------------------------------------------------------


def test_until_the_table_exists_claims_are_left_and_nothing_is_hidden(claimed, monkeypatch):
    async def no_table(conn):
        return False
    monkeypatch.setattr(claims, "ready", no_table)
    events, ship, site = two_builds()

    async def scenario(client, key):
        receipt = await send(client, key, [claim_at("2026-11-14T01:51:22Z")])
        await send(client, key, events)
        return receipt, await haul(client)
    receipt, response = session(claimed, scenario)
    assert (receipt["kept"], receipt["left_for_later"]) == (0, 1)
    assert rows(claimed) == []
    assert listed(response.json()) == {ship, site}
    assert response.json()["claims_known"] is False


# -- a claim given up (migration 053) ----------------------------------------------------------


def given_up_at(at: str, **changes) -> dict:
    """The line for a claim given up has the claim line's two fields (jixxed/ed-journal-schemas);
    no whole real one is known, so it is the real claim line under the other name."""
    return {**CLAIM, "event": claims.RELEASE, "timestamp": at, **changes}


def released(connection) -> list:
    return [None if at is None else at.isoformat() for (at,) in connection.execute(
        "SELECT released_at FROM v3_private.haul_system_claim WHERE owner_account_id = %s", (MINE,)).fetchall()]


async def everything_of(client) -> dict:
    """What the pages that show a member's claims are told."""
    async def ask(address):
        return (await client.get("/api/v1/haul" + address, headers={"X-Test-Account": "mine"})).json()
    return {"haul": await ask(""), "sites": await ask("/sites"), "colonies": await ask("/colonies")}


def test_a_claim_given_up_is_gone_from_every_list_and_claimed_again_is_back(claimed):
    events, ship, elsewhere = two_builds()

    async def scenario(client, key):
        found = []
        for batch in ([claim_at("2026-11-14T01:51:22Z"), *events], [given_up_at("2026-11-25T18:00:00Z")],
                      [claim_at("2026-11-28T18:00:00Z")]):
            await send(client, key, batch)
            found.append(await everything_of(client))
        return found
    before, gone, again = session(claimed, scenario)
    assert listed(before["haul"]) == {ship} and before["haul"]["first_ports"] and before["sites"]["claims"]
    assert len(before["colonies"]["colonies"]) == 1
    # Haul, the clock on Home, Build's cards and My colonies. That they have no claim is known: the site of
    # somebody else is not theirs because of it.
    assert gone["haul"]["builds"] == gone["haul"]["finished"] == gone["haul"]["first_ports"] == []
    assert gone["haul"]["claims_known"] is True and gone["haul"]["together"]["left_t"] == 0
    assert gone["sites"]["claims"] == [] and gone["colonies"]["colonies"] == []
    # Plan is told of every site they have read, in whoever's system: only the one given up is gone.
    assert {site["market_id"] for site in before["sites"]["sites"]} == {ship, elsewhere}
    assert {site["market_id"] for site in gone["sites"]["sites"]} == {elsewhere}
    # Claimed again: the clock runs from the new claim, and the site read before it was given up stays away.
    assert [claim["claimed_at"] for claim in again["sites"]["claims"]] == ["2026-11-28T18:00:00Z"]
    assert len(again["colonies"]["colonies"]) == 1
    assert again["colonies"]["colonies"][0]["claimed_at"] == "2026-11-28T18:00:00Z"


def test_the_newer_of_a_claim_and_its_giving_up_counts_however_the_journals_arrive(claimed):
    async def scenario(client, key):
        receipts = [await send(client, key, [line]) for line in (
            given_up_at("2026-11-10T08:00:00Z"),     # nothing kept of that system: nothing to give up
            claim_at("2026-11-14T01:51:22Z"),
            given_up_at("2026-11-12T08:00:00Z"),     # before the claim: of an earlier one
            given_up_at("2026-11-25T18:00:00Z"),
            given_up_at("2026-11-25T18:00:00Z"),     # the same journal again
        )]
        return receipts, (await haul(client)).json()["first_ports"]
    receipts, first_ports = session(claimed, scenario)
    assert [(one["kept"], one["repeated"], one["refused"]) for one in receipts] == [
        (0, 1, 0), (1, 0, 0), (0, 1, 0), (1, 0, 0), (0, 1, 0)]
    assert released(claimed) == ["2026-11-25T18:00:00+00:00"] and first_ports == []


def test_a_claim_and_its_giving_up_in_one_batch_are_taken_by_time(claimed):
    async def scenario(client, key):
        await send(client, key, [given_up_at("2026-11-25T18:00:00Z"), claim_at("2026-11-14T01:51:22Z")])
        return (await haul(client)).json()
    answer = session(claimed, scenario)
    assert released(claimed) == ["2026-11-25T18:00:00+00:00"] and answer["claims_known"] is True


def test_giving_up_a_claim_leaves_another_members_claim_of_it_alone(claimed):
    claimed.execute(
        "INSERT INTO v3_private.haul_system_claim (owner_account_id, system_id64, system_name, claimed_at) "
        "VALUES (%s, %s, 'Anywhere', '2026-11-01')", (THEIRS, CLAIMED))

    async def scenario(client, key):
        await send(client, key, [claim_at("2026-11-14T01:51:22Z"), given_up_at("2026-11-25T18:00:00Z")])
    session(claimed, scenario)
    assert claimed.execute("SELECT owner_account_id::text FROM v3_private.haul_system_claim "
                           "WHERE released_at IS NULL").fetchall() == [(str(THEIRS),)]


def test_before_053_a_claim_given_up_waits_and_the_pages_answer_as_before(claimed, monkeypatch):
    """The build may be live first: nothing asks for a column that is not there."""
    monkeypatch.setattr(claims, "_RELEASE", False)
    claimed.execute("ALTER TABLE v3_private.haul_system_claim DROP COLUMN released_at")
    try:
        events, ship, _ = two_builds()

        async def scenario(client, key):
            await send(client, key, [claim_at("2026-11-14T01:51:22Z"), *events])
            receipt = await send(client, key, [given_up_at("2026-11-25T18:00:00Z")])
            return receipt, await everything_of(client)
        receipt, answers = session(claimed, scenario)
        assert (receipt["kept"], receipt["left_for_later"]) == (0, 1)
        assert listed(answers["haul"]) == {ship}
        assert len(answers["sites"]["claims"]) == len(answers["colonies"]["colonies"]) == 1
    finally:
        claimed.execute(MIGRATION_053.read_text(encoding="utf-8"))
        claimed.execute(MIGRATION_053.read_text(encoding="utf-8"))        # safe to run more than once
    assert released(claimed) == [None]


def test_migration_053_changes_a_shape_and_touches_no_row_of_a_member():
    text = MIGRATION_053.read_text(encoding="utf-8")
    assert text.startswith("-- 053") and "\nBEGIN;\n" in text and text.rstrip().endswith("COMMIT;")
    assert "SET LOCAL lock_timeout" in text and b"\r\n" not in MIGRATION_053.read_bytes()
    statements = "\n".join(line for line in text.splitlines() if not line.startswith("--"))
    assert statements.count("ALTER TABLE") == 1 and "DEFAULT" not in statements
    assert not any(word in statements for word in ("UPDATE ", "DELETE ", "CREATE INDEX", "NOT NULL"))
    assert statements.count("INSERT INTO") == 1 and "INSERT INTO v3_vocab.station_service" in statements
