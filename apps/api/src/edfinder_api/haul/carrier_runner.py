"""The carrier reader ("Carrier link", step 5): asks Frontier for the goods on a
member's fleet carrier, and the fuel in its tank, for members who agreed.

A small loop that lives as long as the API process (started in ``main.py``
only when ``settings.carrier_reader_enabled``, which the deploy tool turns on
for the live site and never for the test copy of a new build). Once a minute it
takes the oldest commander who is due, and reads one commander at most, so the
site asks Frontier for about one carrier a minute however many members agreed.

Who is due
----------
A row of ``v3_private.haul_frontier_link`` is due when its state is ``ready``,
a read is wanted (``wanted_at`` is set) and its ``next_try_at`` has passed.
``wanted_at`` is set at once when the member agrees, and again by the plugin
trigger (``frontier_link.mark_wanted``, called from the plugin events route)
when the member's EDMC plugin reports carrier activity. Taking a row pushes
``next_try_at`` 15 minutes ahead and clears ``wanted_at`` in a step that is
committed before Frontier is asked anything, so no second reader can take the
same row and a commander is read at most once in 15 minutes. A read that stops
part-way (something breaks here, the pass takes too long, the API shuts down)
marks the row wanted again, so it is read once its 15 minutes are over; without
that, only the plugin's next carrier activity would have brought it back.

Before asking, the account must be active, the commander's access not revoked
and the Frontier sign-in not disabled (``verified_commanders`` and the
sign-in's row), and the lock must work (the self-test). If the lock does not
work the loop stands down for that pass before taking any row, says so once in
the log, and changes no member.

One read
--------
1. If this process holds a Frontier access key for the commander with more
   than 10 minutes left, use it. Otherwise ask Frontier for one with the
   stored refresh key (a plain form post, as the sign-in does for its first
   key). The access key lives in memory only.
2. If Frontier hands back a new refresh key, lock it and save it before
   anything else, in a step a shutdown cannot cancel. The save replaces the
   old key only if the row still holds that key, so a key from a sign-in the
   member made meanwhile is never overwritten, and a row the member removed
   is never brought back. If the save fails the old key stays.
3. Ask for the carrier list. A 401 from the carrier address means the access
   key expired: drop it, refresh once, ask again. That 401 is not a refused
   refresh key; only an answer from Frontier's sign-in address is.
4. Turn the answer into Haul's list and pass it to ``carrier.set_frontier``,
   the code the plugin's lists go through, so the counting rules are the same.
   The tank is read from the same answer (``carrier.keep_fuel``), but not for a
   member who agreed before the wording named it (``frontier_link.FUEL_SINCE``).

What goes wrong, four kinds
---------------------------
* Frontier refuses the refresh key (a 401 from the sign-in address, or the
  error words ``invalid_grant`` / ``invalid_token``): the row becomes
  ``sign_in_needed`` and the member signs in again. If the member signed in
  again meanwhile the row holds a newer key and is not marked.
* Frontier is down or slow (server errors, 418 maintenance, 429, a page
  instead of data, a timeout, an answer the site does not know): the state
  stays and the row waits 15 minutes, then 30, then 60, then 4 hours.
* Frontier refuses the list itself (a 400 from the carrier address, though it
  has just given an access key). It is known to happen to accounts that play
  through Epic (Frontier's issue 21258), and asking again by itself does not
  help. So the row says ``list_refused`` and nothing is wanted: it is asked
  again when the member signs in again (``frontier_link.replace_key``) or when
  their plugin reports carrier activity, never within 15 minutes of the last
  time. The site does not know which store an account is from (Frontier's
  sign-in answer has a ``platform``, which is neither read nor kept, and its
  documents name no word for Epic), so the member is told what is known to
  help and not that theirs is one.
* Our side (no client settings, or Frontier saying the client itself is
  wrong): no member is changed, the row goes back to due, and the loop stands
  down for 15 minutes. A locked key that will not open belongs to its row: the
  member signs in again.

Frontier says the commander has no carrier (204): the row becomes
``no_carrier`` and is not asked again until the journal shows a carrier
(``mark_wanted``), as the wording the member agreed to says.

What this file never does
-------------------------
No refresh key, access key or word of Frontier's is put in a log or an error.
The log gets short words of this file's own, HTTP status numbers, and the name
of an exception's type. All SQL is parameterised and every change to a row
names its account.
"""
from __future__ import annotations

