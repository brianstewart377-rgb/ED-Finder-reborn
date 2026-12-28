"""An evening of play, for tests/test_an_evening.py: what the game writes, the PCs it
is written on, the site they send to, and the plain truth of it all beside them.

  * ``Evening`` is what happens: ``e.jump("One", "far")``, ``e.sample(...)``,
    ``e.wait(20)``. Each writes the game's own lines to the journal of the PC that
    commander plays on, and notes in one or two words what each line means.
  * ``PC`` is one PC with EDMC and the plugin's REAL code (apps/edmc-plugin/EDFinder):
    it follows the journal files, sends, and asks, by the clock that the test holds.
  * ``Site`` is the real API with the real database; ``Nowhere`` takes its place where
    there is none, and checks only that what is sent is what the API takes.
  * ``Line`` is one line of a journal with its meaning. The site has it once a door of
    the API has taken it (``came``). What the pages must say then is worked out from
    these alone, by the few functions at the end, and with nothing of the API's.

The lines are ones the game wrote (tests/fixtures/journal, haul and eddn_bodies),
CHANGED to another time, place or good; there is no real jump or start of a session
in this repo, so those are PUT TOGETHER from the fields the game writes. The systems
are the twelve real ones most database tests stand on, called here by what they are
for ("home", "far"), and no message names one. The commanders are made up.
"""
from __future__ import annotations

import asyncio
from collections import Counter
import datetime as dt
import hashlib
import json
import math
import os
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Optional
import uuid
import zipfile

from edfinder_api import main  # noqa: F401 (all of the API is loaded, for the clock)
from edfinder_api.journal.event_contract import JOURNAL_EVENT_ALLOWLIST, JOURNAL_READER
from tests.helpers import my_journal as j
from tests.helpers.held_clock import HeldClock
from tests.test_carrier_place import ASKED, JUMPED, stats
from tests.test_edmc_plugin import FakeConfig, loadouts, plugin
from tests.test_haul_carrier import CARRIER, transfer
from tests.test_plugin_events import depot_lists, docked_at, on_the_site, the_site

ROOT = Path(__file__).resolve().parents[2]
ADDRESS = "https://ed-finder.test"
STARTS = dt.datetime(2026, 12, 20, 18, 0, tzinfo=dt.timezone.utc)

# -- the places -------------------------------------------------------------------------

# What each system is for here, and its number.
SYSTEMS = {"home": 7780836610810, "market": 10477373803, "other market": 164098653, "near": 5076786292249,
           "far": 3754967435947, "farther": 158872029}
CALLED = {number: name for name, number in SYSTEMS.items()}
# Two real stations that buy samples and scans, by their market numbers.
STATIONS = {"market": ("Abraham Lincoln", 128016640), "other market": ("Dawes Hub", 128129272)}
CALLSIGN = "AAA-000"


def _records() -> dict[str, dict]:
    with zipfile.ZipFile(ROOT / "tests/fixtures/ratings_v4_sources/spansh-system-dumps.zip") as dumps:
        return {name: json.loads(dumps.read("%d.json" % number))["system"] for name, number in SYSTEMS.items()}


RECORDS = _records()


def spot(system: str) -> list[float]:
    return [RECORDS[system]["coords"][axis] for axis in "xyz"]


def at_system(system: str) -> dict:
    return {"StarSystem": RECORDS[system]["name"], "SystemAddress": SYSTEMS[system]}


def planets(system: str) -> list[tuple]:
    """Its planets to land on, as tests/helpers/my_journal.py names a place."""
    name = RECORDS[system]["name"]
    return [(str(SYSTEMS[system]), body["bodyId"], name, body["name"].removeprefix(name).strip() or "1")
            for body in RECORDS[system]["bodies"] if body.get("isLandable")]


def star(system: str) -> tuple:
    name = RECORDS[system]["name"]
    return str(SYSTEMS[system]), next(body["bodyId"] for body in RECORDS[system]["bodies"] if body.get("mainStar")), name, "A"


# What a sample pays by the game's own sale; four times more on top for the first.
SPECIES = ("Stratum Tectonicas", "Frutexa Acus", "Concha Labiata", "Tubus Compagibus", "Osseus Spiralis", "Tussock Cultro")
PAYS = {one: j.sold_entry(one)["Value"] for one in SPECIES}

# -- the truth ----------------------------------------------------------------------------

# The doors of the API that a line can come in by.
HAUL, JOURNAL, PLACE = "haul", "journal", "place"


@dataclass(eq=False)
class Line:
    """One line of the game's, whose it is, and what it means."""
    at: dt.datetime
    who: str
    pc: str
    line: dict
    # ("is in", system), ("sampled", species, place, credits), ...
    means: tuple[tuple, ...]
    print: str = ""
    # When each door took it, and which of them is to have it by itself.
    came: dict[str, dt.datetime] = field(default_factory=dict)
    due: set[str] = field(default_factory=set)
    # It came in a journal that was uploaded by hand.
    by_hand: bool = False
    # The journal it is in.
    file: str = ""


# -- the site ---------------------------------------------------------------------------------


class Nowhere:
    """No site: what the plugin sends is held to what the API takes, and thrown away."""
    has_pages = False

    def __init__(self) -> None:
        self.down = False
        self.accounts: dict[str, Any] = {}

    def member(self, account: str, commanders: dict[str, str]) -> None:
        self.accounts[account] = uuid.uuid4()

    def key(self, account: str, name: str) -> tuple[str, str]:
        return str(uuid.uuid4()), "edfp_%s_%s" % (account, name)

    def cancel(self, account: str, key_id: str) -> None:
        pass

    def restart(self) -> None:
        pass

    def post(self, address: str, body: dict, secret: str) -> Any:
        from edfinder_api.routers import plugin_events, plugin_journal, plugin_position

        if address == plugin.ADDRESS:
            taken: Any = plugin_events.PluginBatch(**body).events
        elif address == plugin.JOURNAL_ADDRESS:
            lines = [one.model_dump() for one in plugin_journal.PluginJournalLines(**body).events]
            taken, reasons = plugin_journal.readable(lines)
            assert not reasons, reasons
        elif address == plugin.PLACE_ADDRESS:
            plugin_position.PluginPosition(**body)
            return 200, {"kept": True}
        else:
            return 404
        return 200, {"received": len(taken), "kept": len(taken), "repeated": 0, "left_for_later": 0, "refused": 0,
                     "reasons": []}

    def page(self, account: str, method: str, path: str, body: Any = None) -> tuple[int, Any]:
        return 0, None


