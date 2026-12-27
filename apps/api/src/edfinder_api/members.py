"""The members, for the owner's page: who they are, and stopping or giving back
their access. And bringing over an empty second account.

What the owner sees of a member is their commanders' names, the day they joined
and the day they were last here, and who the invite said it was for. Nothing a
member keeps on the site is read here.

Stopping a member's access sets their account to SUSPENDED. That was always a
state an account could have, and everything that asks who somebody is has
always taken only ACTIVE accounts: the web session, the sign-in, the plugin's
key. So it needs no new column, and an earlier build of the site refuses a
stopped member too. Nothing of theirs is deleted, and it can be undone.

All SQL is parameterised. The one statement built from names takes them from
PostgreSQL's own catalogue, quoted by PostgreSQL.
"""
from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Any, NamedTuple, Optional

from edfinder_api.auth import write_security_audit_event
from edfinder_api.phones import phones

# More than there will ever be; so that the list always has an end.
MAX_LISTED = 500


class Member(NamedTuple):
    account_id: uuid.UUID
    commander_names: list[str]
    joined: date
    last_here: Optional[date]
    stopped: bool
    is_owner: bool
    invited_as: Optional[str]
    # Whether they came in with an invite; None before migration 049.
    invited: Optional[bool]


_IS_OWNER = """EXISTS (
    SELECT 1 FROM v3_identity.account_role held JOIN v3_identity.role USING (role_id)
     WHERE held.account_id = account.account_id AND held.revoked_at IS NULL AND role.public_code = 'OWNER')"""


async def list_members(conn: Any, *, with_invites: bool) -> list[Member]:
    """The owner first, then the newest member first, so that somebody who came
    in with a link that was not meant for them stands at the top."""
    invited_as = ("(SELECT note FROM v3_identity.invite WHERE used_by_account_id = account.account_id "
                  "ORDER BY used_at DESC LIMIT 1)" if with_invites else "NULL::text")
    # Until the invites, anybody who signed in was given an account.
    invited = ("EXISTS (SELECT 1 FROM v3_identity.invite WHERE used_by_account_id = account.account_id)"
               if with_invites else "NULL::boolean")
    rows = await conn.fetch(
        f"""
        SELECT account.account_id,
               ARRAY(SELECT commander.commander_name
                       FROM v3_identity.account_commander_access access
                       JOIN v3_identity.commander USING (commander_id)
                      WHERE access.account_id = account.account_id AND access.access_role = 'OWNER'
                        AND access.revoked_at IS NULL AND commander.commander_state = 'ACTIVE'
                      ORDER BY commander.commander_name, commander.commander_id) AS commander_names,
               (account.created_at AT TIME ZONE 'UTC')::date AS joined,
               (here.last_seen_at AT TIME ZONE 'UTC')::date AS last_here,
               account.account_state = 'SUSPENDED' AS stopped,
               {_IS_OWNER} AS is_owner,
               {invited_as} AS invited_as,
               {invited} AS invited
          FROM v3_identity.account
          LEFT JOIN (SELECT account_id, max(last_seen_at) AS last_seen_at
                       FROM v3_identity.session GROUP BY account_id) here USING (account_id)
         WHERE account.account_state <> 'CLOSED'
         ORDER BY is_owner DESC, account.created_at DESC, account.account_id
         LIMIT $1
        """, MAX_LISTED)
    return [Member(*row) for row in rows]


class NotAMember(Exception):
    """There is no such account to stop or let back in."""


class TheOwner(Exception):
    """The owner's own access cannot be stopped."""


async def end_sessions(conn: Any, account_id: uuid.UUID, reason: str) -> None:
    """Twice: where a key is being changed at this very moment, on a lost phone say, the
    first look waits for that, and only the second sees the key that took its place."""
    for _ in range(2):
        await conn.execute(
            """UPDATE v3_identity.session
                  SET session_state = 'REVOKED', revoked_at = clock_timestamp(), revocation_reason = $2
                WHERE account_id = $1 AND session_state = 'ACTIVE'""", account_id, reason)
    await conn.execute('DELETE FROM v3_identity.oauth_login_state WHERE account_id = $1', account_id)
    # And the messages on their phones.
    await phones.forget_all(conn, account_id)


async def end_one(conn: Any, account_id: uuid.UUID, session_id: uuid.UUID) -> Optional[datetime]:
    """End one sign-in of the member's. When it began, or None where it has ended already.

    ``session_id`` may be one it had some hours ago: each change of the key makes a new
    row, and all of them have the moment of the sign-in. Twice, as above. Messages on a
    phone with this sign-in end with it. Run inside a transaction."""
    began = None
    for _ in range(2):
        began = await conn.fetchval(
            """UPDATE v3_identity.session
                  SET session_state = 'REVOKED', revoked_at = clock_timestamp(), revocation_reason = 'signed_out_elsewhere'
                WHERE account_id = $1 AND session_state = 'ACTIVE' AND created_at = (
                      SELECT created_at FROM v3_identity.session WHERE session_id = $2 AND account_id = $1)
            RETURNING created_at""", account_id, session_id) or began
    if began is not None:
        await phones.forget_sign_in(conn, account_id, began)
    return began


