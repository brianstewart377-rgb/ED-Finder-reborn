"""The phones a member has messages on (``v3_private.member_phone``, migration 067).

There is a row for each phone where the member switched them on, and it is the whole
of it: no row, no message. A row goes

- when they are switched off, on that phone or from another device;
- when the member signs out on that phone, or everywhere (members.end_sessions), or
  unlinks a Frontier account, and when the owner stops their access;
- when the sign-in of that phone is ended from another device (``forget_sign_in``);
- when somebody else is signed in on the same phone;
- when the company behind the phone's browser says that the phone is gone (sender.py);
- with the account.

A phone where the sign-in has run out keeps its row and is told nothing: once the member signs
in there again, it goes on as it was. Where they never do, the row goes too, after
``OVER_FOR``: nobody would find out otherwise that the phone is gone.

A phone's address and its two keys never leave the site again: not to a page, not into
"Download everything", not into a log. A page knows its own phone by ``known_by``, a
digest of the address, which that phone can make itself.

Every statement names the member whose rows they are. Until migration 067 has been
applied the table is missing; ``ready`` says so, and the page that messages are not
there yet, so the build and the migration can come in either order.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
import hashlib
from typing import Any, Final, Optional
import unicodedata
import uuid

from edfinder_api.config import settings
from edfinder_api.phones import push

TABLE: Final = "v3_private.member_phone"
# One or two is what there is; this keeps a browser gone wrong from filling the table.
MOST: Final = 6
NAME_MAX: Final = 60
# How long after its sign-in ended for certain a phone is kept. A sign-in lasts
# ``settings.sign_in_most_days`` at the most.
OVER_FOR: Final = timedelta(days=90)


class TooMany(Exception):
    """The member has messages on as many phones as there may be."""


@dataclass(frozen=True)
class Wanted:
    """What the member chose for a phone."""
    name: str
    carrier: bool
    claim: bool
    says_little: bool


@dataclass(frozen=True)
class Phone:
    phone_id: uuid.UUID
    owner_account_id: uuid.UUID
    name: str
    carrier: bool
    claim: bool
    says_little: bool
    push_address: str
    phone_key: bytes
    phone_secret: bytes
    added_at: datetime
    signed_in_at: Optional[datetime]
    told_until: datetime
    reached_at: Optional[datetime]

    @property
    def known_by(self) -> str:
        return hashlib.sha256(self.push_address.encode()).hexdigest()

    @property
    def through(self) -> str:
        return push.service_of(self.push_address) or ""


_COLUMNS: Final = ", ".join(Phone.__dataclass_fields__)


def _phone(row: Any) -> Phone:
    return Phone(**{name: row[name] for name in Phone.__dataclass_fields__})


def clean_name(name: str) -> str:
    """The member's name for a phone in one line. ValueError for none, or for one that
    cannot be read."""
    text = " ".join(name.split())
    if not 0 < len(text) <= NAME_MAX or any(unicodedata.category(one).startswith("C") for one in text):
        raise ValueError("Give the phone a name of up to %d letters." % NAME_MAX)
    return text


async def ready(conn: Any) -> bool:
    """Whether migration 067 has made the table."""
    return bool(await conn.fetchval("SELECT to_regclass($1) IS NOT NULL", TABLE))


async def of_member(conn: Any, account_id: uuid.UUID) -> list[Phone]:
    return [_phone(row) for row in await conn.fetch(
        f"SELECT {_COLUMNS} FROM {TABLE} WHERE owner_account_id = $1 ORDER BY added_at, phone_id", account_id)]


# Whether the sign-in that the phone has is still good, by the rule of auth.py. Not known: taken to be.
_IS_SIGNED_IN: Final = """(phone.signed_in_at IS NULL OR EXISTS (
                SELECT 1 FROM v3_identity.session
                 WHERE session.account_id = phone.owner_account_id AND session.created_at = phone.signed_in_at
                   AND session.session_state = 'ACTIVE'
                   AND session.idle_expires_at > now() AND session.absolute_expires_at > now()))"""


async def signed_in_on(conn: Any, account_id: uuid.UUID) -> frozenset[uuid.UUID]:
    """Which of the member's phones they are still signed in on. The others are told nothing."""
    return frozenset(row["phone_id"] for row in await conn.fetch(
        f"SELECT phone_id FROM {TABLE} phone WHERE owner_account_id = $1 AND {_IS_SIGNED_IN}", account_id))


async def one(conn: Any, account_id: uuid.UUID, phone_id: uuid.UUID) -> Optional[Phone]:
    row = await conn.fetchrow(f"SELECT {_COLUMNS} FROM {TABLE} WHERE owner_account_id = $1 AND phone_id = $2",
                              account_id, phone_id)
    return row and _phone(row)


# When the sign-in began whose session this is. The key of a sign-in changes each hour and the
# session with it, and this moment stays: with the account it is the sign-in itself.
_SIGNED_IN: Final = "(SELECT created_at FROM v3_identity.session WHERE session_id = $1)"


