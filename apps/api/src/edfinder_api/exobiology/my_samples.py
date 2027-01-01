"""What a member is carrying and has not sold, and what they have sold, month
by month. From the journals they uploaded, and from nothing else.

Worked out when it is asked, from the member's own rows of
``v3_private.journal_event`` by the indexes that table has. Nothing is stored.

What the lines say, and what they do not:

  * A sample is whole at its ``Analyse`` line, after three scans. The tool
    holds one species at a time: starting on another throws an unfinished one
    away, so only the newest unfinished one can still be going.
  * ``SellOrganicData`` names each sample sold by species and variant, not by
    the planet it is from. With several alike on board and fewer sold, one
    whose bonus agrees with the sale goes first, then the oldest.
  * ``WasLogged`` false on a sample does not say that the first-time bonus is
    there. In 2026 the game wrote it on samples from planets that somebody had
    walked on before too, and most of those paid none. So where the member's own
    first scan of the planet says that somebody had (before_them.py), the bonus is
    not known, and no sum counts it. Never walked on before and not logged: it is
    counted. Where no scan said, ``WasLogged`` is all there is to go by.
  * A cartographic sale names systems. It takes every scan made there before.
  * After ``Died``, the game's next ``Resurrect`` says how the member came
    back: "recover" and "rejoin" are for a member who was on foot or in an SRV.
    Players report that every unsold sample goes with any death, and the scans
    only with the ship. Frontier has not said. Where the line is missing or
    says anything else, the ship counts as lost.
  * A species sampled again on the same planet, after a death took the first,
    is on board again, and a planet mapped again after the ship was lost is a
    mapped one again. Until December 2026 the table kept the first of two such
    lines (journal/store.py): one that was left out then is not seen until its
    journal is sent again.

Part of a member's journals can be missing (journal/holes.py). What was on
board before such a hole may have been sold or lost in it, so it is told apart
(``Older``) and is in no sum. The next sale of samples settles it: those that
were still there would have been sold then too.

**Left out of a sale.** A sale is of everything, as far as anybody has seen: no
player keeps some back. So a sample that is still here after one was most
likely sold or lost on a PC that sent nothing, and it is told apart in the same
way (``Apart``, "not_in_sale"), until the next visit to sell or a death. The game
writes a line for each planet's samples, seconds apart; lines less than
``ONE_VISIT`` apart are one sale.

**The game's own count.** At each start the game writes how many samples the
commander has ever sold, what those paid, and how many ships they have lost
(``Statistics``; only these three numbers of it are kept). Between two such
lines here the first rises by the samples in the sales here, and the third by
the times they came back with a new ship here. Where either rose by more, they
sold or died on a PC that sent nothing, with ``n`` samples of here on board:

  * a ship more was lost, or at least ``n`` more were sold: all are off the
    board (``Elsewhere``), and what was told apart too;
  * fewer than ``n`` more were sold: all are told apart (``Apart``,
    "sold_elsewhere"), as which of them it was is not known. What later
    starts count is added to it;
  * the count fell, or there is no such line before it: nothing.

With every PC sending, neither rises by more and nothing changes. While another
PC's lines are still on their way the samples are off for that while, and back
once its sales are here. A line with no count of samples says nothing. The site
has such lines once migration 068 is in and the member's plugin or upload
sends them; without them all is as before.

**Sold, and never seen here.** A sale names every sample in it. One with more
of a species than was ever finished in the journals here and not sold since
proves that lines are missing (``Unseen``), whatever the reason: EDMC was not
running, a PC does not send, or the journals were never uploaded. Nothing else
is taken as proof. What a death took can be in no sale after it, so it is no
longer counted as finished here; but only from ``TWICE_KEPT_SINCE`` on, as a
species taken again after an older death may not be in the table (above). A
hole, or the member themselves, may take a sample off the board that was sold
all the same, so that one counts. The number is the least it can be, and in
doubt nothing is said.

**Nothing on board any more** (the key "I sold or lost it all"). The journals can end while the member plays on,
and then only they know what was sold or lost since. So they can say, for one
commander, that nothing is on board any more (``say_nothing``). Kept is the
moment they said it, and it goes by the time of the game's own lines:

  * Everything sampled or scanned up to that moment is off the board from then
    on: in no sum and no list, what was told apart (``Older``) too, and no later
    death takes it once more. Whenever its line reaches the site: a sample taken
    five minutes before they said it and sent an hour after is off as well, as
    they said that nothing was there.
  * It says nothing of what became of it. So it is no income, and a planet
    sampled before it stays sampled on the target list.
  * What journals that come in later say of the time before it counts as
    always: a sale is income, and a death took what was on board then. Nothing
    comes back by them.
  * What is sampled after it is on board as ever. A body first scanned before
    it and once more after adds nothing: its scan may have been sold.
  * It can be taken back, and then the one said before it holds, if there is
    one. That is offered until the journals have a sale of samples or a death
    after it: these say what is on board better than it does.

**What a death took.** The samples that were on board when a commander died are
named, with their planets, for ``TOLD_FOR`` of play after it (``Taken``): they are
there to be sampled again. From the lines read for what is on board, and no others.
One they have finished again since is marked, and once all are, nothing is told of
that death any more. Who dies again before that is told of both, each death by
itself, up to ``DEATHS_MAX`` of them. One that was taken again after the first
death and lost with the second is marked in the first and there to be taken in the
second: what is left of all of them together is each of them once, as the target
list has it.

Looking for missing time has a limit for the whole answer (missing_time.py). A death
before which there was no time to look is not guessed at: that it is not known is said
(``View.not_known``), and where it was what is on board, that too (``View.not_checked``).

All of it is as of the newest line, and a member may have sold or lost what they
carried since. So what says that a commander has played later is given with it,
and whether the plugin sends their exploration: the pages say from that whether
a figure is today's (``Seen``; apps/web/src/lib/features/exobiology/as-of.ts).

What a sample pays is a list of prices (species_prices.json). What a scan pays
is an estimate (scan_values.json).
"""
from __future__ import annotations

import asyncio
from collections import Counter
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import re
from typing import Any, Final
import uuid

import asyncpg

from edfinder_api import member_marks
from edfinder_api.exobiology.before_them import walked_on
from edfinder_api.exobiology.missing_time import Looks, NotLooked
from edfinder_api.exobiology.rules import RULES
from edfinder_api.haul import keys
from edfinder_api.journal.commanders import verified_commanders
from edfinder_api.journal.firsts import QUERY_TIMEOUT_SECONDS
from edfinder_api.journal.holes import Hole, last_hole, only_hole

PRICES: Final[dict[str, dict[str, Any]]] = {
    code.casefold(): one for code, one in json.loads(
        Path(__file__).with_name("species_prices.json").read_text(encoding="utf-8"))["species"].items()}
SCANS: Final[dict[str, Any]] = json.loads(Path(__file__).with_name("scan_values.json").read_text(encoding="utf-8"))
MULTIPLIER: Final[int] = RULES["bonus"]["multiplier"]

STATEMENT_TIMEOUT_MS: Final = 5_000
# The whole answer of ``read``: the two large readings (the samples, sales and deaths; the scans)
# and the searches for missing time (missing_time.py) may each need their five seconds, and
# the rest is looked up by key. Past it the page says that it could not be read just now,
# as it does where one statement takes too long, and the connection is free again.
ANSWER_SECONDS: Final = 15.0
# Far more than one member has; past them the answer is refused, not cut.
EVENTS_MAX: Final = 200_000
# Bodies not sold yet: past this the worth is "at least".
BODIES_MAX: Final = 50_000
# Ships lost in one day whose scans are added up: each asks the database again.
SHIPS_MAX: Final = 5
# The best paid of the samples are listed; the sums count them all.
LISTED_MAX: Final = 500
# For the map: so many systems of each commander where they sampled and sold, the newest first.
SOLD_SYSTEMS_MAX: Final = 200
# The newest deaths of one commander that are told of. For each the missing time is
# looked for that is between it and the death before, so that all of them together
# go through the journals once.
DEATHS_MAX: Final = 5

# Sales less than this apart are one visit to Vista Genomics.
ONE_VISIT: Final = timedelta(hours=1)
# A sale of samples never seen here is told of for so long, by the commander's
# newest line: past that the files are gone or nobody will look for them.
TOLD_FOR: Final = timedelta(days=14)
# Two samples of one species from one planet are both in the table since then.
TWICE_KEPT_SINCE: Final = datetime(2026, 12, 25, tzinfo=timezone.utc)
# How far back the missing time is looked for, with no sale or death before it.
LOOKED_FOR: Final = timedelta(days=30)

ON_FOOT: Final = frozenset({"recover", "rejoin"})
BEFORE_ANY_JOURNAL: Final = datetime(2014, 1, 1, tzinfo=timezone.utc)
BIGGEST_ID: Final = (1 << 63) - 1
STATISTICS: Final = "Statistics"
_EVENTS: Final = ("ScanOrganic", "SellOrganicData", "Died", "Resurrect", "SellExplorationData",
                  "MultiSellExplorationData", "SAAScanComplete", STATISTICS)

BONUS_YES, BONUS_NO, BONUS_UNKNOWN = "yes", "no", "unknown"

# -- the statements -------------------------------------------------------------------

# Who killed the member is nobody's business here, so it is not read.
EVENTS_SQL = """
SELECT e.owner_commander_id AS commander_id, e.event_type, e.event_timestamp,
       e.event_key->>'SystemAddress' AS system_id64, e.event_key->>'BodyID' AS body_id,
       CASE WHEN e.event_type = 'Died' THEN '{}'::jsonb ELSE e.event_payload END AS payload
  FROM v3_private.journal_event e
 WHERE e.owner_account_id = $1
   AND e.owner_commander_id = ANY($2::uuid[])
   AND e.event_type = ANY($3::text[])
 ORDER BY e.event_timestamp, e.source_offset, e.journal_event_id
 LIMIT $4
"""