class Site:
    """The API's own addresses on the test database, asked one at a time."""
    has_pages = True

    def __init__(self, connection: Any, monkeypatch: Any, clock: HeldClock):
        from edfinder_api.auth import AuthenticatedUser
        from edfinder_api.config import settings
        from edfinder_api.routers import (
            changes, exobiology, exobiology_samples, haul, last_visit, member_marks, my_route, plugin_events, plugin_journal,
            plugin_keys, plugin_position, plugin_tracker, v3_journal)

        self.connection, self.monkeypatch, self.clock = connection, monkeypatch, clock
        self.routers = (changes, exobiology, exobiology_samples, haul, last_visit, member_marks, my_route, plugin_events,
                        plugin_journal, plugin_keys, plugin_position, plugin_tracker, v3_journal)
        self.origin = settings.cors_origins.split(",")[0].strip().rstrip("/")
        self.accounts: dict[str, uuid.UUID] = {}
        self.down = False
        self.runner = asyncio.Runner()
        self.client: Any = None
        self.pool: Any = None

        async def who_is_asking(request: Any, *, lately: bool = False) -> Any:
            account = self.accounts.get(request.headers.get("X-Test-Account", ""))
            request.state.member = account
            return account and AuthenticatedUser(account_id=account, commander_name=None, is_owner=False,
                                                 recent_auth_at=clock.now, session_id=uuid.uuid4())
        for module in self.routers:
            if hasattr(module, "get_request_user"):
                monkeypatch.setattr(module, "get_request_user", who_is_asking)
        self.restart()

    def restart(self) -> None:
        """The API started once more: what it kept in memory is gone."""
        from fastapi import FastAPI
        import httpx
        from edfinder_api import changes, playing
        from edfinder_api.config import limiter
        from edfinder_api.deps import get_pool
        from edfinder_api.haul import heard, tracker
        from edfinder_api.journal import store

        self.close()
        for name in ("_berths", "_boxes"):
            self.monkeypatch.setattr(heard, name, {})
        self.monkeypatch.setattr(tracker.kept, "clock", self.clock.seconds)
        tracker.kept.members.clear()
        self.monkeypatch.setattr(changes, "START", uuid.uuid4().hex[:12])
        self.monkeypatch.setattr(changes, "_counts", {})
        self.monkeypatch.setattr(changes, "_everybodys", Counter())
        store.kept_today.forget()
        for name in ("_seats", "_flying"):
            self.monkeypatch.setattr(playing, name, {})
        self.monkeypatch.setattr(playing, "_started", self.clock.now)
        app = FastAPI()
        app.state.limiter = limiter
        for module in self.routers:
            app.include_router(module.router)
        self.pool = self.runner.run(self._pool())
        app.dependency_overrides[get_pool] = lambda: self.pool
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://evening.test")

    async def _pool(self) -> Any:
        """Set up as the running API sets its own up, and on the test's clock."""
        import asyncpg
        from psycopg.conninfo import conninfo_to_dict
        from edfinder_api.main import connection_settings, init_connection
        from tests.helpers.held_clock import SEARCH_PATH

        where = conninfo_to_dict(os.environ["RATINGS_V4_VALIDATION_DATABASE_URL"])
        return await asyncpg.create_pool(
            host=where.get("host"), port=int(where.get("port", 5432)), user=where.get("user"),
            password=where.get("password"), database=self.connection.info.dbname, min_size=1, max_size=2,
            statement_cache_size=0, init=init_connection,
            server_settings={**connection_settings("evening_test"), "search_path": SEARCH_PATH})

    def close(self) -> None:
        if self.pool is not None:
            async def shut() -> None:
                await self.client.aclose()
                await self.pool.close()
            self.runner.run(shut())
            self.pool = None

    def end(self) -> None:
        self.close()
        self.runner.close()

    def member(self, account: str, commanders: dict[str, str]) -> None:
        """A member with these commanders, by FID, linked as Frontier's sign-in links them."""
        from edfinder_api.journal.commanders import ISSUER, associate_verified_commander

        number = self.accounts[account] = uuid.uuid4()

        async def link() -> None:
            async with self.pool.acquire() as conn, conn.transaction():
                await conn.execute("INSERT INTO v3_identity.account (account_id) VALUES ($1)", number)
                for fid, name in commanders.items():
                    await associate_verified_commander(conn, account_id=number, issuer=ISSUER, fid=fid,
                                                       verified_at=self.clock.now, commander_name=name)
        self.runner.run(link())

    def key(self, account: str, name: str) -> tuple[str, str]:
        from edfinder_api.haul import keys

        async def make() -> tuple[str, str]:
            async with self.pool.acquire() as conn, conn.transaction():
                row, secret = await keys.make_key(conn, self.accounts[account], name)
            return str(row["plugin_key_id"]), secret
        return self.runner.run(make())

    def cancel(self, account: str, key_id: str) -> None:
        assert self.page(account, "DELETE", "/api/v1/plugin/keys/" + key_id)[0] == 204

    def ask(self, method: str, path: str, body: Any, headers: dict[str, str]) -> Any:
        return self.runner.run(self.client.request(method, path, json=body, headers=headers))

    def post(self, address: str, body: dict, secret: str) -> Any:
        """As the plugin asks (edfinder_wiring.py, ``_answer``)."""
        if self.down:
            raise ConnectionError("the site is down")
        answer = self.ask("POST", address, body, {"Authorization": "Bearer " + secret})
        return (200, answer.json()) if answer.status_code == 200 else answer.status_code

    def page(self, account: str, method: str, path: str, body: Any = None) -> tuple[int, Any]:
        """As a page asks for a signed-in member."""
        answer = self.ask(method, path, body, {"X-Test-Account": account, "Origin": self.origin})
        return answer.status_code, answer.json() if answer.content else None


# -- a PC -----------------------------------------------------------------------------------------


class Stopping:
    """Stands in for the event that the plugin's sender waits on between two tries: it
    waits by the test's clock."""

    def __init__(self, clock: HeldClock):
        self.clock, self.until = clock, 0.0

    def is_set(self) -> bool:
        return False

    def wait(self, seconds: float = 0.0) -> bool:
        self.until = self.clock.seconds() + seconds
        return False


