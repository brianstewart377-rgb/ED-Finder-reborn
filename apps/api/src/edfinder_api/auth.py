"""V3 account authentication and opaque rotating web-session helpers."""
from __future__ import annotations

import hashlib
import secrets
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

import asyncpg
from fastapi import HTTPException, Request, Response

from edfinder_api import failures
from edfinder_api import just_replaced
from edfinder_api.config import log, settings, trusted_client_address
from edfinder_api.state import get_pool_singleton


@dataclass(frozen=True)
class AuthenticatedUser:
    """Authenticated ED-Finder account; provider subject is not the app ID."""

    account_id: uuid.UUID
    commander_name: Optional[str]
    is_owner: bool
    recent_auth_at: datetime
    session_id: uuid.UUID
    # Every commander the account holds, in a steady order; empty when the
    # lookup did not ask for them.
    commander_names: tuple[str, ...] = ()

    @property
    def recent_until(self) -> datetime:
        """When the sign-in stops counting as recent."""
        return self.recent_auth_at + timedelta(
            seconds=settings.auth_recent_auth_ttl_seconds,
        )

    @property
    def recently_authenticated(self) -> bool:
        cutoff = datetime.now(timezone.utc) - timedelta(
            seconds=settings.auth_recent_auth_ttl_seconds,
        )
        return self.recent_auth_at >= cutoff


@dataclass(frozen=True)
class SessionAuthentication:
    user: AuthenticatedUser
    # A key the browser is to keep from now on; None: the one it has.
    rotated_token: Optional[str]
    absolute_expires_at: datetime
    # They came with the key that was changed within the last minute.
    by_old_key: bool = False


# "Last seen" is written at most this often. Every request of a signed-in member
# comes through load_session, and Haul alone asks every half minute: written each
# time, that was a small change to the database for every one of them. A session
# that runs out for want of use may so run out this much sooner, of a month.
LAST_SEEN_EVERY = timedelta(minutes=5)

# A sign-in that has ended is of no more use to anybody. It is kept this long, for
# whoever asks what happened, and then goes: a few at each visit of the same member.
ENDED_KEPT = timedelta(days=30)
CLEARED_AT_ONCE = 20


def token_digest(token: str) -> bytes:
    """Return the 32-byte digest stored by the frozen V3 baseline."""
    return hashlib.sha256(token.encode('utf-8')).digest()


def new_session_token() -> str:
    return secrets.token_urlsafe(48)


def lasts_until(signed_in_at: datetime, now: datetime) -> tuple[datetime, datetime]:
    """Until when a sign-in is good with no visit after this one, and until when at
    the most. Both go by when the member signed in, and not by what was written down
    then: so another length counts for the sign-ins that are there already."""
    most = signed_in_at + timedelta(days=settings.sign_in_most_days)
    return min(most, now + timedelta(days=settings.sign_in_unused_days)), most


def user_from_record(record: asyncpg.Record) -> AuthenticatedUser:
    return AuthenticatedUser(
        account_id=uuid.UUID(str(record['account_id'])),
        commander_name=(
            str(record['commander_name'])
            if record['commander_name'] is not None
            else None
        ),
        is_owner=bool(record['is_owner']),
        recent_auth_at=record['recent_auth_at'],
        session_id=uuid.UUID(str(record['session_id'])),
        commander_names=tuple(str(name) for name in (record['commander_names'] or ())),
    )


async def write_security_audit_event(
    conn: asyncpg.Connection,
    *,
    event_type: str,
    succeeded: bool,
    account_id: Optional[uuid.UUID] = None,
    metadata: Optional[dict[str, Any]] = None,
) -> None:
    """Append a metadata-minimised security event inside the caller's tx."""
    await conn.execute(
        """
        INSERT INTO v3_identity.security_audit_event (
            account_id,
            event_code,
            outcome,
            detail
        )
        VALUES ($1, $2, $3, $4)
        """,
        account_id,
        event_type,
        'SUCCEEDED' if succeeded else 'FAILED',
        metadata or {},
    )