# Each commander's newest line, and whether the plugin sent it.
READ_TO_SQL = """
SELECT mine.commander_id, newest.read_to, run.importer_version LIKE 'edmc-plugin-%' AS by_plugin
  FROM unnest($2::uuid[]) AS mine(commander_id)
 CROSS JOIN LATERAL (
    SELECT e.event_timestamp AS read_to, e.source_run_id
      FROM v3_private.journal_event e
     WHERE e.owner_account_id = $1 AND e.owner_commander_id = mine.commander_id
     ORDER BY e.event_timestamp DESC
     LIMIT 1
 ) newest
  LEFT JOIN v3_source.source_run run ON run.source_run_id = newest.source_run_id
"""

# Whether the plugin has ever sent any of the member's exploration. One that
# has not, and has been heard from since their journals end, does not send it.
SENDS_SQL = """
SELECT EXISTS (SELECT 1 FROM v3_private.private_import sent
                 JOIN v3_source.source_run run ON run.source_run_id = sent.source_run_id
                WHERE sent.owner_account_id = $1 AND run.importer_version LIKE 'edmc-plugin-%')
"""

# The latest that anything but a journal says a commander was playing: the
# system the plugin saw them in, a construction site they docked at, the ship
# they flew. All from the plugin, each with the time of the game's own line. An
# old one says nothing: a smaller ship does not take the place of a hauler
# (haul/readings.py), and the system is there for those who chose so.
SEEN_SQL = """
SELECT mine.journal_fid, greatest(
         (SELECT max(seen_at) FROM v3_private.commander_position
           WHERE owner_account_id = $1 AND journal_fid = mine.journal_fid),
         (SELECT max(read_at) FROM v3_private.haul_site_reading
           WHERE owner_account_id = $1 AND journal_fid = mine.journal_fid),
         (SELECT max(hold_size_at) FROM v3_private.haul_commander_ship
           WHERE owner_account_id = $1 AND journal_fid = mine.journal_fid)) AS seen_at
  FROM unnest($2::text[]) AS mine(journal_fid)
"""

# The bodies scanned since the ship was last lost ($3, $4) whose system has not
# been sold since the first scan of them ($5 to $7). A body pays once, so a
# scan of one that was sold before adds nothing, and neither does one first
# scanned before the member said that nothing was on board ($9). What a scan
# from a navigation beacon says was bought with no flying, and is not counted.
SCANS_SQL = """
WITH scans AS (
    SELECT e.owner_commander_id AS commander_id,
           e.event_key->>'SystemAddress' AS system_id64, e.event_key->>'BodyID' AS body_id,
           e.event_timestamp AS scanned_at, e.event_payload->>'StarSystem' AS system_name,
           e.event_payload->'PlanetClass' AS planet_class, e.event_payload->'TerraformState' AS terraform_state,
           e.event_payload->'MassEM' AS earth_masses, e.event_payload->'StarType' AS star_type,
           e.event_payload->'StellarMass' AS solar_masses,
           e.event_payload->'WasDiscovered' AS was_discovered, e.event_payload->'WasMapped' AS was_mapped
      FROM v3_private.journal_event e
     WHERE e.owner_account_id = $1
       AND e.owner_commander_id = ANY($2::uuid[])
       AND e.event_type = 'Scan'
       AND e.event_payload->>'ScanType' IS DISTINCT FROM 'NavBeaconDetail'
), bodies AS (
    SELECT DISTINCT ON (commander_id, system_id64, body_id) scans.*,
           max(scanned_at) OVER (PARTITION BY commander_id, system_id64, body_id) AS last_scanned_at
      FROM scans
     ORDER BY commander_id, system_id64, body_id, scanned_at
)
SELECT bodies.*
  FROM bodies
  JOIN unnest($3::uuid[], $4::timestamptz[], $9::timestamptz[]) AS mine(commander_id, since, cleared_at)
    ON mine.commander_id = bodies.commander_id
  LEFT JOIN unnest($5::uuid[], $6::text[], $7::timestamptz[]) AS sold(commander_id, system_name, sold_at)
    ON sold.commander_id = bodies.commander_id AND sold.system_name = bodies.system_name
 WHERE bodies.last_scanned_at > mine.since
   AND bodies.scanned_at > mine.cleared_at
   AND (sold.sold_at IS NULL OR sold.sold_at < bodies.scanned_at)
 LIMIT $8
"""

# The same as it stood when the member died ($10), for the flight log.
SCANS_BEFORE_SQL = SCANS_SQL.replace(
    "AND e.event_type = 'Scan'", "AND e.event_type = 'Scan'\n       AND e.event_timestamp < $10")

# What the member's own journals call a planet. ``ScanOrganic`` has only its
# numbers.
NAMES_SQL = """
SELECT wanted.system_id64, wanted.body_id, named.body_name, named.system_name
  FROM unnest($2::text[], $3::text[]) AS wanted(system_id64, body_id)
 CROSS JOIN LATERAL (
    SELECT coalesce(e.event_payload->>'BodyName', e.event_payload->>'Body') AS body_name,
           e.event_payload->>'StarSystem' AS system_name
      FROM v3_private.journal_event e
     WHERE e.owner_account_id = $1
       AND e.event_type IN ('Scan', 'SAASignalsFound', 'SAAScanComplete', 'ApproachBody', 'Touchdown', 'Disembark')
       AND e.event_key->>'SystemAddress' = wanted.system_id64
       AND e.event_key->>'BodyID' = wanted.body_id
     ORDER BY e.event_payload->>'StarSystem' IS NULL, e.event_timestamp DESC
     LIMIT 1
 ) named
"""

# There is no first-time bonus where people live.
LIVED_IN_SQL = "SELECT system_id64 FROM v3_state.system_state WHERE system_id64 = ANY($1::bigint[]) AND population > 0"

# For the target list: the species each of the member's commanders has finished
# on a planet, for the systems of the list only.
SAMPLED_SQL = """
SELECT e.owner_commander_id AS commander_id,
       e.event_key->>'SystemAddress' AS system_id64, e.event_key->>'BodyID' AS body_id,
       e.event_key->>'Species' AS species, max(e.event_timestamp) AS sampled_at
  FROM v3_private.journal_event e
 WHERE e.owner_account_id = $1
   AND e.event_type = 'ScanOrganic'
   AND e.event_key->>'SystemAddress' = ANY($2::text[])
   AND e.event_key->>'ScanType' = 'Analyse'
 GROUP BY 1, 2, 3, 4
"""
# And what says whether they were sold before the commander died.
_SOLD_OR_LOST: Final = ("ScanOrganic", "SellOrganicData", "Died")
# And what says that some were sold or lost elsewhere.
_ON_BOARD: Final = (*_SOLD_OR_LOST, "Resurrect", STATISTICS)


class TooManyLines(RuntimeError):
    """More lines than one answer may read."""


Rows = Sequence[Mapping[str, Any]]

_SPECIES = re.compile(r"\$?Codex_Ent_(\w+?)_Name;?", re.IGNORECASE)


def species_code(name: object) -> str:
    """"$Codex_Ent_Stratum_07_Name;" is "stratum_07"; "" where there is none."""
    found = _SPECIES.fullmatch(name.strip()) if isinstance(name, str) else None
    return found.group(1).casefold() if found else ""


def _credits(value: object) -> int:
    """An amount as the game writes one; anything else is nothing."""
    return int(value) if type(value) in (int, float) and 0 < value < 1e15 else 0  # type: ignore[operator]


def _records(value: object) -> list[dict[str, Any]]:
    return [one for one in value if isinstance(one, dict)] if isinstance(value, list) else []


SALES: Final = ("SellOrganicData", "SellExplorationData", "MultiSellExplorationData")


def sale_income(kind: str, line: Mapping[str, Any]) -> int:
    """What one line of a sale was sold for, before a hired pilot's share is
    taken off it. The flight log (journal/flight_log.py) adds sales up by it too.

    A line of samples has each price whole. ``TotalEarnings`` of a line of scans
    has that share taken off, and a power's extra put on; its two parts have
    neither. So the larger of the two is taken, as the game's own total does."""
    if kind == "SellOrganicData":
        return sum(_credits(entry.get("Value")) + _credits(entry.get("Bonus")) for entry in _records(line.get("BioData")))
    return max(_credits(line.get("TotalEarnings")), _credits(line.get("BaseValue")) + _credits(line.get("Bonus")))


# -- one commander's lines, in the order they were written -------------------------------


@dataclass(frozen=True)
class Sample:
    system_id64: str
    body_id: str
    species: str
    variant: str
    # As the member's own game calls it, for a species with no price here.
    called: str | None
    at: datetime
    # Whether the game said the species had been logged on the planet before.
    was_logged: bool | None
    # Of three.
    scans: int = 3
    # Its ``Analyse`` line is there: only then can it be sold. The game writes that
    # some seconds after the third scan, or never, where the tool was put away.
    finished: bool = True
    # The game's own word for its kind ("$Codex_Ent_Stratum_Genus_Name;"), and what the member's
    # game calls that: for the plugin, whose window lists a planet's life by kind.
    genus: str = ""
    genus_called: str | None = None


@dataclass(frozen=True)
class Death:
    at: datetime
    ship_lost: bool


@dataclass(frozen=True)
class Unseen:
    """Samples sold on one visit that are not in the journals here."""

    sold_at: datetime
    # The least there can be.
    samples: int
    # The last sale or death before that visit: they were taken after it.
    since: datetime | None = None
    # The time that is probably missing, where only one can be.
    hole: Hole | None = None
    # Whose, for a member with more than one commander.
    commander: str | None = None


