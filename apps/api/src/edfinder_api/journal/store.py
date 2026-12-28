"""Account-scoped V3 journal import store.

Single-transaction ingestion of normalized allowlisted journal events into
the ``v3_private`` journal lane: acquisition-ledger bootstrap (source,
rights policy, artifacts, run with deterministic idempotency key), a
``private_import`` receipt row, file-level dedupe by content hash, and
event-level semantic dedupe on ``(owner_account_id, event_type, event_key)``.

A file the site already has can be sent again. Its lines are then compared
with the ones kept, and only what is missing is added: a line that never
arrived, or a field that was not kept when the line was read. What is there is
never changed or removed, so a second sending changes nothing.
All SQL is parameterized; values are never interpolated.
"""

from __future__ import annotations

import hashlib
import time
import uuid
from collections import Counter
from collections.abc import Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass, replace
from datetime import date, datetime, timezone

import asyncpg

from edfinder_api.journal.event_contract import JOURNAL_READER, STATISTICS, strip_payload
from edfinder_api.journal.identity import event_identity

MAX_DAILY_EVENTS_PER_ACCOUNT = 200_000

# Level-2 event inserts are chunked parallel-array ``unnest`` statements
# (the adjudicated perf fix: per-event INSERT measured 125-272 events/s;
# batched inserts clear the >= 2,000/s floor). Chunk size bounded so one
# statement stays well under parameter-count and work-memory limits.
EVENT_INSERT_CHUNK_SIZE = 5_000

# Event types whose verified-import identity also carries the observation
# (``RecordHash`` = the journal line hash, ``ObservedAt`` = its timestamp) on
# top of the V3.0 semantic key from identity.py, so repeated observations of
# the same subject are kept as history instead of collapsing to the first.
# Replaying the same journal line stays idempotent (same hash and time).
# Unverified (``commander_id=None``) imports keep the plain semantic key.
# The last four joined in December 2026. Until then two sales of exactly the same
# samples at one port were kept as one; so was a species sampled, or a planet
# mapped, once more after a death had taken the first; and so were two starts of
# the game at one place.
OBSERVATION_HISTORY_EVENTS: frozenset[str] = frozenset({
    'Scan', 'Docked', 'SellOrganicData', 'ScanOrganic', 'SAAScanComplete', 'Location'})

_SOURCE_CODE = 'frontier_journal'
_RIGHTS_POLICY_VERSION = '1.0'
_ARTIFACT_KIND = 'JOURNAL_FILE'
_MEDIA_TYPE = 'text/x-elite-dangerous-journal'
_RETENTION_CLASS = 'PRIVATE_USER_CONTENT'
_NORMALIZER_VERSION = 'v3.1-commander-observations'

# Deterministic placeholders for the ledger's 32-byte sha256 columns; the
# code/config/normalizer identity is the journal store itself (no
# deploy-specific revision is available at runtime).
_IMPORTER_CODE_SHA256 = hashlib.sha256(b'ed-finder-v3-journal-store:code:2-commander-observations').digest()
_IMPORTER_CONFIG_SHA256 = hashlib.sha256(b'ed-finder-v3-journal-store:config:1').digest()
_NORMALIZER_SHA256 = hashlib.sha256(b'ed-finder-v3-journal-identity:v3.1-commander-observations').digest()

# Column order of v3_private.journal_event (mirrors migration 003 DDL).
_EVENT_BATCH_INSERT_SQL = '''
    INSERT INTO v3_private.journal_event (
        journal_event_id, owner_account_id, private_import_id,
        journal_file_id, source_run_id, event_type,
        event_key, event_payload, event_timestamp,
        source_record_hash, source_offset, owner_commander_id
    )
    SELECT * FROM unnest(
        $1::uuid[], $2::uuid[], $3::uuid[], $4::uuid[], $5::uuid[],
        $6::text[], $7::jsonb[], $8::jsonb[], $9::timestamptz[],
        $10::bytea[], $11::bigint[], $12::uuid[]
    )
    ON CONFLICT (owner_account_id, owner_commander_id, event_type, event_key) DO NOTHING
'''


