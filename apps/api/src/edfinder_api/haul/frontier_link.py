"""The Frontier keys members agree to keep ("carrier link", step 3).

A member who presses "Let ED-Finder read my carrier's goods and fuel" signs in to
Frontier once more. The Frontier refresh key that sign-in returns is kept,
locked, in ``v3_private.haul_frontier_link`` (migration 038), one row for each
commander the member has agreed. A later step uses it to ask Frontier for the
carrier's goods and fuel; this file only locks, keeps, replaces and removes keys.

The lock
--------
The key is locked with AES-256-GCM. The lock key is one line of 64 hex digits
(32 random bytes) in a file outside the database and outside every backup,
``settings.frontier_token_key_path``; the Pi mounts its folder read-only into
the API (``/etc/edfinder-keys``, step 2). The file's presence is what switches
the feature on: with no file, ``lock_works()`` is False, the screens hide the
button, and a build with this file changes nothing for members. The file is
read each time it is needed and is never kept in memory, logged or sent.

A locked value is a version byte, a random 12-byte nonce, then the locked
bytes with GCM's 16-byte tag. What it is locked "to" (the associated data) is
the version byte, a purpose label, the account and the commander's Frontier
ID, so a locked key copied into another row does not open.

What this file never does
-------------------------
A key, or anything Frontier said, is never put in a log or in an error: the
only errors raised here are ``LockError``, which holds a short code and
nothing else, and callers write only that code, or the name of an exception's
type, to the log. SQL is parameterised, every change to a key row names the
owning account, and no query here selects the locked bytes except the one
that a later step will add for the runner.

Until migration 038 has been applied the table is missing; ``ready`` says so
and everything here stands down, so this build and the migration can come in
either order.
"""
from __future__ import annotations

import logging
import re
import secrets
import uuid
from pathlib import Path
from typing import Any, Optional

import asyncpg
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from edfinder_api import failures
from edfinder_api.auth import write_security_audit_event
from edfinder_api.config import settings

log = logging.getLogger('ed_finder')

# The wording the member saw when they pressed the button. A number, so that
# a change to the wording can be told from the one a member agreed to. The
# page has the wording and the same number (features/haul/carrier-link.ts).
#   1  the goods on the carrier
#   2  and the fuel in its tank (23 December 2026)
CONSENT_VERSION = 2
FUEL_SINCE = 2

VERSION_BYTE = 1
PURPOSE = b'ed-finder/frontier-refresh-key'
NONCE_BYTES = 12
TAG_BYTES = 16
# The table lets a locked value be 30 to 16384 bytes. A Frontier key is far
# shorter than this; the cap only keeps something odd from being locked.
MAX_KEY_BYTES = 8192
LOCK_KEY_TEXT = re.compile(r'[0-9a-f]{64}')
FID = re.compile(r'F[0-9]{1,20}')
# Longer than the one line a lock key file holds, so a wrong file is not read whole.
LOCK_FILE_READ_BYTES = 256

PROVIDER = 'frontier'

NOT_SWITCHED_ON_TEXT = "Letting ED-Finder read your carrier is not switched on on this site yet."

# What a sign-in that was meant to keep a key says about it (CARRIER only).
KEPT = 'kept'
NOT_SWITCHED_ON = 'not_switched_on'
NO_COMMANDER = 'no_commander'
NO_KEY = 'no_key'
FAILED = 'failed'

# Words kept in ``last_problem`` that a sign-in deals with: Frontier refused the
# list, and the member has signed in again since, so it is asked once more.
LIST_REFUSED = 'list_refused'
ASKING_AGAIN = 'asking_again'

# A member is told Frontier is asked at most once in this many minutes, so a new
# sign-in never brings the next time nearer than that to the last one. The
# reader puts ``next_try_at`` this far ahead when it asks.
ASK_EVERY_MINUTES = 15