NOT_IN_SALE, SOLD_ELSEWHERE, IN_A_HOLE = "not_in_sale", "sold_elsewhere", "hole"


@dataclass(frozen=True)
class Apart:
    """Why samples are told apart, where it is not a hole in the journals."""

    why: str
    # The sale they were not in, or the start of the game that told of the others.
    at: datetime
    # "sold_elsewhere": how many of them were sold. Which ones is not known.
    sold: int | None = None


@dataclass(frozen=True)
class Elsewhere:
    """What the game's own count said at a start: the samples that were on board
    here are gone, sold or lost on a PC that sent nothing."""

    # The start of the game that told of it: it happened before that.
    at: datetime
    # How many were on board here, and so are off.
    samples: int
    # How many the game counted as sold in that time and that are in no sale here,
    # and what they paid, where it said.
    sold: int
    paid_cr: int | None
    # A ship was lost there: what was on board went with it.
    ship_lost: bool
    # Whose, for a member with more than one commander.
    commander: str | None = None


@dataclass(frozen=True)
class _Count:
    """The game's count at a start, and what the lines here have added since."""

    sold: int
    paid_cr: int | None
    ships: int | None


def _count(line: Mapping[str, Any]) -> _Count | None:
    def whole(value: object) -> int | None:
        return value if type(value) is int and value >= 0 else None
    sold = whole(line.get("Organic_Data"))
    return None if sold is None else _Count(sold, whole(line.get("Organic_Data_Profits")), whole(line.get("Insurance_Claims")))


@dataclass(frozen=True)
class Taken:
    """The samples one commander had on board, for sure, when they died."""

    death: Death
    # The oldest first.
    samples: tuple[Sample, ...]
    # Those of them that are not there to be sampled again, by planet and species: they
    # have finished them again since, or a sale since names them all the same.
    again: frozenset[tuple[str, str, str]] = frozenset()
    # Samples from before a hole in the journals, not among those: they may have
    # been sold or lost in it.
    older: int = 0

    @property
    def left(self) -> tuple[Sample, ...]:
        """Those still to be sampled again."""
        return tuple(one for one in self.samples if _place(one) not in self.again)


@dataclass
class Carried:
    """What one commander's lines come to."""

    samples: list[Sample] = field(default_factory=list)
    unfinished: Sample | None = None
    last_death: Death | None = None
    ship_lost_at: datetime | None = None
    # When each system's scans were last sold.
    sold: dict[str, datetime] = field(default_factory=dict)
    # The bodies mapped, when, and whether with few enough probes.
    mapped: dict[tuple[str, str], tuple[datetime, bool]] = field(default_factory=dict)
    # Income by month ("2026-01"): from samples, from scans.
    months: dict[str, list[int]] = field(default_factory=dict)
    # What was carried up to each of the deaths asked about.
    until: dict[datetime, Carried] = field(default_factory=dict)
    # Since when there has been a sample on board, sold or not: a hole after it
    # matters.
    since: datetime | None = None
    # The hole in the journals, and the samples from before it, which are not
    # among ``samples``.
    hole: Hole | None = None
    older: list[Sample] = field(default_factory=list)
    # Why ``older`` are told apart, where it was not for the hole.
    apart: Apart | None = None
    # The newest time the game's own count took samples off the board.
    elsewhere: Elsewhere | None = None
    scans_sold_at: datetime | None = None
    # When the member last said that nothing was on board: what is from before
    # it is off. And the same while they can still take it back.
    cleared_at: datetime | None = None
    said_at: datetime | None = None
    # The sales with samples in them that are not in these lines, oldest first.
    unseen: list[Unseen] = field(default_factory=list)


def unseen_sales(rows: Rows) -> list[Unseen]:
    """The sales of one commander's lines, oldest first, with samples in them
    that are not in the lines."""
    finished: Counter[str] = Counter()
    found: list[Unseen] = []
    began = sold_at = settled = since = None
    for row in rows:
        kind, at, line = row["event_type"], row["event_timestamp"], row["payload"]
        if kind == "ScanOrganic" and line.get("ScanType") == "Analyse":
            finished[species_code(line.get("Species"))] += 1
        elif kind == "Died":
            settled, sold_at = at, None
            if at >= TWICE_KEPT_SINCE:
                finished.clear()
        elif kind == "SellOrganicData":
            if began is None or sold_at is None or at - sold_at >= ONE_VISIT:
                began, since = at, settled
            settled = sold_at = at
            missing = 0
            for entry in _records(line.get("BioData")):
                species = species_code(entry.get("Species"))
                if finished[species] > 0:
                    finished[species] -= 1
                elif species:
                    missing += 1
            if missing and found and found[-1].sold_at == began:
                missing += found.pop().samples
            if missing:
                found.append(Unseen(began, missing, since))
    return found


def _sample(row: Mapping[str, Any], scans: int, before: Sample | None, finished: bool = True) -> Sample:
    line = row["payload"]
    logged = line.get("WasLogged")
    if before is not None and before.was_logged is not None:
        logged = before.was_logged
    return Sample(row["system_id64"] or "", row["body_id"] or "", species_code(line.get("Species")),
                  species_code(line.get("Variant")), line.get("Species_Localised"), row["event_timestamp"],
                  logged if isinstance(logged, bool) else None, scans, finished,
                  line["Genus"] if isinstance(line.get("Genus"), str) else "", line.get("Genus_Localised"))


def _planet(sample: Sample) -> tuple[str, str]:
    return sample.system_id64, sample.body_id


def _place(sample: Sample) -> tuple[str, str, str]:
    return sample.system_id64, sample.body_id, sample.species


def _sold_of(samples: dict[tuple[str, str, str], Sample], entry: Mapping[str, Any], exactly: bool = False) -> Sample | None:
    """Takes the sample a line of a sale is about out of ``samples``, and gives it; None
    where it is not there. ``exactly``: not one of another colour, where there is none of its own."""
    species, variant = species_code(entry.get("Species")), species_code(entry.get("Variant"))
    alike = [one for one in samples.values() if one.species == species]
    alike = [one for one in alike if one.variant == variant] or ([] if exactly else alike)
    if not alike:
        return None
    paid_bonus = _credits(entry.get("Bonus")) > 0
    sold = min(alike, key=lambda one: (one.was_logged is paid_bonus, one.was_logged is None, one.at))
    del samples[_place(sold)]
    return sold


def _take_sold(samples: dict[tuple[str, str, str], Sample], entry: Mapping[str, Any], exactly: bool = False) -> bool:
    """The same, for who only asks whether it was there."""
    return _sold_of(samples, entry, exactly) is not None


def went_with_a_death(rows: Rows, said: Sequence[datetime] = ()) -> set[tuple[str, str, str]]:
    """The planets and species one commander sampled, and lost unsold when they
    died: there is something to sample there again. ``rows`` are their samples,
    sales and deaths, oldest first. What was on board when they ``said`` that
    nothing was did not go with a death after it.

    A second sample of the same species on the same planet may not be in the
    table (above), so a sale of one that was not on board is taken as the sale
    of that one."""
    samples: dict[tuple[str, str, str], Sample] = {}
    lost: dict[tuple[str, str, str], Sample] = {}
    ahead = sorted(said)
    for row in rows:
        kind, line = row["event_type"], row["payload"]
        while ahead and row["event_timestamp"] > ahead[0]:
            samples = {}
            del ahead[0]
        if kind == "ScanOrganic" and line.get("ScanType") == "Analyse":
            one = _sample(row, 3, None)
            samples[_place(one)] = one
            lost.pop(_place(one), None)
        elif kind == "SellOrganicData":
            for entry in _records(line.get("BioData")):
                if not _take_sold(samples, entry):
                    _take_sold(lost, entry, exactly=True)
        elif kind == "Died":
            lost.update(samples)
            samples = {}
    return set(lost)


ON_BOARD, SOLD, LOST, GONE = "on_board", "sold", "lost", "gone"


@dataclass(frozen=True)
class Before:
    """A sample one commander finished, and what became of it."""

    sample: Sample
    # ``ON_BOARD``: it is among those the page counts as unsold. ``SOLD``: a sale in these lines
    # names it. ``LOST``: they died with it unsold, so it is there to be sampled again. ``GONE``:
    # it is off the board and no line says how: sold or lost on a PC that sent nothing, taken
    # before a hole in the journals, or from before they said that nothing was on board.
    fate: str


def became(rows: Rows, on_board: Iterable[Sample], said: Sequence[datetime] = ()) -> dict[str, tuple[Before, ...]]:
    """Every sample one commander ever finished, by system, the oldest first, with what became
    of it: for a system they come back to, on whichever PC. ``rows`` are their samples, sales
    and deaths, oldest first, as for ``went_with_a_death``, which this agrees with on what was
    lost; ``on_board`` what ``carried`` has left of them, which alone says that one is still there.

    A species taken again on the same planet takes the place of the one before it."""
    samples: dict[tuple[str, str, str], Sample] = {}
    lost: dict[tuple[str, str, str], Sample] = {}
    ever: dict[tuple[str, str, str], Before] = {}
    ahead = sorted(said)
    for row in rows:
        kind, line = row["event_type"], row["payload"]
        while ahead and row["event_timestamp"] > ahead[0]:
            samples = {}
            del ahead[0]
        if kind == "ScanOrganic" and line.get("ScanType") == "Analyse":
            one = _sample(row, 3, None)
            samples[_place(one)] = one
            lost.pop(_place(one), None)
            ever[_place(one)] = Before(one, GONE)
        elif kind == "SellOrganicData":
            for entry in _records(line.get("BioData")):
                sold = _sold_of(samples, entry) or _sold_of(lost, entry, exactly=True)
                if sold is not None:
                    ever[_place(sold)] = Before(sold, SOLD)
        elif kind == "Died":
            lost.update(samples)
            ever.update({place: Before(one, LOST) for place, one in samples.items()})
            samples = {}
    for one in on_board:
        if _place(one) in ever:
            ever[_place(one)] = Before(one, ON_BOARD)
    found: dict[str, list[Before]] = {}
    for one in sorted(ever.values(), key=lambda one: one.sample.at):
        found.setdefault(one.sample.system_id64, []).append(one)
    return {system: tuple(each) for system, each in found.items()}


