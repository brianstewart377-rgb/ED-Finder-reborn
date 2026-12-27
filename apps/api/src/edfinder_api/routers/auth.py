"""V3 Frontier OAuth identity login, linking, sessions, and owner bootstrap.

ED-Finder is for invited players. A Frontier sign-in that belongs to an account
signs in to it, always. One that belongs to none makes an account only with an
invite from the owner (edfinder_api/invites.py), or when it is the owner's own
(``FRONTIER_OWNER_CUSTOMER_IDS``). Whatever stops a sign-in, the browser ends
on a page of the site that says what happened (edfinder_api/sign_in_page.py).
"""
from __future__ import annotations

import base64
import hashlib
import logging
import secrets
import uuid
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta, timezone
from typing import Any, Optional
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import asyncpg
import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import JSONResponse, RedirectResponse
from pydantic import BaseModel, ConfigDict, Field

from edfinder_api.auth import (
    AuthenticatedUser,
    delete_session_cookie,
    get_request_authentication,
    get_request_user,
    new_session_token,
    require_same_origin,
    set_session_cookie,
    token_digest,
    write_security_audit_event,
)
from edfinder_api.config import limiter, settings, trusted_client_address
from edfinder_api.deps import get_pool, secrets_equal
from edfinder_api import changes, invites, just_replaced, members
from edfinder_api.changes import Changes
from edfinder_api.haul import carrier_runner, frontier_link as carrier_keys
from edfinder_api.haul.sharing import PLACEHOLDER as NO_NAME_YET
from edfinder_api.journal.commanders import (
    associate_verified_commander,
    fid_from_customer_id,
    verified_commanders,
)
from edfinder_api.phones import phones
from edfinder_api.sign_in_page import (
    COMMANDER_ELSEWHERE,
    FRONTIER_AWAY,
    INVITE_GONE,
    NO_INVITE,
    OWN_ACCOUNT,
    OWN_ACCOUNT_EMPTY,
    SAID_NO,
    STOPPED,
    TOOK_TOO_LONG,
    UNLINKED,
    SignInProblem,
    delete_state_cookie,
    remember_where_from,
)

router = APIRouter(prefix='/api/v1/auth', tags=['auth'])
log = logging.getLogger('ed_finder')
# Frontier already has this exact callback registered for the live V2 app.
# Keep only this compatibility alias; the permanent V3 contract is above.
frontier_callback_compat_router = APIRouter(prefix='/api/auth', tags=['auth'])

FRONTIER_PROVIDER = 'frontier'
FRONTIER_ISSUER = 'https://auth.frontierstore.net'
# Home, which has a way to start for each kind of player. The plugin comes after that.
WHERE_A_NEW_MEMBER_STARTS = '/'


class AuthUserResponse(BaseModel):
    model_config = ConfigDict(extra='forbid')

    account_id: uuid.UUID
    # The commander who signed in last; kept for older pages.
    commander_name: Optional[str] = None
    # Every commander the account holds, in a steady order.
    commander_names: list[str] = Field(default_factory=list)
    is_owner: bool


class AuthSessionResponse(BaseModel):
    model_config = ConfigDict(extra='forbid')

    authenticated: bool
    user: Optional[AuthUserResponse] = None
    owner_claim_available: bool = False
    # What a page begins to count from: it reads everything after this
    # (routers/changes.py).
    changes: Optional[Changes] = None


class ExternalIdentityResponse(BaseModel):
    model_config = ConfigDict(extra='forbid')

    external_identity_id: uuid.UUID
    provider: str
    # When it was signed in with last.
    linked_at: datetime
    # As which commander that was; empty when Frontier has not said.
    commander_names: list[str] = []


class VerifiedCommanderResponse(BaseModel):
    model_config = ConfigDict(extra='forbid')

    commander_id: uuid.UUID
    commander_name: str
    journal_fid: str
    verified_at: datetime


class OwnerClaimRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')

    admin_token: str = Field(min_length=1, max_length=512)


class FrontierIdentity(BaseModel):
    model_config = ConfigDict(extra='forbid')

    issuer: str
    subject: str
    commander_name: Optional[str] = None
    journal_fid: Optional[str] = Field(default=None, pattern=r'^F[1-9][0-9]{0,19}$')


class FrontierLinkResponse(BaseModel):
    model_config = ConfigDict(extra='forbid')

    authorization_url: str


class InvitedSignInRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')

    # What stands after the # of the owner's link. In the body, because an
    # address is written to logs and a body is not.
    secret: str = Field(min_length=1, max_length=200)


def _frontier_ready() -> bool:
    return bool(settings.frontier_client_id and settings.frontier_client_secret)


def _require_frontier_ready() -> None:
    if not _frontier_ready():
        raise HTTPException(503, 'Frontier sign-in is not configured')


def _base64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode('ascii').rstrip('=')


def _safe_return_to(value: Optional[str]) -> str:
    candidate = (value or '/').strip()
    parsed = urlsplit(candidate)
    if (
        not candidate.startswith('/')
        or candidate.startswith('//')
        # A browser tidies "/.//other.site" to "//other.site", another site.
        or '//' in parsed.path
        or parsed.scheme
        or parsed.netloc
        or '\r' in candidate
        or '\n' in candidate
        or '\\' in candidate
    ):
        return '/'
    return candidate


def _with_query(url: str, name: str, value: str) -> str:
    """``url`` with one query word set, replacing any of that name."""
    destination = urlsplit(url)
    query = [(key, val) for key, val in parse_qsl(destination.query, keep_blank_values=True)
             if key != name]
    query.append((name, value))
    return urlunsplit(destination._replace(query=urlencode(query)))


# Kept as a name for the OAuth limits and their tests; it is now the same
# trusted key every rate limit uses.
_oauth_client_address = trusted_client_address