# $1: what the key is known by, $2: now.
_SESSION_SQL = """
SELECT
    sessions.session_id,
    sessions.account_id,
    sessions.last_authenticated_at AS recent_auth_at,
    sessions.created_at AS lineage_created_at,
    sessions.token_issued_at AS rotation_anchor,
    sessions.last_seen_at,
    sessions.recent_auth_expires_at,
    sessions.absolute_expires_at,
    commander.commander_name,
    (
        -- Every commander the account holds, in a steady order
        -- (not by sign-in time, which changes at each sign-in).
        SELECT array_agg(
            listed.commander_name
            ORDER BY listed.commander_name, listed.commander_id
        )
        FROM v3_identity.account_commander_access AS listed_access
        JOIN v3_identity.commander AS listed
          ON listed.commander_id = listed_access.commander_id
        WHERE listed_access.account_id = sessions.account_id
          AND listed_access.access_role = 'OWNER'
          AND listed_access.revoked_at IS NULL
          AND listed.commander_state = 'ACTIVE'
    ) AS commander_names,
    EXISTS (
        SELECT 1
        FROM v3_identity.account_role AS account_role
        JOIN v3_identity.role AS role
          ON role.role_id = account_role.role_id
        WHERE account_role.account_id = sessions.account_id
          AND account_role.revoked_at IS NULL
          AND role.public_code = 'OWNER'
    ) AS is_owner
FROM v3_identity.session AS sessions
JOIN v3_identity.account AS account
  ON account.account_id = sessions.account_id
 AND account.account_state = 'ACTIVE'
LEFT JOIN LATERAL (
    SELECT commander.commander_name
    FROM v3_identity.account_commander_access AS access
    JOIN v3_identity.commander AS commander
      ON commander.commander_id = access.commander_id
    WHERE access.account_id = sessions.account_id
      AND access.revoked_at IS NULL
      AND commander.commander_state = 'ACTIVE'
    ORDER BY
        CASE access.access_role WHEN 'OWNER' THEN 0 ELSE 1 END,
        access.granted_at DESC,
        commander.commander_id
    LIMIT 1
) AS commander ON TRUE
WHERE sessions.session_token_sha256 = $1
  AND sessions.session_state = 'ACTIVE'
  AND sessions.idle_expires_at > $2
  AND sessions.absolute_expires_at > $2
"""