import asyncio
import json
import logging
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable, Optional

import asyncpg
import httpx

from edfinder_api import failures
from edfinder_api import changes
from edfinder_api.config import settings
from edfinder_api.haul import carrier, frontier_link as lock, removed
from edfinder_api.haul.carrier_answer import list_event, list_time, tank_of
from edfinder_api.haul.readings import Refused, when
from edfinder_api.journal.commanders import verified_commanders

log = logging.getLogger('ed_finder')

LOOP_SECONDS = 60
FIRST_PASS_SECONDS = 20
# A read that takes longer than this is given up (the row has been taken, so
# it is tried again after its 15 minutes). The longest a read can honestly take
# is two rounds of asking for a key and for the list (see ``_ask``).
PASS_SECONDS = 180
CLAIM_MINUTES = lock.ASK_EVERY_MINUTES
PAUSE_SECONDS = 15 * 60
# A held access key with less than this left is not used.
KEEP_SECONDS = 10 * 60
ACCESS_CAP_SECONDS = 4 * 60 * 60
ACCESS_DEFAULT_SECONDS = 60 * 60
ASK_SECONDS = 12.0
# Frontier's carrier list is slow to come: EDMC waits a minute for it, so the
# site does too (12 seconds gave up on lists that were on their way).
LIST_SECONDS = 60.0
MAX_ANSWER_BYTES = 4_000_000
SAVE_TRIES = 3
SAVE_WAIT_SECONDS = 1.0

# What a read ended as (also what the log says).
KEPT = 'kept'
SET_ASIDE = 'set_aside'
NO_CARRIER = 'no_carrier'
REFUSED = 'refused'
DOWN = 'down'
LIST_REFUSED = lock.LIST_REFUSED  # also the word the screens know
UNREADABLE = 'unreadable'
PAUSED = 'paused'
SKIPPED = 'skipped'
GONE = 'gone'

# Which of the two questions to Frontier a stop came from (what the log says).
KEY_STEP = 'asking for a new access key'
LIST_STEP = 'asking for the carrier list'

# The words the screens know (lock key problems are this file's, not Frontier's).
KEY_REFUSED = 'key_refused'
KEY_UNREADABLE = 'key_unreadable'
FRONTIER_DOWN = 'frontier_down'
LIST_UNREADABLE = 'list_unreadable'
CARRIER_UNKNOWN = 'carrier_unknown'

# Error words of Frontier's sign-in address this file recognises; any other
# is treated as no word at all, so nothing else of its text is ever used.
_REFUSED_WORDS = frozenset({'invalid_grant', 'invalid_token'})
_OUR_WORDS = frozenset({'invalid_client', 'unauthorized_client', 'unsupported_grant_type', 'invalid_scope'})
_KNOWN_WORDS = _REFUSED_WORDS | _OUR_WORDS | {'invalid_request', 'access_denied'}
# A lock problem on our side: no row is to blame.
_OUR_LOCK_CODES = frozenset({'no_lock_key', 'lock_key_unreadable', 'lock_key_malformed', 'lock_failed'})


class Stop(Exception):
    """Why a read stopped. ``word`` is a short word of this file's own and
    ``status`` an HTTP status number: never anything Frontier wrote. ``step``
    says which of the two questions to Frontier it came from (``KEY_STEP`` or
    ``LIST_STEP``), set by ``_ask``, so the log can tell them apart."""

    def __init__(self, word: str, status: Optional[int] = None) -> None:
        super().__init__(word)
        self.word = word
        self.status = status
        self.step: Optional[str] = None


class KeyRefused(Stop):
    """Frontier's sign-in address refused the refresh key."""


class ListRefused(Stop):
    """The carrier address refused the list (a 400), with a key it had just
    been given."""


class FrontierDown(Stop):
    """Frontier did not give a usable answer; try again later."""


class OurSide(Stop):
    """Something here is not set right; no member is to blame."""


class AccessExpired(Stop):
    """The carrier address says the access key has expired."""


# -- the access keys held in memory -----------------------------------------------------