class LockError(Exception):
    """Locking or opening failed. ``code`` is a short word and the only text:
    never the key, the value, or anything read from a file."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


# -- the lock -------------------------------------------------------------------------


def _lock_key() -> bytes:
    """The 32 bytes in the lock key file, read now."""
    try:
        with open(Path(settings.frontier_token_key_path), 'rb') as handle:
            raw = handle.read(LOCK_FILE_READ_BYTES)
    except FileNotFoundError:
        raise LockError('no_lock_key') from None
    except OSError:
        raise LockError('lock_key_unreadable') from None
    try:
        text = raw.decode('ascii')
    except UnicodeDecodeError:
        raise LockError('lock_key_malformed') from None
    line = text[:-1] if text.endswith('\n') else text
    if not LOCK_KEY_TEXT.fullmatch(line):
        raise LockError('lock_key_malformed')
    return bytes.fromhex(line)


def _locked_to(account_id: uuid.UUID, journal_fid: str) -> bytes:
    if not FID.fullmatch(str(journal_fid)):
        raise LockError('bad_commander')
    return b'\x01' + PURPOSE + b'\0' + str(account_id).encode('ascii') + b'\0' + journal_fid.encode('ascii')


def seal(refresh_key: str, *, account_id: uuid.UUID, journal_fid: str) -> bytes:
    """Lock a Frontier refresh key for one commander of one account."""
    plain = refresh_key.encode('utf-8') if isinstance(refresh_key, str) else b''
    if not plain or len(plain) > MAX_KEY_BYTES:
        raise LockError('key_unusable')
    associated = _locked_to(account_id, journal_fid)
    nonce = secrets.token_bytes(NONCE_BYTES)
    try:
        body = AESGCM(_lock_key()).encrypt(nonce, plain, associated)
    except LockError:
        raise
    except Exception:
        raise LockError('lock_failed') from None
    return bytes([VERSION_BYTE]) + nonce + body


def unseal(sealed: bytes, *, account_id: uuid.UUID, journal_fid: str) -> str:
    """Open a locked key. Opens only for the account and commander it was locked for."""
    sealed = bytes(sealed)
    if len(sealed) < 1 + NONCE_BYTES + TAG_BYTES + 1 or sealed[0] != VERSION_BYTE:
        raise LockError('sealed_unreadable')
    associated = _locked_to(account_id, journal_fid)
    nonce, body = sealed[1:1 + NONCE_BYTES], sealed[1 + NONCE_BYTES:]
    try:
        plain = AESGCM(_lock_key()).decrypt(nonce, body, associated)
    except InvalidTag:
        raise LockError('cannot_open') from None
    except LockError:
        raise
    except Exception:
        raise LockError('lock_failed') from None
    try:
        return plain.decode('utf-8')
    except UnicodeDecodeError:
        raise LockError('sealed_unreadable') from None


def lock_works() -> bool:
    """The self-test: lock a test value and open it again. False when the lock
    key file is missing or wrong, which also switches the feature off."""
    who, test = uuid.UUID(int=0), 'self-test'
    try:
        return unseal(seal(test, account_id=who, journal_fid='F0'), account_id=who, journal_fid='F0') == test
    except LockError:
        return False


# -- the table ------------------------------------------------------------------------


async def ready(conn: Any) -> bool:
    """Whether migration 038 has made the table."""
    return bool(await conn.fetchval("SELECT to_regclass('v3_private.haul_frontier_link') IS NOT NULL"))


async def links_of(conn: Any, account_id: uuid.UUID) -> list[dict]:
    """What an account has agreed, with what the screens say about each. Never
    the locked bytes."""
    rows = await conn.fetch(
        """SELECT journal_fid, state, agreed_at, last_read_at, last_problem, consent_version
             FROM v3_private.haul_frontier_link
            WHERE account_id = $1
            ORDER BY agreed_at, journal_fid""",
        account_id,
    )
    return [dict(row) for row in rows]


async def keep_key(conn: Any, *, account_id: uuid.UUID, journal_fid: str,
                   external_identity_id: uuid.UUID, sealed_key: bytes, consent_version: int) -> None:
    """The member agreed: keep (or, if they agreed this commander before,
    replace) the locked key. ``wanted_at`` is set at once, so the first list
    is asked for within about a minute; one that Frontier was asked for lately
    waits until its 15 minutes are over."""
    await conn.execute(
        """INSERT INTO v3_private.haul_frontier_link AS link
                  (account_id, journal_fid, external_identity_id, sealed_key,
                   agreed_at, consent_version, state, wanted_at, next_try_at)
           VALUES ($1, $2, $3, $4, now(), $5, 'ready', now(), now())
           ON CONFLICT (account_id, journal_fid) DO UPDATE
              SET external_identity_id = EXCLUDED.external_identity_id,
                  sealed_key = EXCLUDED.sealed_key,
                  agreed_at = EXCLUDED.agreed_at,
                  consent_version = EXCLUDED.consent_version,
                  state = 'ready', wanted_at = now(),
                  next_try_at = least(link.next_try_at, now() + make_interval(mins => $6)),
                  failures = 0,
                  last_problem = CASE WHEN link.last_problem IN ($7, $8) THEN $8 END,
                  updated_at = now()""",
        account_id, journal_fid, external_identity_id, sealed_key, consent_version,
        ASK_EVERY_MINUTES, LIST_REFUSED, ASKING_AGAIN,
    )


async def replace_key(conn: Any, *, account_id: uuid.UUID, journal_fid: str,
                      external_identity_id: uuid.UUID, sealed_key: bytes) -> bool:
    """The member signed in again: swap in the newest key, but only for a
    commander they agreed, through the same Frontier sign-in. A new key also
    ends "sign in again" and a refused list, and asks for a list once more, no
    sooner than 15 minutes after the last time; it never turns a commander with
    no carrier back on, and never agrees anything new."""
    return await conn.fetchval(
        """UPDATE v3_private.haul_frontier_link
              SET sealed_key = $4,
                  wanted_at = CASE WHEN state = 'sign_in_needed' OR last_problem IN ($6, $7)
                                   THEN now() ELSE wanted_at END,
                  state = CASE WHEN state = 'sign_in_needed' THEN 'ready' ELSE state END,
                  next_try_at = least(next_try_at, now() + make_interval(mins => $5)), failures = 0,
                  last_problem = CASE WHEN last_problem IN ($6, $7) THEN $7 END, updated_at = now()
            WHERE account_id = $1 AND journal_fid = $2 AND external_identity_id = $3
        RETURNING true""",
        account_id, journal_fid, external_identity_id, sealed_key,
        ASK_EVERY_MINUTES, LIST_REFUSED, ASKING_AGAIN,
    ) is True


async def agree_to_fuel(conn: Any, account_id: uuid.UUID, journal_fid: str) -> Optional[bool]:
    """The member agreed to the goods some time ago and now to the fuel too: the
    row takes the wording's new number, and the next list brings the tank. The
    key and when Frontier is asked stay as they are. False when they had agreed
    to it already, None when there is no such link."""
    agreed = await conn.fetchval(
        """UPDATE v3_private.haul_frontier_link
              SET consent_version = $3, agreed_at = now(), updated_at = now()
            WHERE account_id = $1 AND journal_fid = $2 AND consent_version < $4
        RETURNING true""",
        account_id, journal_fid, CONSENT_VERSION, FUEL_SINCE,
    )
    if agreed:
        return True
    return False if await conn.fetchval(
        "SELECT true FROM v3_private.haul_frontier_link WHERE account_id = $1 AND journal_fid = $2",
        account_id, journal_fid) else None


async def remove_link(conn: Any, account_id: uuid.UUID, journal_fid: str) -> bool:
    """Delete one commander's row, locked key and all."""
    return await conn.fetchval(
        """DELETE FROM v3_private.haul_frontier_link
            WHERE account_id = $1 AND journal_fid = $2
        RETURNING true""",
        account_id, journal_fid,
    ) is True