def sold_systems(rows: Rows, on_board: Iterable[Sample], said: Sequence[datetime] = ()) -> list[str]:
    """The systems where one commander sampled something that a sale names, by ``became``,
    the newest sample first."""
    newest = {system: max(one.sample.at for one in each if one.fate == SOLD)
              for system, each in became(rows, on_board, said).items() if any(one.fate == SOLD for one in each)}
    return sorted(newest, key=lambda system: newest[system], reverse=True)


def _ship_lost(rows: Rows, after: int) -> bool:
    """Whether the ship went with the death at ``after``."""
    for row in rows[after + 1:]:
        if row["event_type"] == "Resurrect":
            return str(row["payload"].get("Option")).casefold() not in ON_FOOT
        if row["event_type"] == "Died":
            break
    return True


def late_deaths(rows: Rows) -> list[datetime]:
    """When the commander of these lines died in the last two weeks of them, having
    finished a sample since the death before: of no other is there anything to tell.
    The newest first."""
    found: list[datetime] = []
    sampled = False
    for row in rows:
        if row["event_type"] == "Died":
            if sampled:
                found.append(row["event_timestamp"])
            sampled = False
        elif row["event_type"] == "ScanOrganic" and row["payload"].get("ScanType") == "Analyse":
            sampled = True
    return [at for at in reversed(found) if rows[-1]["event_timestamp"] - at <= TOLD_FOR]


def finished_last(rows: Rows) -> dict[tuple[str, str, str], datetime]:
    """When each species was last finished on each planet."""
    return {_place(one): one.at for one in (
        _sample(row, 3, None) for row in rows
        if row["event_type"] == "ScanOrganic" and row["payload"].get("ScanType") == "Analyse")}


def taken(then: Carried | None, still: Collection[tuple[str, str, str]],
          finished: Mapping[tuple[str, str, str], datetime]) -> Taken | None:
    """What one death took, where ``then`` is what ``carried`` had up to it. None
    where no sample was on board for sure.

    Which of them are there to be sampled again is what the target list goes by
    (``still``, of ``went_with_a_death``): not one that a sale since names all the
    same, nor one they have finished again since (``finished``, of
    ``finished_last``), also where a later death took that one too: then it is the
    later one's."""
    if then is None or then.last_death is None or not then.samples:
        return None
    death = then.last_death
    return Taken(death, tuple(sorted(then.samples, key=lambda one: one.at)),
                 frozenset(place for one in then.samples
                           if (place := _place(one)) not in still or finished[place] > death.at), len(then.older))


def to_tell_taken(found: Taken | None, read_to: datetime | None) -> Taken | None:
    """What a death took, for as long as it is told of: two weeks of play, and
    while one of them is still to be sampled again."""
    return found if found and found.left and read_to and read_to - found.death.at <= TOLD_FOR else None


def carried(rows: Rows, deaths: Collection[datetime] = (), hole: Hole | None = None,
            said: Sequence[datetime] = ()) -> Carried:
    """What is left of one commander's lines, given oldest first; and what
    there was at each of ``deaths``. What was on board before ``hole`` is not
    known to be there any more, and what was there at any of the moments they
    ``said`` that nothing was is off."""
    found = Carried(hole=hole, unseen=unseen_sales(rows))
    samples: dict[tuple[str, str, str], Sample] = {}
    older: dict[tuple[str, str, str], Sample] = {}
    ahead, saying = hole, sorted(said)

    # The last line of a sale of samples; and the game's count at its last start,
    # with the samples sold, their price and the ships bought back here since.
    last_sale: datetime | None = None
    counted: _Count | None = None
    sold_here = paid_here = rebought = 0

    def off_the_board() -> None:
        nonlocal samples, older
        samples, older, found.unfinished, found.since, found.apart = {}, {}, None, None, None
        found.cleared_at = found.said_at = saying.pop(0)

    def tell_apart(why: Apart) -> None:
        nonlocal samples, older
        older, samples, found.apart = {**older, **samples}, {}, why

    for place, row in enumerate(rows):
        kind, at, line = row["event_type"], row["event_timestamp"], row["payload"]
        while saying and at > saying[0]:
            off_the_board()
        if ahead is not None and at >= ahead.end:
            samples, older, found.unfinished, ahead = {}, {**older, **samples}, None, None
        month = found.months.setdefault(at.astimezone(timezone.utc).strftime("%Y-%m"), [0, 0]) if (
            kind in SALES) else [0, 0]
        if kind == "ScanOrganic":
            going = found.unfinished
            one = _sample(row, 1, None)
            if going is not None and _place(going) != _place(one):
                going = None
            if line.get("ScanType") == "Analyse":
                samples[_place(one)] = _sample(row, 3, going)
                older.pop(_place(one), None)
                found.unfinished, found.since = None, found.since or at
            else:
                # "Log", "Sample" and "Sample" are the three scans of one.
                taken = 1 if line.get("ScanType") == "Log" else min(3, going.scans + 1) if going else 2
                found.unfinished = _sample(row, taken, going, finished=False)
        elif kind == "SellOrganicData":
            income = sale_income(kind, line)
            month[0] += income
            sold_here, paid_here = sold_here + len(_records(line.get("BioData"))), paid_here + income
            for entry in _records(line.get("BioData")):
                if not _take_sold(samples, entry):
                    _take_sold(older, entry)
            if last_sale is None or at - last_sale >= ONE_VISIT:
                # What was told apart before this visit would have been sold in it too.
                older = {}
            last_sale = at
            if samples:
                tell_apart(Apart(NOT_IN_SALE, at))
            found.since, found.said_at = found.since if older else None, None
        elif kind == STATISTICS:
            now = _count(line)
            if now is None:
                continue
            if counted is not None:
                more = now.sold - counted.sold - sold_here
                ship = None not in (now.ships, counted.ships) and now.ships - counted.ships - rebought > 0  # type: ignore[operator]
                had = len(samples) + len(older)
                # Those that an earlier start counted as sold among the same samples.
                before = found.apart.sold or 0 if found.apart and found.apart.why == SOLD_ELSEWHERE else 0
                if more >= 0 and had and (ship or more + before >= had):
                    paid = None if before or None in (now.paid_cr, counted.paid_cr) else (
                        now.paid_cr - counted.paid_cr - paid_here)  # type: ignore[operator]
                    found.elsewhere = Elsewhere(at, had, more + before, paid if more and paid and paid > 0 else None, ship)
                    samples, older, found.since, found.apart = {}, {}, None, None
                elif more > 0 and had:
                    tell_apart(Apart(SOLD_ELSEWHERE, at, more + before))
            counted, sold_here, paid_here, rebought = now, 0, 0, 0
        elif kind == "Resurrect":
            rebought += str(line.get("Option")).casefold() == "rebuy"
        elif kind == "Died":
            lost = _ship_lost(rows, place)
            if at in deaths:
                found.until[at] = Carried(list(samples.values()), last_death=Death(at, lost),
                                          ship_lost_at=found.ship_lost_at, sold=dict(found.sold),
                                          mapped=dict(found.mapped), since=found.since, hole=hole,
                                          older=list(older.values()), scans_sold_at=found.scans_sold_at,
                                          cleared_at=found.cleared_at)
            samples, older, found.unfinished, found.last_death, found.since = {}, {}, None, Death(at, lost), None
            found.said_at, found.apart, last_sale = None, None, None
            if lost:
                found.ship_lost_at = at
        elif kind in ("SellExplorationData", "MultiSellExplorationData"):
            month[1] += sale_income(kind, line)
            systems = (line.get("Systems") if kind == "SellExplorationData"
                       else [one.get("SystemName") for one in _records(line.get("Discovered"))])
            if isinstance(systems, list):
                found.sold.update({name: at for name in systems if isinstance(name, str)})
            found.scans_sold_at = at
        elif kind == "SAAScanComplete":
            probes, target = line.get("ProbesUsed"), line.get("EfficiencyTarget")
            few = isinstance(probes, int) and isinstance(target, int) and probes <= target
            found.mapped[(row["system_id64"], row["body_id"])] = (at, few)
    if ahead is not None:
        # Nothing this page reads came after it.
        samples, older, found.unfinished = {}, {**older, **samples}, None
    while saying:
        off_the_board()
    found.samples, found.older = list(samples.values()), list(older.values())
    if not older:
        found.apart = None
    return found


# -- what a scan pays ------------------------------------------------------------------


def _number(value: object) -> float | None:
    return float(value) if type(value) in (int, float) and 0 <= value < 1e9 else None  # type: ignore[operator]