# The fields a line has now and its kept row has not. The row is found by its
# key AND by the line's own hash, so a row is filled in only from the very line
# it was made from, never from a later one about the same thing. In ``a || b``
# the right side wins: what is already kept stays as it is. A row with nothing
# to gain is not written at all.
_EVENT_FILL_SQL = '''
    UPDATE v3_private.journal_event e
       SET event_payload = input.event_payload || e.event_payload
      FROM unnest($3::text[], $4::jsonb[], $5::bytea[], $6::jsonb[])
           AS input(event_type, event_key, source_record_hash, event_payload)
     WHERE e.owner_account_id = $1
       AND e.owner_commander_id = $2
       AND e.event_type = input.event_type
       AND e.event_key = input.event_key
       AND e.source_record_hash = input.source_record_hash
       AND input.event_payload - ARRAY(SELECT jsonb_object_keys(e.event_payload)) <> '{}'::jsonb
'''

# Lines of the OBSERVATION_HISTORY_EVENTS kept before their type had its
# observation in the key.
_PLAIN_KEYED_SQL = '''
    SELECT e.source_record_hash
      FROM unnest($3::text[], $4::jsonb[], $5::bytea[])
           AS input(event_type, event_key, source_record_hash)
      JOIN v3_private.journal_event e
        ON e.owner_account_id = $1
       AND e.owner_commander_id = $2
       AND e.event_type = input.event_type
       AND e.event_key = input.event_key
       AND e.source_record_hash = input.source_record_hash
'''


async def _key_by_observation(
    conn: asyncpg.Connection,
    *,
    account_id: uuid.UUID,
    commander_id: uuid.UUID,
    rows: list[dict],
) -> None:
    """Verified imports keep each observation of the same thing. A later scan
    must not be discarded as if it were the earlier one merely because BodyID
    matches; a later docking at a station is a new observation of its economies
    and services; a second sale of the same samples is a second sale; a species
    lost with a death and sampled again on the same planet is on board again; and
    a commander who wakes up where they once began is there now.
    Replaying the same line stays idempotent (same hash and time).

    A line kept from before its type was treated so has the plain key. It keeps
    it: sent again under the new key, it would be counted twice.
    """
    rows = [row for row in rows if row['event_type'] in OBSERVATION_HISTORY_EVENTS]
    if not rows:
        return
    plain = {
        bytes(row['source_record_hash'])
        for row in await conn.fetch(
            _PLAIN_KEYED_SQL, account_id, commander_id,
            [row['event_type'] for row in rows],
            [row['event_key'] for row in rows],
            [row['source_record_hash'] for row in rows],
        )
    }
    for row in rows:
        if row['source_record_hash'] in plain:
            continue
        row['event_key']['RecordHash'] = row['source_record_hash'].hex()
        row['event_key']['ObservedAt'] = row['event_timestamp'].isoformat()