async def load_session(
    pool: asyncpg.Pool,
    raw_token: str,
    *,
    rotate: bool = False,
    asked_from: str = '',
) -> Optional[SessionAuthentication]:
    """Load one valid opaque session, note now and then that it was seen, and
    optionally rotate it. The row is locked only where it may be rotated:
    locking it is a write as well. A key that was changed within the last minute
    stands for the one that took its place (just_replaced.py); ``asked_from`` is
    the address the question comes from."""
    if not raw_token:
        return None

    digest = token_digest(raw_token)
    now = datetime.now(timezone.utc)
    rotation_cutoff = now - timedelta(seconds=settings.auth_session_rotation_seconds)
    async with pool.acquire() as conn:
        async with conn.transaction():
            record = await conn.fetchrow(
                _SESSION_SQL + ('FOR UPDATE OF sessions' if rotate else ''),
                digest,
                now,
            )
            by_old_key = False
            if record is not None:
                just_replaced.arrived(digest)
            elif (follower := just_replaced.follower(digest)) is not None:
                by_old_key = True
                record = await conn.fetchrow(_SESSION_SQL, follower, now)
            if record is None:
                return None

            unused_until, most = lasts_until(record['lineage_created_at'], now)
            if most <= now:
                return None
            absolute_expires_at = record['absolute_expires_at']
            rotated_token: Optional[str] = None

            if by_old_key:
                rotated_token = just_replaced.key_again(digest, asked_from) if rotate else None
            elif rotate and record['rotation_anchor'] <= rotation_cutoff:
                # The new key goes by the lengths that count today, in the row and
                # in the cookie: the sign-ins from before get them here.
                absolute_expires_at = most
                rotated_token = new_session_token()
                new_session_id = uuid.uuid4()
                await conn.execute(
                    """
                    INSERT INTO v3_identity.session (
                        session_id,
                        account_id,
                        session_token_sha256,
                        session_state,
                        created_at,
                        token_issued_at,
                        last_seen_at,
                        idle_expires_at,
                        absolute_expires_at,
                        last_authenticated_at,
                        recent_auth_expires_at,
                        rotation_counter
                    )
                    VALUES ($1, $2, $3, 'ACTIVE', $4, $5, $5, $6, $7, $8, $9, 0)
                    """,
                    new_session_id,
                    record['account_id'],
                    token_digest(rotated_token),
                    record['lineage_created_at'],
                    now,
                    unused_until,
                    absolute_expires_at,
                    record['recent_auth_at'],
                    record['recent_auth_expires_at'],
                )
                await conn.execute(
                    """
                    UPDATE v3_identity.session
                    SET
                        last_seen_at = $2,
                        session_state = 'ROTATED',
                        revocation_reason = 'rotated',
                        rotated_to_session_id = $3,
                        rotated_at = $2,
                        rotation_counter = rotation_counter + 1
                    WHERE session_id = $1
                    """,
                    record['session_id'],
                    now,
                    new_session_id,
                )
                just_replaced.replaced(digest, token_digest(rotated_token), rotated_token, asked_from)
                await clear_away_ended(conn, record['account_id'], now)
                await write_security_audit_event(
                    conn,
                    event_type='session.rotated',
                    succeeded=True,
                    account_id=uuid.UUID(str(record['account_id'])),
                )
                mutable_record = dict(record)
                mutable_record['session_id'] = new_session_id
                record = mutable_record  # type: ignore[assignment]
            elif record['last_seen_at'] <= now - LAST_SEEN_EVERY:
                await conn.execute(
                    """
                    UPDATE v3_identity.session
                    SET last_seen_at = $2, idle_expires_at = $3
                    WHERE session_id = $1 AND session_state = 'ACTIVE'
                    """,
                    record['session_id'],
                    now,
                    min(absolute_expires_at, unused_until),
                )

    return SessionAuthentication(
        user=user_from_record(record),
        rotated_token=rotated_token,
        absolute_expires_at=absolute_expires_at,
        by_old_key=by_old_key,
    )


async def end_session(conn: asyncpg.Connection, raw_token: str, reason: str) -> Optional[uuid.UUID]:
    """End the sign-in that a browser has the key of. Whose it was, if there was one.

    Twice: where the key is being changed at this very moment, the first look waits
    for that to be done, and only the second sees the key that took its place."""
    ended = None
    digest = token_digest(raw_token)
    for _ in range(2):
        follower = just_replaced.follower(digest)
        account_id = await conn.fetchval(
            """
            UPDATE v3_identity.session
            SET
                session_state = 'REVOKED',
                revoked_at = clock_timestamp(),
                revocation_reason = $2
            WHERE session_token_sha256 = ANY($1::bytea[])
              AND session_state = 'ACTIVE'
            RETURNING account_id
            """,
            [digest] if follower is None else [digest, follower],
            reason,
        )
        ended = ended or account_id
    return None if ended is None else uuid.UUID(str(ended))


async def clear_away_ended(conn: asyncpg.Connection, account_id: uuid.UUID, now: datetime) -> None:
    """The oldest of this member's sign-ins that ended long ago. In the order they
    ended: each points at the one that took its place, which was seen no earlier and,
    at the same moment, had not been replaced. The member is here now, so the row that
    says when they were here last (members.py) is not among them. Where it goes wrong
    they stay: it keeps nobody from signing in."""
    try:
        async with conn.transaction():
            await conn.execute(
                """
                DELETE FROM v3_identity.session WHERE session_id IN (
                    SELECT session_id FROM v3_identity.session
                    WHERE account_id = $1 AND last_seen_at < $2
                      AND (session_state <> 'ACTIVE' OR idle_expires_at <= $3)
                    ORDER BY last_seen_at, rotated_at NULLS LAST LIMIT $4)
                """,
                account_id,
                now - ENDED_KEPT,
                now,
                CLEARED_AT_ONCE,
            )
    except asyncpg.PostgresError as error:
        log.warning('sign-ins that ended long ago were not cleared away: %s', failures.where(error))