class AccessKeys:
    """Frontier access keys this process holds, by account and commander. In
    memory only: never written anywhere, never in a text of this object."""

    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._held: dict[tuple[uuid.UUID, str], tuple[str, float]] = {}

    def __repr__(self) -> str:
        return '<AccessKeys: %d held>' % len(self._held)

    def __len__(self) -> int:
        return len(self._held)

    def get(self, account_id: uuid.UUID, journal_fid: str) -> Optional[str]:
        """The key, if more than ``KEEP_SECONDS`` of it is left."""
        held = self._held.get((account_id, journal_fid))
        if held is None:
            return None
        key, until = held
        if until - self._clock() <= KEEP_SECONDS:
            self._held.pop((account_id, journal_fid), None)
            return None
        return key

    def put(self, account_id: uuid.UUID, journal_fid: str, key: str, seconds: int) -> None:
        now = self._clock()
        for name in [name for name, (_, until) in self._held.items() if until <= now]:
            del self._held[name]
        self._held[(account_id, journal_fid)] = (key, now + min(max(seconds, 0), ACCESS_CAP_SECONDS))

    def forget(self, account_id: uuid.UUID, journal_fid: str) -> None:
        self._held.pop((account_id, journal_fid), None)

    def forget_account(self, account_id: uuid.UUID) -> None:
        for name in [name for name in self._held if name[0] == account_id]:
            del self._held[name]


# The keys the running site holds. The routes that remove a member's link
# drop theirs from here too.
held = AccessKeys()


def forget(account_id: uuid.UUID, journal_fid: str) -> None:
    held.forget(account_id, journal_fid)


def forget_account(account_id: uuid.UUID) -> None:
    held.forget_account(account_id)


# -- asking Frontier --------------------------------------------------------------------


@dataclass(frozen=True)
class Refreshed:
    access_key: str = field(repr=False)
    seconds: int
    new_refresh_key: Optional[str] = field(default=None, repr=False)


def _error_word(response: httpx.Response) -> Optional[str]:
    """The error word of an answer from Frontier's sign-in address, when it is
    one of the few this file knows; never any other text."""
    try:
        body = response.json()
    except ValueError:
        return None
    word = body.get('error') if isinstance(body, dict) else None
    if isinstance(word, str) and word.strip().lower() in _KNOWN_WORDS:
        return word.strip().lower()
    return None


def _busy(status: int) -> bool:
    return status in (418, 429) or status >= 500


class Frontier:
    """Frontier's servers: the refresh and the carrier list. ``transport`` is
    for tests."""

    def __init__(self, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        self._transport = transport

    def _client(self, seconds: float = ASK_SECONDS) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            headers={'Accept': 'application/json', 'User-Agent': settings.frontier_user_agent},
            timeout=seconds, transport=self._transport, follow_redirects=False)

    async def refresh(self, refresh_key: str) -> Refreshed:
        if not settings.frontier_client_id or not settings.frontier_client_secret:
            raise OurSide('no_client')
        url = f"{settings.frontier_auth_base_url.rstrip('/')}/token"
        try:
            async with self._client() as client:
                response = await client.post(url, data={
                    'grant_type': 'refresh_token',
                    'client_id': settings.frontier_client_id,
                    'client_secret': settings.frontier_client_secret,
                    'refresh_token': refresh_key,
                })
        except httpx.HTTPError:
            raise FrontierDown('no_answer') from None
        status = response.status_code
        if status == 200:
            return self._refreshed(response)
        word = _error_word(response)
        if word in _OUR_WORDS:
            raise OurSide(word, status)
        if status == 401 or (status in (400, 403) and word in _REFUSED_WORDS):
            raise KeyRefused(word or 'refused', status)
        if _busy(status):
            raise FrontierDown('busy', status)
        raise FrontierDown('unexpected', status)

    @staticmethod
    def _refreshed(response: httpx.Response) -> Refreshed:
        try:
            payload = response.json()
        except ValueError:
            raise FrontierDown('not_data', 200) from None
        access = payload.get('access_token') if isinstance(payload, dict) else None
        if not isinstance(access, str) or not access:
            raise FrontierDown('no_access_key', 200)
        token_type = payload.get('token_type', 'Bearer')
        if not isinstance(token_type, str) or token_type.casefold() != 'bearer':
            raise FrontierDown('odd_token_type', 200)
        seconds = payload.get('expires_in')
        if isinstance(seconds, bool) or not isinstance(seconds, (int, float)) or seconds <= 0:
            seconds = ACCESS_DEFAULT_SECONDS
        new_key = payload.get('refresh_token')
        if not isinstance(new_key, str) or not new_key.strip():
            new_key = None
        return Refreshed(access, int(seconds), new_key)

    async def carrier(self, access_key: str) -> Optional[dict]:
        """Frontier's list for the commander's carrier, or None when Frontier
        says there is none (204)."""
        url = f"{settings.frontier_capi_base_url.rstrip('/')}/fleetcarrier"
        try:
            async with self._client(LIST_SECONDS) as client:
                status, body = await _get_limited(client, url, {'Authorization': f'Bearer {access_key}'})
        except httpx.HTTPError:
            raise FrontierDown('no_answer') from None
        if status == 204:
            return None
        if status == 200:
            try:
                data = json.loads(body)
            except ValueError:
                raise FrontierDown('not_data', status) from None
            if not isinstance(data, dict):
                raise FrontierDown('not_data', status)
            return data
        if status == 401:
            raise AccessExpired('expired', status)
        if status == 400:
            raise ListRefused('refused', status)
        if _busy(status):
            raise FrontierDown('busy', status)
        raise FrontierDown('unexpected', status)