async def _insert_event_chunk(
    conn: asyncpg.Connection,
    *,
    chunk: list[dict],
) -> tuple[int, int]:
    """One chunked batched event insert; returns how many rows were inserted
    and how many already kept ones were filled in.

    ``chunk`` entries carry the fully prepared values (stripped payload,
    canonical event_key, 32-byte hash, tz-aware timestamp). event_key and
    event_payload are bound as DICTS, not pre-encoded JSON text: the app's
    pool registers a jsonb codec with ``encoder=json.dumps`` (main.py
    ``_init_conn``), which re-encodes a Python str as a JSON string scalar
    (``jsonb_typeof = 'string'`` -> CHECK violation); dicts encode to proper
    jsonb objects under either codec regime. The command tag ('INSERT 0 N')
    yields the inserted count — ON CONFLICT DO NOTHING rows are excluded
    from N.
    """
    tag = await conn.execute(
        _EVENT_BATCH_INSERT_SQL,
        [row['journal_event_id'] for row in chunk],
        [row['owner_account_id'] for row in chunk],
        [row['private_import_id'] for row in chunk],
        [row['journal_file_id'] for row in chunk],
        [row['source_run_id'] for row in chunk],
        [row['event_type'] for row in chunk],
        [row['event_key'] for row in chunk],
        [row['event_payload'] for row in chunk],
        [row['event_timestamp'] for row in chunk],
        [row['source_record_hash'] for row in chunk],
        [row['source_offset'] for row in chunk],
        [row['owner_commander_id'] for row in chunk],
    )
    inserted = int(tag.rsplit(' ', 1)[-1])
    filled = 0
    commander_id = chunk[0]['owner_commander_id']
    if inserted < len(chunk) and commander_id is not None:
        tag = await conn.execute(
            _EVENT_FILL_SQL,
            chunk[0]['owner_account_id'],
            commander_id,
            [row['event_type'] for row in chunk],
            [row['event_key'] for row in chunk],
            [row['source_record_hash'] for row in chunk],
            [row['event_payload'] for row in chunk],
        )
        filled = int(tag.rsplit(' ', 1)[-1])
    # A distinct-content file may replay a canonical event. Keep its occurrence
    # so a later consent selection can refer to precisely that file's contents.
    await conn.execute(
        """INSERT INTO v3_private.journal_file_event
               (owner_account_id, journal_file_id, journal_event_id)
           SELECT input.account_id, input.file_id, e.journal_event_id
             FROM unnest($1::uuid[], $3::uuid[], $4::text[], $5::jsonb[])
                  AS input(account_id, file_id, event_type, event_key)
             JOIN v3_private.journal_event e
               ON e.owner_account_id = input.account_id
              -- One commander (or none) a call, said so that the unique index
              -- on (account, commander, type, key) can be used for it.
              AND (e.owner_commander_id = $2::uuid
                   OR ($2::uuid IS NULL AND e.owner_commander_id IS NULL))
              AND e.event_type = input.event_type AND e.event_key = input.event_key
           ON CONFLICT DO NOTHING""",
        [row['owner_account_id'] for row in chunk],
        commander_id,
        [row['journal_file_id'] for row in chunk],
        [row['event_type'] for row in chunk],
        [row['event_key'] for row in chunk],
    )
    return inserted, filled


class KeptToday:
    """How many events each account has had kept today, for the daily limit.

    To count them the database reads all the account ever sent, and a day's
    play is hundreds of small batches. So it is asked once, then what is taken
    in is added here, and it is asked afresh every ten minutes and on a new
    day. The API is one process, so one list is enough. After a restart nothing
    is known and the first batch counts afresh, so restarts let nothing past
    the limit. A batch undone after it was added stays counted until the next
    look: the limit is against abuse, and may be a little out."""

    SECONDS = 600.0

    def __init__(self, clock: Callable[[], float] = time.monotonic,
                 today: Callable[[], date] = lambda: datetime.now(timezone.utc).date()) -> None:
        self.clock, self.today = clock, today
        self.accounts: dict[uuid.UUID, tuple[date, float, int]] = {}

    def known(self, account_id: uuid.UUID) -> int | None:
        """The count, or None when the database has to be asked."""
        day, until, number = self.accounts.get(account_id, (None, 0.0, 0))
        return number if day == self.today() and self.clock() < until else None

    def counted(self, account_id: uuid.UUID, number: int) -> None:
        self.accounts[account_id] = (self.today(), self.clock() + self.SECONDS, number)

    def add(self, account_id: uuid.UUID, more: int) -> None:
        if account_id in self.accounts:
            day, until, number = self.accounts[account_id]
            self.accounts[account_id] = (day, until, number + more)

    def forget(self) -> None:
        self.accounts.clear()


kept_today = KeptToday()

_KEPT_TODAY_SQL = """
SELECT count(*)
  FROM v3_private.journal_event
 WHERE owner_account_id = $1
   AND created_at >= date_trunc('day', now(), 'UTC')
"""


class JournalQuotaExceededError(RuntimeError):
    """Raised when the daily per-account event cap would be exceeded."""