class PC:
    """One PC with EDMC. ``explores``, ``tells`` and ``carrier`` are the plugin's boxes, and with
    ``window`` its small window of what the builds need is open."""

    def __init__(self, e: Evening, name: str, account: str, folder: Path, explores: bool = False, tells: bool = False,
                 carrier: bool = False, window: bool = False):
        self.e, self.name, self.account, self.folder = e, name, account, folder
        folder.mkdir()
        self.key_id, secret = e.site.key(account, name)
        self.live = True
        self.config = FakeConfig(**{plugin.KEY_SETTING: secret, "edfinder_tracker_open": "yes" if window else "no",
                                    "edfinder_tracker_builds": "all"})
        plugin.ExploreChoice(lambda: self.config).choose(explores)
        plugin.PlaceChoice(lambda: self.config).choose(tells)
        plugin.CarrierChoice(lambda: self.config).choose(carrier)
        # Since when the box for exploration is as it is.
        self.ticked_at = e.clock.now
        # Who plays here now, and the file it is written to.
        self.plays: Optional[str] = None
        self.file: Optional[Path] = None
        self.asleep = False
        # When something was last in the way of sending, and what the window has said.
        self.trouble: Optional[dt.datetime] = None
        self.said: list[str] = []
        # How many of these the test has looked at.
        self.read = 0
        # What it sent last to each address.
        self.sent: dict[str, dict] = {}
        self.open = False
        self.start_edmc()

    # -- EDMC

    def start_edmc(self) -> None:
        clock = self.e.clock

        def settings() -> tuple[str, str]:
            return self.config.get_str(plugin.KEY_SETTING) or "", ADDRESS

        def config() -> FakeConfig:
            return self.config
        self.sender = plugin.Sender(self.post, settings, self.said.append, plugin.PlaceChoice(config), clock=clock.seconds,
                                    explore=plugin.ExploreChoice(config), carrier=plugin.CarrierChoice(config), kept=plugin.Taken(config))
        self.sender.stopping = Stopping(clock)
        self.follower = plugin.Follower(lambda: self.folder, self.sender, clock=clock.seconds)
        self.route = plugin.route.Route(self.post, settings, plugin.safe_address, config, lambda: self.plays is not None,
                                  clock=clock.seconds, now=clock.seconds, explores=lambda: self.explores)
        self.window = plugin.tracker.Tracker(self.post, settings, plugin.safe_address, lambda: self.folder, plugin.tracker.Choices(config),
                                     clock=clock.seconds, say_time=lambda: "", running=lambda: self.plays is not None)
        self.open = True
        if self.plays is not None:
            self.hears({"event": "StartUp"})
        # It reads the files written to in the last two hours, from their start.
        lately = {one.file for one in self.e.lines if clock.now - one.at < dt.timedelta(hours=2)}
        for one in self.e.lines:
            if one.pc == self.name and one.file in lately:
                one.due |= self.doors(one)
        self.only_the_newest_place()

    def close_edmc(self) -> None:
        self.open = False
        for one in self.e.lines:
            if one.pc == self.name:
                one.due.clear()

    def only_the_newest_place(self) -> None:
        """Of where each commander is, the plugin sends no other."""
        told = [one for one in self.e.lines if one.pc == self.name and PLACE in one.due]
        for at, one in enumerate(told):
            if any(later.who == one.who for later in told[at + 1:]):
                one.due.discard(PLACE)

    def hears(self, line: dict) -> None:
        """What EDMC hands the plugin of a line, with its own account of the ship."""
        if self.open and self.plays is not None:
            state = self.e.pilots[self.plays].state()
            self.route.entry(line, state)
            self.window.entry(line, state)

    def tick(self) -> None:
        """What the plugin's threads do by now."""
        if self.asleep or not self.open:
            return
        self.follower.look()
        if self.e.clock.seconds() >= self.sender.stopping.until:
            self.sender.one_round()
        self.route.one_round()
        self.window.one_round()

    def post(self, url: str, body: dict, key: str) -> Any:
        body = json.loads(json.dumps(body))
        self.sent[url.removeprefix(ADDRESS)] = body
        try:
            answer = self.e.site.post(url.removeprefix(ADDRESS), body, key)
        except ConnectionError:
            self.trouble = self.e.clock.now
            raise
        self.e.took(self, url.removeprefix(ADDRESS), body, answer)
        return answer

    # -- the game

    def writes(self, one: Line) -> None:
        text = json.dumps(one.line, separators=(", ", ":"))
        one.print = hashlib.sha256(text.encode()).hexdigest()
        assert self.file is not None
        one.file = self.file.name
        with self.file.open("ab") as file:
            file.write(text.encode() + b"\r\n")
        os.utime(self.file, (self.e.clock.seconds(),) * 2)
        if self.open:
            one.due |= self.doors(one)
            self.only_the_newest_place()
            self.hears(one.line)

    def doors(self, one: Line) -> set[str]:
        """Where the plugin sends this line by itself, as the boxes are now."""
        kind, found = one.line["event"], set()
        if not self.live:
            return found
        if kind in plugin.KINDS or (kind in plugin.CARRIER_WHERE and self.config.get_str(plugin.CARRIER_SETTING) == "yes"):
            found.add(HAUL)
        if kind in plugin.EXPLORED and self.explores:
            found.add(JOURNAL)
        if kind in plugin.ARRIVED and self.config.get_str(plugin.PLACE_SETTING) == "yes":
            found.add(PLACE)
        return found

    @property
    def explores(self) -> bool:
        return self.config.get_str(plugin.EXPLORE_SETTING) == "yes"


# -- the commanders ---------------------------------------------------------------------------------


