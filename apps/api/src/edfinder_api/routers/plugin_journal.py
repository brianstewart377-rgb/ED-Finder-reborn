"""Where the EDMC plugin sends a member's exploration: jumps, scans, mapping,
samples, codex entries, the sales of scans and samples, and deaths
(``POST /api/v1/plugin/journal``).
Only for members who have ticked "Send my exploration to ED-Finder" in its
settings (off to start with; the owner agreed to it on 22 December 2026).

The lines go where the Account page's upload puts them, through the same store
(journal/store.py), and are private to the account in the same way. The plugin
sends of each line what the page sends: the same fields, and the same hash of
the line. So a line that comes both ways is kept once. Of two it sends less: of a
death that it happened and how the commander came back, not who did it; of a codex
entry what was found and where, not its traits. An upload of that line then adds the
rest to the same row.

The plugin signs in with the member's key, as it does for Haul's events
(routers/plugin_events.py), and only a commander linked to the account is taken.
"""
from __future__ import annotations

import json
import logging
from typing import Any, Optional

import asyncpg
from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from edfinder_api import changes, playing
from edfinder_api.config import limiter
from edfinder_api.deps import get_pool
from edfinder_api.exobiology import missing_time, unsold_now
from edfinder_api.haul import carrier_place, heard, keys
from edfinder_api.journal import store
from edfinder_api.journal.commanders import FID_PATTERN, verified_commanders
from edfinder_api.journal.event_contract import EXPLORATION_KINDS
from edfinder_api.journal.identity import event_identity
from edfinder_api.journal.ownership import files_of_unclear_owner
from edfinder_api.routers.plugin_events import NOT_LINKED, key_from
from edfinder_api.routers.v3_journal import V3JournalEventInput, V3JournalFileRef

router = APIRouter(prefix="/api/v1/plugin", tags=["plugin"])

log = logging.getLogger("ed_finder")

MAX_LINES = 500
MAX_FILES = 50
MAX_REASONS = 3
NOT_READY = "ED-Finder cannot take your exploration yet."
UNCLEAR_FILE = "%s: an earlier upload of this file does not say whose it is"


class PluginJournalFile(V3JournalFileRef):
    # The file's hash when the plugin last sent some of it. The game was still
    # writing it then: this is the same file, longer.
    grew_from: Optional[str] = Field(default=None, pattern=r"^[0-9a-f]{64}$")


class PluginJournalLine(V3JournalEventInput):
    @field_validator("event_type")
    @classmethod
    def _one_the_plugin_may_send(cls, value: str) -> str:
        if value not in EXPLORATION_KINDS:
            raise ValueError("the plugin does not send this kind of line here")
        return value