@dataclass(frozen=True)
class ImportCounts:
    files_received: int
    files_skipped: int
    files_admitted: int
    events_received: int
    events_inserted: int
    duplicates_skipped: int
    events_filled: int
    privacy_stripped_fields: int
    event_counts: dict[str, int]


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _normalize_ts(value: object, *, required: bool = False) -> datetime | None:
    if value is None:
        if required:
            raise ValueError('event_timestamp is required')
        return None
    if isinstance(value, str):
        value = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if not isinstance(value, datetime):
        raise ValueError(f'expected an ISO-8601 timestamp, got {value!r}')
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _hash_bytes(value: object, *, field: str) -> bytes:
    """Accept 32-byte bytes or 64-char hex; return 32 raw bytes."""
    if isinstance(value, bytes):
        if len(value) != 32:
            raise ValueError(f'{field} must be a 32-byte sha256, got {len(value)} bytes')
        return value
    text = str(value).strip().lower()
    if len(text) != 64:
        raise ValueError(f'{field} must be a 64-char hex sha256, got {len(text)} chars')
    try:
        return bytes.fromhex(text)
    except ValueError as exc:
        raise ValueError(f'{field} must be hex, got {value!r}') from exc


def _content_sha(item: dict) -> bytes:
    return _hash_bytes(item.get('content_sha256'), field='content_sha256')


def _idempotency_key(account_id: uuid.UUID, parser_version: str, files: list[dict]) -> str:
    """Deterministic run identity: account | parser | sorted file hashes."""
    content_hashes = sorted(str(item.get('content_sha256') or '').strip().lower() for item in files)
    canonical = f'{account_id}|{parser_version}|{"|".join(content_hashes)}'
    return hashlib.sha256(canonical.encode('utf-8')).hexdigest()


# A journal the EDMC plugin follows is still being written, so each sending has
# more of it. Its row then stands for the longer file: its hash, size and counts
# are those of the file as far as it has been read, as they are when a page
# uploads a journal the game is still writing. One file stays one row, not one
# for each sending. Only a row the same reader began, for the same commander, is
# moved on: what a page uploaded stays as it is.
_GROW_FILE_SQL = '''
    UPDATE v3_private.journal_import_file f
       SET content_sha256 = $4, size_bytes = $5, line_count = $6, event_count = $7
      FROM v3_private.private_import i
      JOIN v3_source.source_run r ON r.source_run_id = i.source_run_id
     WHERE f.owner_account_id = $1
       AND f.content_sha256 = $3
       AND f.size_bytes < $5
       AND i.private_import_id = f.private_import_id
       AND i.owner_account_id = f.owner_account_id
       AND i.owner_commander_id = $2
       AND r.importer_version = $8
       AND NOT EXISTS (
           SELECT 1 FROM v3_private.journal_import_file already
            WHERE already.owner_account_id = $1 AND already.content_sha256 = $4
       )
'''


@asynccontextmanager
async def _connection(pool, connection):
    if connection is not None:
        yield connection
    else:
        async with pool.acquire() as conn:
            yield conn