@dataclass
class Pilot:
    """A commander, as they are in the game at this moment."""
    name: str
    fid: str
    account: str
    system: str = "market"
    # The market they are docked at: a station's, "site" or "carrier". None in space.
    dock: Optional[str] = "market"
    pc: Optional[str] = None
    # Where they played last.
    last_pc: Optional[str] = None
    on_foot: bool = False
    hold: dict[str, int] = field(default_factory=dict)
    # The stops sent to them that are ahead.
    stops: list[str] = field(default_factory=list)
    behind: int = 0

    def market(self) -> Optional[int]:
        if self.dock is None:
            return None
        return {"site": THE_SITE["id"], "carrier": CARRIER}.get(self.dock) or STATIONS[self.dock][1]

    def state(self) -> dict:
        """EDMC's own account."""
        return {"FID": self.fid, "Cargo": dict(self.hold), "CargoCapacity": 784, "IsDocked": self.dock is not None,
                "MarketID": self.market(), "SystemAddress": SYSTEMS[self.system], "OnFoot": self.on_foot}


THE_SITE = the_site()
# The list with the most still to deliver, as the game wrote it.
NEEDS = max(depot_lists(), key=lambda one: sum(good["RequiredAmount"] - good["ProvidedAmount"]
                                               for good in one["ResourcesRequired"]))


def symbol(name: str) -> str:
    """ "$aluminium_name;" -> "aluminium"."""
    return name.removeprefix("$").removesuffix("_name;").lower()


# -- what happens -----------------------------------------------------------------------------------------