class PluginJournalLines(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # The Frontier ID of the commander whose journal this is.
    fid: str = Field(min_length=2, max_length=24)
    plugin_version: str = Field(min_length=1, max_length=20)
    # Which list of fields the plugin kept (event_contract.EXPLORATION_READER).
    reader: str = Field(pattern=r"^edmc-plugin-exploration-v[0-9]{1,4}$")
    files: list[PluginJournalFile] = Field(min_length=1, max_length=MAX_FILES)
    events: list[PluginJournalLine] = Field(min_length=1, max_length=MAX_LINES)

    @model_validator(mode="after")
    def _every_line_has_its_file(self) -> "PluginJournalLines":
        names = {item.name for item in self.files}
        if len(names) != len(self.files):
            raise ValueError("a file is named twice")
        if any(event.source_file not in names for event in self.events):
            raise ValueError("a line is from a file that is not listed")
        return self


class PluginJournalReceipt(BaseModel):
    model_config = ConfigDict(extra="forbid")

    received: int
    kept: int
    # Lines the site had already, from the plugin or from an upload.
    repeated: int
    refused: int
    reasons: list[str]


def readable(events: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[str]]:
    """The lines the store can take, and why each of the others was not: one
    line that is not what the game writes must not lose the rest."""
    good, reasons = [], []
    for event in events:
        try:
            event_identity(event["event_type"], event["payload"], bytes.fromhex(event["source_record_hash"]),
                           event_timestamp=event["event_timestamp"])
            # PostgreSQL cannot hold this character, and would refuse the whole batch.
            if "\\u0000" in json.dumps(event["payload"]):
                raise ValueError("a character that cannot be kept")
        except ValueError as problem:
            reasons.append("%s: %s" % (event["event_type"], str(problem)[:120]))
        else:
            good.append(event)
    return good, reasons


@router.post("/journal", response_model=PluginJournalReceipt, operation_id="sendPluginJournal")
@limiter.limit("60/minute")
async def send_plugin_journal(
    request: Request,
    body: PluginJournalLines,
    authorization: Optional[str] = Header(default=None),
    pool: asyncpg.Pool = Depends(get_pool),
) -> PluginJournalReceipt:
    secret = key_from(authorization)
    if secret is None:
        raise HTTPException(401, "A plugin key is needed", headers={"WWW-Authenticate": "Bearer"})
    events, reasons = readable([event.model_dump() for event in body.events])
    async with pool.acquire() as conn:
        if not await keys.ready(conn):
            raise HTTPException(503, NOT_READY)
        async with conn.transaction():
            key = await keys.live_key(conn, secret)
            if key is None:
                raise HTTPException(401, "This plugin key is not accepted", headers={"WWW-Authenticate": "Bearer"})
            account = key.account_id
            linked = {row["journal_fid"]: row["commander_id"] for row in await verified_commanders(conn, account)}
            if not FID_PATTERN.fullmatch(body.fid) or body.fid not in linked:
                raise HTTPException(403, NOT_LINKED)
            commander = linked[body.fid]
            # Before looking at the files the account has, as the page's upload does.
            await conn.execute("SELECT pg_advisory_xact_lock(hashtext($1::text)::bigint)", str(account))
            unclear = await files_of_unclear_owner(
                conn, account, commander, [item.content_sha256 for item in body.files])
            unclear_names = {item.name for item in body.files if item.content_sha256 in unclear}
            reasons += [UNCLEAR_FILE % event["source_file"] for event in events
                        if event["source_file"] in unclear_names]
            events = [event for event in events if event["source_file"] not in unclear_names]
            # A file none of whose lines can be kept is not written down.
            names = {event["source_file"] for event in events}
            kept = repeated = 0
            if events:
                try:
                    _, counts = await store.import_journal_batch(
                        pool, account_id=account, commander_id=commander, commander_fid=body.fid,
                        connection=conn, parser_version=body.reader,
                        files=[item.model_dump() for item in body.files if item.name in names], events=events)
                except store.JournalQuotaExceededError as full:
                    raise HTTPException(429, "That is all ED-Finder takes in a day; the rest can follow") from full
                kept, repeated = counts.events_inserted, counts.duplicates_skipped
                # A carrier the member was aboard has arrived somewhere.
                await carrier_place.take_arrivals(conn, account, events)
        missing_time.came_in(account, [event["event_timestamp"] for event in events])
        newest = await heard.note_exploration(conn, key.plugin_key_id, body.fid, body.plugin_version,
                                              [event["event_timestamp"] for event in events])
    playing.told(key.plugin_key_id, account, body.fid, newest)
    new = changes.by_journal(event["event_type"] for event in events) if kept else ()
    changes.tell(account, *{changes.PLACE, changes.PCS, *new})
    if kept and any(event["event_type"] == "ScanOrganic" for event in events):
        unsold_now.sampled(account)
    if reasons:
        log.info("Plugin journal: %d of %d lines were not taken", len(reasons), len(body.events))
    return PluginJournalReceipt(received=len(body.events), kept=kept, repeated=repeated,
                                refused=len(reasons), reasons=list(dict.fromkeys(reasons))[:MAX_REASONS])