async def _get_limited(client: httpx.AsyncClient, url: str, headers: dict[str, str]) -> tuple[int, bytes]:
    """GET, reading no more than ``MAX_ANSWER_BYTES`` of the answer."""
    async with client.stream('GET', url, headers=headers) as response:
        body = bytearray()
        async for chunk in response.aiter_bytes():
            body += chunk
            if len(body) > MAX_ANSWER_BYTES:
                raise FrontierDown('too_big', response.status_code)
        return response.status_code, bytes(body)


# -- the table --------------------------------------------------------------------------


async def _claim(conn: Any) -> Optional[asyncpg.Record]:
    """Take the oldest commander who is due, in one short step committed at
    once: ``next_try_at`` goes 15 minutes ahead and ``wanted_at`` is cleared,
    so no second reader can take the row."""
    async with conn.transaction():
        row = await conn.fetchrow(
            """SELECT account_id, journal_fid, external_identity_id, sealed_key
                 FROM v3_private.haul_frontier_link
                WHERE state = 'ready' AND wanted_at IS NOT NULL AND next_try_at <= now()
                ORDER BY wanted_at, account_id, journal_fid
                LIMIT 1
                  FOR UPDATE SKIP LOCKED""")
        if row is None:
            return None
        await conn.execute(
            """UPDATE v3_private.haul_frontier_link
                  SET next_try_at = now() + make_interval(mins => $3), wanted_at = NULL, updated_at = now()
                WHERE account_id = $1 AND journal_fid = $2""",
            row['account_id'], row['journal_fid'], CLAIM_MINUTES)
        return row


async def _may_read(conn: Any, row: asyncpg.Record) -> bool:
    """The account is active, the commander's access is not revoked, and the
    Frontier sign-in the key came through is not disabled."""
    commanders = {found['journal_fid'] for found in await verified_commanders(conn, row['account_id'])}
    if row['journal_fid'] not in commanders:
        return False
    return bool(await conn.fetchval(
        """SELECT true FROM v3_identity.external_identity
            WHERE external_identity_id = $1 AND account_id = $2 AND disabled_at IS NULL""",
        row['external_identity_id'], row['account_id']))


# -- the reader -------------------------------------------------------------------------