def build_frontier_authorize_url(*, state: str, code_challenge: str) -> str:
    query = urlencode({
        'response_type': 'code',
        'client_id': settings.frontier_client_id or '',
        'redirect_uri': settings.frontier_redirect_uri,
        # Identity login requests CAPI so the callback can read the real
        # in-game commander name from companion /profile. The companion token
        # is used once for the name and never persisted.
        'scope': 'auth capi',
        'audience': 'all',
        'state': state,
        'code_challenge': code_challenge,
        'code_challenge_method': 'S256',
    })
    return f"{settings.frontier_auth_base_url.rstrip('/')}/auth?{query}"


def identity_from_frontier_payloads(
    decoded: dict[str, Any],
    account: dict[str, Any],
    profile: Optional[dict[str, Any]] = None,
) -> FrontierIdentity:
    """Adapt the PR #490 issuer and stable parent-customer identity logic."""
    issuer = str(decoded.get('iss') or '').rstrip('/')
    expected_issuer = settings.frontier_auth_base_url.rstrip('/')
    if issuer != expected_issuer or issuer != FRONTIER_ISSUER:
        raise HTTPException(502, 'Frontier returned an unexpected token issuer')

    decoded_user = decoded.get('usr')
    if not isinstance(decoded_user, dict):
        raise HTTPException(502, 'Frontier token did not contain an account identity')

    decoded_id = str(decoded_user.get('customer_id') or '').strip()
    account_id = str(account.get('customer_id') or '').strip()
    parent_id = str(account.get('parent_id') or '').strip()
    if decoded_id and account_id and decoded_id != account_id:
        raise HTTPException(502, 'Frontier returned conflicting account identities')
    subject = parent_id or account_id or decoded_id
    if not subject:
        raise HTTPException(502, 'Frontier account identity was empty')

    # Identity login now requests scope 'auth capi' and calls
    # companion.orerve.net/profile fail-open (see _exchange_frontier_code).
    # The CAPI access token is used only for that one request and is then
    # discarded: it is never persisted, returned to callers, or logged.
    commander_name: Optional[str] = None
    if isinstance(profile, dict):
        commander = profile.get('commander')
        if isinstance(commander, dict):
            raw_name = commander.get('name')
            if isinstance(raw_name, str) and raw_name.strip():
                commander_name = raw_name.strip()[:128]

    return FrontierIdentity(
        issuer=issuer,
        subject=subject,
        commander_name=commander_name,
        # Preserve the token's actual customer identity before parent-account
        # grouping. A parent_id or display name cannot prove journal ownership.
        journal_fid=fid_from_customer_id(decoded_user.get('customer_id')),
    )


@dataclass(frozen=True)
class FrontierExchange:
    """What a Frontier sign-in gave: who signed in, and the refresh key Frontier
    returned (None if it returned none). The key is left out of ``repr``, so a
    traceback or a log line that prints this object does not carry it. It is
    used only by ``carrier_keys.after_sign_in``, for a member who agreed."""

    identity: dict[str, Any]
    refresh_key: Optional[str] = field(default=None, repr=False)


async def _exchange_frontier_code(code: str, verifier: str) -> dict[str, Any]:
    return (await _exchange_frontier_tokens(code, verifier)).identity


async def _exchange_frontier_tokens(code: str, verifier: str) -> FrontierExchange:
    headers = {
        'Accept': 'application/json',
        'User-Agent': settings.frontier_user_agent,
    }
    async with httpx.AsyncClient(headers=headers, timeout=12.0) as client:
        try:
            token_response = await client.post(
                f"{settings.frontier_auth_base_url.rstrip('/')}/token",
                data={
                    'grant_type': 'authorization_code',
                    'client_id': settings.frontier_client_id,
                    'client_secret': settings.frontier_client_secret,
                    'code': code,
                    'code_verifier': verifier,
                    'redirect_uri': settings.frontier_redirect_uri,
                },
            )
            token_response.raise_for_status()
            token_payload = token_response.json()
        except (httpx.HTTPError, ValueError) as exc:
            raise HTTPException(502, 'Frontier token exchange failed') from exc

        if not isinstance(token_payload, dict):
            raise HTTPException(
                502,
                'Frontier token exchange returned an invalid response',
            )
        access_token = token_payload.get('access_token')
        token_type = token_payload.get('token_type', 'Bearer')
        if not isinstance(access_token, str) or not access_token:
            raise HTTPException(502, 'Frontier token exchange returned no access token')
        if not isinstance(token_type, str) or token_type.casefold() != 'bearer':
            raise HTTPException(502, 'Frontier returned an invalid token type')

        auth_headers = {'Authorization': f'{token_type} {access_token}'}
        try:
            decode_response = await client.get(
                f"{settings.frontier_auth_base_url.rstrip('/')}/decode",
                headers=auth_headers,
            )
            decode_response.raise_for_status()
            decoded = decode_response.json()

            account_response = await client.get(
                f"{settings.frontier_auth_base_url.rstrip('/')}/me",
                headers=auth_headers,
            )
            account_response.raise_for_status()
            account = account_response.json()
        except (httpx.HTTPError, ValueError) as exc:
            raise HTTPException(502, 'Frontier account lookup failed') from exc

    if not isinstance(decoded, dict) or not isinstance(account, dict):
        raise HTTPException(502, 'Frontier returned an invalid account response')
    # The access token leaves scope here and is never returned or written. The
    # refresh key goes back only inside FrontierExchange, for a member who agreed
    # to the carrier link; it is never logged, and is written only locked.
    refresh_key = token_payload.get('refresh_token')
    if not isinstance(refresh_key, str) or not refresh_key.strip():
        refresh_key = None

    profile: Optional[dict[str, Any]] = None
    try:
        # Short timeout: the commander name is best-effort and login is
        # load-bearing, so a slow/hung CAPI must not stall sign-in. On timeout
        # the except below fails open with no name.
        async with httpx.AsyncClient(headers=headers, timeout=5.0) as capi:
            profile_response = await capi.get(
                f"{settings.frontier_capi_base_url.rstrip('/')}/profile",
                headers=auth_headers,
            )
            if profile_response.status_code == 200:
                parsed = profile_response.json()
                if isinstance(parsed, dict):
                    profile = parsed
            else:
                # 204/4xx/5xx: fail open — login proceeds with no CAPI name.
                # Said in the log, with nothing about the person, so a run of
                # sign-ins without names can be traced to Frontier's side.
                log.warning('Frontier profile lookup answered %d; signing in with no commander name',
                            profile_response.status_code)
    except (httpx.HTTPError, ValueError) as error:
        log.warning('Frontier profile lookup failed (%s); signing in with no commander name',
                    type(error).__name__)
        profile = None

    return FrontierExchange(
        identity=identity_from_frontier_payloads(decoded, account, profile).model_dump(),
        refresh_key=refresh_key,
    )