def scan_worth(scan: Mapping[str, Any], mapped: bool = False, few_probes: bool = False) -> float | None:
    """About what one body's scan pays; None for what is neither star nor
    planet, or has no mass on its line."""
    if isinstance(scan["star_type"], str):
        mass, rule, kind = _number(scan["solar_masses"]), SCANS["stars"], scan["star_type"]
        if mass is None:
            return None
        k = (rule["k_black_hole_or_neutron"] if kind in ("H", "N")
             else rule["k_white_dwarf"] if kind.startswith("D") else rule["k_other"])
        return k + mass * k / rule["divider"]
    mass, rule = _number(scan["earth_masses"]), SCANS["planets"]
    if mass is None or not isinstance(scan["planet_class"], str):
        return None
    kind = scan["planet_class"].strip().casefold()
    k = rule["k"].get(kind, rule["k_other"])
    if scan["terraform_state"] in ("Terraformable", "Terraformed"):
        k += rule["k_terraformable"].get(kind, rule["k_terraformable_other"])
    # Not known counts as somebody else: rather too little than too much.
    discovered, first_map = scan["was_discovered"] is False, scan["was_mapped"] is False
    # Not discovered, yet mapped: a body near where people have always lived,
    # which pays neither extra.
    old_bubble = discovered and not first_map
    times = 1.0
    if mapped:
        times = rule["mapped_first_and_discovered"] if discovered and first_map else (
            rule["mapped_first"] if first_map else rule["mapped"])
    worth = max(rule["least"], (k + k * rule["q"] * mass ** rule["mass_power"]) * times)
    if mapped:
        if not old_bubble:
            worth += max(worth * rule["mapped_extra"], rule["mapped_extra_least"])
        if few_probes:
            worth *= rule["mapped_with_few_probes"]
    return worth * rule["first_discovery"] if discovered and not old_bubble else worth


# -- the answer -----------------------------------------------------------------------


@dataclass(frozen=True)
class Unsold:
    """One sample, with its place and its price."""

    sample: Sample
    name: str
    system_name: str | None
    body_name: str | None
    value_cr: int | None
    bonus: str
    # Whose it is, for a member with more than one commander.
    commander: str | None = None

    @property
    def worth_cr(self) -> int:
        """What it adds to the sum: with the bonus only where it is probably there
        (``bonus``)."""
        if self.value_cr is None or not self.sample.finished:
            return 0
        return self.value_cr * (MULTIPLIER if self.bonus == BONUS_YES else 1)


@dataclass(frozen=True)
class Scans:
    """The scans not sold yet, as an estimate."""

    systems: int
    bodies: int
    mapped: int
    worth_cr: int
    # False where there are more than were added up.
    complete: bool


@dataclass(frozen=True)
class Seen:
    """What says how old a commander's journals are."""

    # The plugin sent the newest line: it sends their exploration as they play.
    by_plugin: bool = False
    # When the plugin last saw them play, journals apart.
    at: datetime | None = None


@dataclass(frozen=True)
class Older:
    """What one commander had on board before a hole in their journals, or what a
    sale left out, or what the game's count says was sold in part. It may be sold
    or lost since, so it is in no sum."""

    commander: str | None
    # Only where ``why`` is IN_A_HOLE.
    hole: Hole | None
    samples: Sequence[Unsold]
    bodies: int
    worth_cr: int
    why: str = IN_A_HOLE
    # The sale, or the start of the game, that set them apart; and how many of them
    # the game counted as sold (``Apart``).
    at: datetime | None = None
    sold: int | None = None


@dataclass(frozen=True)
class Went:
    """What one death of a commander took, with places and prices."""

    commander: str | None
    journal_fid: str | None
    death: Death
    # Each sample, the best paid first, and whether it has been finished again since.
    samples: Sequence[tuple[Unsold, bool]]
    older: int = 0

    @property
    def worth_cr(self) -> int:
        """What they would have paid, by the rules of what is on board."""
        return sum(one.worth_cr for one, _ in self.samples)

    @property
    def at_least(self) -> bool:
        return any(one.bonus == BONUS_UNKNOWN or one.value_cr is None for one, _ in self.samples)


@dataclass(frozen=True)
class NotKnown:
    """A death that took samples, as far as is known: which ones could not be worked
    out in the time there is."""

    commander: str | None
    journal_fid: str | None
    at: datetime


@dataclass(frozen=True)
class View:
    """What one commander, or all of the member's together, have."""

    commander: str | None
    # The commander's number in the game's journals (their FID).
    journal_fid: str | None
    read_to: datetime | None
    samples: Sequence[Unsold]
    unfinished: Sequence[Unsold]
    # None where they could not be added up in time.
    scans: Scans | None
    last_death: Death | None
    months: Mapping[str, tuple[int, int]]
    # What was on board before a hole in the journals, of each commander.
    older: Sequence[Older] = ()
    # Of one commander; nothing for all of them together.
    seen: Seen = Seen()
    # When the member said that this commander had nothing on board any more,
    # while they can take it back.
    said_at: datetime | None = None
    # The newest sale of each commander with samples in it that were never seen
    # here, while that is told of.
    unseen: Sequence[Unseen] = ()
    # The newest time the game's own count took each commander's samples off the
    # board, while that is told of.
    elsewhere: Sequence[Elsewhere] = ()
    # What each death took, while that is told of, the newest first.
    taken: Sequence[Went] = ()
    # The deaths that may have to be told of, and there was no time to work out.
    not_known: Sequence[NotKnown] = ()
    # There was no time to look whether part of the journals is missing since the oldest
    # of what is on board: some of it may be sold or lost.
    not_checked: bool = False

    @property
    def samples_cr(self) -> int:
        return sum(one.worth_cr for one in self.samples)

    @property
    def samples_since(self) -> datetime | None:
        """When the oldest of the samples was finished."""
        return min((one.sample.at for one in self.samples), default=None)

    @property
    def total_cr(self) -> int:
        return self.samples_cr + (self.scans.worth_cr if self.scans else 0)


def bonus(sample: Sample, lived_in: bool, walked_on_before: bool = False) -> str:
    """Whether the first-time bonus is there. On a planet that somebody had walked
    on before the member, "not logged" proves nothing."""
    if lived_in or sample.was_logged is True:
        return BONUS_NO
    return BONUS_YES if sample.was_logged is False and not walked_on_before else BONUS_UNKNOWN


@dataclass(frozen=True)
class Read:
    """Everything read for one member."""

    # The member's commanders, by number: their names.
    commanders: Mapping[uuid.UUID, str]
    read_to: Mapping[uuid.UUID, datetime | None]
    carried: Mapping[uuid.UUID, Carried]
    # None where they could not be read in time.
    scans: Rows | None
    names: Mapping[tuple[str, str], tuple[str | None, str | None]] = field(default_factory=dict)
    lived_in: frozenset[str] = frozenset()
    fids: Mapping[uuid.UUID, str] = field(default_factory=dict)
    seen: Mapping[uuid.UUID, Seen] = field(default_factory=dict)
    # When the member's plugin last reached the site, whichever commander it was.
    plugin_heard_at: datetime | None = None
    # It has sent some of their exploration, now or once.
    plugin_sends: bool = False
    # Of each commander who has one, the sale to tell of.
    unseen: Mapping[uuid.UUID, Unseen] = field(default_factory=dict)
    # The planets that somebody had walked on before the member, by system and body.
    walked: frozenset[tuple[str, str]] = frozenset()
    # Of each commander who has any, what their deaths took, while that is told of:
    # the newest first.
    taken: Mapping[uuid.UUID, Sequence[Taken]] = field(default_factory=dict)
    # And the deaths of theirs, and what they have on board, before which there was no
    # time to look for a hole.
    not_known: Mapping[uuid.UUID, Sequence[datetime]] = field(default_factory=dict)
    not_checked: Collection[uuid.UUID] = frozenset()
    # Of each commander, the systems where something they sampled was sold, the newest sample first.
    # Only where the map asked.
    sold_in: Mapping[uuid.UUID, Sequence[str]] = field(default_factory=dict)


def _unsold(sample: Sample, read: Read, commander: str | None = None) -> Unsold:
    price = PRICES.get(sample.species, {})
    body_name, system_name = read.names.get((sample.system_id64, sample.body_id), (None, None))
    return Unsold(sample, price.get("name") or sample.called or sample.species or "Not known", system_name, body_name,
                  price.get("value_cr"), 
                  bonus(sample, sample.system_id64 in read.lived_in, _planet(sample) in read.walked), commander)


def _scans(rows: Rows, mine: Carried, complete: bool) -> Scans:
    since = max(mine.ship_lost_at or BEFORE_ANY_JOURNAL, mine.cleared_at or BEFORE_ANY_JOURNAL)
    systems, bodies, mapped, worth = set(), 0, 0, 0.0
    for row in rows:
        at, few = mine.mapped.get((row["system_id64"], row["body_id"]), (since, False))
        value = scan_worth(row, at > since, few)
        if value is not None:
            systems.add(row["system_id64"])
            bodies, mapped, worth = bodies + 1, mapped + (at > since), worth + value
    return Scans(len(systems), bodies, mapped, round(worth), complete)


def _older(mine: Carried, rows: Rows, read: Read, whose: str | None) -> tuple[Rows, list[Older]]:
    """The scans that are surely on board, and what was there before a hole.
    A body that was scanned again after it pays only if it was not sold in it."""
    hole = mine.hole
    if hole is None:
        apart = mine.apart
        if apart is None or not mine.older:
            return rows, []
        left = sorted((_unsold(one, read, whose) for one in mine.older),
                      key=lambda one: (-one.worth_cr, one.name, one.sample.at))
        return rows, [Older(whose, None, left, 0, sum(one.worth_cr for one in left), apart.why, apart.at, apart.sold)]
    before = [row for row in rows if row["scanned_at"] < hole.end]
    after = [row for row in rows if row["scanned_at"] >= hole.end]
    if mine.scans_sold_at is not None and mine.scans_sold_at >= hole.end:
        # What was still there would have been sold then too.
        before = []
    samples = sorted((_unsold(one, read, whose) for one in mine.older),
                     key=lambda one: (-one.worth_cr, one.name, one.sample.at))
    scans = _scans(before, mine, True)
    if not samples and not scans.bodies:
        return after, []
    return after, [Older(whose, hole, samples, scans.bodies, sum(one.worth_cr for one in samples) + scans.worth_cr)]


