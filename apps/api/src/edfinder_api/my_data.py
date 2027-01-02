"""Everything the site keeps that is a member's own, as one file.

The Account page's "Download everything" asks for it
(``GET /api/v1/my-data``, routers/my_data.py). The file is JSON: "what_is_in_here"
at the head says in words what each part is and what was left out, then the parts
follow, one row on a line, and the last word is ``"complete": true``. A file
without that was cut off.

**Which tables.** ``PARTS`` has every table of ``v3_identity`` and ``v3_private``
with something of a member's in it, and every column of it: one that is not
given is named in ``without``. ``LEFT_OUT`` has the other tables, each with the
reason. The personal data registry (sql/v3/governance) and the database itself are
held to these two lists by tests/test_my_data.py, so a table or a column that is
added later has to be put in one of them.

**Never in it:** keys, tokens, digests of them, what a sign-in is made of, and
anything of another member, nor what another member wrote about them (the note on
their invite). A build that is shared is its owner's; whoever helps
with it finds only what they said they would bring.

**What is asked of the Pi.** One download at a time for the whole site. Each part
is read a piece at a time, at most ``PIECE`` rows by the member's own index
(``PARTS`` names the order), on a connection that goes back to the others before
the piece is sent: a slow phone holds nothing open. A piece may take
``PIECE_TIMEOUT_MS``, the whole file ``LONGEST_SECONDS``. PostgreSQL writes each
row as JSON; here they are only put one after the other.
"""
from __future__ import annotations

from collections.abc import AsyncIterator, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timezone
import json
import logging
import time
from typing import Any, Final, Optional
import uuid

import asyncpg

log = logging.getLogger("ed_finder")

PIECE: Final = 1000
PIECE_TIMEOUT_MS: Final = 10_000
LONGEST_SECONDS: Final = 600.0

# The system's name, where the row has only its number.
SYSTEM = "system"
# The commander's name, where the row has only their number in the journals.
COMMANDER = "commander"
_COMMANDER_SQL = ("(SELECT c.commander_name FROM v3_identity.commander_external_identity i "
                  "JOIN v3_identity.commander c USING (commander_id) WHERE i.subject = t.journal_fid LIMIT 1) AS commander")
# As text: JavaScript, and many a program, rounds a number as long as these.
ID64 = "t.system_id64::text AS system_id64"

_SITE = "a number the site keeps it by"


@dataclass(frozen=True)
class Part:
    # What the file calls it, and what its head says that it is.
    name: str
    says: str
    # Read as "t"; what is joined to it is in ``beside``.
    table: str
    columns: Sequence[str]
    # In this order, by an index that begins with the owner where the table can be long.
    order: Sequence[str]
    owner: str = "t.owner_account_id"
    beside: str = ""
    where: str = ""
    # The columns that are not given, each with the reason.
    without: Mapping[str, str] = field(default_factory=dict)
    piece: int = PIECE