async def _change(conn: Any, account_id: uuid.UUID, by: uuid.UUID, *, was: str, now: str, event: str) -> None:
    row = await conn.fetchrow(
        f"SELECT account_state, {_IS_OWNER} AS is_owner FROM v3_identity.account "
        "WHERE account_id = $1 FOR UPDATE", account_id)
    if row is None or row['account_state'] not in (was, now):
        raise NotAMember
    if row['is_owner']:
        raise TheOwner
    # Both ways: a session that was being renewed at the moment access was
    # stopped must not come back to life when it is given again.
    await end_sessions(conn, account_id, 'access_stopped')
    if row['account_state'] == now:
        return
    await conn.execute(
        'UPDATE v3_identity.account SET account_state = $2 WHERE account_id = $1', account_id, now)
    await write_security_audit_event(
        conn, event_type=event, succeeded=True, account_id=account_id, metadata={'by_account_id': str(by)})


async def stop(conn: Any, account_id: uuid.UUID, by: uuid.UUID) -> None:
    """End a member's sessions and refuse their sign-ins and their plugin's
    keys, from now on. Deletes nothing. Run inside a transaction."""
    await _change(conn, account_id, by, was='ACTIVE', now='SUSPENDED', event='account.access_stopped')


async def let_back_in(conn: Any, account_id: uuid.UUID, by: uuid.UUID) -> None:
    """Undo ``stop``: the member can sign in again. Run inside a transaction."""
    await _change(conn, account_id, by, was='SUSPENDED', now='ACTIVE', event='account.access_given_back')


# -- bringing over an empty account --------------------------------------------------------
#
# A player with two commanders who has signed in once with each has two
# accounts, and could not link the second to the first: its sign-in belonged to
# the other account, whose only sign-in cannot be unlinked. Accounts are never
# put together. But an account that has nothing on it holds nothing to put
# together: its sign-in and its commander can move, and it is closed. The
# member is told and asked first (routers/auth.py, ``bring_account``), and has
# signed in to both within the last minutes.

# What every account has from signing in alone. ``invite`` says which link it
# came in with; only an owner makes one, and an owner's account has a role.
_FROM_SIGNING_IN = [
    'external_identity', 'account_commander_access', 'session', 'oauth_login_state', 'security_audit_event', 'invite',
]


async def nothing_kept(conn: Any, account_id: uuid.UUID) -> bool:
    """Whether the account is active, has the one sign-in and no role, and has
    no row in any table that names an account. The tables are read from the
    database itself, so one that is added later counts from its first day."""
    plain = await conn.fetchval(
        """SELECT account_state = 'ACTIVE'
                  AND (SELECT count(*) FROM v3_identity.external_identity one
                        WHERE one.account_id = account.account_id) = 1
             FROM v3_identity.account WHERE account_id = $1""", account_id)
    if not plain:
        return False
    tables = await conn.fetch(
        """SELECT format('SELECT 1 FROM %I.%I WHERE %I = $1', space.nspname, relation.relname, part.attname) AS question
             FROM pg_attribute part
             JOIN pg_class relation ON relation.oid = part.attrelid
             JOIN pg_namespace space ON space.oid = relation.relnamespace
            WHERE space.nspname IN ('v3_identity', 'v3_private') AND relation.relkind IN ('r', 'p')
              AND part.attname LIKE '%account\\_id' AND part.atttypid = 'uuid'::regtype
              AND part.attnum > 0 AND NOT part.attisdropped
              AND relation.relname <> 'account' AND NOT relation.relname = ANY($1::text[])""", _FROM_SIGNING_IN)
    if not tables:
        return False
    return not await conn.fetchval(
        'SELECT ' + ' OR '.join(f"EXISTS ({row['question']})" for row in tables), account_id)


async def bring_over(conn: Any, empty: uuid.UUID, to: uuid.UUID, now: datetime) -> bool:
    """Move the one sign-in and the commanders of an account with nothing on it
    to ``to``, and close it. False, with nothing changed, when something is
    kept on it. Run inside the transaction of the sign-in."""
    # Both rows are held, so that nothing can be added to either meanwhile.
    await conn.execute(
        'SELECT 1 FROM v3_identity.account WHERE account_id = ANY($1::uuid[]) ORDER BY account_id FOR UPDATE',
        [empty, to])
    if not await nothing_kept(conn, empty):
        return False
    await conn.execute(
        'UPDATE v3_identity.external_identity SET account_id = $2 WHERE account_id = $1', empty, to)
    moved = await conn.fetch(
        """UPDATE v3_identity.account_commander_access SET revoked_at = $2
            WHERE account_id = $1 AND revoked_at IS NULL RETURNING commander_id, access_role""", empty, now)
    for row in moved:
        await conn.execute(
            """INSERT INTO v3_identity.account_commander_access (account_id, commander_id, access_role, granted_at)
               VALUES ($1, $2, $3, $4)
               ON CONFLICT (account_id, commander_id) DO UPDATE
                  SET access_role = EXCLUDED.access_role, granted_at = EXCLUDED.granted_at, revoked_at = NULL""",
            to, row['commander_id'], row['access_role'], now)
    await end_sessions(conn, empty, 'account_closed')
    await conn.execute(
        "UPDATE v3_identity.account SET account_state = 'CLOSED', closed_at = $2 WHERE account_id = $1", empty, now)
    await write_security_audit_event(
        conn, event_type='account.closed', succeeded=True, account_id=empty,
        metadata={'reason': 'empty_and_brought_over', 'to_account_id': str(to)})
    await write_security_audit_event(
        conn, event_type='account.empty_account_brought_over', succeeded=True, account_id=to,
        metadata={'from_account_id': str(empty)})
    return True