async def _consume_login_state(
    pool: asyncpg.Pool,
    state: str,
) -> Optional[asyncpg.Record]:
    async with pool.acquire() as conn:
        # The two columns of migration 049, or what they say before it.
        from_049 = (
            'invite_id, bring_account' if await invites.ready(conn)
            else 'NULL::uuid AS invite_id, false AS bring_account'
        )
        async with conn.transaction():
            await conn.execute(
                'DELETE FROM v3_identity.oauth_login_state WHERE expires_at <= NOW()'
            )
            return await conn.fetchrow(
                f"""
                DELETE FROM v3_identity.oauth_login_state
                WHERE state_sha256 = $1
                  AND expires_at > NOW()
                RETURNING code_verifier, return_to, intent, account_id, {from_049}
                """,
                token_digest(state),
            )


async def _create_login_state(
    pool: asyncpg.Pool,
    *,
    return_to: str,
    intent: str,
    account_id: Optional[uuid.UUID] = None,
    invite_id: Optional[uuid.UUID] = None,
    bring_account: bool = False,
) -> tuple[str, str]:
    """``invite_id`` and ``bring_account`` need migration 049: the caller has
    checked that it is applied."""
    state = secrets.token_urlsafe(32)
    verifier = secrets.token_urlsafe(64)
    challenge = _base64url(hashlib.sha256(verifier.encode('ascii')).digest())
    expires_at = datetime.now(timezone.utc) + timedelta(
        seconds=settings.auth_state_ttl_seconds,
    )
    async with pool.acquire() as conn:
        async with conn.transaction():
            await conn.execute(
                'DELETE FROM v3_identity.oauth_login_state WHERE expires_at <= NOW()'
            )
            await conn.execute(
                """
                INSERT INTO v3_identity.oauth_login_state (
                    state_sha256,
                    code_verifier,
                    return_to,
                    intent,
                    account_id,
                    expires_at
                )
                VALUES ($1, $2, $3, $4, $5, $6)
                """,
                token_digest(state),
                verifier,
                _safe_return_to(return_to),
                intent.upper(),
                account_id,
                expires_at,
            )
            if invite_id is not None or bring_account:
                await conn.execute(
                    """
                    UPDATE v3_identity.oauth_login_state
                    SET invite_id = $2, bring_account = $3
                    WHERE state_sha256 = $1
                    """,
                    token_digest(state),
                    invite_id,
                    bring_account,
                )
    return state, challenge


async def _account_is_active(conn: asyncpg.Connection, account_id: uuid.UUID) -> bool:
    """Whether the account may be signed in to. Its row is held until the
    sign-in is done, so that access stopped at the same moment stays stopped."""
    return await conn.fetchval(
        'SELECT account_state FROM v3_identity.account WHERE account_id = $1 FOR SHARE',
        account_id,
    ) == 'ACTIVE'


async def _new_account(
    conn: asyncpg.Connection,
    identity: FrontierIdentity,
    invite_id: Optional[uuid.UUID],
) -> uuid.UUID:
    """An account for a Frontier sign-in that belongs to none: for the owner,
    always; for anybody else, only with an invite, which is spent here."""
    account_id = uuid.uuid4()
    is_the_owner = identity.subject in settings.frontier_owner_ids
    if not is_the_owner:
        # A member can come in a way the site has not seen, such as after
        # Frontier has joined two of their logins. The commander is theirs, so
        # they are no stranger, and are told so. Nothing is given to them.
        if identity.journal_fid and await conn.fetchval(
            """
            SELECT EXISTS(
                SELECT 1
                FROM v3_identity.commander_external_identity AS theirs
                JOIN v3_identity.account_commander_access AS access
                  ON access.commander_id = theirs.commander_id
                 AND access.access_role = 'OWNER'
                 AND access.revoked_at IS NULL
                WHERE theirs.provider = $1 AND theirs.issuer = $2 AND theirs.subject = $3
            )
            """,
            FRONTIER_PROVIDER,
            identity.issuer,
            identity.journal_fid,
        ):
            raise SignInProblem(COMMANDER_ELSEWHERE, 409)
        if invite_id is None:
            raise SignInProblem(NO_INVITE)
    await conn.execute('INSERT INTO v3_identity.account (account_id) VALUES ($1)', account_id)
    if not is_the_owner:
        assert invite_id is not None  # refused above otherwise
        if not await invites.spend(conn, invite_id, account_id):
            raise SignInProblem(INVITE_GONE)
        await write_security_audit_event(
            conn, event_type='invite.used', succeeded=True, account_id=account_id,
            metadata={'invite_id': str(invite_id)},
        )
    return account_id


