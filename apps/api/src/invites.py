"""The owner's invite links (``v3_identity.invite``, migration 049).

ED-Finder is for invited players: a Frontier sign-in that belongs to no account
makes one only with an invite. An invite is a link with a secret in it, good
for one new account and for ``GOOD_FOR``. Only the SHA-256 of the secret is
kept, so a copy of the database lets nobody in, and the link can be shown only
once, when it is made.

The secret stands after the ``#`` of the link. A browser never sends that part
to a server and never names it to another site, so it is in no log and no
referrer. The page takes it off the address bar and sends it in the body of the
request that begins the sign-in (routers/auth.py). That sign-in then carries
the invite's number, not the secret, and the invite is spent in the same
transaction that makes the account: of two people with one link, one gets in.

Until migration 049 has been applied ``ready`` says no: no link can be made,
nobody new gets in but the owner, and every member signs in as before.

All SQL is parameterised.
"""
from __future__ import annotations

import hashlib
import secrets
import unicodedata
import uuid
from datetime import timedelta
from typing import Any, NamedTuple, Optional

GOOD_FOR = timedelta(days=14)
NOTE_MAX = 80
# The most links that may wait to be used at once.
MAX_OPEN = 50
_SECRET_MAX = 200

_OPEN = "used_at IS NULL AND cancelled_at IS NULL AND expires_at > transaction_timestamp()"


class InviteRefused(Exception):
    """An invite that cannot be made; the message says why, plainly."""


class OpenInvite(NamedTuple):
    invite_id: uuid.UUID
    note: Optional[str]
    made_at: Any
    expires_at: Any


_READY = False


async def ready(conn: Any) -> bool:
    """Whether migration 049 has been applied. Once yes, always yes."""
    global _READY
    if not _READY:
        _READY = bool(await conn.fetchval(
            "SELECT to_regclass('v3_identity.invite') IS NOT NULL AND count(*) = 2 "
            "FROM pg_attribute "
            "WHERE attrelid = to_regclass('v3_identity.oauth_login_state') "
            "AND attname IN ('invite_id', 'bring_account') AND NOT attisdropped"))
    return _READY


def digest(secret: str) -> bytes:
    return hashlib.sha256(secret.encode('utf-8')).digest()


def clean_note(note: Optional[str]) -> Optional[str]:
    """Who the invite is for, trimmed; None when nothing was typed."""
    text = ' '.join((note or '').split())
    if len(text) > NOTE_MAX:
        raise InviteRefused('Who it is for can be at most %d characters.' % NOTE_MAX)
    if any(unicodedata.category(character).startswith('C') for character in text):
        raise InviteRefused('Who it is for cannot hold control characters.')
    return text or None


async def make(conn: Any, owner: uuid.UUID, note: Optional[str]) -> tuple[OpenInvite, str]:
    """Make an invite. Returns it and its secret, which the caller shows once
    and must not keep. Run inside a transaction."""
    text = clean_note(note)
    # One at a time, so that two at once cannot pass the limit.
    await conn.execute("SELECT pg_advisory_xact_lock(hashtext('ed-finder-invites'))")
    if await conn.fetchval(f"SELECT count(*) FROM v3_identity.invite WHERE {_OPEN}") >= MAX_OPEN:
        raise InviteRefused('There are %d invites waiting to be used. Take one back first.' % MAX_OPEN)
    secret = secrets.token_urlsafe(32)
    row = await conn.fetchrow(
        """INSERT INTO v3_identity.invite (invite_id, secret_sha256, made_by_account_id, note, expires_at)
           VALUES ($1, $2, $3, $4, transaction_timestamp() + $5::interval)
           RETURNING invite_id, note, made_at, expires_at""",
        uuid.uuid4(), digest(secret), owner, text, GOOD_FOR)
    return OpenInvite(*row), secret


async def list_open(conn: Any) -> list[OpenInvite]:
    """The links that still let somebody in, newest first."""
    rows = await conn.fetch(
        f"""SELECT invite_id, note, made_at, expires_at FROM v3_identity.invite
             WHERE {_OPEN} ORDER BY made_at DESC, invite_id""")
    return [OpenInvite(*row) for row in rows]


async def cancel(conn: Any, invite_id: uuid.UUID) -> bool:
    """Take an invite back. False when there is none, or it was used already."""
    return bool(await conn.fetchval(
        """UPDATE v3_identity.invite SET cancelled_at = transaction_timestamp()
            WHERE invite_id = $1 AND used_at IS NULL AND cancelled_at IS NULL
        RETURNING true""", invite_id))


async def find_open(conn: Any, secret: str) -> Optional[uuid.UUID]:
    """The invite a link's secret belongs to, if it still lets somebody in."""
    if not secret or len(secret) > _SECRET_MAX:
        return None
    return await conn.fetchval(
        f"SELECT invite_id FROM v3_identity.invite WHERE secret_sha256 = $1 AND {_OPEN}",
        digest(secret))


async def spend(conn: Any, invite_id: uuid.UUID, account_id: uuid.UUID) -> bool:
    """Use an invite up for the account just made, in the same transaction.
    False when it no longer lets anybody in. Of two at the same moment the
    second waits here for the first, and is then told no."""
    return bool(await conn.fetchval(
        f"""UPDATE v3_identity.invite
               SET used_at = transaction_timestamp(), used_by_account_id = $2
             WHERE invite_id = $1 AND {_OPEN}
         RETURNING true""", invite_id, account_id))