PARTS: Final[tuple[Part, ...]] = (
    Part("account", "Your account here.", "v3_identity.account",
         ("t.account_id", "t.account_state", "t.created_at", "t.closed_at"), ("t.account_id",), "t.account_id"),
    Part("commanders", "Your commanders, with the number the game's journals have for each.", "v3_identity.account_commander_access",
         ("c.commander_name AS commander", "i.subject AS journal_fid", "t.access_role", "t.granted_at", "t.revoked_at"),
         ("t.commander_id",), "t.account_id",
         "JOIN v3_identity.commander c USING (commander_id) LEFT JOIN v3_identity.commander_external_identity i USING (commander_id)",
         without={"commander_id": _SITE}),
    Part("linked_accounts", "The accounts you sign in with, without what the sign-in is made of.", "v3_identity.external_identity",
         ("t.provider", "t.verified_at", "t.disabled_at", "t.created_at"), ("t.external_identity_id",), "t.account_id",
         without={"external_identity_id": _SITE, "issuer": "a part of the sign-in", "subject": "a part of the sign-in"}),
    Part("role", "What you may do here beyond what every member may.", "v3_identity.account_role",
         ("r.public_code AS role", "t.granted_at", "t.revoked_at"), ("t.role_id",), "t.account_id",
         "JOIN v3_identity.role r USING (role_id)",
         without={"role_id": "given by its name", "granted_by_account_id": "another member", "grant_source": _SITE}),
    Part("invite", "The invite you came in with.", "v3_identity.invite",
         ("t.made_at", "t.expires_at", "t.used_at"), ("t.invite_id",), "t.used_by_account_id",
         without={"invite_id": _SITE, "note": "written by another member", "secret_sha256": "a secret",
                  "made_by_account_id": "another member",
                  "cancelled_at": "an invite that was used is not cancelled"}),
    Part("pcs", "The PCs your plugin runs on, without their keys.", "v3_identity.plugin_key",
         ("t.label AS pc", "t.created_at", "t.last_used_at", "t.revoked_at"), ("t.plugin_key_id",), "t.account_id",
         without={"plugin_key_id": _SITE, "key_sha256": "a secret"}),
    Part("heard_from_pcs", "When each PC last sent something, for each commander.", "v3_private.plugin_heard",
         ("k.label AS pc", COMMANDER, "t.journal_fid", "t.plugin_version", "t.heard_at", "t.game_at", "t.explored_at",
          "t.unexplored_since"),
         ("t.plugin_key_id", "t.journal_fid"), "k.account_id", "JOIN v3_identity.plugin_key k USING (plugin_key_id)",
         without={"plugin_key_id": _SITE}),
    Part("frontier_link", "Your word that the site may ask Frontier for your carrier, without the key.", "v3_private.haul_frontier_link",
         (COMMANDER, "t.journal_fid", "t.agreed_at", "t.consent_version", "t.state", "t.last_read_at", "t.last_problem",
          "t.created_at", "t.updated_at"),
         ("t.journal_fid",), "t.account_id",
         without={"external_identity_id": "a part of the sign-in", "sealed_key": "a secret", "wanted_at": _SITE,
                  "next_try_at": _SITE, "failures": _SITE}),
    Part("plans", "Your plans for systems, with every named copy, and the ones you starred.", "v3_private.colony_plan",
         (SYSTEM, ID64, "t.copy_id", "t.favourite", "t.changed_at", "t.plan"), ("t.system_id64", "t.copy_id"),
         where="(t.plan IS NOT NULL OR t.favourite)", without={"version": _SITE, "save_id": _SITE}, piece=20),
    Part("notes", "Your bookmarks and notes on systems.", "v3_private.system_note",
         (SYSTEM, ID64, "t.bookmarked", "t.note", "t.changed_at"), ("t.system_id64",)),
    Part("planned_trips", "The trips you planned, with their stops in order.", "v3_private.trip_ahead",
         ("t.name", "t.stops", "t.ends_there", "t.changed_at"), ("t.trip_id",),
         without={"trip_id": _SITE, "version": _SITE}, piece=100),
    Part("trips", "The trips you named in your flight log.", "v3_private.trip",
         ("t.name", "c.commander_name AS commander", "t.first_day", "t.last_day"), ("t.trip_id",),
         beside="JOIN v3_identity.commander c USING (commander_id)", without={"trip_id": _SITE, "commander_id": _SITE}),
    Part("sent_to_edmc", "The stops you last sent to EDMC, for each commander.", "v3_private.commander_route",
         (COMMANDER, "t.journal_fid", "t.kind", "t.stops", "t.stops_done", "t.sent_at"), ("t.journal_fid",),
         without={"route_id": _SITE}, piece=100),
    Part("behind_edmc", "What stands behind them: a trip that waits while you shop, and the list that has just ended.",
         "v3_private.route_aside",
         (COMMANDER, "t.journal_fid", "t.why", "t.kind", "t.stops", "t.stops_done", "t.aside_at"), ("t.journal_fid", "t.why"),
         without={"route_id": _SITE}, piece=100),
    Part("sent_to_edmc_before", "The same, as it was kept until December 2026.", "v3_private.route",
         ("t.kind", "t.stops", "t.stops_done", "t.sent_at"), ("t.route_id",), without={"route_id": _SITE}),
    Part("last_seen", "The system each of your commanders was last seen in.", "v3_private.commander_position",
         (COMMANDER, "t.journal_fid", SYSTEM, ID64, "t.seen_at"), ("t.journal_fid",)),
    Part("mining_sales", "What you sold of what you mined while pledged to a power, and the merits it gave.", "v3_private.mining_sale",
         (COMMANDER, "t.journal_fid", "t.sold_at", "t.good", "t.nth", "t.tons", "t.credits", SYSTEM, ID64, "t.market_id", "t.station_name",
          "t.docked_at", "t.came_from", "t.mined_in::text AS mined_in", "t.merits", "t.power", "t.power_rank", "t.holder",
          "t.power_state", "t.done_for", "t.done_against", "t.progress", "t.seen_at", "t.received_at"),
         ("t.journal_fid", "t.sold_at", "t.good", "t.nth")),
    Part("claims", "The systems you claimed.", "v3_private.haul_system_claim",
         ("t.system_name AS system", ID64, COMMANDER, "t.journal_fid", "t.claimed_at", "t.released_at", "t.received_at"),
         ("t.system_id64",)),
    Part("builds", "Your construction sites, as each docking there found them. \"market_id\" is the game's number of the site.",
         "v3_private.haul_site_reading",
         ("t.market_id", "t.site_name", "t.site_type", SYSTEM, ID64, COMMANDER, "t.journal_fid", "t.read_at", "t.received_at",
          "t.progress", "t.complete", "t.failed", "t.needs"), ("t.market_id", "t.read_at"), piece=200),
    Part("builds_removed", "The builds you took off your list.", "v3_private.haul_build_removed",
         ("t.market_id", "t.removed_at"), ("t.market_id",)),
    Part("builds_shared", "The builds you share. With whom is not said here: that is another member.", "v3_private.haul_build_share",
         ("t.market_id", "CASE WHEN t.with_commander_id IS NULL THEN 'all members' ELSE 'one commander' END AS shared_with",
          "t.shared_at"),
         ("t.market_id", "coalesce(t.with_commander_id, '00000000-0000-0000-0000-000000000000'::uuid)")),
    Part("builds_helped", "The builds you help with, and what you said you would bring.", "v3_private.haul_build_helper",
         ("t.market_id", "t.bringing"), ("t.market_id", "t.owner_account_id"), "t.helper_account_id",
         without={"owner_account_id": "another member"}),
    Part("hold", "What was last in your ship's hold.", "v3_private.haul_ship",
         ("t.hold_size_t", "t.hold_size_at", "t.hold", "t.hold_at"), ("t.owner_account_id",)),
    Part("ships", "How much each commander's ship holds.", "v3_private.haul_commander_ship",
         (COMMANDER, "t.journal_fid", "t.hold_size_t", "t.hold_size_at"), ("t.journal_fid",)),
    Part("carriers", "Your carriers: where they are, how full, and the next jump.", "v3_private.haul_carrier",
         ("t.carrier_id", "t.callsign", COMMANDER, "t.journal_fid", "t.system_name AS system", ID64, "t.system_seen_at",
          "t.total_cargo_t", "t.total_seen_at", "t.cargo_capacity_t", "t.cargo_capacity_at", "t.fuel_t", "t.fuel_at",
          "t.jump_system_name AS jump_system", "t.jump_system_id64::text AS jump_system_id64", "t.jump_leaves_at", "t.jump_told_at"),
         ("t.carrier_id",)),
    Part("carrier_cargo", "What is in your carriers.", "v3_private.haul_carrier_stock",
         ("t.carrier_id", "t.symbol", "t.tonnes", "t.source", "t.source_at", "t.changed_at", "t.does_not_add_up"),
         ("t.carrier_id", "t.symbol")),
    Part("marks", "What you marked done, skipped, off your list or put away, by the number the site knows the thing by.",
         "v3_private.member_mark", ("t.kind", "t.thing", "t.mark", "t.changed_at"), ("t.kind", "t.thing")),
    Part("phones", "The phones you have messages on, which messages, and the company they go through.", "v3_private.member_phone",
         ("t.name", "t.carrier", "t.claim", "t.says_little", "split_part(t.push_address, '/', 3) AS goes_through", "t.added_at",
          "t.signed_in_at", "t.told_until", "t.reached_at"), ("t.phone_id",),
         without={"phone_id": _SITE, "phone_key": "a key of your phone", "phone_secret": "a key of your phone"}),
    Part("factions_watched", "The systems whose factions and people are kept count of for you. The counts are the game's, in no member's name.",
         "v3_private.faction_watch", (SYSTEM, ID64, "t.since"), ("t.system_id64",)),
    Part("journal_files", "The journal files you sent, or your plugin did.", "v3_private.journal_import_file",
         ("t.file_name", "t.size_bytes", "t.line_count", "t.event_count", "t.first_event_at", "t.last_event_at", "t.file_state",
          "t.created_at"), ("t.content_sha256",),
         without={"journal_file_id": _SITE, "private_import_id": _SITE, "content_sha256": _SITE}),
    Part("journal_imports", "Each time journals came in.", "v3_private.private_import",
         ("t.import_kind", "t.import_state", "t.imported_at", "t.withdrawn_at"),
         ("t.imported_at", "t.private_import_id"),
         without={"private_import_id": _SITE, "owner_commander_id": "each line says whose it is",
                  "withdrawal_reason": "need not be written by the member", "source_run_id": _SITE,
                  "artifact_id": _SITE}),
    Part("shared_facts", "Lines of your journals that were made ready to be shared.", "v3_private.private_fact",
         ("t.fact_kind", "t.fact_key", "t.fact_payload", "t.observed_at", "t.created_at", "t.withdrawn_at"),
         ("t.journal_event_id", "t.fact_kind"), where="t.journal_event_id IS NOT NULL",
         without={"private_fact_id": _SITE, "private_import_id": _SITE, "source_run_id": _SITE, "journal_event_id": _SITE}),
    Part("sharing", "What you decided about sharing them.", "v3_private.contribution_receipt",
         ("t.audience_code", "t.contribution_purpose", "t.site_publication_allowed", "t.api_redistribution_allowed",
          "t.bulk_redistribution_allowed", "t.attribution_mode", "t.attribution_label", "t.sharing_policy_version",
          "t.contribution_state", "t.offered_at", "t.decided_at", "t.withdrawn_at"),
         ("t.contribution_id",), "t.contributing_account_id", without={"contribution_id": _SITE, "private_fact_id": _SITE}),
    Part("sharing_ended", "Where you took that back.", "v3_private.contribution_withdrawal",
         ("t.requested_at", "t.applied_at", "t.withdrawal_reason"), ("t.contribution_withdrawal_id",), "t.requested_by_account_id",
         without={"contribution_withdrawal_id": _SITE, "contribution_id": _SITE, "recomputation_job_id": _SITE}),
    Part("research", "What you said about taking part in research.", "v3_private.research_consent",
         ("t.consent_version", "t.sanitized_contract_version", "t.purpose", "t.audience_code", "t.decision", "t.decided_at",
          "t.withdrawn_at", "t.created_at"), ("t.research_consent_id",), without={"research_consent_id": _SITE}),
    Part("research_sent", "What was put together for it.", "v3_private.research_export_batch",
         ("t.consent_version", "t.sanitized_contract_version", "t.observation_count", "t.manifest", "t.batch_state", "t.created_at"),
         ("t.export_batch_id",),
         without={"export_batch_id": _SITE, "lineage_token": _SITE, "payload_sha256": _SITE, "superseded_by_batch_id": _SITE}),
    Part("data_requests", "What you asked the site about your data.", "v3_identity.personal_data_request",
         ("t.request_kind", "t.request_state", "t.requested_at", "t.completed_at"),
         ("t.requested_at", "t.personal_data_request_id"), "t.account_id",
         without={name: _SITE for name in ("personal_data_request_id", "idempotency_key", "identity_verified_at", "due_at",
                                           "processing_job_id", "scope", "result_sha256", "result_locator", "receipt",
                                           "failure_code")}),
    # The long one, so it comes last. ">=" beside the two together is what the index can use.
    Part("journal", "The lines of your journals that the site keeps, the oldest first. Your samples, jumps and dockings are here.",
         "v3_private.journal_event",
         ("t.event_timestamp", "t.event_type", "c.commander_name AS commander", "t.event_payload"),
         ("t.event_timestamp", "t.journal_event_id"),
         beside="LEFT JOIN v3_identity.commander c ON c.commander_id = t.owner_commander_id",
         without={"journal_event_id": _SITE, "private_import_id": _SITE, "journal_file_id": _SITE, "source_run_id": _SITE,
                  "event_key": "made of the line itself", "source_record_hash": _SITE, "source_offset": _SITE,
                  "created_at": "when it came in is in journal_files", "owner_commander_id": _SITE}),
)

