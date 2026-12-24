"""A build shared with a friend (migration 050).

Everything else in Haul is the member's own. Here one member lets others see
one build: all members, or the commanders they name. Nothing is shared until
they do, and they can stop at any time.

Who can see what:

* **Nobody but the owner** sees a build that is not shared, or learns that
  there is one. Every question about somebody else's build goes through
  ``shared_with``, which starts from the rows of ``haul_build_share`` that let
  this member in. A build that is not among them gets the same answer as one
  that does not exist.
* **Those it is shared with** see the system, the site, what is still to deliver,
  the owner's commander name, when the site was last read and by whom, and who
  is bringing what. Not who else it is shared with, and nothing else of the
  owner's: no carrier, ship, other build, place, account or Frontier number.
* **The owner** sees whom they named, and of those who help, whose docking the
  list is from and who is bringing what. That a member has docked there without
  ticking the build is not told.
* **A helper's docking** is used for the others, and their name given with it,
  only once they have ticked the build themselves (or said what they are
  bringing). Unticking takes it back. A member's own docking always counts in
  what they see themselves.
* **It ends by itself** when the build is finished or has failed, by the game's
  own list or because its port has been seen standing (haul/standing.py); when
  the owner removes it from their list or gives up the system; and when the
  owner's account is stopped or gone.
  A helper whose account is stopped or gone, or who is no longer let in, is
  neither shown nor read.

Only a build in a system the owner has claimed can be shared: with no claim
known the list holds every site they have docked at, other members' too, and
sharing one of those would tell others about a friend's build.

A member is one name to the others, so that sharing never tells that two
commanders are one person's: for the owner the commander the build is listed
under; for a helper the commander the owner named, or with all members the one
who came to the site first.

"I'm bringing the titanium" is kept as the tonnes, what the site had of the
good then, and the time. It goes when the member takes it back, after two days,
when the site needs no more of it, and by as much as the site has gained by the
member's own next docking there. The deliveries are not kept or added up.

All SQL is parameterised; every table read here is a handful of rows.
"""
from __future__ import annotations

import uuid
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any, Optional

from edfinder_api.haul import builds
from edfinder_api.journal.commanders import ISSUER, PROVIDER

BRINGING_LASTS = timedelta(days=2)
# More than a member has friends here; so that a list always has an end.
MAX_NAMES = 50
# What a member is called whose commander's name the site does not have.
A_MEMBER = "A member"
# The name kept until Frontier has given one: it holds the Frontier number,
# which is for the member alone.
PLACEHOLDER = "Verified commander"
# What a site's list says, as against whose reading it is and what it is called.
FIGURES = ("read_at", "progress", "complete", "failed", "needs")


class Refused(Exception):
    """What was asked cannot be done; the words are for the member."""

    def __init__(self, status: int, words: str) -> None:
        super().__init__(words)
        self.status = status


@dataclass(frozen=True)
class Audience:
    """Who a build is shared with."""
    everyone: bool = False
    names: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class Helper:
    account_id: uuid.UUID
    # By the good's symbol: {"tonnes", "provided", "at"}.
    bringing: Mapping[str, Mapping[str, Any]]
    # Their own newest reading of the site; None when they have not docked there.
    reading: Optional[Mapping[str, Any]]


@dataclass(frozen=True)
class Shared:
    """Another member's build, as one it is shared with sees it."""
    owner_id: uuid.UUID
    # The owner's commander it is listed under, when known.
    owner_fid: Optional[str]
    row: Mapping[str, Any]


@dataclass(frozen=True)
class Promise:
    symbol: str
    account_id: uuid.UUID
    tonnes: int
    # When it goes by itself.
    until: datetime


@dataclass(frozen=True)
class Bringing:
    symbol: str
    # The commander who said so; None when it is the member who asks.
    who: Optional[str]
    tonnes: int
    until: datetime