async def _upsert_account_and_session(
    pool: asyncpg.Pool,
    identity: FrontierIdentity,
    *,
    link_to_account_id: Optional[uuid.UUID] = None,
    invite_id: Optional[uuid.UUID] = None,
    bring_account: bool = False,
) -> tuple[AuthenticatedUser, str, datetime]:
    raw_session = new_session_token()
    now = datetime.now(timezone.utc)
    absolute_expires_at = now + timedelta(
        seconds=settings.auth_session_absolute_ttl_seconds,
    )
    idle_expires_at = min(
        absolute_expires_at,
        now + timedelta(seconds=settings.auth_session_idle_ttl_seconds),
    )
    recent_auth_expires_at = min(
        absolute_expires_at,
        now + timedelta(seconds=settings.auth_recent_auth_ttl_seconds),
    )
    session_id = uuid.uuid4()
    identity_lock = token_digest(
        f'{FRONTIER_PROVIDER}\0{identity.issuer}\0{identity.subject}'
    ).hex()

    async with pool.acquire() as conn:
        async with conn.transaction():
            await conn.execute(
                "SELECT pg_advisory_xact_lock(hashtext($1))",
                identity_lock,
            )
            existing_identity = await conn.fetchrow(
                """
                SELECT account_id, disabled_at
                FROM v3_identity.external_identity
                WHERE provider = $1 AND issuer = $2 AND subject = $3
                FOR UPDATE
                """,
                FRONTIER_PROVIDER,
                identity.issuer,
                identity.subject,
            )
            existing_account_id = (
                existing_identity['account_id']
                if existing_identity is not None
                else None
            )

            if link_to_account_id is not None:
                own_account = (
                    uuid.UUID(str(existing_account_id))
                    if existing_account_id is not None
                    and uuid.UUID(str(existing_account_id)) != link_to_account_id
                    else None
                )
                # Two accounts are never put together. One that has nothing on
                # it can be closed and its commander brought here, when the
                # member has been told so and has asked for it.
                if own_account is not None:
                    if bring_account:
                        if not await members.bring_over(conn, own_account, link_to_account_id, now):
                            raise SignInProblem(OWN_ACCOUNT, 409)
                    else:
                        raise SignInProblem(
                            OWN_ACCOUNT_EMPTY
                            if await invites.ready(conn) and await members.nothing_kept(conn, own_account)
                            else OWN_ACCOUNT,
                            409,
                        )
                if not await _account_is_active(conn, link_to_account_id):
                    raise SignInProblem(STOPPED)
                account_id = link_to_account_id
            elif existing_account_id is not None:
                account_id = uuid.UUID(str(existing_account_id))
                if not await _account_is_active(conn, account_id):
                    raise SignInProblem(STOPPED)
                if existing_identity['disabled_at'] is not None:
                    raise SignInProblem(UNLINKED)
            else:
                account_id = await _new_account(conn, identity, invite_id)

            if existing_account_id is None:
                await conn.execute(
                    """
                    INSERT INTO v3_identity.external_identity (
                        external_identity_id,
                        account_id,
                        provider,
                        issuer,
                        subject,
                        verified_at
                    )
                    VALUES ($1, $2, $3, $4, $5, $6)
                    """,
                    uuid.uuid4(),
                    account_id,
                    FRONTIER_PROVIDER,
                    identity.issuer,
                    identity.subject,
                    now,
                )
            else:
                await conn.execute(
                    """
                    UPDATE v3_identity.external_identity
                    SET
                        verified_at = $4,
                        disabled_at = CASE WHEN $5 THEN NULL ELSE disabled_at END
                    WHERE provider = $1 AND issuer = $2 AND subject = $3
                    """,
                    FRONTIER_PROVIDER,
                    identity.issuer,
                    identity.subject,
                    now,
                    link_to_account_id is not None,
                )

            if identity.journal_fid:
                try:
                    await associate_verified_commander(
                        conn, account_id=account_id, issuer=identity.issuer,
                        fid=identity.journal_fid, verified_at=now,
                        commander_name=identity.commander_name,
                    )
                except HTTPException as refused:
                    raise SignInProblem(COMMANDER_ELSEWHERE, refused.status_code) from refused
            elif identity.commander_name:
                commander_id = await conn.fetchval(
                    """
                    SELECT commander.commander_id
                    FROM v3_identity.account_commander_access AS access
                    JOIN v3_identity.commander AS commander
                      ON commander.commander_id = access.commander_id
                    WHERE access.account_id = $1
                      AND access.revoked_at IS NULL
                      AND commander.commander_state = 'ACTIVE'
                    ORDER BY
                        CASE access.access_role WHEN 'OWNER' THEN 0 ELSE 1 END,
                        access.granted_at,
                        commander.commander_id
                    LIMIT 1
                    FOR UPDATE OF commander
                    """,
                    account_id,
                )
                if commander_id is None:
                    commander_id = uuid.uuid4()
                    await conn.execute(
                        """
                        INSERT INTO v3_identity.commander (
                            commander_id,
                            commander_name
                        )
                        VALUES ($1, $2)
                        """,
                        commander_id,
                        identity.commander_name,
                    )
                    await conn.execute(
                        """
                        INSERT INTO v3_identity.account_commander_access (
                            account_id,
                            commander_id,
                            access_role
                        )
                        VALUES ($1, $2, 'OWNER')
                        """,
                        account_id,
                        commander_id,
                    )
                else:
                    await conn.execute(
                        """
                        UPDATE v3_identity.commander
                        SET commander_name = $2, updated_at = $3
                        WHERE commander_id = $1
                        """,
                        commander_id,
                        identity.commander_name,
                        now,
                    )

            if identity.subject in settings.frontier_owner_ids:
                await conn.execute(
                    "SELECT pg_advisory_xact_lock(hashtext('ed-finder-owner-claim'))"
                )
                owner_account_id = await conn.fetchval(
                    """
                    SELECT account_role.account_id
                    FROM v3_identity.account_role AS account_role
                    JOIN v3_identity.role AS role
                      ON role.role_id = account_role.role_id
                    WHERE role.public_code = 'OWNER'
                      AND account_role.revoked_at IS NULL
                    """,
                )
                if owner_account_id is None or uuid.UUID(str(owner_account_id)) == account_id:
                    await conn.execute(
                        """
                        INSERT INTO v3_identity.account_role (
                            account_id,
                            role_id,
                            grant_source
                        )
                        SELECT $1, role_id, 'frontier_owner_allowlist'
                        FROM v3_identity.role
                        WHERE public_code = 'OWNER'
                        ON CONFLICT (account_id, role_id) DO NOTHING
                        """,
                        account_id,
                    )

            await conn.execute(
                """
                INSERT INTO v3_identity.session (
                    session_id,
                    account_id,
                    session_token_sha256,
                    session_state,
                    created_at,
                    last_seen_at,
                    idle_expires_at,
                    absolute_expires_at,
                    last_authenticated_at,
                    recent_auth_expires_at,
                    rotation_counter
                )
                VALUES ($1, $2, $3, 'ACTIVE', $4, $4, $5, $6, $4, $7, 0)
                """,
                session_id,
                account_id,
                token_digest(raw_session),
                now,
                idle_expires_at,
                absolute_expires_at,
                recent_auth_expires_at,
            )
            await write_security_audit_event(
                conn,
                event_type=(
                    'external_identity.linked'
                    if link_to_account_id is not None
                    else 'frontier.login'
                ),
                succeeded=True,
                account_id=account_id,
                metadata={'provider': FRONTIER_PROVIDER, 'issuer': identity.issuer},
            )
            record = await conn.fetchrow(
                """
                SELECT
                    $2::uuid AS session_id,
                    account.account_id,
                    $3::timestamptz AS recent_auth_at,
                    commander.commander_name,
                    EXISTS (
                        SELECT 1
                        FROM v3_identity.account_role AS account_role
                        JOIN v3_identity.role AS role
                          ON role.role_id = account_role.role_id
                        WHERE account_role.account_id = account.account_id
                          AND account_role.revoked_at IS NULL
                          AND role.public_code = 'OWNER'
                    ) AS is_owner
                FROM v3_identity.account AS account
                LEFT JOIN LATERAL (
                    SELECT commander.commander_name
                    FROM v3_identity.account_commander_access AS access
                    JOIN v3_identity.commander AS commander
                      ON commander.commander_id = access.commander_id
                    WHERE access.account_id = account.account_id
                      AND access.revoked_at IS NULL
                      AND commander.commander_state = 'ACTIVE'
                    ORDER BY
                        CASE access.access_role WHEN 'OWNER' THEN 0 ELSE 1 END,
                        access.granted_at DESC,
                        commander.commander_id
                    LIMIT 1
                ) AS commander ON TRUE
                WHERE account.account_id = $1
                """,
                account_id,
                session_id,
                now,
            )

    user = AuthenticatedUser(
        account_id=uuid.UUID(str(record['account_id'])),
        commander_name=(
            str(record['commander_name'])
            if record['commander_name'] is not None
            else None
        ),
        is_owner=bool(record['is_owner']),
        recent_auth_at=record['recent_auth_at'],
        session_id=uuid.UUID(str(record['session_id'])),
    )
    return user, raw_session, absolute_expires_at