# The other tables with somebody in them, or in their neighbourhood, and why they are not in the file.
LEFT_OUT: Final[dict[str, str]] = {
    "v3_identity.commander": "in \"commanders\"",
    "v3_identity.commander_external_identity": "in \"commanders\"",
    "v3_identity.role": "in \"role\"",
    "v3_identity.session": "sign-in data",
    "v3_identity.device_credential": "sign-in data",
    "v3_identity.oauth_login_state": "sign-in data",
    "v3_identity.security_audit_event": "sign-in data: when somebody signed in or out",
    "v3_identity.legacy_sync_claim": "sign-in data: a key of the site before this one",
    "v3_identity.service_principal": "no member: the site's own programs",
    "v3_identity.service_principal_credential": "no member: the site's own programs",
    "v3_private.watchlist": "no member: lists of visitors, by a key that only their browser has",
    "v3_private.watchlist_changelog": "no member: lists of visitors, by a key that only their browser has",
    "v3_private.journal_file_event": "only says which line came with which file",
}

ABOUT = (
    "Everything ED-Finder keeps that is yours, made for you when you asked for it.",
    "Not in it: how you sign in, the keys of your PCs, and anything of another member.",
    "Times are in UTC. A \"system_id64\" is the game's own number of a system, as text because it is so long.",
    "It ends with \"complete\": true. A file without that was cut off: download it again.",
)