@dataclass(frozen=True)
class Told:
    """What is told of one build beside its goods."""
    # The build of the member who asks.
    mine: bool
    owner_name: str
    # Whose docking the list is from; None when it is the member's who asks.
    read_by: Optional[str]
    bringing: list[Bringing]
    # For the owner alone.
    audience: Optional[Audience]
    helping: bool


async def ready(conn: Any) -> bool:
    """Whether migration 050 has been applied."""
    return bool(await conn.fetchval(
        "SELECT to_regclass('v3_private.haul_build_share') IS NOT NULL "
        "AND to_regclass('v3_private.haul_build_helper') IS NOT NULL"))


async def any_shared(conn: Any, markets: Collection[int]) -> bool:
    """Whether a build at one of these sites is shared, by anybody: then others
    see what is delivered there."""
    return bool(markets) and await ready(conn) and bool(await conn.fetchval(
        "SELECT EXISTS (SELECT 1 FROM v3_private.haul_build_share WHERE market_id = ANY($1::bigint[]))",
        sorted(markets)))


def _lets_in(account: str) -> str:
    """SQL for whether the row ``share`` lets an account in: it is for all
    members, or for a commander who is on that account now. ``account`` is a
    column or a parameter, never a value."""
    return f"""(share.with_commander_id IS NULL OR EXISTS (
            SELECT 1 FROM v3_identity.account_commander_access held
              JOIN v3_identity.commander named ON named.commander_id = held.commander_id
             WHERE held.account_id = {account} AND held.commander_id = share.with_commander_id
               AND held.access_role = 'OWNER' AND held.revoked_at IS NULL AND named.commander_state = 'ACTIVE'))"""


# Every build that others share with $1, and nothing about any other.
SHARED_WITH_SQL = f"""
    SELECT share.owner_account_id, share.market_id
      FROM v3_private.haul_build_share share
      JOIN v3_identity.account owner
        ON owner.account_id = share.owner_account_id AND owner.account_state = 'ACTIVE'
     WHERE share.owner_account_id <> $1::uuid AND {_lets_in('$1::uuid')}
     GROUP BY share.owner_account_id, share.market_id
     ORDER BY min(share.shared_at), share.owner_account_id, share.market_id
"""

# Those that were first shared with $1 after $2, and by $3.
SHARED_BETWEEN_SQL = f"""
    SELECT share.market_id
      FROM v3_private.haul_build_share share
      JOIN v3_identity.account owner
        ON owner.account_id = share.owner_account_id AND owner.account_state = 'ACTIVE'
     WHERE share.owner_account_id <> $1::uuid AND {_lets_in('$1::uuid')}
     GROUP BY share.owner_account_id, share.market_id
    HAVING min(share.shared_at) > $2::timestamptz AND min(share.shared_at) <= $3::timestamptz
     ORDER BY min(share.shared_at) DESC, share.market_id
     LIMIT $4
"""

# Those who help with the builds $2 of $1, as long as the build is shared with
# them and their account is not stopped. The owner's own row holds only what
# they are bringing.
HELPERS_SQL = f"""
    SELECT helper.market_id, helper.helper_account_id, helper.bringing
      FROM v3_private.haul_build_helper helper
      JOIN v3_identity.account member
        ON member.account_id = helper.helper_account_id AND member.account_state = 'ACTIVE'
     WHERE helper.owner_account_id = $1::uuid AND helper.market_id = ANY($2::bigint[])
       AND EXISTS (
            SELECT 1 FROM v3_private.haul_build_share share
             WHERE share.owner_account_id = helper.owner_account_id AND share.market_id = helper.market_id
               AND (helper.helper_account_id = helper.owner_account_id OR {_lets_in('helper.helper_account_id')}))
     ORDER BY helper.market_id, helper.helper_account_id
"""

