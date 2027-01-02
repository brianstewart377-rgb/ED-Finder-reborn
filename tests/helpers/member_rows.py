"""Rows of the real shape in every table the small backup takes: two members
with a journal each, plans, notes, trips, carriers, claims and keys, what the
listener has gathered, and a history of factions.

The members, their commanders and what they call things are made up; the systems
and the plan are real ones. The journals go in through the site's own code, so
that they point at the records the site makes for them.

A NEW TABLE in v3_identity, v3_private or v3_observe needs a row here: add it to
ROWS. ``fill`` fails until it has one, because a backup is only trusted for the
tables a test has brought back with something in them.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import hashlib
import json
from uuid import UUID

import psycopg

ONE, TWO, THREE = UUID(int=0xA1), UUID(int=0xA2), UUID(int=0xA3)
FIDS = {ONE: "F1000001", TWO: "F1000002", THREE: "F1000003"}
SCHEMAS = ("v3_identity", "v3_private", "v3_observe")
SOL, ACHENAR = 10477373803, 164098653
WHEN = datetime(2026, 12, 20, 19, 30, tzinfo=timezone.utc)
LATER = datetime(2026, 12, 21, 19, 30, tzinfo=timezone.utc)
MARKET, CARRIER = 3960000001, 3700000001
# A name with what a text file must keep apart: a tab, a new line, a backslash,
# a quote, and letters that are not English ones.
AWKWARD = "Dock \\. 'east'\tside\nsecond line \\N, Señor Ångström ✓"


def _sha(text: str) -> bytes:
    return hashlib.sha256(text.encode()).digest()


def _plan(name: str | None = None) -> str:
    from tests.test_colony_plans import a_plan, named

    return json.dumps(named(name) if name else a_plan())


# In an order the database takes. A table may be named more than once.
ROWS: list[tuple[str, str, tuple]] = [
    ("v3_identity.external_identity",
     "INSERT INTO v3_identity.external_identity (external_identity_id, account_id, provider, issuer, subject, verified_at) "
     "VALUES (%s, %s, 'frontier', 'https://auth.frontierstore.net', '1000001', %s)", (UUID(int=0xB1), ONE, WHEN)),
    ("v3_identity.account_role",
     "INSERT INTO v3_identity.account_role (account_id, role_id, granted_by_account_id, grant_source) "
     "VALUES (%s, 1, NULL, 'BOOTSTRAP'), (%s, 3, %s, 'INVITE')", (ONE, TWO, ONE)),
    ("v3_identity.device_credential",
     "INSERT INTO v3_identity.device_credential (device_credential_id, account_id, credential_kind, public_key) "
     "VALUES (%s, %s, 'WEBAUTHN', %s)", (UUID(int=0xB2), ONE, b"\x00\x01\\public key\n")),
    # A session that was changed for a newer one points at that one.
    ("v3_identity.session",
     "INSERT INTO v3_identity.session (session_id, account_id, device_credential_id, session_token_sha256, created_at, "
     "token_issued_at, last_seen_at, last_authenticated_at, recent_auth_expires_at, idle_expires_at, absolute_expires_at) "
     "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
     (UUID(int=0xB4), ONE, UUID(int=0xB2), _sha("newer session"), *[WHEN] * 4, *[LATER] * 3)),
    ("v3_identity.session",
     "INSERT INTO v3_identity.session (session_id, account_id, session_token_sha256, session_state, created_at, "
     "token_issued_at, last_seen_at, last_authenticated_at, recent_auth_expires_at, idle_expires_at, absolute_expires_at, "
     "rotated_to_session_id, rotated_at, revocation_reason) "
     "VALUES (%s, %s, %s, 'ROTATED', %s, %s, %s, %s, %s, %s, %s, %s, %s, 'rotated')",
     (UUID(int=0xB3), ONE, _sha("older session"), *[WHEN] * 4, *[LATER] * 3, UUID(int=0xB4), WHEN)),
    ("v3_identity.personal_data_request",
     "INSERT INTO v3_identity.personal_data_request (personal_data_request_id, account_id, request_kind, idempotency_key, scope) "
     "VALUES (%s, %s, 'EXPORT', 'export-1', '{\"parts\": [\"journal\"]}')", (UUID(int=0xB5), TWO)),
    ("v3_identity.service_principal",
     "INSERT INTO v3_identity.service_principal (service_principal_id, public_code) VALUES (%s, 'nightly')",
     (UUID(int=0xB6),)),
    ("v3_identity.service_principal_credential",
     "INSERT INTO v3_identity.service_principal_credential (service_principal_credential_id, service_principal_id, "
     "credential_sha256) VALUES (%s, %s, %s)", (UUID(int=0xB7), UUID(int=0xB6), _sha("service"))),
    ("v3_identity.security_audit_event",
     "INSERT INTO v3_identity.security_audit_event (account_id, event_code, outcome) VALUES (%s, 'LOGIN', 'SUCCEEDED')",
     (ONE,)),
    ("v3_identity.legacy_sync_claim",
     "INSERT INTO v3_identity.legacy_sync_claim (legacy_sync_claim_id, sync_key_sha256, account_id, claim_state) "
     "VALUES (%s, %s, %s, 'PENDING')", (UUID(int=0xB8), _sha("an old key"), TWO)),
    # One that somebody came in with, and one that waits.
    ("v3_identity.invite",
     "INSERT INTO v3_identity.invite (invite_id, secret_sha256, made_by_account_id, note, made_at, expires_at, "
     "used_at, used_by_account_id) VALUES (%s, %s, %s, 'a friend, from the squadron', %s, %s, %s, %s), "
     "(%s, %s, %s, NULL, %s, %s, NULL, NULL)",
     (UUID(int=0xBA), _sha("an invite"), ONE, WHEN, LATER, WHEN, TWO, UUID(int=0xBB), _sha("another"), ONE, WHEN, LATER)),
    ("v3_identity.oauth_login_state",
     "INSERT INTO v3_identity.oauth_login_state (state_sha256, code_verifier, intent, account_id, expires_at) "
     "VALUES (%s, 'made up for a test', 'CARRIER', %s, now() + interval '10 minutes')", (_sha("state"), ONE)),
    ("v3_identity.oauth_login_state",
     "INSERT INTO v3_identity.oauth_login_state (state_sha256, code_verifier, intent, invite_id, expires_at) "
     "VALUES (%s, 'made up for a test', 'LOGIN', %s, now() + interval '10 minutes')",
     (_sha("an invited player's state"), UUID(int=0xBB))),
    ("v3_identity.plugin_key",
     "INSERT INTO v3_identity.plugin_key (plugin_key_id, account_id, key_sha256, label) VALUES (%s, %s, %s, %s)",
     (UUID(int=0xB9), TWO, _sha("a plugin key"), "gaming PC, upstairs")),
    ("v3_private.plugin_heard",
     "INSERT INTO v3_private.plugin_heard (plugin_key_id, journal_fid, heard_at, plugin_version, game_at, explored_at, "
     "unexplored_since) VALUES (%s, %s, %s, '0.13.0', %s, NULL, %s)", (UUID(int=0xB9), FIDS[TWO], LATER, LATER, WHEN)),
    # The sharing of one line of a journal, and its end.
    ("v3_private.private_fact",
     "INSERT INTO v3_private.private_fact (private_fact_id, private_import_id, owner_account_id, source_run_id, fact_kind, "
     "fact_key, fact_payload, journal_event_id) SELECT %s, e.private_import_id, e.owner_account_id, e.source_run_id, "
     "'journal_galaxy_physical_v1', '{}', '{\"system_id64\": \"6131166483162\"}', e.journal_event_id "
     "FROM v3_private.journal_event e WHERE e.owner_account_id = %s AND e.event_type = 'FSDJump'", (UUID(int=0xC1), ONE)),
    ("v3_private.contribution_receipt",
     "INSERT INTO v3_private.contribution_receipt (contribution_id, private_fact_id, contributing_account_id, audience_code, "
     "contribution_purpose, attribution_mode, sharing_policy_version, contribution_state, withdrawn_at) "
     "VALUES (%s, %s, %s, 'ED_FINDER_GALAXY', 'physical facts', 'NONE', 'v1', 'WITHDRAWN', now())",
     (UUID(int=0xC2), UUID(int=0xC1), ONE)),
    ("v3_private.contribution_withdrawal",
     "INSERT INTO v3_private.contribution_withdrawal (contribution_withdrawal_id, contribution_id, requested_by_account_id, "
     "requested_at, withdrawal_reason) VALUES (%s, %s, %s, now(), 'changed my mind')",
     (UUID(int=0xC3), UUID(int=0xC2), ONE)),
    ("v3_private.research_consent",
     "INSERT INTO v3_private.research_consent (research_consent_id, owner_account_id, consent_version, "
     "sanitized_contract_version, purpose, audience_code, decision) VALUES (%s, %s, 'v1', 'v1', 'research', 'EXPORT', 'GRANT')",
     (UUID(int=0xC4), ONE)),
    ("v3_private.research_export_batch",
     "INSERT INTO v3_private.research_export_batch (export_batch_id, owner_account_id, consent_version, "
     "sanitized_contract_version, lineage_token, payload_sha256, batch_state, superseded_by_batch_id) "
     "VALUES (%s, %s, 'v1', 'v1', 'lineage-token-0001', %s, 'SUPERSEDED', %s), "
     "(%s, %s, 'v1', 'v1', 'lineage-token-0002', %s, 'CREATED', NULL)",
     (UUID(int=0xC5), ONE, _sha("first"), UUID(int=0xC6), UUID(int=0xC6), ONE, _sha("second"))),
    ("v3_private.watchlist",
     "INSERT INTO v3_private.watchlist (sync_key, system_id64, name, x, y, z, population) "
     "VALUES ('guest-key-0123456789', %s, 'Sol', 0, 0, 0, 22780919531), ('guest-key-0123456789', %s, 'Achenar', 67.5, -119.46875, 24.84375, NULL)",
     (SOL, ACHENAR)),
    ("v3_private.watchlist_changelog",
     "INSERT INTO v3_private.watchlist_changelog (sync_key, system_id64, system_name, change_type, new_value) "
     "VALUES ('guest-key-0123456789', %s, 'Sol', 'population', '22780919531')", (SOL,)),
    ("v3_private.haul_site_reading",
     "INSERT INTO v3_private.haul_site_reading (owner_account_id, market_id, read_at, system_id64, site_name, progress, "
     "complete, failed, needs, journal_fid) VALUES (%s, %s, %s, %s, %s, 0.25, false, false, "
     "'[{\"symbol\": \"steel\", \"required\": 5000, \"provided\": 1250, \"payment\": 4000}]', %s)",
     (ONE, MARKET, WHEN, SOL, AWKWARD, FIDS[ONE])),
    ("v3_private.haul_ship",
     "INSERT INTO v3_private.haul_ship (owner_account_id, hold_size_t, hold_size_at, hold, hold_at) "
     "VALUES (%s, 784, %s, '[{\"symbol\": \"steel\", \"tonnes\": 700}]', %s)", (ONE, WHEN, WHEN)),
    ("v3_private.haul_carrier",
     "INSERT INTO v3_private.haul_carrier (owner_account_id, carrier_id, callsign, total_cargo_t, total_seen_at, system_id64, "
     "system_name, system_seen_at, fuel_t, fuel_at) VALUES (%s, %s, 'T3T-T3T', 1200, %s, %s, 'Sol', %s, 290, %s)",
     (ONE, CARRIER, WHEN, SOL, WHEN, WHEN)),
    ("v3_private.haul_carrier_stock",
     "INSERT INTO v3_private.haul_carrier_stock (owner_account_id, carrier_id, symbol, tonnes, source, source_at) "
     "VALUES (%s, %s, 'steel', 1000, 'market', %s), (%s, %s, 'titanium', 200, 'typed', %s)",
     (ONE, CARRIER, WHEN, ONE, CARRIER, WHEN)),
    ("v3_private.haul_system_claim",
     "INSERT INTO v3_private.haul_system_claim (owner_account_id, system_id64, system_name, claimed_at, journal_fid, released_at) "
     "VALUES (%s, %s, 'Achenar', %s, %s, %s)", (TWO, ACHENAR, WHEN, FIDS[TWO], WHEN)),
    ("v3_private.haul_frontier_link",
     "INSERT INTO v3_private.haul_frontier_link (account_id, journal_fid, external_identity_id, sealed_key, agreed_at, "
     "consent_version) VALUES (%s, %s, %s, %s, %s, 1)",
     (ONE, FIDS[ONE], UUID(int=0xB1), bytes(range(256)), WHEN)),
    ("v3_private.haul_commander_ship",
     "INSERT INTO v3_private.haul_commander_ship (owner_account_id, journal_fid, hold_size_t, hold_size_at) "
     "VALUES (%s, %s, 784, %s)", (ONE, FIDS[ONE], WHEN)),
    ("v3_private.haul_build_removed",
     "INSERT INTO v3_private.haul_build_removed (owner_account_id, market_id, removed_at) VALUES (%s, %s, %s)",
     (ONE, MARKET + 1, WHEN)),
    # One build for a commander by name, and another for all members, which one of them helps with.
    ("v3_private.haul_build_share",
     "INSERT INTO v3_private.haul_build_share (owner_account_id, market_id, with_commander_id, shared_at) "
     "SELECT %s, %s, commander_id, %s FROM v3_identity.account_commander_access WHERE account_id = %s "
     "UNION ALL SELECT %s, %s, NULL, %s", (ONE, MARKET, WHEN, TWO, ONE, MARKET + 2, WHEN)),
    ("v3_private.haul_build_helper",
     "INSERT INTO v3_private.haul_build_helper (owner_account_id, market_id, helper_account_id, bringing) "
     "VALUES (%s, %s, %s, '{\"titanium\": {\"tonnes\": 400, \"provided\": 1240, \"at\": \"2026-12-20T19:30:00+00:00\"}}')",
     (ONE, MARKET, TWO)),
    ("v3_private.route",
     "INSERT INTO v3_private.route (owner_account_id, route_id, kind, stops, stops_done, sent_at) "
     "VALUES (%s, %s, 'buying', %s, 1, %s)",
     (ONE, UUID(int=0xCB), json.dumps([{"system_id64": str(SOL), "system": "Sol", "market_id": MARKET, "station": AWKWARD,
                                        "arrival_ls": 505, "goods": [{"symbol": "steel", "name": "Steel", "tonnes": 784}]}]),
      WHEN)),
    # One commander has stops to buy at; of the other's trip it is not said yet whose it is.
    ("v3_private.commander_route",
     "INSERT INTO v3_private.commander_route (owner_account_id, journal_fid, route_id, kind, stops, stops_done, sent_at) "
     "VALUES (%s, %s, %s, 'buying', %s, 0, %s), (%s, '', %s, 'trip', %s, 1, %s)",
     (ONE, FIDS[ONE], UUID(int=0xCD), json.dumps([{"system_id64": str(SOL), "system": "Sol", "market_id": MARKET, "station": AWKWARD,
                                                "goods": [{"symbol": "steel", "name": "Steel", "tonnes": 784}]}]), WHEN,
      TWO, UUID(int=0xCE), json.dumps([{"system_id64": str(SOL), "system": "Sol"}]), WHEN)),
    # The first shops while a trip waits, with a claim that was put into it.
    ("v3_private.route_aside",
     "INSERT INTO v3_private.route_aside (owner_account_id, journal_fid, why, route_id, kind, stops, stops_done, aside_at) "
     "VALUES (%s, %s, 'waits', %s, 'trip', %s, 1, %s), (%s, %s, 'ended', %s, 'buying', %s, 0, %s)",
     (ONE, FIDS[ONE], UUID(int=0xCF), json.dumps([
         {"system_id64": str(SOL), "system": "Sol", "put_in": True,
          "words": "Buy the claim at Abraham Lincoln. The 24 hours start then."},
         {"system_id64": str(ACHENAR), "system": "Achenar", "put_in": True,
          "words": "Place the beacon within 24 hours of buying the claim."}]), WHEN,
      TWO, FIDS[TWO], UUID(int=0xD0), json.dumps([{"system_id64": str(SOL), "system": "Sol", "market_id": MARKET, "station": AWKWARD,
                                                   "goods": [{"symbol": "steel", "name": "Steel", "tonnes": 784}]}]), WHEN)),
    ("v3_private.trip_ahead",
     "INSERT INTO v3_private.trip_ahead (trip_id, owner_account_id, name, stops, ends_there, version, changed_at) "
     "VALUES (%s, %s, 'Out and back', %s, true, 7, %s)",
     (UUID(int=0xCC), TWO, json.dumps([{"system_id64": str(ACHENAR), "system": "Achenar", "words": "Planet 3 and 4"},
                                       {"system_id64": str(SOL), "system": "Sol"}]), WHEN)),
    ("v3_private.commander_position",
     "INSERT INTO v3_private.commander_position (owner_account_id, journal_fid, system_id64, seen_at) "
     "VALUES (%s, %s, %s, %s)", (TWO, FIDS[TWO], SOL, WHEN)),
    ("v3_private.mining_sale",
     "INSERT INTO v3_private.mining_sale (owner_account_id, journal_fid, sold_at, good, nth, tons, credits, system_id64, market_id, "
     "station_name, docked_at, came_from, mined_in, merits, power, power_rank, holder, power_state, done_for, done_against, progress, seen_at) "
     "VALUES (%s, %s, %s, 'platinum', 1, 180, 41000000, %s, %s, %s, %s, 'mined', %s, 16016, 'Example Power', 12, 'Example Power', "
     "'Stronghold', 30000, 20000, 0.4, %s), (%s, %s, %s, 'osmium', 1, 9, 1800000, %s, %s, 'Example Port', %s, 'carrier', NULL, NULL, "
     "'Other Power', NULL, NULL, NULL, NULL, NULL, NULL, NULL)",
     (ONE, FIDS[ONE], LATER, SOL, MARKET, AWKWARD, WHEN, SOL, WHEN, TWO, FIDS[TWO], LATER, ACHENAR, MARKET, WHEN)),
    ("v3_private.system_note",
     "INSERT INTO v3_private.system_note (owner_account_id, system_id64, bookmarked, note, changed_at) "
     "VALUES (%s, %s, true, %s, %s), (%s, %s, true, '', %s)", (ONE, SOL, AWKWARD, WHEN, TWO, SOL, WHEN)),
    ("v3_private.member_mark",
     "INSERT INTO v3_private.member_mark (owner_account_id, kind, thing, mark, changed_at) "
     "VALUES (%s, 'planet', '1261058275786010', 'done', %s), (%s, 'build', %s, 'off', %s), "
     "(%s, 'planned', 'site-7c1d-2', 'on', %s)", (ONE, WHEN, ONE, str(MARKET), WHEN, TWO, WHEN)),
    # No phone has these keys, and no address of a browser's service looks like these.
    ("v3_private.member_phone",
     "INSERT INTO v3_private.member_phone (phone_id, owner_account_id, name, carrier, claim, says_little, push_address, "
     "phone_key, phone_secret, added_at, signed_in_at, told_until, reached_at) "
     "VALUES (%s, %s, %s, true, false, true, 'https://fcm.googleapis.com/fcm/send/made-up-one', %s, %s, %s, %s, %s, %s), "
     "(%s, %s, 'My phone', true, true, false, 'https://updates.push.services.mozilla.com/wpush/v2/made-up-two', %s, %s, %s, %s, %s, NULL)",
     (UUID(int=0xD1), ONE, AWKWARD, b"\x04" + bytes(range(64)), b"\x00\t\n\\" * 4, WHEN, WHEN, LATER, LATER,
      UUID(int=0xD2), TWO, b"\x04" + bytes(range(64, 128)), bytes(range(16)), WHEN, WHEN, WHEN)),
    ("v3_private.trip",
     "INSERT INTO v3_private.trip (trip_id, owner_account_id, commander_id, name, first_day, last_day) "
     "SELECT %s, account_id, commander_id, 'Out to the nebula', '2026-11-15', NULL "
     "FROM v3_identity.account_commander_access WHERE account_id = %s", (UUID(int=0xC7), TWO)),
    ("v3_private.colony_plan",
     "INSERT INTO v3_private.colony_plan (owner_account_id, system_id64, copy_id, plan, favourite, version, save_id, changed_at) "
     "VALUES (%s, %s, %s, %s, true, 1766260000000, %s, %s), (%s, %s, %s, %s, false, 1766260000001, NULL, %s), "
     "(%s, %s, %s, NULL, false, 1766260000002, NULL, %s)",
     (ONE, SOL, UUID(int=0), _plan(), UUID(int=0xC8), WHEN, ONE, SOL, UUID(int=0xC9), _plan("From another device"), WHEN,
      TWO, SOL, UUID(int=0xCA), WHEN)),
    ("v3_private.faction_watch",
     "INSERT INTO v3_private.faction_watch (owner_account_id, system_id64, since) VALUES (%s, %s, %s)", (TWO, ACHENAR, WHEN)),
    ("v3_state.faction_reading",
     "INSERT INTO v3_state.faction_reading (system_id64, read_at, faction_name, influence, is_controlling) "
     "VALUES (%s, %s, 'Mother Gaia', 0.42, true), (%s, %s, 'Sol Workers'' Party', 0.17, false)", (SOL, WHEN, SOL, WHEN)),
    ("v3_state.population_reading",
     "INSERT INTO v3_state.population_reading (system_id64, read_at, population) VALUES (%s, %s, 22780919531)", (SOL, WHEN)),
    ("v3_observe.station_sighting",
     "INSERT INTO v3_observe.station_sighting (source, market_id, system_id64, station_name, economies, services, "
     "state_sha256, source_record_ts, observed_at) VALUES ('eddn', 128016640, %s, 'Abraham Lincoln', "
     "'[{\"name\": \"Refinery\", \"proportion\": 1}]', '{dock,market}', %s, %s, %s)", (SOL, _sha("state"), WHEN, WHEN)),
    ("v3_observe.station_seen",
     "INSERT INTO v3_observe.station_seen (market_id, system_id64, last_seen_at, planet, faction, station_state) "
     "VALUES (128016640, %s, %s, NULL, 'Mother Gaia', NULL)", (SOL, WHEN)),
    ("v3_observe.market_seen",
     "INSERT INTO v3_observe.market_seen (market_id, system_id64, market_at, station_name, station_type, largest_pad, "
     "distance_to_arrival_ls, goods, buy_prices, stock) VALUES (128016640, %s, %s, 'Abraham Lincoln', 'Orbis Starport', "
     "'L', 496, '{128049154,128049202}', '{47000,30}', '{12,9000}')", (SOL, WHEN)),
    ("v3_observe.system_seen",
     "INSERT INTO v3_observe.system_seen (system_id64, seen_at, population, controlling_faction, factions) "
     "VALUES (%s, %s, 18320926115, 'Mother Gaia', '[{\"name\": \"Mother Gaia\", \"influence\": 0.27}]')", (SOL, WHEN)),
    ("v3_observe.body_flag_sighting",
     "INSERT INTO v3_observe.body_flag_sighting (system_id64, body_id, walked, source_record_ts, observed_at) "
     "VALUES (%s, 1, true, %s, %s), (%s, 2, true, %s, %s)", (SOL, WHEN, WHEN, SOL, WHEN, WHEN)),
    ("v3_observe.body_signal_sighting",
     "INSERT INTO v3_observe.body_signal_sighting (system_id64, body_id, origin, biological_count, genera, source_record_ts, "
     "observed_at) VALUES (%s, 1, 'surface_map', 1, '{Stratum}', %s, %s)", (SOL, WHEN, WHEN)),
    ("v3_observe.codex_sighting",
     "INSERT INTO v3_observe.codex_sighting (system_id64, body_id, origin, species_code, source_record_ts, observed_at) "
     "VALUES (%s, 1, 'sampled', 'Stratum_07_K', %s, %s)", (SOL, WHEN, WHEN)),
]


async def _send_the_journals(connection, *members: UUID) -> None:
    """A journal for each of these members, taken in as the site takes one."""
    from edfinder_api.journal import store
    from edfinder_api.journal.commanders import ISSUER, associate_verified_commander
    from edfinder_api.journal.event_contract import JOURNAL_READER
    from tests.test_journal_upload import the_apis_own_pool, the_journal

    pool = await the_apis_own_pool(connection)
    try:
        for account, fid in ((member, FIDS[member]) for member in members):
            async with pool.acquire() as conn, conn.transaction():
                commander = await associate_verified_commander(
                    conn, account_id=account, issuer=ISSUER, fid=fid, verified_at=datetime.now(timezone.utc))
            file, events = the_journal(fid)
            for event in events:
                event["event_timestamp"] = datetime.fromisoformat(event["event_timestamp"])
            _, counts = await store.import_journal_batch(
                pool, account_id=account, commander_id=commander, commander_fid=fid,
                parser_version=JOURNAL_READER, files=[file], events=events)
            assert counts.events_inserted == len(events)
    finally:
        await pool.close()


def empty_tables(connection) -> list[str]:
    """The tables of the small backup with nothing in them."""
    tables = connection.execute("SELECT schemaname || '.' || tablename FROM pg_tables WHERE schemaname = ANY(%s) ORDER BY 1",
                                (list(SCHEMAS),)).fetchall()
    return [name for (name,) in tables
            if connection.execute("SELECT NOT EXISTS (SELECT 1 FROM %s)" % name).fetchone()[0]]


def fill(conninfo: str) -> None:
    """Put a row in every table the small backup takes."""
    with psycopg.connect(conninfo, autocommit=True) as connection:
        for account in (ONE, TWO):
            connection.execute("INSERT INTO v3_identity.account (account_id) VALUES (%s)", (account,))
        asyncio.run(_send_the_journals(connection, ONE, TWO))
        for table, statement, values in ROWS:
            assert connection.execute(statement, values).rowcount > 0, table
        forgotten = empty_tables(connection)
    assert not forgotten, ("the backup's tests have no row for %s. Add one to ROWS in tests/helpers/member_rows.py, so that "
                           "the tests bring that table back too" % ", ".join(forgotten))


def a_few_days_later(conninfo: str) -> None:
    """What members did after the full backup and before the small one: a new
    member with a journal, a note changed, one removed, and more sightings."""
    with psycopg.connect(conninfo, autocommit=True) as connection:
        connection.execute("INSERT INTO v3_identity.account (account_id) VALUES (%s)", (THREE,))
        asyncio.run(_send_the_journals(connection, THREE))
        for statement, values in (
                ("UPDATE v3_private.system_note SET note = 'changed since Sunday', changed_at = %s WHERE owner_account_id = %s",
                 (LATER, ONE)),
                ("DELETE FROM v3_private.system_note WHERE owner_account_id = %s", (TWO,)),
                ("INSERT INTO v3_private.system_note (owner_account_id, system_id64, bookmarked, note, changed_at) "
                 "VALUES (%s, %s, true, '', %s)", (THREE, ACHENAR, LATER)),
                ("INSERT INTO v3_state.faction_reading (system_id64, read_at, faction_name, influence, is_controlling) "
                 "VALUES (%s, %s, 'Mother Gaia', 0.45, true)", (SOL, LATER)),
                ("INSERT INTO v3_observe.body_flag_sighting (system_id64, body_id, mapped, source_record_ts, observed_at) "
                 "VALUES (%s, 3, true, %s, %s)", (SOL, LATER, LATER))):
            assert connection.execute(statement, values).rowcount == 1, statement