class Evening:
    # How long the plugin may take with a line by design: exploration goes every two
    # minutes. And how long after something was in the way it tries again at last.
    LATE = dt.timedelta(minutes=3)
    AFTER_TROUBLE = dt.timedelta(minutes=9)

    def __init__(self, site: Any, clock: HeldClock, folder: Path, number: int = 0,
                 check: Callable[[Evening], None] = lambda e: None):
        self.site, self.clock, self.folder, self.check = site, clock, folder, check
        self.lines: list[Line] = []
        self.steps: list[str] = []
        self.pcs: dict[str, PC] = {}
        self.me, self.them = "me %d" % number, "them %d" % number
        first = 1000 + number * 10
        self.pilots = {who: Pilot("Test Commander " + who, "F%d" % (first + at), self.them if who == "Three" else self.me)
                       for at, who in enumerate(("One", "Two", "Three"), start=1)}
        for account in (self.me, self.them):
            site.member(account, {one.fid: one.name for one in self.pilots.values() if one.account == account})
        # What is delivered at the building site, in all.
        self.provided = {symbol(good["Name"]): good["ProvidedAmount"] for good in NEEDS["ResourcesRequired"]}
        self.on_carrier: dict[str, int] = {}
        self.carrier_in: Optional[str] = None
        self.marks: dict[str, dict[str, str]] = {self.me: {}, self.them: {}}
        self.said_nothing: dict[str, list[dt.datetime]] = {}
        # Why the site did not take a line.
        self.refused: list[str] = []
        # What the other member's pages said after the step before, and what they could do.
        self.theirs: dict[str, Any] = {}
        self.let_in: list[str] = []
        # What the member's pages answered, at this step; and at the one before, with the counters.
        self.answers: dict[str, Any] = {}
        self.before: dict[str, tuple[Any, Any]] = {}
        self.visit = Visit()
        # Since when each of them plays, or does not, as far as their PC could say; and the site.
        self.changed = dict.fromkeys(self.pilots, clock.now)
        self.site_started = clock.now

    def pc(self, name: str, account: Optional[str] = None, **boxes: bool) -> PC:
        self.pcs[name] = PC(self, name, account or self.me, self.folder / name.replace(" ", "-"), **boxes)
        return self.pcs[name]

    # -- time

    def on(self, seconds: float) -> None:
        """Time goes by, and the plugins do their work every five seconds for a quarter
        of a minute after something was written, and then every half minute. In the middle
        of a long time every two: nothing is new for them there."""
        left, quick = seconds, 3
        while left > 0:
            middle = seconds - left >= 180 and left >= 300
            step = min(left, 5.0 if quick > 0 else 120.0 if middle else 30.0)
            quick, left = quick - 1, left - step
            self.clock.on(step)
            for pc in self.pcs.values():
                pc.tick()

    def wait(self, minutes: float) -> None:
        self.on(minutes * 60)
        self.look("%g minutes go by" % minutes)

    def look(self, what: str) -> None:
        self.steps.append(what)
        self.check(self)

    # -- a line of the game's

    def writes(self, who: str, line: dict, *means: tuple) -> Line:
        pilot = self.pilots[who]
        assert pilot.pc is not None, "%s does not play" % who
        one = Line(self.clock.now, who, pilot.pc, {"timestamp": self.clock.text(), **{
            key: value for key, value in line.items() if key != "timestamp"}}, means)
        self.lines.append(one)
        self.pcs[pilot.pc].writes(one)
        return one

    def took(self, pc: PC, address: str, body: dict, answer: Any) -> None:
        """The site has answered the plugin: what it took, it has from now on."""
        status, told = answer if isinstance(answer, tuple) else (answer, None)
        if status != 200:
            return
        mine = [one for one in self.lines if self.pilots[one.who].fid == body.get("fid")]
        if address == plugin.ADDRESS:
            self.refused += told["reasons"]
            sent = {(event["timestamp"], event["event"]) for event in body["events"]}
            got = [one for one in mine if (one.line["timestamp"], one.line["event"]) in sent]
            door = HAUL
        elif address == plugin.JOURNAL_ADDRESS:
            self.refused += told["reasons"]
            prints = {event["source_record_hash"] for event in body["events"]}
            got, door = [one for one in mine if one.print in prints], JOURNAL
        elif address == plugin.PLACE_ADDRESS:
            got, door = [one for one in mine if one.line["timestamp"] == body["at"] and one.line["event"] in plugin.ARRIVED], PLACE
        else:
            return
        for one in got:
            one.came.setdefault(door, self.clock.now)

    # -- the game is started and closed

    def play(self, who: str, pc: str) -> None:
        """Start the game on a PC, with whoever played there gone."""
        pilot, machine = self.pilots[who], self.pcs[pc]
        for other in (machine.plays, who):
            if other is not None and self.pilots[other].pc is not None:
                self.stop(other, look=False)
                self.on(90)
        pilot.pc, machine.plays = pc, who
        self.changed[who] = self.clock.now
        machine.file = machine.folder / ("Journal.%s.01.log" % self.clock.now.strftime("%Y-%m-%dT%H%M%S"))
        self.writes(who, {"event": "Fileheader", "part": 1, "language": "English/UK", "Odyssey": True,
                          "gameversion": "4.2.0.0", "build": "r312744/r0 "})
        self.writes(who, {"event": "Commander", "FID": pilot.fid, "Name": pilot.name})
        self.on(5)
        self.writes(who, {"event": "LoadGame", "FID": pilot.fid, "Commander": pilot.name, "Ship": "Type9", "ShipID": 7,
                          "GameMode": "Open", "Credits": 1000, "Loan": 0}, ("plays",))
        self._where(who)
        self.writes(who, {**loadouts()[1], "event": "Loadout"})
        self.on(20)
        self.look("%s plays on the %s" % (who, pc))

    def _where(self, who: str) -> None:
        """The line the game writes when a commander is put somewhere."""
        pilot = self.pilots[who]
        docked = {"StationName": self._station(pilot), "StationType": self._kind(pilot),
                  "MarketID": pilot.market()} if pilot.dock else {}
        means: list[tuple] = [("is in", pilot.system)]
        if pilot.dock == "carrier":
            means.append(("carrier is in", pilot.system))
        self.writes(who, {"event": "Location", "Docked": pilot.dock is not None, **docked,
                          **at_system(pilot.system), "StarPos": spot(pilot.system)}, *means)

    @staticmethod
    def _station(pilot: Pilot) -> str:
        return {"site": THE_SITE["name"], "carrier": CALLSIGN}.get(pilot.dock or "") or STATIONS[pilot.dock or ""][0]

    @staticmethod
    def _kind(pilot: Pilot) -> str:
        return {"site": "".join(THE_SITE["type"].split()), "carrier": "FleetCarrier"}.get(pilot.dock or "", "Orbis")

    def stop(self, who: str, look: bool = True, a_word: bool = True) -> None:
        """The game writes that it ends, unless it has crashed."""
        pilot = self.pilots[who]
        if a_word:
            self.writes(who, {"event": "Shutdown"})
        machine = self.pcs[pilot.pc or ""]
        machine.plays, pilot.last_pc, pilot.pc = None, pilot.pc, None
        self.changed[who] = self.clock.now
        self.on(20)
        if look:
            self.look("%s closes the game" % who)

    # -- flying

    def leave(self, who: str) -> None:
        """Off the pad, if they are on one."""
        pilot = self.pilots[who]
        pilot.on_foot = False
        if pilot.dock is None:
            return
        market, station = pilot.market(), self._station(pilot)
        bought = pilot.stops and pilot.stops[0] == pilot.dock
        self.writes(who, {"event": "Undocked", "StationName": station, "MarketID": market})
        pilot.dock = None
        if bought:
            pilot.stops, pilot.behind = pilot.stops[1:], pilot.behind + 1
        self.on(10)

    def jump(self, who: str, system: str) -> None:
        pilot = self.pilots[who]
        self.leave(who)
        self.on(60)
        length = math.dist(spot(pilot.system), spot(system))
        pilot.system = system
        self.writes(who, {"event": "FSDJump", **at_system(system), "StarPos": spot(system), "JumpDist": round(length, 3),
                          "FuelUsed": 1.9, "FuelLevel": 14.1}, ("is in", system))
        self.on(10)
        self.scan(who, star(system), j.STAR, look=False)
        self.on(20)
        self.look("%s jumps to %s" % (who, system))

    def dock(self, who: str, where: str) -> None:
        """At the station of the system they are in, at the building site, or on the carrier."""
        pilot = self.pilots[who]
        self.leave(who)
        self.on(120)
        pilot.dock = where
        if where == "site":
            self.writes(who, docked_at(THE_SITE, self.clock.text()))
            self.on(2)
            self._the_list(who)
        elif where == "carrier":
            self.writes(who, {"event": "Docked", "StationName": CALLSIGN, "StationType": "FleetCarrier",
                              **at_system(pilot.system), "MarketID": CARRIER}, ("carrier is in", pilot.system))
        else:
            self.writes(who, {"event": "Docked", "StationName": self._station(pilot), "StationType": "Orbis",
                              **at_system(pilot.system), "MarketID": pilot.market()})
        self.on(20)
        self.look("%s docks at the %s" % (who, where if where in ("site", "carrier") else "station"))

    # -- the building site

    def _the_list(self, who: str) -> None:
        line = on_the_site(NEEDS, THE_SITE, self.clock.text())
        for good in line["ResourcesRequired"]:
            good["ProvidedAmount"] = self.provided[symbol(good["Name"])]
        line["ConstructionProgress"] = round(sum(self.provided.values()) / sum(
            good["RequiredAmount"] for good in line["ResourcesRequired"]), 6)
        left = {symbol(good["Name"]): good["RequiredAmount"] - good["ProvidedAmount"] for good in line["ResourcesRequired"]}
        self.writes(who, line, ("still needs", {name: tonnes for name, tonnes in left.items() if tonnes}),
                    ("is in", self.pilots[who].system))

    def claim(self, who: str) -> None:
        self.writes(who, {"event": "ColonisationSystemClaim", **at_system("home")}, ("claims", "home"))
        self.on(20)
        self.look("%s claims home" % who)

    def deliver(self, who: str, tonnes: int = 700) -> None:
        """What is in the hold, or as much bought on the way, of what is needed most."""
        given = []
        for good in sorted(NEEDS["ResourcesRequired"], key=lambda one: one["ProvidedAmount"] - one["RequiredAmount"]):
            name = symbol(good["Name"])
            amount = min(tonnes, good["RequiredAmount"] - self.provided[name])
            if amount > 0:
                self.provided[name] += amount
                self.pilots[who].hold.pop(name, None)
                given.append({"Name": good["Name"], "Name_Localised": good["Name_Localised"], "Amount": amount})
                tonnes -= amount
        self.writes(who, {"event": "ColonisationContribution", "MarketID": THE_SITE["id"], "Contributions": given})
        self.on(5)
        self._the_list(who)
        self.on(40)
        self.look("%s delivers" % who)

    # -- the carrier, which is Two's

    def carrier_board(self, who: str, listed: bool = False) -> None:
        """Carrier Management is opened: its own total, and with ``listed`` Frontier's
        list of the goods, which EDMC fetches then."""
        used = sum(self.on_carrier.values())
        line = stats(self.clock.text())
        self.writes(who, {**line, "Callsign": CALLSIGN, "SpaceUsage": {
            **line["SpaceUsage"], "Cargo": used, "FreeSpace": 18_000 - used}}, ("carrier has in all", used))
        machine = self.pcs[self.pilots[who].pc or ""]
        if listed and machine.open:
            self.on(3)
            line = {"timestamp": self.clock.text(), "event": plugin.CAPI_CARRIER, "Callsign": CALLSIGN,
                    "Cargo": [{"Name": name, "Count": count} for name, count in self.on_carrier.items()]}
            one = Line(self.clock.now, who, machine.name, line, (("carrier holds", dict(self.on_carrier)),))
            one.due |= machine.doors(one)
            self.lines.append(one)
            machine.sender.add(self.pilots[who].fid, line, None)
        self.on(20)
        self.look("%s opens Carrier Management" % who)

    def move_goods(self, who: str, good: str, tonnes: int) -> None:
        """Onto the carrier, or with a number below nothing off it."""
        self.on_carrier[good] = self.on_carrier.get(good, 0) + tonnes
        assert self.on_carrier[good] >= 0
        self.writes(who, transfer(self.clock.text(), good, abs(tonnes), "tocarrier" if tonnes > 0 else "toship"),
                    ("carrier gets", good, tonnes))
        self.on(20)
        self.look("%s moves goods %s the carrier" % (who, "onto" if tonnes > 0 else "off"))

    def carrier_jump(self, who: str, system: str) -> None:
        """With them aboard: asked for a quarter of an hour before."""
        leaves = self.clock.now + dt.timedelta(minutes=15, seconds=10)
        self.writes(who, {**ASKED, "SystemName": RECORDS[system]["name"], "SystemAddress": SYSTEMS[system],
                          "DepartureTime": leaves.strftime("%Y-%m-%dT%H:%M:%SZ")}, ("carrier is to go to", system, leaves))
        self.on(20)
        self.look("%s asks for a carrier jump" % who)
        self.on(16 * 60)
        self.pilots[who].system = self.carrier_in = system
        self.writes(who, {**JUMPED, **at_system(system), "StarPos": spot(system), "StationName": CALLSIGN},
                    ("is in", system), ("carrier is in", system))
        self.on(20)
        self.look("the carrier jumps to %s with %s aboard" % (system, who))

    # -- exploring

    def scan(self, who: str, place: tuple, line: dict = j.PLANET, look: bool = True) -> None:
        self.writes(who, j.scanned(place, self.clock.text(), line), ("scanned", place[0], place[1], place[2]))
        if look:
            self.on(20)
            self.look("%s scans a planet" % who)

    def sample(self, who: str, species: str, place: tuple, minutes: float = 14, first: bool = True) -> None:
        """Three samples on foot, so many minutes apart."""
        pilot = self.pilots[who]
        self.leave(who)
        pilot.on_foot = True
        spot_of = (place[0], place[1])
        for stage in ("Log", "Sample", "Analyse"):
            means = ("sampled", species, spot_of, PAYS[species] * (5 if first else 1)) if stage == "Analyse" else (
                "begins", species, spot_of)
            self.writes(who, j.sampled(species, place, self.clock.text(), stage, logged=not first), means)
            self.on(20)
            self.look("%s takes a sample, %s" % (who, stage))
            if stage != "Analyse":
                self.on(minutes * 60)

    def sell_samples(self, who: str) -> None:
        """All that is on board, in one press."""
        aboard = on_board(self.of(who))
        entries = [{**j.sold_entry(species), "Bonus": pays - PAYS[species]} for (species, _), pays in aboard.samples.items()]
        self.writes(who, j.changed(j.BIG_SALE, self.clock.text(), BioData=entries, MarketID=self.pilots[who].market()),
                    ("sells samples", tuple(species for species, _ in aboard.samples), sum(aboard.samples.values())))
        self.on(20)
        self.look("%s sells samples" % who)

    def sell_scans(self, who: str) -> None:
        names = sorted({name for _, _, name in on_board(self.of(who)).scans})
        self.writes(who, j.changed(j.SCANS_SOLD, self.clock.text(), Discovered=[
            {"SystemName": name, "NumBodies": 1} for name in names]),
            ("sells scans", tuple(names), j.SCANS_SOLD["TotalEarnings"]))
        self.on(20)
        self.look("%s sells scans" % who)

    def die(self, who: str, on_foot: bool = False) -> None:
        """And come back at the station of a market system, or beside the ship."""
        pilot = self.pilots[who]
        self.writes(who, j.changed(j.DIED, self.clock.text()), ("dies",))
        self.on(40)
        self.writes(who, j.changed(j.RECOVER if on_foot else j.REBUY, self.clock.text()), ("comes back", on_foot))
        pilot.on_foot, pilot.hold = False, {}
        if not on_foot:
            pilot.system = pilot.dock = "market"
        self.on(5)
        self._where(who)
        self.on(20)
        self.look("%s dies%s" % (who, " on foot" if on_foot else ""))

    # -- the PCs

    def _changes(self, pc: str) -> None:
        """Whoever plays there is heard of no more, or again."""
        if self.pcs[pc].plays is not None:
            self.changed[self.pcs[pc].plays] = self.clock.now

    def sleep(self, pc: str, minutes: float) -> None:
        """The PC sleeps, with the game and EDMC open on it."""
        self._changes(pc)
        self.pcs[pc].asleep = True
        self.on(minutes * 60)
        self.look("the %s sleeps" % pc)
        self.pcs[pc].asleep, self.pcs[pc].trouble = False, self.clock.now
        self._changes(pc)
        self.on(20)
        self.look("the %s wakes" % pc)

    def tick_box(self, pc: str, on: bool, look: bool = True) -> None:
        machine = self.pcs[pc]
        plugin.ExploreChoice(lambda: machine.config).choose(on)
        machine.sender.settings_changed()
        machine.ticked_at = self.clock.now
        if not on:
            for one in self.lines:
                if one.pc == pc:
                    one.due.discard(JOURNAL)
        self.on(20)
        if look:
            self.look("the box is %s on the %s" % ("ticked" if on else "emptied", pc))

    def send_past(self, pc: str) -> None:
        machine = self.pcs[pc]
        plugin.queue_past_journals(machine.folder, machine.sender, machine.said.append)
        for one in self.lines:
            if one.pc == pc:
                one.due |= machine.doors(one) - {PLACE} - ({HAUL} if one.line["event"] == plugin.CAPI_CARRIER else set())
        self.on(180)
        self.look("past journals are sent from the %s" % pc)

    def restart_edmc(self, pc: str) -> None:
        self.pcs[pc].close_edmc()
        self.on(30)
        self.pcs[pc].start_edmc()
        self._changes(pc)
        self.on(20)
        self.look("EDMC is started again on the %s" % pc)

    def cancel_key(self, pc: str) -> None:
        machine = self.pcs[pc]
        self.site.cancel(machine.account, machine.key_id)
        machine.live = False
        self._changes(pc)
        for one in self.lines:
            if one.pc == pc:
                one.due.clear()
        self.on(20)
        self.look("the key of the %s is cancelled" % pc)

    # -- the site

    def restart_site(self, seconds: float = 40) -> None:
        self.site.down = True
        self.on(seconds)
        self.site.restart()
        self.site.down = False
        self.site_started = self.clock.now
        self.on(20)
        self.look("the site is started again")

    def upload(self, pc: str) -> None:
        """The journals of a PC, uploaded by hand on the Account page."""
        files, events = journals_of(self.pcs[pc].folder)
        kept = {one["source_record_hash"] for one in events}
        status, told = self.site.page(self.pcs[pc].account, "POST", "/api/v1/journal/verified-imports", {
            "parser_version": JOURNAL_READER, "files": files, "events": events})
        if self.site.has_pages:
            assert status == 200 and told["held_files"] == [], (status, told)
        for one in self.lines:
            if one.print in kept and JOURNAL not in one.came:
                one.came[JOURNAL], one.by_hand = self.clock.now, True
        self.on(5)
        self.look("the journals of the %s are uploaded by hand" % pc)

    # -- the member at a page

    def send_stops(self, who: str, stops: list[str]) -> None:
        """Where to buy: a stop at each of these stations, sent to one commander."""
        pilot = self.pilots[who]
        goods = {"symbol": "steel", "name": "Steel", "tonnes": 100}
        status, _ = self.site.page(pilot.account, "PUT", "/api/v1/route", {"kind": "buying", "commander": pilot.fid, "stops": [
            {"system_id64": str(SYSTEMS[one]), "system": RECORDS[one]["name"], "market_id": STATIONS[one][1],
             "station": STATIONS[one][0], "goods": [goods]} for one in stops]})
        assert status in (0, 200), status
        pilot.stops, pilot.behind = list(stops), 0
        self.on(90)
        self.look("stops are sent to %s" % who)

    def buy(self, who: str) -> None:
        """All that the stop is for."""
        pilot = self.pilots[who]
        pilot.hold["steel"] = pilot.hold.get("steel", 0) + 100
        self.writes(who, {"event": "MarketBuy", "MarketID": pilot.market(), "Type": "steel", "Count": 100, "BuyPrice": 4000,
                          "TotalCost": 400_000})
        self.on(20)
        self.look("%s buys" % who)

    def mark(self, planet: str, said: Optional[str]) -> None:
        status, _ = self.site.page(self.me, "POST", "/api/v1/marks?kinds=planet", {"changes": [
            {"kind": "planet", "thing": planet, "mark": said}]})
        assert status in (0, 200), status
        self.marks[self.me].pop(planet, None)
        if said is not None:
            self.marks[self.me][planet] = said
        self.on(5)
        self.look("a planet is marked %s" % said)

    def nothing_on_board(self, who: str) -> None:
        pilot = self.pilots[who]
        status, _ = self.site.page(pilot.account, "POST", "/api/v1/exobiology/nothing-on-board",
                                   {"journal_fid": pilot.fid, "nothing": True})
        assert status in (0, 200), status
        self.said_nothing.setdefault(who, []).append(self.clock.now)
        self.on(5)
        self.look("the member says that %s has nothing on board" % who)

    def comes_home(self) -> tuple[Optional[dt.datetime], Any]:
        """The front page is opened: since when it is to say what is new, and what it says."""
        self.visit.comes(self.clock.now)
        status, answer = self.site.page(self.me, "POST", "/api/v1/last-visit")
        assert status in (0, 200), status
        return self.visit.before, answer

    # -- another member, who tries what is not theirs

    def they_try(self, pc: str) -> None:
        """Every address that changes something, with the first member's own numbers."""
        machine = self.pcs[pc]
        routes = (self.site.page(self.me, "GET", "/api/v1/route")[1] or {"routes": []})["routes"]
        tries: list[tuple[str, str, Any, tuple[int, ...]]] = [
            ("DELETE", "/api/v1/plugin/keys/" + machine.key_id, None, (404,))]
        for one in routes:
            # No fault, and nothing done: the answer is their own list, which is empty.
            tries += [("POST", "/api/v1/route/move", {"route_id": one["route_id"], "was": one["done"], "done": one["done"] + 1}, (200,)),
                      ("DELETE", "/api/v1/route/" + one["route_id"], None, (200,))]
        for who in self.pilots.values():
            if who.account == self.me:
                tries += [("POST", "/api/v1/exobiology/nothing-on-board", {"journal_fid": who.fid, "nothing": True}, (404,)),
                          ("PUT", "/api/v1/route", {"kind": "buying", "commander": who.fid, "stops": [
                              {"system_id64": str(SYSTEMS["market"]), "system": RECORDS["market"]["name"],
                               "market_id": STATIONS["market"][1], "station": STATIONS["market"][0],
                               "goods": [{"symbol": "steel", "name": "Steel", "tonnes": 1}]}]}, (422,))]
        for method, path, body, expected in tries:
            status, _ = self.site.page(self.them, method, path, body)
            if self.site.has_pages and status not in expected:
                self.let_in.append("%s %s: %d" % (method, path, status))
        # The first member's journals, uploaded by the other one: every file is held back.
        files, events = journals_of(machine.folder)
        status, told = self.site.page(self.them, "POST", "/api/v1/journal/verified-imports", {
            "parser_version": JOURNAL_READER, "files": files, "events": events})
        if self.site.has_pages and (status != 200 or told["files_admitted"] or len(told["held_files"]) != len(files)):
            self.let_in.append("the journals of another: %s %s" % (status, told))
        # And all that this PC sent last, once more with the key of the other member's own PC.
        key = next(one for one in self.pcs.values() if one.account == self.them).config.get_str(plugin.KEY_SETTING) or ""
        for address, sent in machine.sent.items():
            answer = self.site.post(address, sent, key)
            if address in (plugin.ADDRESS, plugin.JOURNAL_ADDRESS, plugin.PLACE_ADDRESS):
                let_in = answer != 403
            else:
                # The stops and the builds: 404 where there are none, or none of these.
                let_in = answer != 404 and (answer[0] != 200 or bool(answer[1].get("route") or answer[1].get("builds")))
            if self.site.has_pages and let_in:
                self.let_in.append("%s: %s" % (address, answer))
        self.on(5)
        self.look("another member tries what is not theirs")

    # -- the truth, asked

    def of(self, *who: str) -> list[Line]:
        return [one for one in self.lines if one.who in who]

    def true_place(self, who: str, when: dt.datetime) -> Optional[str]:
        return _newest_of(self.of(who), "is in", when)

    def true_carrier(self, when: dt.datetime) -> Optional[str]:
        return _newest_of(self.lines, "carrier is in", when)