async def _record_import(
    conn: asyncpg.Connection,
    *,
    account_id: uuid.UUID,
    owner_commander_id: uuid.UUID | None,
    parser_version: str,
    files: list[dict],
) -> tuple[uuid.UUID, uuid.UUID]:
    """Write down one import of these files: which reader read them, and for
    whom. Returns ``(private_import_id, source_run_id)``."""
    private_import_id = uuid.uuid4()
    started_at = _utc_now()

    # (1) Acquisition-ledger bootstrap: source identity.
    source_row = await conn.fetchrow(
        '''
        SELECT source_id
          FROM v3_source.source
         WHERE source_code = $1
        ''',
        _SOURCE_CODE,
    )
    if source_row is None:
        source_row = await conn.fetchrow(
            '''
            INSERT INTO v3_source.source (
                source_code, display_name, authority_class
            ) VALUES (
                $1, $2, 'FRONTIER_DIRECT'
            )
            ON CONFLICT (source_code) DO NOTHING
            RETURNING source_id
            ''',
            _SOURCE_CODE,
            'Frontier Elite Dangerous Journal',
        )
    if source_row is None:
        source_row = await conn.fetchrow(
            '''
            SELECT source_id
              FROM v3_source.source
             WHERE source_code = $1
            ''',
            _SOURCE_CODE,
        )
    source_id = source_row['source_id']

    # (1b) Rights policy bootstrap (private-only acquisition posture).
    rights_row = await conn.fetchrow(
        '''
        INSERT INTO v3_source.source_rights_policy (
            source_id, policy_version, rights_class,
            retention_class, distribution_allowed, effective_at
        ) VALUES (
            $1, $2, 'PRIVATE_ONLY', $3, false, $4
        )
        ON CONFLICT (source_id, policy_version) DO NOTHING
        RETURNING rights_policy_id
        ''',
        source_id,
        _RIGHTS_POLICY_VERSION,
        _RETENTION_CLASS,
        started_at,
    )
    if rights_row is None:
        rights_row = await conn.fetchrow(
            '''
            SELECT rights_policy_id
              FROM v3_source.source_rights_policy
             WHERE source_id = $1 AND policy_version = $2
            ''',
            source_id,
            _RIGHTS_POLICY_VERSION,
        )
    rights_policy_id = rights_row['rights_policy_id']

    # (2) Immutable content-addressed artifacts (shared across
    # accounts by design: content hash only, no personal data).
    for item in files:
        content_sha = _hash_bytes(item.get('content_sha256'), field='content_sha256')
        artifact_row = await conn.fetchrow(
            '''
            INSERT INTO v3_source.source_artifact (
                artifact_id, source_id, rights_policy_id,
                artifact_kind, content_sha256, size_bytes,
                media_type, retrieved_at, retention_class
            ) VALUES (
                $1, $2, $3, $4, $5, $6, $7, $8, $9
            )
            ON CONFLICT (source_id, content_sha256) DO NOTHING
            RETURNING artifact_id
            ''',
            uuid.uuid4(),
            source_id,
            rights_policy_id,
            _ARTIFACT_KIND,
            content_sha,
            int(item.get('size_bytes') or 0),
            _MEDIA_TYPE,
            started_at,
            _RETENTION_CLASS,
        )
        if artifact_row is None:
            await conn.fetchrow(
                '''
                SELECT artifact_id
                  FROM v3_source.source_artifact
                 WHERE source_id = $1 AND content_sha256 = $2
                ''',
                source_id,
                content_sha,
            )

    # (3) Source run with deterministic idempotency key: a retry of
    # the same (account, parser, files) links by stable identity.
    idempotency_key = _idempotency_key(account_id, parser_version, files)
    run_row = await conn.fetchrow(
        '''
        INSERT INTO v3_source.source_run (
            source_run_id, source_id, rights_policy_id,
            acquisition_kind, trust_zone, run_state,
            idempotency_key, started_at, completed_at,
            importer_version, importer_code_sha256,
            importer_config_sha256, normalizer_version,
            normalizer_sha256
        ) VALUES (
            $1, $2, $3,
            'JOURNAL_IMPORT', 'PRIVATE', 'SUCCEEDED',
            $4, $5, $5,
            $6, $7,
            $8, $9,
            $10
        )
        ON CONFLICT (source_id, idempotency_key) DO NOTHING
        RETURNING source_run_id
        ''',
        uuid.uuid4(),
        source_id,
        rights_policy_id,
        idempotency_key,
        started_at,
        parser_version,
        _IMPORTER_CODE_SHA256,
        _IMPORTER_CONFIG_SHA256,
        _NORMALIZER_VERSION,
        _NORMALIZER_SHA256,
    )
    if run_row is None:
        run_row = await conn.fetchrow(
            '''
            SELECT source_run_id
              FROM v3_source.source_run
             WHERE source_id = $1 AND idempotency_key = $2
            ''',
            source_id,
            idempotency_key,
        )
    source_run_id = run_row['source_run_id']

    # (4) The account-owned import receipt row.
    await conn.fetchrow(
        '''
        INSERT INTO v3_private.private_import (
            private_import_id, owner_account_id, owner_commander_id,
            source_run_id, import_kind, import_state
        ) VALUES (
            $1, $2, $3, $4, 'journal_import_v1', 'READY'
        )
        RETURNING private_import_id
        ''',
        private_import_id,
        account_id,
        owner_commander_id,
        source_run_id,
    )
    return private_import_id, source_run_id