class CarrierReader:
    def __init__(self, pool: asyncpg.Pool, *, frontier: Optional[Frontier] = None,
                 keys: Optional[AccessKeys] = None,
                 clock: Callable[[], float] = time.monotonic) -> None:
        self.pool = pool
        self.frontier = frontier or Frontier()
        self.keys = held if keys is None else keys
        self._clock = clock
        self._paused_until = 0.0
        self._said: set[str] = set()

    # -- saying things once

    def _say_once(self, name: str, text: str) -> None:
        if name not in self._said:
            self._said.add(name)
            log.warning('Carrier reader: %s', text)

    def _all_well(self, name: str, text: str) -> None:
        if name in self._said:
            self._said.discard(name)
            log.info('Carrier reader: %s', text)

    # -- one pass

    async def read_one(self) -> Optional[str]:
        """Read the commander who is due, if any. Returns how it ended, or
        None when nothing was due."""
        if self._clock() < self._paused_until:
            return PAUSED
        if not lock.lock_works():
            self._say_once('lock', 'standing down: the lock key file is missing or not right')
            return PAUSED
        self._all_well('lock', 'the lock key works again')
        async with self.pool.acquire() as conn:
            if not await lock.ready(conn):
                return None
            row = await _claim(conn)
            if row is None:
                return None
        failures.trying(failures.CARRIER_READER)
        try:
            return await self._read(row)
        except BaseException:
            # Not one of the endings below, each of which has put the row where it
            # belongs: the read broke, took too long or was cut by a shutdown.
            await self._wanted_again(row)
            raise
        finally:
            changes.tell(row['account_id'], changes.HAUL, changes.CARRIERS)

    async def _read(self, row: asyncpg.Record) -> str:
        """Read the commander whose row was just taken."""
        async with self.pool.acquire() as conn:
            if not await _may_read(conn, row):
                return SKIPPED
        account_id, fid = row['account_id'], row['journal_fid']
        try:
            refresh_key = lock.unseal(row['sealed_key'], account_id=account_id, journal_fid=fid)
        except lock.LockError as error:
            if error.code in _OUR_LOCK_CODES:
                await self._put_back(row)
                self._say_once('lock', 'standing down: the lock does not work (%s)' % error.code)
                return PAUSED
            log.warning('Carrier reader: a locked key does not open (%s)', error.code)
            await self._refused(row, KEY_UNREADABLE)
            return REFUSED
        try:
            data = await self._ask(row, refresh_key)
        except KeyRefused as stop:
            log.info('Carrier reader: Frontier refused a key (%s, status %s)', stop.word, stop.status)
            self.keys.forget(account_id, fid)
            await self._refused(row, KEY_REFUSED)
            return REFUSED
        except ListRefused as stop:
            log.warning('Carrier reader: Frontier refused the carrier list (status %s)', stop.status)
            # The next try starts with a new access key.
            self.keys.forget(account_id, fid)
            await self._list_refused(row)
            return LIST_REFUSED
        except OurSide as stop:
            self._paused_until = self._clock() + PAUSE_SECONDS
            self._say_once('ours', 'standing down for 15 minutes: %s (status %s)' % (stop.word, stop.status))
            await self._put_back(row)
            return PAUSED
        except FrontierDown as stop:
            log.warning('Carrier reader: Frontier gave no usable answer (%s, status %s, %s)',
                        stop.word, stop.status, stop.step or 'step not known')
            await self._down(row, FRONTIER_DOWN)
            return DOWN
        self._all_well('ours', 'asking Frontier again')
        if data is None:
            await self._no_carrier(row)
            return NO_CARRIER
        return await self._keep(row, data)

    # -- asking

    async def _ask(self, row: asyncpg.Record, refresh_key: str) -> Optional[dict]:
        account_id, fid = row['account_id'], row['journal_fid']
        access = self.keys.get(account_id, fid)
        fresh = False
        for _ in range(2):
            if access is None:
                try:
                    refreshed = await self.frontier.refresh(refresh_key)
                except Stop as stop:
                    stop.step = KEY_STEP
                    raise
                access, fresh = refreshed.access_key, True
                self.keys.put(account_id, fid, access, refreshed.seconds)
                if refreshed.new_refresh_key and refreshed.new_refresh_key != refresh_key:
                    await self._save_new_key(row, refreshed.new_refresh_key)
            try:
                return await self.frontier.carrier(access)
            except AccessExpired:
                self.keys.forget(account_id, fid)
                access = None
                if fresh:
                    break
            except Stop as stop:
                stop.step = LIST_STEP
                raise
        down = FrontierDown('access_refused', 401)
        down.step = LIST_STEP
        raise down

    async def _save_new_key(self, row: asyncpg.Record, new_key: str) -> None:
        """Save the key Frontier just handed over, in a step a shutdown cannot
        cancel (a shutdown waits for it a few seconds)."""
        saving = asyncio.ensure_future(self._save(row, new_key))
        try:
            await asyncio.shield(saving)
        except asyncio.CancelledError:
            await asyncio.wait({saving}, timeout=10)
            raise

    async def _save(self, row: asyncpg.Record, new_key: str) -> None:
        try:
            sealed = lock.seal(new_key, account_id=row['account_id'], journal_fid=row['journal_fid'])
        except lock.LockError as error:
            log.warning('Carrier reader: the new key could not be locked (%s); the old one stays', error.code)
            return
        for attempt in range(SAVE_TRIES):
            try:
                async with self.pool.acquire() as conn:
                    # Only while the row still holds the key just used: a key from
                    # a sign-in made meanwhile is newer, and a removed row stays gone.
                    await conn.execute(
                        """UPDATE v3_private.haul_frontier_link
                              SET sealed_key = $4, updated_at = now()
                            WHERE account_id = $1 AND journal_fid = $2 AND sealed_key = $3""",
                        row['account_id'], row['journal_fid'], row['sealed_key'], sealed)
                return
            except Exception as error:  # try again; the old key is still there
                log.warning('Carrier reader: saving the new key failed (%s)', failures.went_wrong(failures.CARRIER_READER, error))
                if attempt + 1 < SAVE_TRIES:
                    await asyncio.sleep(SAVE_WAIT_SECONDS * (attempt + 1))
        log.error('Carrier reader: the new key could not be saved; the old one stays')

    # -- what the list said

    async def _keep(self, row: asyncpg.Record, data: dict) -> str:
        account_id, fid = row['account_id'], row['journal_fid']
        try:
            event = list_event(data, list_time(data))
            if event is None:
                raise Refused('the answer is not a list of a carrier\'s goods')
            snapshot = carrier.snapshot_of(event)
            moment = when(event)
        except Refused as refused:
            # The words of a Refused are this code's own, never Frontier's.
            log.warning('Carrier reader: the list is not one the site can use (%s)', refused)
            await self._down(row, LIST_UNREADABLE)
            return UNREADABLE
        async with self.pool.acquire() as conn:
            async with conn.transaction():
                # The member may have removed the link while Frontier was being
                # asked; then nothing is kept. (The row is held until this commits.)
                agreed_to = await conn.fetchval(
                    '''SELECT consent_version FROM v3_private.haul_frontier_link
                        WHERE account_id = $1 AND journal_fid = $2 FOR UPDATE''', account_id, fid)
                if agreed_to is None:
                    log.info('Carrier reader: %s', GONE)
                    return GONE
                carrier_id = await carrier.carrier_of(conn, account_id, snapshot.callsign)
                if carrier_id is None:
                    # No status line has named this carrier yet, so Haul does not know
                    # it is the member's: set aside, as the plugin's lists are.
                    await conn.execute(
                        """UPDATE v3_private.haul_frontier_link
                              SET last_problem = $3, failures = 0, updated_at = now()
                            WHERE account_id = $1 AND journal_fid = $2""",
                        account_id, fid, CARRIER_UNKNOWN)
                    log.info('Carrier reader: %s', SET_ASIDE)
                    return SET_ASIDE
                await carrier.tag_owner(conn, account_id, carrier_id, fid)
                await carrier.set_frontier(conn, account_id, carrier_id, snapshot.goods, moment)
                fuel_t = tank_of(data) if agreed_to >= lock.FUEL_SINCE else None
                if fuel_t is not None:
                    await carrier.keep_fuel(conn, account_id, carrier_id, fuel_t, moment)
                await conn.execute(
                    """UPDATE v3_private.haul_frontier_link
                          SET last_read_at = now(), failures = 0, last_problem = NULL, updated_at = now()
                        WHERE account_id = $1 AND journal_fid = $2""",
                    account_id, fid)
        log.info('Carrier reader: %s', KEPT)
        return KEPT

    # -- bookkeeping: each change names its account and commander

    async def _wanted_again(self, row: asyncpg.Record) -> None:
        """The read stopped part-way: the row is wanted again and keeps the 15
        minutes the taking gave it. Done in a step a cancellation cannot cut
        short (a shutdown waits for it a few seconds), and it never raises: if
        the database is not there either, the row stays as the taking left it
        and the plugin's next carrier activity marks it wanted."""
        marking = asyncio.ensure_future(self._mark_wanted(row))
        try:
            await asyncio.shield(marking)
        except asyncio.CancelledError:
            await asyncio.wait({marking}, timeout=10)
            raise
        except Exception as error:
            log.warning('Carrier reader: a read that stopped could not be marked wanted again (%s)',
                        failures.went_wrong(failures.CARRIER_READER, error))

    async def _mark_wanted(self, row: asyncpg.Record) -> None:
        async with self.pool.acquire() as conn:
            # Only a row still waiting for its sign-in to be used, and not one the
            # plugin has marked meanwhile.
            await conn.execute(
                """UPDATE v3_private.haul_frontier_link
                      SET wanted_at = now(), updated_at = now()
                    WHERE account_id = $1 AND journal_fid = $2 AND state = 'ready' AND wanted_at IS NULL""",
                row['account_id'], row['journal_fid'])

    async def _put_back(self, row: asyncpg.Record) -> None:
        """Nothing was asked: the row is due again."""
        async with self.pool.acquire() as conn:
            await conn.execute(
                """UPDATE v3_private.haul_frontier_link
                      SET wanted_at = now(), next_try_at = now(), updated_at = now()
                    WHERE account_id = $1 AND journal_fid = $2""",
                row['account_id'], row['journal_fid'])

    async def _refused(self, row: asyncpg.Record, problem: str) -> None:
        async with self.pool.acquire() as conn:
            marked = await conn.fetchval(
                """UPDATE v3_private.haul_frontier_link
                      SET state = 'sign_in_needed', last_problem = $4, wanted_at = NULL, updated_at = now()
                    WHERE account_id = $1 AND journal_fid = $2 AND sealed_key = $3
                RETURNING true""",
                row['account_id'], row['journal_fid'], row['sealed_key'], problem)
            if not marked:
                # The row holds another key now: the member signed in again while
                # this was read, so the key that was refused is no longer theirs.
                # Ask again with the new one.
                await conn.execute(
                    """UPDATE v3_private.haul_frontier_link
                          SET wanted_at = now(), next_try_at = now(), updated_at = now()
                        WHERE account_id = $1 AND journal_fid = $2 AND state = 'ready'""",
                    row['account_id'], row['journal_fid'])

    async def _list_refused(self, row: asyncpg.Record) -> None:
        """The row is not wanted again by itself, and keeps the 15 minutes the
        taking gave it. ``wanted_at`` is left alone: the taking cleared it, so
        if it is set now the plugin or a new sign-in set it meanwhile. A sign-in
        that asked for another try meanwhile keeps its own word."""
        async with self.pool.acquire() as conn:
            await conn.execute(
                """UPDATE v3_private.haul_frontier_link
                      SET failures = failures + 1,
                          last_problem = CASE WHEN last_problem = $4 AND wanted_at IS NOT NULL
                                              THEN last_problem ELSE $3 END,
                          updated_at = now()
                    WHERE account_id = $1 AND journal_fid = $2""",
                row['account_id'], row['journal_fid'], LIST_REFUSED, lock.ASKING_AGAIN)

    async def _down(self, row: asyncpg.Record, problem: str) -> None:
        """Wait longer each time: 15 minutes, then 30, then 60, then 4 hours.
        The row stays as it is and is asked again when the wait is over."""
        async with self.pool.acquire() as conn:
            await conn.execute(
                """UPDATE v3_private.haul_frontier_link
                      SET failures = failures + 1,
                          next_try_at = now() + make_interval(mins =>
                              CASE least(failures + 1, 4) WHEN 1 THEN 15 WHEN 2 THEN 30 WHEN 3 THEN 60 ELSE 240 END),
                          wanted_at = now(), last_problem = $3, updated_at = now()
                    WHERE account_id = $1 AND journal_fid = $2""",
                row['account_id'], row['journal_fid'], problem)

    async def _no_carrier(self, row: asyncpg.Record) -> None:
        async with self.pool.acquire() as conn:
            await conn.execute(
                """UPDATE v3_private.haul_frontier_link
                      SET state = 'no_carrier', wanted_at = NULL, failures = 0, last_problem = NULL,
                          last_read_at = now(), updated_at = now()
                    WHERE account_id = $1 AND journal_fid = $2""",
                row['account_id'], row['journal_fid'])
            # The one the commander had before must not go on being counted.
            if await removed.ready(conn):
                await carrier.give_up(conn, row['account_id'], datetime.now(timezone.utc),
                                      journal_fid=row['journal_fid'])
        log.info('Carrier reader: %s', NO_CARRIER)


async def run_forever(pool: asyncpg.Pool, reader: Optional[CarrierReader] = None) -> None:
    """The loop. Ends only when cancelled (the API shutting down)."""
    reader = reader or CarrierReader(pool)
    await asyncio.sleep(FIRST_PASS_SECONDS)
    while True:
        try:
            ended = await asyncio.wait_for(reader.read_one(), PASS_SECONDS)
            # Nobody due, standing down, or a commander who may not be read: no read was made.
            failures.pass_went_well(failures.CARRIER_READER, did_its_work=ended not in (None, PAUSED, SKIPPED))
        except Exception as error:  # one bad pass must not end the loop; the log says what kind and where
            log.warning('Carrier reader: a pass failed (%s)', failures.pass_failed(failures.CARRIER_READER, error))
        await asyncio.sleep(LOOP_SECONDS)