def views(read: Read) -> list[View]:
    """All of the member's commanders together, then each apart; one alone has
    no "together"."""
    rows: dict[uuid.UUID, list[Mapping[str, Any]]] = {number: [] for number in read.commanders}
    complete = read.scans is None or len(read.scans) <= BODIES_MAX
    for row in (read.scans or ())[:BODIES_MAX]:
        rows[row["commander_id"]].append(row)
    each = []
    for number, name in read.commanders.items():
        mine = read.carried.get(number, Carried())
        whose = name if len(read.commanders) > 1 else None
        sure, older = _older(mine, rows[number], read, whose)
        samples = sorted((_unsold(one, read, whose) for one in mine.samples),
                         key=lambda one: (-one.worth_cr, one.name, one.sample.at))
        each.append(View(
            name, read.fids.get(number), read.read_to.get(number), samples,
            [_unsold(mine.unfinished, read, whose)] if mine.unfinished else [],
            None if read.scans is None else _scans(sure, mine, complete), mine.last_death,
            {month: (sums[0], sums[1]) for month, sums in sorted(mine.months.items()) if any(sums)},
            older, read.seen.get(number, Seen()), mine.said_at,
            [replace(read.unseen[number], commander=whose)] if number in read.unseen else [],
            [replace(gone, commander=whose)] if (gone := to_tell_elsewhere(mine, read.read_to.get(number))) else [],
            [_went(one, read, whose, read.fids.get(number)) for one in read.taken.get(number, ())],
            [NotKnown(whose, read.fids.get(number), at) for at in read.not_known.get(number, ())],
            number in read.not_checked))
    return [_together(each), *each] if len(each) > 1 else each


def _went(lost: Taken, read: Read, whose: str | None, fid: str | None) -> Went:
    each = sorted(((_unsold(one, read, whose), _place(one) in lost.again) for one in lost.samples),
                  key=lambda one: (-one[0].worth_cr, one[0].name, one[0].sample.at))
    return Went(whose, fid, lost.death, each, lost.older)


def _together(each: Sequence[View]) -> View:
    months: dict[str, tuple[int, int]] = {}
    for view in each:
        for month, (samples, scans) in view.months.items():
            before = months.get(month, (0, 0))
            months[month] = (before[0] + samples, before[1] + scans)
    scans = [view.scans for view in each if view.scans is not None]
    return View(
        commander=None, journal_fid=None, read_to=max((view.read_to for view in each if view.read_to), default=None),
        samples=sorted((one for view in each for one in view.samples),
                       key=lambda one: (-one.worth_cr, one.name, one.sample.at)),
        unfinished=[one for view in each for one in view.unfinished],
        scans=None if len(scans) < len(each) else Scans(
            sum(one.systems for one in scans), sum(one.bodies for one in scans), sum(one.mapped for one in scans),
            sum(one.worth_cr for one in scans), all(one.complete for one in scans)),
        # One commander's death says nothing of what another carries.
        last_death=None, months=dict(sorted(months.items())), older=[one for view in each for one in view.older],
        unseen=[one for view in each for one in view.unseen],
        elsewhere=[one for view in each for one in view.elsewhere],
        taken=sorted((one for view in each for one in view.taken), key=lambda one: one.death.at, reverse=True),
        not_known=sorted((one for view in each for one in view.not_known), key=lambda one: one.at, reverse=True),
        not_checked=any(view.not_checked for view in each))


# -- nothing on board any more --------------------------------------------------------

# One row of the member's marks (``v3_private.member_mark``) for each time they
# said it, named by the commander's number here and the second it was said.
SAID_SQL = """
SELECT mine.commander_id, said.changed_at AS said_at
  FROM unnest($2::uuid[]) AS mine(commander_id)
  JOIN v3_private.member_mark said
    ON said.owner_account_id = $1 AND said.kind = $3 AND split_part(said.thing, '.', 1) = mine.commander_id::text
 ORDER BY said.changed_at
"""
SAY_SQL = """
INSERT INTO v3_private.member_mark (owner_account_id, kind, thing, mark, changed_at)
SELECT $1::uuid, $3::text, $2::uuid::text || '.' || floor(extract(epoch FROM said.at))::text, $4::text, said.at
  FROM (SELECT clock_timestamp() AS at) said
ON CONFLICT (owner_account_id, kind, thing) DO NOTHING
"""
TAKE_BACK_SQL = """
DELETE FROM v3_private.member_mark
 WHERE owner_account_id = $1 AND kind = $3
   AND thing = (SELECT said.thing FROM v3_private.member_mark said
                 WHERE said.owner_account_id = $1 AND said.kind = $3
                   AND split_part(said.thing, '.', 1) = $2::uuid::text
                 ORDER BY said.changed_at DESC LIMIT 1)
"""


async def said_nothing(connection: asyncpg.Connection, account_id: uuid.UUID,
                       commanders: Sequence[uuid.UUID]) -> dict[uuid.UUID, list[datetime]]:
    """When the member said that nothing was on board, for each of these
    commanders of theirs of whom they ever did, the first first. Nothing before
    migration 057 is there."""
    found: dict[uuid.UUID, list[datetime]] = {}
    if await member_marks.ready(connection):
        for row in await connection.fetch(SAID_SQL, account_id, commanders, member_marks.ON_BOARD):
            found.setdefault(row["commander_id"], []).append(row["said_at"])
    return found


async def say_nothing(connection: asyncpg.Connection, account_id: uuid.UUID, commander_id: uuid.UUID) -> None:
    """Keep that this commander of the member's has nothing on board any more,
    as of now. Call it in a transaction, where migration 057 is there."""
    await connection.execute(SAY_SQL, account_id, commander_id, member_marks.ON_BOARD, member_marks.NOTHING)
    await member_marks.clear_old(connection, account_id)


async def take_back(connection: asyncpg.Connection, account_id: uuid.UUID, commander_id: uuid.UUID) -> None:
    """Forget the last time the member said so of this commander."""
    await connection.execute(TAKE_BACK_SQL, account_id, commander_id, member_marks.ON_BOARD)


# -- the reading ----------------------------------------------------------------------


def by_commander(rows: Iterable[Mapping[str, Any]], said: Mapping[uuid.UUID, Sequence[datetime]],
                 holes: Mapping[uuid.UUID, Hole] | None = None) -> dict[uuid.UUID, Carried]:
    # One who said that nothing is on board may have no line of these kinds.
    # What was on board at each of the late deaths is kept too (``taken``).
    return {commander: carried(mine, late_deaths(mine), hole=(holes or {}).get(commander), said=said.get(commander, ()))
            for commander, mine in _lines(rows, said).items()}


def _lines(rows: Iterable[Mapping[str, Any]], said: Mapping[uuid.UUID, Sequence[datetime]]
           ) -> dict[uuid.UUID, list[Mapping[str, Any]]]:
    lines: dict[uuid.UUID, list[Mapping[str, Any]]] = {commander: [] for commander in said}
    for row in rows:
        lines.setdefault(row["commander_id"], []).append(row)
    return lines


class LateDeaths:
    """What one commander's deaths took, while that is told of: from their lines, and a
    time that is missing before each. None of it asks the database."""

    def __init__(self, rows: Rows, mine: Carried, read_to: datetime | None, said: Sequence[datetime] = ()) -> None:
        self._rows, self._read_to, self._said = rows, read_to, said
        # As if nothing were missing, the newest first. Only before these is a hole looked
        # for; past ``DEATHS_MAX`` of them the older ones are left out.
        self.took: dict[datetime, Taken] = {}
        # Since when there was a sample on board at each.
        self.since: dict[datetime, datetime | None] = {}
        late = [at for at in sorted(mine.until, reverse=True) if read_to and read_to - at <= TOLD_FOR]
        if not late:
            # Most of the time: nothing more is worked out.
            return
        self._still, self._finished = went_with_a_death(rows, said), finished_last(rows)
        for died in late:
            found = to_tell_taken(taken(mine.until[died], self._still, self._finished), read_to)
            if found is not None and len(self.took) < DEATHS_MAX:
                self.took[died], self.since[died] = found, mine.until[died].since

    def with_hole(self, died: datetime, hole: Hole | None) -> Taken | None:
        """What it took, where ``hole`` is the last one before it, as the flight log does
        it (``lost_in``): what was on board before that may have been sold in it. None
        where nothing is left to tell."""
        if hole is None:
            return self.took[died]
        then = carried(self._rows, [died], hole, self._said).until[died]
        return to_tell_taken(taken(then, self._still, self._finished), self._read_to)


async def _taken(connection: asyncpg.Connection, looks: Looks, late: Mapping[uuid.UUID, LateDeaths]
                 ) -> tuple[dict[uuid.UUID, list[Taken]], dict[uuid.UUID, list[datetime]]]:
    """What the deaths took, and those of which there was no time to find out: by
    commander, and in both the newest first. That is the order they are looked into, whoever
    died: the one a member has come back from is the one they want to read of."""
    told: dict[uuid.UUID, list[Taken]] = {}
    not_known: dict[uuid.UUID, list[datetime]] = {}
    for died, number in sorted(((at, number) for number, deaths in late.items() for at in deaths.took), reverse=True):
        since = late[number].since[died]
        try:
            hole = None if since is None else await looks.hole(
                connection, last_hole, number, since, died - timedelta(microseconds=1))
        except NotLooked:
            not_known.setdefault(number, []).append(died)
            continue
        if found := late[number].with_hole(died, hole):
            told.setdefault(number, []).append(found)
    return told, not_known