class TooLong(Exception):
    """The whole file took more time than it may."""


class Turn:
    """One download at a time. The turn ends with the download, or by itself after
    the longest one may take: a browser that went away without a word."""

    def __init__(self) -> None:
        self._until = 0.0

    def take(self, now: float) -> Optional[float]:
        if now < self._until:
            return None
        self._until = now + LONGEST_SECONDS
        return self._until

    def give_back(self, mine: float) -> None:
        if self._until == mine:
            self._until = 0.0


turn = Turn()


def statement(part: Part, galaxy: Optional[str], *, further: bool) -> str:
    """One piece of a part: $1 is the member, and after the first piece $2 and on
    are where the last one ended. ``galaxy`` was checked by v3_schema."""
    named = {SYSTEM: f"(SELECT s.name FROM {galaxy}.systems s WHERE s.id64 = t.system_id64) AS system" if galaxy
             else "NULL::text AS system", COMMANDER: _COMMANDER_SQL}
    columns = ", ".join(named.get(one, one) for one in part.columns)
    order = ", ".join(part.order)
    conditions = [f"{part.owner} = $1", *([part.where] if part.where else [])]
    if further:
        after = ", ".join(f"${number}" for number in range(2, len(part.order) + 2))
        conditions += [f"{part.order[0]} >= $2", f"({order}) > ({after})"]
    ended = ", ".join(f"{one} AS k{number}" for number, one in enumerate(part.order))
    # Every name in it is written above; nothing comes from outside.
    return (f"SELECT (SELECT row_to_json(one)::text FROM (SELECT {columns}) AS one) AS said, {ended} "
            f"FROM {part.table} t {part.beside} WHERE {' AND '.join(conditions)} ORDER BY {order} LIMIT {part.piece}")