async def switch_on(conn: Any, session_id: uuid.UUID, account_id: uuid.UUID, address: str, phone_key: bytes,
                    phone_secret: bytes, wanted: Wanted) -> Phone:
    """Messages on this phone, from now on: nothing that fell due before. The same phone
    again is the same row. ``session_id``: the member's, on this phone. Call it in a
    transaction."""
    # The member's own two tabs wait for each other, so that they are counted right.
    await conn.execute("SELECT pg_advisory_xact_lock(hashtext($1))", f"member-phone:{account_id}")
    # Whoever was signed in on this phone before is not any more.
    await conn.execute(f"DELETE FROM {TABLE} WHERE push_address = $1 AND owner_account_id <> $2", address, account_id)
    if await conn.fetchval(f"SELECT count(*) FROM {TABLE} WHERE owner_account_id = $1 AND push_address <> $2",
                           account_id, address) >= MOST:
        raise TooMany
    return _phone(await conn.fetchrow(
        f"""
        INSERT INTO {TABLE} AS kept (signed_in_at, owner_account_id, name, carrier, claim, says_little, push_address,
                                     phone_key, phone_secret)
        VALUES ({_SIGNED_IN}, $2, $3, $4, $5, $6, $7, $8, $9)
        ON CONFLICT (push_address) DO UPDATE
           SET name = excluded.name, carrier = excluded.carrier, claim = excluded.claim, says_little = excluded.says_little,
               phone_key = excluded.phone_key, phone_secret = excluded.phone_secret, signed_in_at = excluded.signed_in_at,
               told_until = now()
         WHERE kept.owner_account_id = excluded.owner_account_id
        RETURNING {_COLUMNS}
        """, session_id, account_id, wanted.name, wanted.carrier, wanted.claim, wanted.says_little, address, phone_key, phone_secret))


async def change(conn: Any, account_id: uuid.UUID, phone_id: uuid.UUID, wanted: Wanted) -> Optional[Phone]:
    """Other messages, or another name. What fell due before is not told."""
    row = await conn.fetchrow(
        f"UPDATE {TABLE} SET name = $3, carrier = $4, claim = $5, says_little = $6, told_until = greatest(told_until, now()) "
        f"WHERE owner_account_id = $1 AND phone_id = $2 RETURNING {_COLUMNS}",
        account_id, phone_id, wanted.name, wanted.carrier, wanted.claim, wanted.says_little)
    return row and _phone(row)


async def switch_off(conn: Any, account_id: uuid.UUID, phone_id: uuid.UUID) -> bool:
    return bool(await conn.fetchval(
        f"DELETE FROM {TABLE} WHERE owner_account_id = $1 AND phone_id = $2 RETURNING true", account_id, phone_id))


async def switch_off_here(conn: Any, account_id: uuid.UUID, address: str) -> None:
    """For the phone itself, which knows its address."""
    await conn.execute(f"DELETE FROM {TABLE} WHERE owner_account_id = $1 AND push_address = $2", account_id, address)


async def opened_here(conn: Any, session_id: uuid.UUID, account_id: uuid.UUID, address: str) -> None:
    """The member has the site open on this phone, by this sign-in. Whoever had messages on it
    before is not signed in here any more, and gets none. Call it in a transaction."""
    await conn.execute(f"DELETE FROM {TABLE} WHERE push_address = $1 AND owner_account_id <> $2", address, account_id)
    await conn.execute(
        f"UPDATE {TABLE} SET signed_in_at = {_SIGNED_IN} "
        f"WHERE owner_account_id = $2 AND push_address = $3 AND signed_in_at IS DISTINCT FROM {_SIGNED_IN}",
        session_id, account_id, address)


async def forget_sign_in(conn: Any, account_id: uuid.UUID, signed_in_at: datetime) -> None:
    """The phones of one sign-in of the member's, which has been ended: ``created_at`` of its
    session. Does nothing before migration 067."""
    if await ready(conn):
        await conn.execute(f"DELETE FROM {TABLE} WHERE owner_account_id = $1 AND signed_in_at = $2", account_id, signed_in_at)


async def forget_all(conn: Any, account_id: uuid.UUID) -> None:
    """Every phone of the member's. Does nothing before migration 067."""
    if await ready(conn):
        await conn.execute(f"DELETE FROM {TABLE} WHERE owner_account_id = $1", account_id)


# -- for the sender, which works for all members -----------------------------------------


async def everybodys(conn: Any) -> list[Phone]:
    """The phones of the members who may come in, with something wanted on them. A phone whose
    sign-in has ended or run out is left out, until the member signs in on it again."""
    return [_phone(row) for row in await conn.fetch(
        f"""
        SELECT {', '.join('phone.' + name for name in Phone.__dataclass_fields__)}
          FROM {TABLE} phone JOIN v3_identity.account owner ON owner.account_id = phone.owner_account_id
         WHERE owner.account_state = 'ACTIVE' AND (phone.carrier OR phone.claim)
           AND {_IS_SIGNED_IN}
         ORDER BY phone.owner_account_id, phone.phone_id
        """)]


async def forget_long_over(conn: Any) -> None:
    """Every phone whose sign-in has been over for long."""
    await conn.execute(
        f"DELETE FROM {TABLE} phone WHERE signed_in_at < now() - $1::interval AND NOT {_IS_SIGNED_IN}",
        timedelta(days=settings.sign_in_most_days) + OVER_FOR)


async def told(conn: Any, phone: Phone, until: datetime) -> bool:
    """Writes down up to when this phone has been told, before it is. False where it has
    been changed, or is gone, since it was read: then nothing is sent."""
    return bool(await conn.fetchval(
        f"UPDATE {TABLE} SET told_until = $3 WHERE phone_id = $1 AND told_until = $2 RETURNING true",
        phone.phone_id, phone.told_until, until))


async def reached(conn: Any, phone: Phone, at: datetime) -> None:
    await conn.execute(f"UPDATE {TABLE} SET reached_at = $3 WHERE phone_id = $1 AND push_address = $2",
                       phone.phone_id, phone.push_address, at)


async def gone(conn: Any, phone: Phone) -> None:
    """The company says that there is no such phone any more."""
    await conn.execute(f"DELETE FROM {TABLE} WHERE phone_id = $1 AND push_address = $2", phone.phone_id, phone.push_address)