async def _owner_claim_available(
    pool: asyncpg.Pool,
    user: AuthenticatedUser,
) -> bool:
    if user.is_owner or not settings.admin_token or settings.frontier_owner_ids:
        return False
    async with pool.acquire() as conn:
        owner_exists = await conn.fetchval(
            """
            SELECT EXISTS(
                SELECT 1
                FROM v3_identity.account_role AS account_role
                JOIN v3_identity.role AS role
                  ON role.role_id = account_role.role_id
                WHERE role.public_code = 'OWNER'
                  AND account_role.revoked_at IS NULL
            )
            """,
        )
    return not bool(owner_exists)


def _session_response(
    user: Optional[AuthenticatedUser],
    *,
    owner_claim_available: bool = False,
) -> AuthSessionResponse:
    if user is None:
        return AuthSessionResponse(authenticated=False)
    return AuthSessionResponse(
        authenticated=True,
        user=AuthUserResponse(
            account_id=user.account_id,
            commander_name=user.commander_name,
            commander_names=list(user.commander_names),
            is_owner=user.is_owner,
        ),
        owner_claim_available=owner_claim_available,
        changes=changes.of(user.account_id),
    )


def _canonical_frontier_login_url(request: Request) -> Optional[str]:
    """Keep the OAuth state cookie on the registered callback host."""
    callback = urlsplit(settings.frontier_redirect_uri)
    if callback.scheme not in {'http', 'https'} or not callback.netloc:
        return None
    if request.url.netloc.casefold() == callback.netloc.casefold():
        return None
    query = f'?{request.url.query}' if request.url.query else ''
    return f'{callback.scheme}://{callback.netloc}{request.url.path}{query}'


def _set_state_cookie(response: Response, state: str) -> None:
    response.set_cookie(
        settings.auth_state_cookie_name,
        state,
        max_age=settings.auth_state_ttl_seconds,
        httponly=True,
        secure=settings.auth_cookie_secure,
        samesite='lax',
        path='/api',
    )