def _on_board_since(mine: Carried, scans: Rows, commander_id: uuid.UUID) -> datetime | None:
    """Since when a commander has had something on board of what they have now."""
    since = min((row["scanned_at"] for row in scans if row["commander_id"] == commander_id), default=mine.since)
    return None if since is None else min(since, mine.since or since)


async def _hole(connection: asyncpg.Connection, account_id: uuid.UUID, commander_id: uuid.UUID, mine: Carried,
                scans: Rows, until: datetime) -> Hole | None:
    """The last hole in a commander's journals since the oldest of what they had
    on board, for the flight log. None where there is none, and where that took too long."""
    since = _on_board_since(mine, scans, commander_id)
    if since is None:
        return None
    try:
        async with connection.transaction():
            return await last_hole(connection, account_id, commander_id, since, until)
    except (asyncpg.QueryCanceledError, TimeoutError):
        return None


def to_tell(mine: Carried, read_to: datetime | None) -> Unseen | None:
    """The newest sale with samples never seen here, for as long as it is told of."""
    newest = mine.unseen[-1] if mine.unseen else None
    return newest if newest and read_to and read_to - newest.sold_at <= TOLD_FOR else None


def to_tell_elsewhere(mine: Carried, read_to: datetime | None) -> Elsewhere | None:
    """What the game's count took off the board, for as long as it is told of."""
    gone = mine.elsewhere
    return gone if gone and read_to and read_to - gone.at <= TOLD_FOR else None


async def _when_missing(connection: asyncpg.Connection, account_id: uuid.UUID, commander_id: uuid.UUID,
                        sale: Unseen) -> Unseen:
    """The sale, with the time that is probably missing. Without it where that
    cannot be told, and where it took too long."""
    try:
        async with connection.transaction():
            return replace(sale, hole=await only_hole(
                connection, account_id, commander_id, looked_from(sale), sale.sold_at))
    except (asyncpg.QueryCanceledError, TimeoutError):
        return sale


def looked_from(sale: Unseen) -> datetime:
    return max(sale.since or BEFORE_ANY_JOURNAL, sale.sold_at - LOOKED_FOR)


async def proven(connection: asyncpg.Connection, account_id: uuid.UUID, commander_id: uuid.UUID,
                 holes: Sequence[Hole]) -> list[Hole]:
    """Of these times in one commander's journals, those that are sure, and those
    that a sale of samples never seen here speaks for."""
    if all(hole.sure for hole in holes):
        return list(holes)
    rows = await connection.fetch(EVENTS_SQL, account_id, [commander_id], list(_SOLD_OR_LOST), EVENTS_MAX + 1)
    sales = unseen_sales(rows) if len(rows) <= EVENTS_MAX else []
    told = {(await _when_missing(connection, account_id, commander_id, sale)).hole
            for sale in sales_after(sales, holes)}
    return [hole for hole in holes if hole.sure or hole in told]


def sales_after(sales: Iterable[Unseen], holes: Iterable[Hole]) -> list[Unseen]:
    """The sales that may speak for one of ``holes`` that is not sure."""
    return [sale for sale in sales
            if any(not hole.sure and looked_from(sale) <= hole.end <= sale.sold_at for hole in holes)]


async def _unsold_scans(connection: asyncpg.Connection, account_id: uuid.UUID, commanders: Sequence[uuid.UUID],
                        found: Mapping[uuid.UUID, Carried], before: datetime | None = None) -> Rows | None:
    mine = [found.get(one, Carried()) for one in commanders]
    lost = [one.ship_lost_at or BEFORE_ANY_JOURNAL for one in mine]
    cleared = [one.cleared_at or BEFORE_ANY_JOURNAL for one in mine]
    sold = [(one, name, at) for one, mine in found.items() for name, at in mine.sold.items()]
    try:
        async with connection.transaction():
            return await connection.fetch(
                SCANS_SQL if before is None else SCANS_BEFORE_SQL, account_id, commanders, commanders, lost,
                *([one[column] for one in sold] for column in range(3)), BODIES_MAX + 1, cleared,
                *([] if before is None else [before]))
    except asyncpg.QueryCanceledError:
        # The samples are what the page is for: they are shown without.
        return None


async def read(connection: asyncpg.Connection, account_id: uuid.UUID, where_sold: bool = False) -> Read:
    """The member's own rows, and those of nobody else, in one read-only
    picture of the database, within ``ANSWER_SECONDS``. ``where_sold``: also the systems of
    what they sold, from the same rows."""
    with Looks(account_id) as looks:
        async with asyncio.timeout(ANSWER_SECONDS):
            return await _read(connection, account_id, looks, where_sold)


async def _read(connection: asyncpg.Connection, account_id: uuid.UUID, looks: Looks, where_sold: bool) -> Read:
    async with connection.transaction(isolation="repeatable_read", readonly=True):
        await connection.execute("SELECT set_config('statement_timeout', $1, true)", str(STATEMENT_TIMEOUT_MS))
        mine = await verified_commanders(connection, account_id)
        commanders = {row["commander_id"]: row["commander_name"] for row in mine}
        numbers = list(commanders)
        if not numbers:
            return Read({}, {}, {}, ())
        rows = await connection.fetch(EVENTS_SQL, account_id, numbers, list(_EVENTS), EVENTS_MAX + 1)
        if len(rows) > EVENTS_MAX:
            raise TooManyLines
        newest = {row["commander_id"]: row for row in await connection.fetch(READ_TO_SQL, account_id, numbers)}
        read_to = {number: newest[number]["read_to"] if number in newest else None for number in numbers}
        fids = {row["commander_id"]: row["journal_fid"] for row in mine}
        seen_at = {row["journal_fid"]: row["seen_at"]
                   for row in await connection.fetch(SEEN_SQL, account_id, list(fids.values()))}
        seen = {number: Seen(number in newest and bool(newest[number]["by_plugin"]), seen_at.get(fids[number]))
                for number in numbers}
        heard_at = await keys.last_heard(connection, account_id)
        sends = await connection.fetchval(SENDS_SQL, account_id)
        said = await said_nothing(connection, account_id, numbers)
        found = by_commander(rows, said)
        scans = await _unsold_scans(connection, account_id, numbers, found)
        # The deaths before all else: what is found of one is kept, so they take their time
        # once, where what is on board is looked into again with every new line.
        lines = _lines(rows, said)
        went, not_known = await _taken(connection, looks, {
            number: LateDeaths(lines[number], found[number], read_to[number], said.get(number, ()))
            for number in numbers if number in found})
        # Only what is on board can have gone in a hole.
        holes: dict[uuid.UUID, Hole] = {}
        not_checked: set[uuid.UUID] = set()
        for number in numbers:
            since = _on_board_since(found.get(number, Carried()), scans or (), number)
            try:
                if since is not None and (hole := await looks.hole(connection, last_hole, number, since)):
                    holes[number] = hole
            except NotLooked:
                not_checked.add(number)
        if holes:
            found = {**{number: Carried(hole=hole) for number, hole in holes.items()}, **by_commander(rows, said, holes)}
        unseen = {number: sale for number in numbers if (sale := to_tell(found.get(number, Carried()), read_to[number]))}
        for number, sale in unseen.items():
            try:
                unseen[number] = replace(sale, hole=await looks.hole(
                    connection, only_hole, number, looked_from(sale), sale.sold_at))
            except NotLooked:
                # It is told without the time that is probably missing.
                pass
        # What is on board, and what the deaths took: their names and bonus are asked together.
        told = [one for mine in found.values()
                for one in (*mine.samples, *mine.older, *([mine.unfinished] if mine.unfinished else ()))]
        told += [one for lost in went.values() for each in lost for one in each.samples]
        places = sorted({(one.system_id64, one.body_id) for one in told})
        names = await connection.fetch(NAMES_SQL, account_id, [one[0] for one in places], [one[1] for one in places])
        walked = await walked_on(connection, account_id, places)
        lived_in = await _lived_in(connection, told)
    sold_in = {number: await asyncio.to_thread(sold_systems, lines.get(number, ()), found[number].samples,
                                               said.get(number, ()))
               for number in numbers if number in found} if where_sold else {}
    return Read(commanders, read_to, found, scans,
                {(row["system_id64"], row["body_id"]): (row["body_name"], row["system_name"]) for row in names},
                lived_in, fids, seen, heard_at, sends, unseen, walked, went, not_known, not_checked, sold_in)


# -- one commander's samples alone, for the plugin ---------------------------------------


@dataclass(frozen=True)
class OnBoard:
    """The finished samples one commander has not sold: ``View.samples``, and their sum."""

    worth_cr: int
    samples: int
    # Their newest line here.
    read_to: datetime | None
    # When the oldest of those samples was finished.
    since: datetime | None = None
    # Where they sampled last (``sampled_last``).
    last: tuple[Sample, ...] = ()
    # Every sample they ever finished, by system, and what became of it (``became``).
    before: Mapping[str, tuple[Before, ...]] = field(default_factory=dict)


# So many kinds of life are on one planet at most, and a system has few such planets.
LAST_MAX: Final = 60


def sampled_last(mine: Carried) -> tuple[Sample, ...]:
    """The samples on board from the system where the commander sampled last, with the one
    that is begun and not finished, the oldest first. For the plugin on another PC of theirs,
    which has none of the game's lines about them: what is sold or lost is not among them, nor
    what is told apart because it may be."""
    known = [*mine.samples, *([mine.unfinished] if mine.unfinished is not None else [])]
    if not known:
        return ()
    system = max(known, key=lambda one: one.at).system_id64
    return tuple(sorted((one for one in known if one.system_id64 == system and one.genus), key=lambda one: one.at)[-LAST_MAX:])