async def remove_for_identity(conn: Any, account_id: uuid.UUID, external_identity_id: uuid.UUID) -> int:
    """Delete every row whose key came through one Frontier sign-in, for when
    the member unlinks that sign-in."""
    rows = await conn.fetch(
        """DELETE FROM v3_private.haul_frontier_link
            WHERE account_id = $1 AND external_identity_id = $2
        RETURNING journal_fid""",
        account_id, external_identity_id,
    )
    return len(rows)


async def mark_wanted(conn: Any, account_id: uuid.UUID, journal_fid: str, *, has_carrier: bool) -> None:
    """The member's plugin has just reported carrier activity: a read is
    wanted. This only sets ``wanted_at`` and calls nothing; the reader (step 5)
    picks the row up, and never sooner than ``next_try_at``, so a busy plugin
    cannot make it ask Frontier more than once in 15 minutes.

    ``has_carrier`` is a line that shows the commander owns a carrier (the
    journal's status line or purchase): it turns a commander Frontier said had
    none back on. Nothing else does, so a commander with no carrier is not
    asked about again until the journal shows one. A commander whose key
    Frontier refused is not touched; only a new sign-in ends that."""
    await conn.execute(
        """UPDATE v3_private.haul_frontier_link
              SET wanted_at = coalesce(wanted_at, now()), updated_at = now()
            WHERE account_id = $1 AND journal_fid = $2 AND state = 'ready'""",
        account_id, journal_fid,
    )
    if has_carrier:
        await conn.execute(
            """UPDATE v3_private.haul_frontier_link
                  SET state = 'ready', wanted_at = now(), next_try_at = now(),
                      failures = 0, last_problem = NULL, updated_at = now()
                WHERE account_id = $1 AND journal_fid = $2 AND state = 'no_carrier'""",
            account_id, journal_fid,
        )