@router.get('/frontier/login')
@limiter.limit('20/minute', key_func=_oauth_client_address)
async def frontier_login(
    request: Request,
    return_to: Optional[str] = None,
    pool: asyncpg.Pool = Depends(get_pool),
):
    remember_where_from(request, _safe_return_to(return_to))
    _require_frontier_ready()
    canonical_url = _canonical_frontier_login_url(request)
    if canonical_url is not None:
        return RedirectResponse(canonical_url, status_code=307)

    state, challenge = await _create_login_state(
        pool,
        return_to=_safe_return_to(return_to),
        intent='login',
    )
    response = RedirectResponse(
        build_frontier_authorize_url(state=state, code_challenge=challenge),
        status_code=302,
    )
    _set_state_cookie(response, state)
    return response


@router.post('/frontier/invite', response_model=FrontierLinkResponse, operation_id='startInvitedSignIn')
@limiter.limit('10/minute', key_func=_oauth_client_address)
async def frontier_invite(
    request: Request,
    body: InvitedSignInRequest,
    pool: asyncpg.Pool = Depends(get_pool),
):
    """An invited player pressed "Sign in with Frontier" on the invite page. The
    sign-in carries the invite's number from here on, not the secret, and the
    invite is spent only when an account is made: signing in to an account that
    is there already, or saying no at Frontier, leaves it good."""
    _require_frontier_ready()
    require_same_origin(request)
    async with pool.acquire() as conn:
        if not await invites.ready(conn):
            raise HTTPException(503, 'ED-Finder cannot take new members just yet. Try this link again later.')
        invite_id = await invites.find_open(conn, body.secret)
    if invite_id is None:
        raise HTTPException(410, 'This invite has been used, has run out or was taken back. Ask for a new one.')

    state, challenge = await _create_login_state(
        pool,
        return_to=WHERE_A_NEW_MEMBER_STARTS,
        intent='login',
        invite_id=invite_id,
    )
    response = JSONResponse({
        'authorization_url': build_frontier_authorize_url(
            state=state,
            code_challenge=challenge,
        ),
    })
    _set_state_cookie(response, state)
    return response


@router.post('/frontier/link', response_model=FrontierLinkResponse)
@limiter.limit('5/minute')
async def frontier_link(
    request: Request,
    return_to: Optional[str] = None,
    bring_account: bool = False,
    pool: asyncpg.Pool = Depends(get_pool),
):
    """Link another Frontier account. ``bring_account``: the member was told
    that it has an empty ED-Finder account of its own, and asked to close that
    one and bring the commander here."""
    _require_frontier_ready()
    require_same_origin(request)
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, 'Sign in before linking another identity')
    if not user.recently_authenticated:
        raise HTTPException(403, 'Recent authentication required')
    if bring_account:
        async with pool.acquire() as conn:
            if not await invites.ready(conn):
                raise HTTPException(503, 'A commander cannot be brought over just yet.')

    state, challenge = await _create_login_state(
        pool,
        return_to=_safe_return_to(return_to),
        intent='link',
        account_id=user.account_id,
        bring_account=bring_account,
    )
    response = JSONResponse({
        'authorization_url': build_frontier_authorize_url(
            state=state,
            code_challenge=challenge,
        ),
    })
    _set_state_cookie(response, state)
    return response


# Which wording the member agreed to goes with them to Frontier and back, at the
# end of the address the site keeps for their return. A sign-in begun before
# this was kept says nothing, and was the first wording.
WORDING_MARK = '#wording='


class CarrierLinkRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')

    # The number of the wording the member read, from the page that showed it;
    # refused if the wording has changed since, so what is agreed is what was shown.
    wording: Optional[int] = None
    # What a page from before 23 December 2026 sends: the number the site gave
    # it, whatever wording it showed. It is told to load itself again.
    consent_version: Optional[int] = None


@router.post('/frontier/carrier', response_model=FrontierLinkResponse, operation_id='startCarrierLink')
@limiter.limit('5/minute')
async def frontier_carrier(
    request: Request,
    body: CarrierLinkRequest,
    return_to: Optional[str] = None,
    pool: asyncpg.Pool = Depends(get_pool),
):
    """The member pressed "Let ED-Finder read my carrier's goods and fuel": a Frontier
    sign-in whose key is kept, locked (edfinder_api/haul/frontier_link.py).
    Needs the site's own origin and a recent sign-in, as linking does."""
    _require_frontier_ready()
    require_same_origin(request)
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, 'Sign in before letting ED-Finder read your carrier')
    if not user.recently_authenticated:
        raise HTTPException(403, 'Recent authentication required')
    if body.wording != carrier_keys.CONSENT_VERSION:
        raise HTTPException(409, 'The wording has changed. Reload the page and read it again.')
    if not carrier_keys.lock_works():
        raise HTTPException(503, carrier_keys.NOT_SWITCHED_ON_TEXT)
    async with pool.acquire() as conn:
        if not await carrier_keys.ready(conn):
            raise HTTPException(503, carrier_keys.NOT_SWITCHED_ON_TEXT)

    state, challenge = await _create_login_state(
        pool,
        return_to=f"{_safe_return_to(return_to).partition('#')[0]}{WORDING_MARK}{body.wording}",
        intent='carrier',
        account_id=user.account_id,
    )
    response = JSONResponse({
        'authorization_url': build_frontier_authorize_url(
            state=state,
            code_challenge=challenge,
        ),
    })
    _set_state_cookie(response, state)
    return response