async def on_board(connection: asyncpg.Connection, account_id: uuid.UUID, commander_id: uuid.UUID,
                   timeout_ms: int) -> OnBoard:
    """The same samples and the same sum as ``read`` and ``views`` have for this
    commander, without the scans, the names and all else that a page shows: of the
    reading that is by far the most. A hole in the journals is looked for from the first of the
    samples on, where the page may begin with an older scan. Where that search takes
    too long nothing is said, as what was sold in a hole would be counted."""
    async with connection.transaction(isolation="repeatable_read", readonly=True):
        await connection.execute("SELECT set_config('statement_timeout', $1, true)", str(timeout_ms))
        rows = await connection.fetch(EVENTS_SQL, account_id, [commander_id], list(_ON_BOARD), EVENTS_MAX + 1)
        if len(rows) > EVENTS_MAX:
            raise TooManyLines
        newest = await connection.fetchrow(READ_TO_SQL, account_id, [commander_id])
        said = (await said_nothing(connection, account_id, [commander_id])).get(commander_id, ())
        mine = carried(rows, said=said)
        if mine.samples and mine.since is not None and (
                hole := await last_hole(connection, account_id, commander_id, mine.since)):
            mine = carried(rows, hole=hole, said=said)
        read = Read({}, {}, {}, (), lived_in=await _lived_in(connection, mine.samples),
                    walked=await walked_on(connection, account_id, _planets(mine.samples)))
    return OnBoard(worth_of(mine.samples, read), len(mine.samples), newest["read_to"] if newest else None,
                   min((one.at for one in mine.samples), default=None), sampled_last(mine),
                   became(rows, mine.samples, said))


# -- what a death took, for the flight log --------------------------------------------


@dataclass(frozen=True)
class Lost:
    """What went unsold with one death: the samples always, the scans with the
    ship."""

    samples: int
    bodies: int
    worth_cr: int
    # Samples from before a hole in the journals, not among those: they may have
    # been sold or lost in it.
    older: int = 0


def worth_of(samples: Iterable[Sample], read: Read) -> int:
    return sum(_unsold(one, read).worth_cr for one in samples)


def is_least(samples: Iterable[Sample], read: Read) -> bool:
    """Whether what ``worth_of`` says of them is the least they pay: the bonus of one is
    not known, or its price."""
    return any(one.bonus == BONUS_UNKNOWN or one.value_cr is None for one in (_unsold(one, read) for one in samples))


async def finished_in(connection: asyncpg.Connection, account_id: uuid.UUID, rows: Rows) -> tuple[int, int, bool]:
    """How many samples were finished in some of one commander's ``ScanOrganic``
    lines, what they pay, by the rules of what they carry, and whether that is the
    least; sold or lost since makes no difference. A species taken twice on one
    planet is one: only one of the two can have been sold. One with no price here
    adds nothing to the sum."""
    samples = carried(rows).samples
    read = Read({}, {}, {}, (), lived_in=await _lived_in(connection, samples),
                walked=await walked_on(connection, account_id, _planets(samples), QUERY_TIMEOUT_SECONDS))
    return len(samples), worth_of(samples, read), is_least(samples, read)


def _planets(samples: Iterable[Sample]) -> list[tuple[str, str]]:
    return sorted({_planet(one) for one in samples})


def lost(mine: Carried, scans: Rows | None, lived_in: Collection[str],
         walked: Collection[tuple[str, str]] = ()) -> Lost | None:
    """What ``mine``, as it was when the member died, came to. None where the
    scans are not known: a sum without them would be too little."""
    read = Read({}, {}, {}, (), lived_in=frozenset(lived_in), walked=frozenset(walked))
    samples = worth_of(mine.samples, read)
    if mine.last_death is None or not mine.last_death.ship_lost:
        return Lost(len(mine.samples), 0, samples, len(mine.older))
    if scans is None or len(scans) > BODIES_MAX:
        return None
    went = _scans(_older(mine, scans, read, None)[0], mine, True)
    return Lost(len(mine.samples), went.bodies, samples + went.worth_cr, len(mine.older))


async def lost_in(connection: asyncpg.Connection, account_id: uuid.UUID, commander_id: uuid.UUID,
                  deaths: Collection[datetime]) -> dict[datetime, Lost | None]:
    """What each of these deaths of one commander took, as far as the
    member's own journals say; None where it could not be worked out."""
    try:
        async with connection.transaction(isolation="repeatable_read", readonly=True):
            await connection.execute("SELECT set_config('statement_timeout', $1, true)", str(STATEMENT_TIMEOUT_MS))
            rows = await connection.fetch(EVENTS_SQL, account_id, [commander_id], list(_EVENTS), EVENTS_MAX + 1)
            if len(rows) > EVENTS_MAX:
                return dict.fromkeys(deaths)
            said = (await said_nothing(connection, account_id, [commander_id])).get(commander_id, ())
            until = carried(rows, deaths, said=said).until
            ships = [at for at, mine in until.items() if mine.last_death and mine.last_death.ship_lost][:SHIPS_MAX]
            scans = {at: await _unsold_scans(connection, account_id, [commander_id], {commander_id: until[at]}, at)
                     for at in ships}
            for at, mine in until.items():
                before = at - timedelta(microseconds=1)
                if hole := await _hole(connection, account_id, commander_id, mine, scans.get(at) or (), before):
                    until[at] = carried(rows, [at], hole, said).until[at]
            samples = [one for mine in until.values() for one in mine.samples]
            lived_in = await _lived_in(connection, samples)
            walked = await walked_on(connection, account_id, _planets(samples))
    except asyncpg.QueryCanceledError:
        return dict.fromkeys(deaths)
    return {at: lost(until[at], scans.get(at), lived_in, walked) if at in until else None for at in deaths}


async def _lived_in(connection: asyncpg.Connection, samples: Iterable[Sample]) -> frozenset[str]:
    """Those of the samples' systems where people live."""
    systems = sorted({int(one.system_id64) for one in samples
                      if one.system_id64.isdigit() and int(one.system_id64) <= BIGGEST_ID})
    return frozenset(str(row["system_id64"]) for row in await connection.fetch(LIVED_IN_SQL, systems))


@dataclass(frozen=True)
class SampledThere:
    """What the member has sampled in some systems."""

    # For each planet, by the game's own numbers, the species and when. Not what a commander
    # lost before selling it.
    kept: dict[tuple[int, int], dict[str, datetime]] = field(default_factory=dict)
    # The systems where each commander has one of those; None for lines of no commander.
    by: dict[uuid.UUID | None, frozenset[int]] = field(default_factory=dict)
    # The planets where a commander lost one: it is there to be sampled again.
    lost: frozenset[tuple[int, int]] = frozenset()


async def sampled_there(connection: asyncpg.Connection, account_id: uuid.UUID, systems: Sequence[int]) -> SampledThere:
    """What the member has already sampled in these systems, whose it was, and what they lost."""
    found: dict[tuple[int, int], dict[str, datetime]] = {}
    by: dict[uuid.UUID | None, set[int]] = {}
    gone: set[tuple[int, int]] = set()
    sampled = await connection.fetch(SAMPLED_SQL, account_id, [str(one) for one in systems])
    lost = await _lost_unsold(connection, account_id, sampled)
    for row in sampled:
        code = species_code(row["species"])
        if not code or row["body_id"] is None:
            continue
        place = (int(row["system_id64"]), int(row["body_id"]))
        if (row["system_id64"], row["body_id"], code) in lost.get(row["commander_id"], ()):
            gone.add(place)
            continue
        done = found.setdefault(place, {})
        done[code] = min(row["sampled_at"], done.get(code, row["sampled_at"]))
        by.setdefault(row["commander_id"], set()).add(place[0])
    return SampledThere(found, {whose: frozenset(each) for whose, each in by.items()}, frozenset(gone))


async def sampled_in(connection: asyncpg.Connection, account_id: uuid.UUID,
                     systems: Sequence[int]) -> dict[tuple[int, int], dict[str, datetime]]:
    """What the member has already sampled in these systems: for each planet,
    by the game's own numbers, the species and when. Not what a commander lost
    before selling it: that is there to be sampled again."""
    return (await sampled_there(connection, account_id, systems)).kept


async def _lost_unsold(connection: asyncpg.Connection, account_id: uuid.UUID,
                      sampled: Rows) -> dict[uuid.UUID, set[tuple[str, str, str]]]:
    """What each commander who has ``sampled`` something lost before selling it.
    Their sales are read only where they have died since. Nothing is taken as
    lost where that took too long or there are too many lines."""
    first: dict[uuid.UUID, datetime] = {}
    for row in sampled:
        if row["commander_id"] is not None:
            first[row["commander_id"]] = min(row["sampled_at"], first.get(row["commander_id"], row["sampled_at"]))
    if not first:
        return {}
    try:
        async with connection.transaction():
            deaths = await connection.fetch(EVENTS_SQL, account_id, list(first), ["Died"], EVENTS_MAX + 1)
            died = sorted({row["commander_id"] for row in deaths
                           if row["event_timestamp"] > first[row["commander_id"]]})
            if not died:
                return {}
            rows = await connection.fetch(EVENTS_SQL, account_id, died, list(_SOLD_OR_LOST), EVENTS_MAX + 1)
            said = await said_nothing(connection, account_id, died)
    except asyncpg.QueryCanceledError:
        return {}
    if len(rows) > EVENTS_MAX:
        return {}
    lines: dict[uuid.UUID, list[Mapping[str, Any]]] = {}
    for row in rows:
        lines.setdefault(row["commander_id"], []).append(row)
    return {commander: went_with_a_death(mine, said.get(commander, ())) for commander, mine in lines.items()}