def journals_of(folder: Path) -> tuple[list[dict], list[dict]]:
    """What the Account page makes of a folder of journals: its files, and the lines it sends."""
    files, events = [], []
    for path in sorted(folder.iterdir()):
        data, offset, inside = path.read_bytes(), 0, []
        for raw in data.split(b"\r\n")[:-1]:
            line = json.loads(raw)
            if line["event"] in JOURNAL_EVENT_ALLOWLIST:
                inside.append({"event_type": line["event"], "event_timestamp": line["timestamp"],
                               "source_record_hash": hashlib.sha256(raw).hexdigest(), "source_file": path.name,
                               "source_offset": offset,
                               "payload": {key: plugin.as_the_page_writes(value, key) for key, value in line.items()
                                           if key not in ("timestamp", "event")}})
            offset += len(raw) + 2
        files.append({"name": path.name, "content_sha256": hashlib.sha256(data).hexdigest(), "size_bytes": len(data),
                      "line_count": data.count(b"\r\n"), "event_count": len(inside),
                      "first_event_at": inside[0]["event_timestamp"], "last_event_at": inside[-1]["event_timestamp"]})
        events += inside
    return files, events


@dataclass
class Visit:
    """When the member was on the front page: away for six hours is a visit of its own."""
    last: Optional[dt.datetime] = None
    started: Optional[dt.datetime] = None
    before: Optional[dt.datetime] = None

    def comes(self, now: dt.datetime) -> None:
        if self.last is None or now - self.last >= dt.timedelta(hours=6):
            self.before, self.started = self.started, now
        self.last = now