async def _piece(pool: asyncpg.Pool, part: Part, galaxy: Optional[str], account_id: uuid.UUID,
                 after: Sequence[Any]) -> Sequence[Mapping[str, Any]]:
    async with pool.acquire() as conn, conn.transaction(readonly=True):
        await conn.execute("SELECT set_config('statement_timeout', $1, true), set_config('timezone', 'UTC', true)",
                           str(PIECE_TIMEOUT_MS))
        return await conn.fetch(statement(part, galaxy, further=bool(after)), account_id, *after)


async def parts_there(pool: asyncpg.Pool) -> list[Part]:
    """The parts whose table is there: a build may come before its migration."""
    there = {row["name"] for row in await pool.fetch(
        "SELECT name FROM unnest($1::text[]) AS name WHERE to_regclass(name) IS NOT NULL", [part.table for part in PARTS])}
    return [part for part in PARTS if part.table in there]


async def whole_file(pool: asyncpg.Pool, parts: Sequence[Part], galaxy: Optional[str], account_id: uuid.UUID,
                     mine: float) -> AsyncIterator[bytes]:
    """The file, a piece at a time. What goes wrong on the way is raised, which
    breaks the connection off: half a file must not look like a whole one."""
    began, counts = time.monotonic(), dict.fromkeys((part.name for part in parts), 0)
    try:
        head = {"made_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "about": ABOUT,
                "parts": {part.name: part.says for part in parts}}
        yield ('{"what_is_in_here": ' + json.dumps(head, ensure_ascii=False, indent=1)).encode()
        for part in parts:
            after: tuple[Any, ...] = ()
            yield f',\n\n"{part.name}": ['.encode()
            while True:
                if time.monotonic() - began > LONGEST_SECONDS:
                    raise TooLong
                rows = await _piece(pool, part, galaxy, account_id, after)
                if rows:
                    yield ((",\n" if after else "\n") + ",\n".join(row["said"] for row in rows)).encode()
                    after = tuple(rows[-1][f"k{number}"] for number in range(len(part.order)))
                    counts[part.name] += len(rows)
                if len(rows) < part.piece:
                    break
            yield b"]"
        yield (',\n\n"how_many": ' + json.dumps(counts) + ',\n"complete": true}\n').encode()
        log.info("my data: a member's file, %d rows in %.1f s", sum(counts.values()), time.monotonic() - began)
    finally:
        turn.give_back(mine)