# -- after a Frontier sign-in ----------------------------------------------------------


async def after_sign_in(
    pool: asyncpg.Pool, *, agreeing: bool, account_id: uuid.UUID, issuer: str, subject: str,
    journal_fid: Optional[str], refresh_key: Optional[str], consent_version: int = 1,
) -> Optional[str]:
    """What to do with the key a Frontier sign-in returned.

    ``agreeing`` is a sign-in the member began with the button, and
    ``consent_version`` the wording they saw there: keep the key, and say how it
    went (``KEPT`` and the others above). Any other sign-in
    only swaps the newest key into a row the member agreed earlier, and says
    nothing (None). This never stops a sign-in: whatever goes wrong is
    written to the log as a short word, and the sign-in carries on.
    """
    try:
        if not isinstance(refresh_key, str) or not refresh_key:
            return NO_KEY if agreeing else None
        if not journal_fid or not FID.fullmatch(journal_fid):
            return NO_COMMANDER if agreeing else None
        async with pool.acquire() as conn:
            if not await ready(conn):
                return NOT_SWITCHED_ON if agreeing else None
            if not agreeing and not any(link['journal_fid'] == journal_fid for link in await links_of(conn, account_id)):
                return None
            identity_id = await conn.fetchval(
                """SELECT external_identity_id FROM v3_identity.external_identity
                    WHERE provider = $1 AND issuer = $2 AND subject = $3
                      AND account_id = $4 AND disabled_at IS NULL""",
                PROVIDER, issuer, subject, account_id,
            )
            if identity_id is None:
                return FAILED if agreeing else None
            try:
                sealed = seal(refresh_key, account_id=account_id, journal_fid=journal_fid)
            except LockError as error:
                log.warning('Frontier key lock: %s', error.code)
                return (NOT_SWITCHED_ON if error.code == 'no_lock_key' else FAILED) if agreeing else None
            async with conn.transaction():
                if agreeing:
                    await keep_key(conn, account_id=account_id, journal_fid=journal_fid,
                                   external_identity_id=identity_id, sealed_key=sealed,
                                   consent_version=consent_version)
                    await write_security_audit_event(
                        conn, event_type='carrier_link.agreed', succeeded=True, account_id=account_id,
                        metadata={'consent_version': consent_version})
                else:
                    await replace_key(conn, account_id=account_id, journal_fid=journal_fid,
                                      external_identity_id=identity_id, sealed_key=sealed)
        return KEPT if agreeing else None
    except Exception as error:  # a sign-in must never fail because of this; the log says what
        log.warning('Frontier key could not be kept (%s)', failures.where(error))
        return FAILED if agreeing else None