def _newest_of(lines: Iterable[Line], what: str, when: Optional[dt.datetime] = None) -> Any:
    found = None
    for one in lines:
        for meaning in one.means:
            if meaning[0] == what and (when is None or one.at <= when):
                found = meaning[1]
    return found


# -- what the pages must say, from the lines alone -------------------------------------------------------


@dataclass
class OnBoard:
    """What one commander has not sold."""
    samples: dict[tuple[str, tuple], int] = field(default_factory=dict)
    scans: set[tuple] = field(default_factory=set)
    # By month: for samples, and for scans.
    paid: dict[str, list[int]] = field(default_factory=dict)
    died_at: Optional[dt.datetime] = None
    # Scanned, lost with the ship and scanned again, when others of its system had been
    # sold between: the site cannot tell whether that one was too, and leaves it out.
    doubted: set[tuple] = field(default_factory=set)


def on_board(lines: Iterable[Line], said_nothing: Iterable[dt.datetime] = ()) -> OnBoard:
    """One commander's lines, in the order of the game's time."""
    found, seen, lost, said = OnBoard(), set(), set(), sorted(said_nothing)
    lines = sorted(lines, key=lambda one: one.at)

    def off() -> None:
        found.samples, found.scans = {}, set()
        del said[0]
    for at, one in enumerate(lines):
        while said and one.at > said[0]:
            off()
        for what, *more in one.means:
            if what == "sampled":
                species, place, pays = more
                found.samples[species, place] = pays
            elif what == "scanned":
                # A planet pays once, however often it is scanned.
                if tuple(more) not in seen:
                    found.scans.add(tuple(more))
                seen.add(tuple(more))
            elif what == "sells samples":
                for species in more[0]:
                    sold = next((sample for sample in found.samples if sample[0] == species), None)
                    if sold is not None:
                        del found.samples[sold]
                found.paid.setdefault(one.at.strftime("%Y-%m"), [0, 0])[0] += more[1]
            elif what == "sells scans":
                found.scans = {scan for scan in found.scans if scan[2] not in more[0]}
                found.doubted |= {scan for scan in lost if scan[2] in more[0]}
                found.paid.setdefault(one.at.strftime("%Y-%m"), [0, 0])[1] += more[1]
            elif what == "dies":
                found.samples, found.died_at = {}, one.at
                if not _on_foot(lines[at + 1:]):
                    # The ship went too, and what was scanned with it can be scanned again.
                    lost, seen, found.scans = lost | found.scans, seen - found.scans, set()
    while said:
        off()
    return found


def _on_foot(after: list[Line]) -> bool:
    """Whether they came back beside their ship: the first line that says how."""
    for one in after:
        for what, *more in one.means:
            if what in ("comes back", "dies"):
                return what == "comes back" and more[0]
    return False


def carrier_goods(lines: Iterable[Line]) -> Optional[dict[str, int]]:
    """What is on the carrier, good by good; None while no list of it is known."""
    found: Optional[dict[str, int]] = None
    for one in sorted(lines, key=lambda one: one.at):
        for what, *more in one.means:
            if what == "carrier holds":
                found = dict(more[0])
            elif what == "carrier gets" and found is not None:
                found[more[0]] = found.get(more[0], 0) + more[1]
    return None if found is None else {good: tonnes for good, tonnes in found.items() if tonnes}


def still_needed(lines: Iterable[Line]) -> Optional[dict[str, int]]:
    return _newest_of(sorted(lines, key=lambda one: one.at), "still needs")


__all__ = ["CALLED", "HAUL", "JOURNAL", "PLACE", "SYSTEMS", "Evening", "Line", "Nowhere", "PC", "Site", "carrier_goods",
           "on_board", "planets", "plugin", "still_needed"]