@frontier_callback_compat_router.get('/frontier/callback', include_in_schema=False)
@router.get('/frontier/callback')
@limiter.limit('20/minute', key_func=_oauth_client_address)
async def frontier_callback(
    request: Request,
    code: Optional[str] = None,
    state: Optional[str] = None,
    error: Optional[str] = None,
    pool: asyncpg.Pool = Depends(get_pool),
):
    _require_frontier_ready()
    cookie_state = request.cookies.get(settings.auth_state_cookie_name, '')
    if not state or not cookie_state or not secrets_equal(state, cookie_state):
        raise SignInProblem(TOOK_TOO_LONG, 400)

    stored = await _consume_login_state(pool, state)
    if stored is None:
        raise SignInProblem(TOOK_TOO_LONG, 400)
    return_to, _, wording = _safe_return_to(str(stored['return_to'])).partition(WORDING_MARK)
    remember_where_from(request, return_to, state_spent=True)

    if error or not code:
        # OAuth's two words for a server that cannot answer now; any other is
        # the player's own no.
        away = error in ('server_error', 'temporarily_unavailable')
        raise SignInProblem(FRONTIER_AWAY if away else SAID_NO)

    exchange = await _exchange_frontier_tokens(code, str(stored['code_verifier']))
    identity = FrontierIdentity.model_validate(exchange.identity)
    # The carrier link signs the member in to Frontier as a link does, to the
    # account that pressed the button.
    link_to_account_id = (
        uuid.UUID(str(stored['account_id']))
        if stored['intent'] in ('LINK', 'CARRIER') and stored['account_id'] is not None
        else None
    )
    user, raw_session, absolute_expires_at = await _upsert_account_and_session(
        pool,
        identity,
        link_to_account_id=link_to_account_id,
        invite_id=stored['invite_id'] if stored['intent'] == 'LOGIN' else None,
        bring_account=stored['intent'] == 'LINK' and stored['bring_account'],
    )
    # Keep the refresh key, locked, if the member agreed; or swap in the newest
    # one for a commander they agreed before. Never holds the sign-in up.
    outcome = await carrier_keys.after_sign_in(
        pool,
        agreeing=stored['intent'] == 'CARRIER',
        account_id=user.account_id,
        issuer=identity.issuer,
        subject=identity.subject,
        journal_fid=identity.journal_fid,
        refresh_key=exchange.refresh_key,
        consent_version=int(wording) if wording.isdecimal() else 1,
    )
    if outcome is not None:
        return_to = _with_query(return_to, 'carrier', outcome)
    # Another commander may be on the account now, or a carrier's link.
    changes.tell(user.account_id, *changes.EVERY_KIND)

    response = RedirectResponse(return_to, status_code=302)
    set_session_cookie(
        response,
        raw_session,
        absolute_expires_at=absolute_expires_at,
    )
    delete_state_cookie(response)
    return response


@router.get('/session', response_model=AuthSessionResponse)
async def auth_session(
    request: Request,
    response: Response,
    pool: asyncpg.Pool = Depends(get_pool),
):
    authentication = await get_request_authentication(
        request,
        rotate=True,
        pool=pool,
    )
    if authentication is None:
        if request.cookies.get(settings.auth_session_cookie_name):
            delete_session_cookie(response)
        return _session_response(None)

    if authentication.rotated_token:
        set_session_cookie(
            response,
            authentication.rotated_token,
            absolute_expires_at=authentication.absolute_expires_at,
        )
    claim_available = await _owner_claim_available(pool, authentication.user)
    return _session_response(
        authentication.user,
        owner_claim_available=claim_available,
    )


@router.post('/logout', response_model=AuthSessionResponse)
async def auth_logout(
    request: Request,
    response: Response,
    pool: asyncpg.Pool = Depends(get_pool),
):
    require_same_origin(request)
    raw_session = request.cookies.get(settings.auth_session_cookie_name, '')
    if raw_session:
        digest = token_digest(raw_session)
        # The key that has just taken its place, where the browser never got it.
        follower = just_replaced.follower(digest)
        async with pool.acquire() as conn:
            async with conn.transaction():
                account_id = await conn.fetchval(
                    """
                    UPDATE v3_identity.session
                    SET
                        session_state = 'REVOKED',
                        revoked_at = NOW(),
                        revocation_reason = 'logout'
                    WHERE session_token_sha256 = ANY($1::bytea[])
                      AND session_state = 'ACTIVE'
                    RETURNING account_id
                    """,
                    [digest] if follower is None else [digest, follower],
                )
                if account_id is not None:
                    await write_security_audit_event(
                        conn,
                        event_type='session.logout',
                        succeeded=True,
                        account_id=uuid.UUID(str(account_id)),
                    )
    delete_session_cookie(response)
    return _session_response(None)


@router.post('/logout/everywhere', response_model=AuthSessionResponse, operation_id='signOutEverywhere')
@limiter.limit('10/minute')
async def sign_out_everywhere(
    request: Request,
    response: Response,
    pool: asyncpg.Pool = Depends(get_pool),
):
    """End every session of the member's account, this one too: for a laptop
    that was lost or a browser left open somewhere. The plugin's keys stay."""
    require_same_origin(request)
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, 'Sign-in required')
    async with pool.acquire() as conn, conn.transaction():
        await members.end_sessions(conn, user.account_id, 'signed_out_everywhere')
        await write_security_audit_event(
            conn, event_type='session.signed_out_everywhere', succeeded=True, account_id=user.account_id,
        )
    delete_session_cookie(response)
    return _session_response(None)


@router.get('/commanders', response_model=list[VerifiedCommanderResponse],
            operation_id='listVerifiedCommanders')
async def list_verified_commanders(
    request: Request, pool: asyncpg.Pool = Depends(get_pool),
):
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, 'Sign in before viewing your commanders')
    async with pool.acquire() as conn:
        return await verified_commanders(conn, user.account_id)