# Whether the table takes a ``Statistics`` line: migration 068 widens the rule on the kinds
# of line, and before it the database would refuse the whole batch for one such line. So
# until then that line is left out, and the rest is kept. The same question as in the
# migration's heading. Asked until the answer is yes, and then never again.
TAKES_STATISTICS_SQL = """
SELECT EXISTS (SELECT 1 FROM pg_constraint
                WHERE conrelid = to_regclass('v3_private.journal_event') AND contype = 'c'
                  AND pg_get_constraintdef(oid) LIKE '%''Statistics''%')
"""
_takes_statistics = False


async def takes_statistics(conn: asyncpg.Connection) -> bool:
    global _takes_statistics
    if not _takes_statistics:
        _takes_statistics = bool(await conn.fetchval(TAKES_STATISTICS_SQL))
    return _takes_statistics


async def import_journal_batch(
    pool: asyncpg.Pool,
    *,
    account_id: uuid.UUID,
    commander_id: uuid.UUID | None = None,
    commander_fid: str | None = None,
    connection: asyncpg.Connection | None = None,
    parser_version: str,
    files: list[dict],
    events: list[dict],
) -> tuple[list[uuid.UUID], ImportCounts]:
    """Import one journal batch for one account in a single transaction.

    ``files``: ``[{name, content_sha256(hex), size_bytes, line_count,
    event_count, first_event_at?, last_event_at?, complete?, grew_from?}]``
    ``events``: ``[{event_type, event_timestamp(tz-aware), source_record_hash(hex),
    source_file, source_offset, payload}]`` — events whose ``source_file``
    is not among ``files`` are not processed.

    A file the account already has is counted in ``files_skipped``, and its
    events add only what is missing. If an older reader kept it, and this is
    all of it (``complete``), it is written down as read by the present one.
    ``grew_from`` is the content hash a file had when an earlier part of it was
    sent, while the game was writing it (``_GROW_FILE_SQL``).

    Returns ``(import ids the files are now under, counts)``. Raises
    ``JournalQuotaExceededError`` when the daily per-account event cap would
    be exceeded (the router maps it to 429).
    """
    received_files = len(files)
    received_events = len(events)
    event_counts = Counter(str(item.get('event_type') or '') for item in events)
    counts = ImportCounts(
        files_received=received_files,
        files_skipped=0,
        files_admitted=0,
        events_received=received_events,
        events_inserted=0,
        duplicates_skipped=0,
        events_filled=0,
        privacy_stripped_fields=0,
        event_counts=dict(event_counts),
    )
    # Events carry only the source FILE NAME, so a name -> content sha map
    # bridges the two key spaces (names unique in practice; content sha is the
    # ambiguity-free key).
    file_sha_by_name = {
        str(item.get('name') or ''): _content_sha(item)
        for item in files
    }

    async with _connection(pool, connection) as conn:
        async with conn.transaction():
            # Serialize imports per account so the daily-quota read-then-insert
            # cannot race two concurrent requests past the cap.
            await conn.execute(
                'SELECT pg_advisory_xact_lock(hashtext($1::text)::bigint)',
                str(account_id),
            )
            if any(item.get('event_type') == STATISTICS for item in events) and not await takes_statistics(conn):
                events = [item for item in events if item.get('event_type') != STATISTICS]
            known_today = kept_today.known(account_id)
            stored_today = known_today if known_today is not None else int(
                await conn.fetchval(_KEPT_TODAY_SQL, account_id) or 0)
            if known_today is None:
                kept_today.counted(account_id, stored_today)
            for item in files:
                if item.get('grew_from') and commander_id is not None:
                    await conn.execute(
                        _GROW_FILE_SQL, account_id, commander_id,
                        _hash_bytes(item['grew_from'], field='grew_from'), _content_sha(item),
                        int(item.get('size_bytes') or 0), int(item.get('line_count') or 0),
                        int(item.get('event_count') or 0), parser_version,
                    )
            # The files this account already has, and which reader kept each.
            known = {
                bytes(row['content_sha256']): row
                for row in await conn.fetch(
                    '''
                    SELECT f.content_sha256, f.journal_file_id, f.private_import_id,
                           i.source_run_id, r.importer_version
                      FROM v3_private.journal_import_file f
                      JOIN v3_private.private_import i
                        ON i.private_import_id = f.private_import_id
                       AND i.owner_account_id = f.owner_account_id
                      JOIN v3_source.source_run r ON r.source_run_id = i.source_run_id
                     WHERE f.owner_account_id = $1 AND f.content_sha256 = ANY($2::bytea[])
                    ''',
                    account_id,
                    list(file_sha_by_name.values()),
                )
            }

            def check_the_daily_limit(new_events: int) -> None:
                if stored_today + new_events > MAX_DAILY_EVENTS_PER_ACCOUNT:
                    raise JournalQuotaExceededError(
                        f'Journal import quota exceeded for account {account_id}: '
                        f'{stored_today + new_events:,} events today '
                        f'(limit {MAX_DAILY_EVENTS_PER_ACCOUNT:,}).'
                    )

            # The lines of a file sent again are mostly here already, so they
            # do not count beforehand; what they really add does, below.
            check_the_daily_limit(sum(
                file_sha_by_name.get(str(event.get('source_file') or '')) not in known
                for event in events
            ))

            # (1c) Explicit ownership only. A historical default owner edge
            # cannot establish which commander produced an uploaded journal.
            owner_commander_id = None
            if commander_id is not None:
                edge = await conn.fetchrow(
                    '''
                    SELECT a.commander_id
                      FROM v3_identity.account_commander_access a
                      JOIN v3_identity.commander c USING (commander_id)
                      JOIN v3_identity.account owner USING (account_id)
                      JOIN v3_identity.commander_external_identity ce USING (commander_id)
                     WHERE a.account_id = $1 AND a.commander_id = $2
                       AND a.revoked_at IS NULL AND a.access_role = 'OWNER'
                       AND c.commander_state = 'ACTIVE' AND owner.account_state = 'ACTIVE'
                       AND ce.provider = 'frontier' AND ce.issuer = 'https://auth.frontierstore.net'
                       AND ce.verified_at IS NOT NULL AND ce.subject ~ '^F[1-9][0-9]{0,19}$'
                       AND ($3::text IS NULL OR ce.subject = $3)
                     LIMIT 1 FOR SHARE OF a, c, owner, ce
                    ''',
                    account_id,
                    commander_id,
                    commander_fid,
                )
                if edge is not None:
                    owner_commander_id = commander_id
                else:
                    raise ValueError('Commander is not owned by this account')

            # (2) One import for the files that are new, and for those an older
            # reader kept and that have now been read again in full. A page left
            # open from before reads the old way, so it never counts as that.
            fresh = [item for item in files if _content_sha(item) not in known]
            read_again = [
                item for item in files
                if _content_sha(item) in known
                and parser_version == JOURNAL_READER
                and known[_content_sha(item)]['importer_version'] != JOURNAL_READER
                and item.get('complete', True)
            ]
            # content hash -> (file, import, run) its events go under.
            homes: dict[bytes, tuple[uuid.UUID, uuid.UUID, uuid.UUID]] = {
                content_sha: (row['journal_file_id'], row['private_import_id'], row['source_run_id'])
                for content_sha, row in known.items()
            }
            counts = replace(counts, files_skipped=len(files) - len(fresh))
            if fresh or read_again:
                private_import_id, source_run_id = await _record_import(
                    conn, account_id=account_id, owner_commander_id=owner_commander_id,
                    parser_version=parser_version, files=[*fresh, *read_again],
                )
            if read_again:
                await conn.execute(
                    '''
                    UPDATE v3_private.journal_import_file
                       SET private_import_id = $1
                     WHERE owner_account_id = $2 AND content_sha256 = ANY($3::bytea[])
                    ''',
                    private_import_id,
                    account_id,
                    [_content_sha(item) for item in read_again],
                )
                for item in read_again:
                    file_id, _, _ = homes[_content_sha(item)]
                    homes[_content_sha(item)] = (file_id, private_import_id, source_run_id)

            # (5) Per-file admission: content hash is the level-1 dedupe key,
            # NOT the file name.
            for item in fresh:
                content_sha = _content_sha(item)
                file_row = await conn.fetchrow(
                    '''
                    INSERT INTO v3_private.journal_import_file (
                        journal_file_id, private_import_id, owner_account_id,
                        file_name, content_sha256, size_bytes,
                        line_count, event_count,
                        first_event_at, last_event_at
                    ) VALUES (
                        $1, $2, $3, $4, $5, $6,
                        $7, $8,
                        $9, $10
                    )
                    ON CONFLICT (owner_account_id, content_sha256) DO NOTHING
                    RETURNING journal_file_id
                    ''',
                    uuid.uuid4(),
                    private_import_id,
                    account_id,
                    str(item.get('name') or ''),
                    content_sha,
                    int(item.get('size_bytes') or 0),
                    int(item.get('line_count') or 0),
                    int(item.get('event_count') or 0),
                    _normalize_ts(item.get('first_event_at')),
                    _normalize_ts(item.get('last_event_at')),
                )
                if file_row is None:
                    counts = replace(counts, files_skipped=counts.files_skipped + 1)
                else:
                    counts = replace(counts, files_admitted=counts.files_admitted + 1)
                    homes[content_sha] = (file_row['journal_file_id'], private_import_id, source_run_id)

            # (6) Per event: server re-strip (defense-in-depth), semantic
            # identity, then chunked batched inserts on the level-2 dedupe
            # key (ON CONFLICT DO NOTHING inside each chunk).
            prepared: list[dict] = []
            for event in events:
                content_sha = file_sha_by_name.get(str(event.get('source_file') or ''))
                if content_sha not in homes:
                    # Events of a file that is not in the request's list.
                    continue
                journal_file_id, import_id, run_id = homes[content_sha]
                event_type = str(event['event_type'])
                payload = dict(event.get('payload') or {})
                stripped, n_removed = strip_payload(event_type, payload)
                # ``source_record_hash`` is the client parser's per-line hash.
                # For content-addressed event types it is also the dedupe
                # identity (identity.py). The server cannot recompute the raw
                # journal line, so the hash is trusted after 32-byte/hex format
                # validation below. Blast radius is the caller's own
                # account-scoped data; the raw line is never stored.
                record_hash = _hash_bytes(
                    event.get('source_record_hash'), field='source_record_hash',
                )
                event_key = event_identity(
                    event_type,
                    payload,
                    record_hash,
                    event_timestamp=_normalize_ts(event.get('event_timestamp'), required=True),
                )
                counts = replace(
                    counts,
                    privacy_stripped_fields=counts.privacy_stripped_fields + n_removed,
                )
                prepared.append({
                    'journal_event_id': uuid.uuid4(),
                    'owner_account_id': account_id,
                    'owner_commander_id': owner_commander_id,
                    'private_import_id': import_id,
                    'journal_file_id': journal_file_id,
                    'source_run_id': run_id,
                    'event_type': event_type,
                    'event_key': event_key,
                    'event_payload': stripped,
                    'event_timestamp': _normalize_ts(event.get('event_timestamp'), required=True),
                    'source_record_hash': record_hash,
                    'source_offset': int(event.get('source_offset') or 0),
                })

            if owner_commander_id is not None:
                await _key_by_observation(
                    conn, account_id=account_id, commander_id=owner_commander_id, rows=prepared,
                )

            inserted = filled = 0
            for start in range(0, len(prepared), EVENT_INSERT_CHUNK_SIZE):
                chunk = prepared[start:start + EVENT_INSERT_CHUNK_SIZE]
                added, completed = await _insert_event_chunk(conn, chunk=chunk)
                inserted += added
                filled += completed
            check_the_daily_limit(inserted)
            kept_today.add(account_id, inserted)
            counts = replace(
                counts,
                events_inserted=counts.events_inserted + inserted,
                duplicates_skipped=counts.duplicates_skipped + (len(prepared) - inserted),
                events_filled=filled,
            )

    return sorted({import_id for _, import_id, _ in homes.values()}), counts