# The newest reading by each account of the one site asked about beside it, and
# no other reading of theirs.
NEWEST_OF_SQL = """
    SELECT asked.account_id, newest.market_id, newest.read_at, newest.progress, newest.complete, newest.failed,
           newest.needs
      FROM unnest($1::uuid[], $2::bigint[]) AS asked(account_id, market_id)
     CROSS JOIN LATERAL (
            SELECT reading.market_id, reading.read_at, reading.progress, reading.complete, reading.failed, reading.needs
              FROM v3_private.haul_site_reading reading
             WHERE reading.owner_account_id = asked.account_id AND reading.market_id = asked.market_id
             ORDER BY reading.read_at DESC LIMIT 1) newest
"""

AUDIENCE_SQL = """
    SELECT share.owner_account_id, share.market_id, share.with_commander_id, commander.commander_name
      FROM unnest($1::uuid[], $2::bigint[]) AS asked(owner_account_id, market_id)
      JOIN v3_private.haul_build_share share
        ON share.owner_account_id = asked.owner_account_id AND share.market_id = asked.market_id
      LEFT JOIN v3_identity.commander ON commander.commander_id = share.with_commander_id
     ORDER BY share.shared_at, commander.commander_name, share.with_commander_id
"""

# The commanders of each account, the first to come to the site first.
COMMANDERS_SQL = """
    SELECT access.account_id, commander.commander_id, commander.commander_name, proof.subject AS journal_fid
      FROM v3_identity.account_commander_access access
      JOIN v3_identity.commander ON commander.commander_id = access.commander_id
      LEFT JOIN v3_identity.commander_external_identity proof
        ON proof.commander_id = commander.commander_id AND proof.provider = $2 AND proof.issuer = $3
     WHERE access.account_id = ANY($1::uuid[]) AND access.access_role = 'OWNER' AND access.revoked_at IS NULL
       AND commander.commander_state = 'ACTIVE'
     ORDER BY access.account_id, commander.created_at, commander.commander_id
"""


# -- reading ------------------------------------------------------------------------------


async def _newest_of(conn: Any, pairs: Sequence[tuple[uuid.UUID, int]]) -> dict[tuple[uuid.UUID, int], Mapping[str, Any]]:
    if not pairs:
        return {}
    return {(row["account_id"], row["market_id"]): row for row in await conn.fetch(
        NEWEST_OF_SQL, [account for account, _ in pairs], [market for _, market in pairs])}


def freshest(row: Mapping[str, Any], readings: Iterable[tuple[uuid.UUID, Optional[Mapping[str, Any]]]]) -> dict[str, Any]:
    """The site at the newest of its own row and the other members' readings
    given. ``read_by`` is the account whose docking that was, or None for the
    row's own. What the site is called stays the row's."""
    found = dict(row)
    found.setdefault("read_by", None)
    for account, reading in readings:
        if reading is not None and reading["read_at"] > found["read_at"]:
            found.update({name: reading[name] for name in FIGURES}, read_by=account)
    return found