@router.get('/identities', response_model=list[ExternalIdentityResponse])
async def list_identities(
    request: Request,
    pool: asyncpg.Pool = Depends(get_pool),
):
    """List the active login identities owned by the current account.

    Provider subjects and other Frontier identifiers stay server-side. The
    browser gets an opaque row id to unlink one by, and the names of the
    commander it signed in as last and of its first one, so that a member with
    two knows which is which. A sign-in writes the same moment on the account
    and on the commander it proved, which is how one is found by the other; the
    first commander of an account has the account's own number.
    """
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, 'Sign in before viewing linked identities')

    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT login.external_identity_id, login.provider, login.verified_at AS linked_at,
                   ARRAY(
                       SELECT commander.commander_name
                       FROM v3_identity.account_commander_access AS access
                       JOIN v3_identity.commander AS commander USING (commander_id)
                       JOIN v3_identity.commander_external_identity AS proof USING (commander_id)
                       WHERE access.account_id = login.account_id AND access.revoked_at IS NULL
                         AND proof.provider = login.provider AND proof.issuer = login.issuer
                         AND (proof.verified_at = login.verified_at OR proof.subject = 'F' || login.subject)
                         AND NOT starts_with(commander.commander_name, $2)
                       ORDER BY proof.verified_at DESC, commander.commander_name
                   ) AS commander_names
            FROM v3_identity.external_identity AS login
            WHERE login.account_id = $1 AND login.disabled_at IS NULL
            ORDER BY login.verified_at, login.external_identity_id
            """,
            user.account_id,
            NO_NAME_YET,
        )
    return [ExternalIdentityResponse.model_validate(dict(row)) for row in rows]


@router.post('/owner/claim', response_model=AuthSessionResponse)
@limiter.limit('5/minute')
async def claim_owner(
    request: Request,
    payload: OwnerClaimRequest,
    pool: asyncpg.Pool = Depends(get_pool),
):
    require_same_origin(request)
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, 'Sign in with Frontier before linking the owner account')
    if user.is_owner:
        return _session_response(user)
    if not user.recently_authenticated:
        raise HTTPException(403, 'Recent authentication required')
    if not settings.admin_token or not secrets_equal(
        payload.admin_token,
        settings.admin_token,
    ):
        raise HTTPException(401, 'Invalid admin token')

    async with pool.acquire() as conn:
        async with conn.transaction():
            await conn.execute(
                "SELECT pg_advisory_xact_lock(hashtext('ed-finder-owner-claim'))"
            )
            owner_exists = await conn.fetchval(
                """
                SELECT EXISTS(
                    SELECT 1
                    FROM v3_identity.account_role AS account_role
                    JOIN v3_identity.role AS role
                      ON role.role_id = account_role.role_id
                    WHERE role.public_code = 'OWNER'
                      AND account_role.revoked_at IS NULL
                )
                """,
            )
            if owner_exists:
                raise HTTPException(409, 'An owner account is already linked')
            await conn.execute(
                """
                INSERT INTO v3_identity.account_role (
                    account_id,
                    role_id,
                    granted_by_account_id,
                    grant_source
                )
                SELECT
                    $1,
                    role_id,
                    $1,
                    'one_time_admin_token_bootstrap'
                FROM v3_identity.role
                WHERE public_code = 'OWNER'
                """,
                user.account_id,
            )
            await write_security_audit_event(
                conn,
                event_type='owner.bootstrap_claimed',
                succeeded=True,
                account_id=user.account_id,
            )
    return _session_response(replace(user, is_owner=True))


@router.delete('/identities/{external_identity_id}', response_model=AuthSessionResponse)
@limiter.limit('5/minute')
@changes.says(*changes.EVERY_KIND)
async def unlink_identity(
    external_identity_id: uuid.UUID,
    request: Request,
    pool: asyncpg.Pool = Depends(get_pool),
):
    require_same_origin(request)
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, 'Sign in before unlinking an identity')
    if not user.recently_authenticated:
        raise HTTPException(403, 'Recent authentication required')

    async with pool.acquire() as conn:
        async with conn.transaction():
            identity = await conn.fetchrow(
                """
                SELECT external_identity_id, provider
                FROM v3_identity.external_identity
                WHERE external_identity_id = $1
                  AND account_id = $2
                  AND disabled_at IS NULL
                FOR UPDATE
                """,
                external_identity_id,
                user.account_id,
            )
            if identity is None:
                raise HTTPException(404, 'Linked identity not found')
            identity_count = await conn.fetchval(
                """
                SELECT COUNT(*)
                FROM v3_identity.external_identity
                WHERE account_id = $1 AND disabled_at IS NULL
                """,
                user.account_id,
            )
            if int(identity_count) <= 1:
                raise HTTPException(409, 'Cannot unlink the last login identity')
            # A key kept through this sign-in goes with it.
            if await carrier_keys.ready(conn):
                removed = await carrier_keys.remove_for_identity(
                    conn, user.account_id, external_identity_id,
                )
                if removed:
                    await write_security_audit_event(
                        conn,
                        event_type='carrier_link.removed',
                        succeeded=True,
                        account_id=user.account_id,
                        metadata={'reason': 'identity_unlinked', 'count': removed},
                    )
            # And the messages on their phones: they may be about this one's carrier.
            await phones.forget_all(conn, user.account_id)
            await conn.execute(
                """
                UPDATE v3_identity.external_identity
                SET disabled_at = NOW()
                WHERE external_identity_id = $1
                """,
                external_identity_id,
            )
            await write_security_audit_event(
                conn,
                event_type='external_identity.unlinked',
                succeeded=True,
                account_id=user.account_id,
                metadata={'provider': str(identity['provider'])},
            )
    # Any access key held in memory for this member's commanders goes too.
    carrier_runner.forget_account(user.account_id)
    return _session_response(user)