async def get_request_authentication(
    request: Request,
    *,
    rotate: bool = False,
    pool: Optional[asyncpg.Pool] = None,
) -> Optional[SessionAuthentication]:
    session_pool = pool or get_pool_singleton()
    if session_pool is None:
        return None
    raw_token = request.cookies.get(settings.auth_session_cookie_name, '')
    return await load_session(session_pool, raw_token, rotate=rotate, asked_from=trusted_client_address(request))


# The site's own pages say, with every request, which member they are showing.
# A tab left open while another member signs in in the same browser sends the
# new member's cookie: without this it would read and change that one's things
# under the first one's name.
SHOWN_FOR = 'X-Signed-In-As'
SOMEBODY_ELSE = 'Another member is signed in in this browser now.'


# Who was signed in with a cookie, as looked up last, for the one address that an
# open page asks four times a minute (routers/changes.py). It goes by this for a
# minute, so most of its answers take no question of the database, and a sign-in
# that has ended is told within that minute. No other address goes by it.
LATELY_SECONDS = 60.0
_lately: dict[bytes, tuple[float, AuthenticatedUser]] = {}


async def get_request_user(request: Request, *, lately: bool = False) -> Optional[AuthenticatedUser]:
    """The signed-in member. Refused when the page asking is another member's.

    A request that does not say whose page it is from goes by the cookie alone.
    """
    cookie = token_digest(request.cookies.get(settings.auth_session_cookie_name, ''))
    now = time.monotonic()
    until, user = _lately.get(cookie, (0.0, None))
    if user is None or not lately or now >= until:
        authentication = await get_request_authentication(request)
        for old in [one for one, (its_until, _) in _lately.items() if its_until <= now or one == cookie]:
            del _lately[old]
        if authentication is None:
            return None
        user = authentication.user
        # An old key has its one minute, and not another one here.
        if not authentication.by_old_key:
            _lately[cookie] = (now + LATELY_SECONDS, user)
    shown_for = request.headers.get(SHOWN_FOR)
    if shown_for and shown_for.strip().lower() != str(user.account_id):
        raise HTTPException(403, SOMEBODY_ELSE, headers={SHOWN_FOR: 'somebody-else'})
    # For what an address says has changed (changes.says).
    request.state.member = user.account_id
    return user


def set_session_cookie(
    response: Response,
    raw_token: str,
    *,
    absolute_expires_at: Optional[datetime] = None,
) -> None:
    max_age = settings.sign_in_most_days * 86400
    if absolute_expires_at is not None:
        remaining = int(
            (absolute_expires_at - datetime.now(timezone.utc)).total_seconds()
        )
        max_age = max(0, min(max_age, remaining))
    response.set_cookie(
        settings.auth_session_cookie_name,
        raw_token,
        max_age=max_age,
        httponly=True,
        secure=settings.auth_cookie_secure,
        samesite='lax',
        path='/',
    )


def delete_session_cookie(response: Response) -> None:
    response.delete_cookie(
        settings.auth_session_cookie_name,
        path='/',
        secure=settings.auth_cookie_secure,
        httponly=True,
        samesite='lax',
    )


def require_same_origin(request: Request) -> None:
    """Reject cookie-authorized writes from untrusted browser origins."""
    if request.method.upper() in {'GET', 'HEAD', 'OPTIONS'}:
        return
    origin = request.headers.get('Origin', '').strip().rstrip('/')
    allowed = {
        value.strip().rstrip('/')
        for value in settings.cors_origins.split(',')
        if value.strip()
    }
    if not origin or origin not in allowed:
        raise HTTPException(403, 'Trusted request origin required')