async def with_helpers(conn: Any, owner_id: uuid.UUID, rows: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    """The owner's sites, each at the newest list that they or one who helps
    there has docked for, with its helpers beside it."""
    helpers: dict[int, list[Helper]] = {}
    if rows and await ready(conn):
        ticked = await conn.fetch(HELPERS_SQL, owner_id, [row["market_id"] for row in rows])
        newest = await _newest_of(conn, [(one["helper_account_id"], one["market_id"]) for one in ticked])
        for one in ticked:
            helpers.setdefault(one["market_id"], []).append(Helper(
                one["helper_account_id"], builds._json(one["bringing"]),
                newest.get((one["helper_account_id"], one["market_id"]))))
    found = []
    for row in rows:
        there = helpers.get(row["market_id"], [])
        found.append({**freshest(row, [(one.account_id, one.reading) for one in there if one.account_id != owner_id]),
                      "helpers": there})
    return found


async def shared_with(conn: Any, account_id: uuid.UUID, galaxy_schema: Optional[str]) -> dict[int, Shared]:
    """The builds other members share with this one, by market number: each as
    its owner's own list has it, or fresher if this member has docked there
    since. A build that is not in its owner's list (finished, failed, removed)
    is not here either."""
    if not await ready(conn):
        return {}
    markets: dict[uuid.UUID, set[int]] = {}
    for one in await conn.fetch(SHARED_WITH_SQL, account_id):
        markets.setdefault(one["owner_account_id"], set()).add(one["market_id"])
    found: dict[int, Shared] = {}
    for owner_id, wanted in markets.items():
        _, rows, claimed = await builds.listed(conn, owner_id, galaxy_schema)
        for row in rows:
            if claimed is None or row["standing_at"] is not None or row["market_id"] not in wanted:
                continue
            if row["market_id"] not in found:
                found[row["market_id"]] = Shared(owner_id, claimed.get(row["system_id64"]), row)
    own = await _newest_of(conn, [(account_id, market) for market in found])
    for (_, market), reading in own.items():
        one = found[market]
        found[market] = Shared(one.owner_id, one.owner_fid, freshest(one.row, [(account_id, reading)]))
    return {market: one for market, one in found.items() if not one.row["complete"] and not one.row["failed"]}


async def shared_between(conn: Any, account_id: uuid.UUID, since: datetime, until: datetime, most: int) -> list[int]:
    """The market numbers of the builds that others began to share with this
    member then, the newest first. Whether each is still being built is for
    ``shared_with`` to say."""
    if not await ready(conn):
        return []
    return [int(row["market_id"]) for row in await conn.fetch(SHARED_BETWEEN_SQL, account_id, since, until, most)]


def promises(row: Mapping[str, Any], now: datetime) -> list[Promise]:
    """What is still being brought to the site, by the rules above."""
    needs = {need["symbol"]: need for need in builds._json(row["needs"])}
    found = []
    for helper in row["helpers"]:
        read = helper.reading
        has = {need["symbol"]: int(need["provided"]) for need in builds._json(read["needs"])} if read is not None else {}
        for symbol, said in helper.bringing.items():
            at = datetime.fromisoformat(said["at"])
            if symbol not in needs or now >= at + BRINGING_LASTS:
                continue
            tonnes = int(said["tonnes"])
            if read is not None and read["read_at"] > at:
                tonnes -= max(0, has.get(symbol, 0) - int(said["provided"]))
            tonnes = min(tonnes, int(needs[symbol]["required"]) - int(needs[symbol]["provided"]))
            if tonnes > 0:
                found.append(Promise(symbol, helper.account_id, tonnes, at + BRINGING_LASTS))
    return found


def shown_name(name: Optional[str]) -> str:
    """A commander's name for other members: never the Frontier number that
    stands in for a name the site does not have yet."""
    text = (name or "").strip()
    return A_MEMBER if not text or text.startswith(PLACEHOLDER) else text


def _called(commanders: Sequence[Mapping[str, Any]], *, fid: Optional[str] = None,
            named: Collection[Any] = ()) -> str:
    """What the others call a member: the commander asked for by Frontier
    number, else the one the owner named, else the first."""
    for one in commanders:
        if fid is not None and one["journal_fid"] == fid:
            return shown_name(one["commander_name"])
    for one in commanders:
        if one["commander_id"] in named:
            return shown_name(one["commander_name"])
    return shown_name(commanders[0]["commander_name"]) if commanders else A_MEMBER


async def tell(conn: Any, account_id: uuid.UUID, sites: Sequence[Shared], now: datetime) -> dict[int, Told]:
    """What this member is told of each site beside its goods: their own (then
    ``owner_id`` is theirs) and the ones shared with them."""
    if not sites or not await ready(conn):
        return {}
    audience: dict[int, list[Mapping[str, Any]]] = {}
    for row in await conn.fetch(
            AUDIENCE_SQL, [one.owner_id for one in sites], [one.row["market_id"] for one in sites]):
        audience.setdefault(row["market_id"], []).append(row)
    brought = {one.row["market_id"]: promises(one.row, now) for one in sites}
    people = {one.owner_id for one in sites} | {one.row["read_by"] for one in sites if one.row["read_by"]}
    people |= {promise.account_id for some in brought.values() for promise in some}
    commanders: dict[uuid.UUID, list[Mapping[str, Any]]] = {}
    for row in await conn.fetch(COMMANDERS_SQL, list(people), PROVIDER, ISSUER):
        commanders.setdefault(row["account_id"], []).append(row)

    told = {}
    for one in sites:
        market = one.row["market_id"]
        let_in = audience.get(market, [])
        named = {row["with_commander_id"] for row in let_in if row["with_commander_id"] is not None}

        def name(who: uuid.UUID, one: Shared = one, named: Collection[Any] = named) -> Optional[str]:
            if who == account_id:
                return None
            if who == one.owner_id:
                return _called(commanders.get(who, []), fid=one.owner_fid)
            return _called(commanders.get(who, []), named=named)

        mine = one.owner_id == account_id
        told[market] = Told(
            mine=mine,
            owner_name=_called(commanders.get(one.owner_id, []), fid=one.owner_fid),
            read_by=name(one.row["read_by"] or one.owner_id),
            bringing=[Bringing(promise.symbol, name(promise.account_id), promise.tonnes, promise.until)
                      for promise in brought[market]],
            audience=Audience(any(row["with_commander_id"] is None for row in let_in),
                              [shown_name(row["commander_name"]) for row in let_in
                               if row["with_commander_id"] is not None]) if mine and let_in else None,
            helping=any(helper.account_id == account_id for helper in one.row["helpers"]))
    return told


# -- changing -----------------------------------------------------------------------------
#
# Each of these is run inside a transaction.

# After any change to who sees a build: those who no longer do help no longer,
# so that sharing it again later starts afresh.
TIDY_SQL = f"""
    DELETE FROM v3_private.haul_build_helper helper
     WHERE helper.owner_account_id = $1::uuid AND helper.market_id = $2::bigint
       AND NOT EXISTS (
            SELECT 1 FROM v3_private.haul_build_share share
             WHERE share.owner_account_id = helper.owner_account_id AND share.market_id = helper.market_id
               AND (helper.helper_account_id = helper.owner_account_id OR {_lets_in('helper.helper_account_id')}))
"""

# Holds the row that lets $3 in until the transaction ends, so that a build
# whose sharing is stopped at the same moment is left with nobody helping.
LET_IN_SQL = f"""
    SELECT 1 FROM v3_private.haul_build_share share
     WHERE share.owner_account_id = $1::uuid AND share.market_id = $2::bigint
       AND ($3::uuid = $1::uuid OR {_lets_in('$3::uuid')})
     LIMIT 1 FOR SHARE OF share
"""

# The members' commanders by a name, however its capitals are typed.
BY_NAME_SQL = """
    SELECT access.account_id, commander.commander_id
      FROM v3_identity.commander
      JOIN v3_identity.account_commander_access access
        ON access.commander_id = commander.commander_id AND access.access_role = 'OWNER' AND access.revoked_at IS NULL
      JOIN v3_identity.account member
        ON member.account_id = access.account_id AND member.account_state = 'ACTIVE'
     WHERE lower(commander.commander_name) = lower($1::text) AND commander.commander_state = 'ACTIVE'
"""


def typed_name(text: str) -> str:
    """A commander's name as somebody types it, without the title."""
    name = " ".join(text.split())
    return name[5:] if name[:5].lower() == "cmdr " else name


async def audience(conn: Any, owner_id: uuid.UUID, market_id: int) -> Audience:
    rows = await conn.fetch(AUDIENCE_SQL, [owner_id], [market_id])
    return Audience(any(row["with_commander_id"] is None for row in rows),
                    [shown_name(row["commander_name"]) for row in rows if row["with_commander_id"] is not None])


async def _one_of_theirs(conn: Any, owner_id: uuid.UUID, market_id: int, galaxy_schema: Optional[str]) -> None:
    _, rows, claimed = await builds.listed(conn, owner_id, galaxy_schema)
    row = next((row for row in rows if row["market_id"] == market_id), None)
    if row is None:
        raise Refused(404, "That is not one of your builds.")
    if row["standing_at"] is not None:
        raise Refused(409, "Its port has been seen standing, so it counts as finished. If it is not, dock there "
                           "again, then share it.")
    if claimed is None:
        raise Refused(409, "The site does not know which systems are yours yet. Press Send past journals in the "
                           "plugin once, then share it.")


async def share_with_all(conn: Any, owner_id: uuid.UUID, market_id: int, galaxy_schema: Optional[str]) -> None:
    await _one_of_theirs(conn, owner_id, market_id, galaxy_schema)
    await conn.execute(
        "INSERT INTO v3_private.haul_build_share (owner_account_id, market_id) VALUES ($1, $2) "
        "ON CONFLICT DO NOTHING", owner_id, market_id)
    await conn.execute(
        "DELETE FROM v3_private.haul_build_share "
        " WHERE owner_account_id = $1 AND market_id = $2 AND with_commander_id IS NOT NULL", owner_id, market_id)


async def share_with(conn: Any, owner_id: uuid.UUID, market_id: int, typed: str,
                     galaxy_schema: Optional[str]) -> None:
    """Share it with one commander more. No list of members is ever given, and
    a member who is stopped is not told from a name nobody has."""
    await _one_of_theirs(conn, owner_id, market_id, galaxy_schema)
    name = typed_name(typed)
    found = [] if not name or name.startswith(PLACEHOLDER) else await conn.fetch(BY_NAME_SQL, name)
    if not found:
        raise Refused(404, "No member here has a commander of that name. Check the spelling.")
    if any(row["account_id"] == owner_id for row in found):
        raise Refused(409, "That is you.")
    if len(found) > 1:
        raise Refused(409, "More than one member has a commander of that name, so it was not shared.")
    if len((await audience(conn, owner_id, market_id)).names) >= MAX_NAMES:
        raise Refused(409, "A build can be shared with %d commanders at most." % MAX_NAMES)
    await conn.execute(
        "INSERT INTO v3_private.haul_build_share (owner_account_id, market_id, with_commander_id) "
        "VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", owner_id, market_id, found[0]["commander_id"])
    await conn.execute(
        "DELETE FROM v3_private.haul_build_share "
        " WHERE owner_account_id = $1 AND market_id = $2 AND with_commander_id IS NULL", owner_id, market_id)
    await conn.execute(TIDY_SQL, owner_id, market_id)


async def unshare_with(conn: Any, owner_id: uuid.UUID, market_id: int, name: str) -> None:
    """Stop sharing it with one commander, by the name it is listed under."""
    rows = await conn.fetch(AUDIENCE_SQL, [owner_id], [market_id])
    gone = [row["with_commander_id"] for row in rows if row["with_commander_id"] is not None
            and shown_name(row["commander_name"]).casefold() == typed_name(name).casefold()]
    await conn.execute(
        "DELETE FROM v3_private.haul_build_share "
        " WHERE owner_account_id = $1 AND market_id = $2 AND with_commander_id = ANY($3::uuid[])",
        owner_id, market_id, gone)
    await conn.execute(TIDY_SQL, owner_id, market_id)


async def stop(conn: Any, owner_id: uuid.UUID, market_id: int) -> None:
    """Share it with nobody. Nothing is left of who helped, or with what."""
    await conn.execute(
        "DELETE FROM v3_private.haul_build_share WHERE owner_account_id = $1 AND market_id = $2",
        owner_id, market_id)
    await conn.execute(TIDY_SQL, owner_id, market_id)


async def _place(conn: Any, account_id: uuid.UUID, market_id: int,
                 galaxy_schema: Optional[str]) -> tuple[uuid.UUID, Mapping[str, Any]]:
    """Whose shared build it is, and the site as this member sees it: a build
    of their own that they share, or one that is shared with them."""
    if await conn.fetchval(LET_IN_SQL, account_id, market_id, account_id):
        _, rows, _ = await builds.listed(conn, account_id, galaxy_schema)
        for row in rows:
            if row["market_id"] == market_id and row["standing_at"] is None:
                return account_id, row
    one = (await shared_with(conn, account_id, galaxy_schema)).get(market_id)
    if one is not None and await conn.fetchval(LET_IN_SQL, one.owner_id, market_id, account_id):
        return one.owner_id, one.row
    raise Refused(404, "No such build is shared with you.")


async def _help(conn: Any, owner_id: uuid.UUID, market_id: int, account_id: uuid.UUID) -> None:
    await conn.execute(
        "INSERT INTO v3_private.haul_build_helper (owner_account_id, market_id, helper_account_id) "
        "VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", owner_id, market_id, account_id)


async def tick(conn: Any, account_id: uuid.UUID, market_id: int, on: bool, galaxy_schema: Optional[str]) -> None:
    """Tick a build shared with the member, or untick it. Unticking is never
    refused, and takes back what they said they were bringing."""
    if not on:
        await conn.execute(
            "DELETE FROM v3_private.haul_build_helper "
            " WHERE helper_account_id = $1 AND market_id = $2 AND owner_account_id <> $1", account_id, market_id)
        return
    owner_id, _ = await _place(conn, account_id, market_id, galaxy_schema)
    if owner_id != account_id:
        await _help(conn, owner_id, market_id, account_id)


async def bring(conn: Any, account_id: uuid.UUID, market_id: int, symbol: str, tonnes: int, now: datetime,
                galaxy_schema: Optional[str]) -> int:
    """Say how much of a good the member is bringing to a shared build: at most
    what the site still needs. Nothing takes it back, and is never refused.
    Gives the tonnes kept."""
    if tonnes <= 0:
        await conn.execute(
            "UPDATE v3_private.haul_build_helper SET bringing = bringing - $3::text "
            " WHERE helper_account_id = $1 AND market_id = $2", account_id, market_id, symbol)
        return 0
    return (await bring_all(conn, account_id, market_id, {symbol: tonnes}, now, galaxy_schema))[symbol]


async def bring_all(conn: Any, account_id: uuid.UUID, market_id: int, goods: Mapping[str, int], now: datetime,
                    galaxy_schema: Optional[str]) -> dict[str, int]:
    """The same for several goods at once, by their symbols. One the site needs
    no more of is left out, and it is refused when that is all of them. What
    they are bringing of other goods stays. Gives the tonnes kept of each."""
    owner_id, row = await _place(conn, account_id, market_id, galaxy_schema)
    needs = {need["symbol"]: need for need in builds._json(row["needs"])
             if need["symbol"] in goods and int(need["required"]) > int(need["provided"])}
    if not needs:
        raise Refused(409, "The site needs no more of that.")
    await _help(conn, owner_id, market_id, account_id)
    said = builds._json(await conn.fetchval(
        "SELECT bringing FROM v3_private.haul_build_helper "
        " WHERE owner_account_id = $1 AND market_id = $2 AND helper_account_id = $3 FOR UPDATE",
        owner_id, market_id, account_id))
    kept = {name: one for name, one in said.items() if now < datetime.fromisoformat(one["at"]) + BRINGING_LASTS}
    for symbol, need in needs.items():
        kept[symbol] = {"tonnes": min(goods[symbol], int(need["required"]) - int(need["provided"])),
                        "provided": int(need["provided"]), "at": now.isoformat()}
    await conn.execute(
        "UPDATE v3_private.haul_build_helper SET bringing = $4::jsonb "
        " WHERE owner_account_id = $1 AND market_id = $2 AND helper_account_id = $3",
        owner_id, market_id, account_id, kept)
    return {symbol: kept[symbol]["tonnes"] for symbol in needs}
