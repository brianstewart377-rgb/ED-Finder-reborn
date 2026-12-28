"""Which body each build of a colony is at, where no station's record says it:
for Plan's "Start from what stands here" (what_stands.py). The game says it of
a finished port on the ground, and of nothing else.

**On the ground, from the member's own uploaded journals.** A docking names no
body. What the site keeps of ``ApproachBody``, ``LeaveBody`` and ``Location``
is one line for each planet, not one for each time (journal/identity.py), so
which came last before a docking is not known. Which journal FILES each line
was in is kept (``journal_file_event``), and a file is one session of play. To
dock on the ground in a session, the commander flew to that planet in it, or
began it there: the planet is one of those the file names. So the planets every
such file has in common are the only ones it can be, and where that is one, it
is known. Not used: a docking by taxi or in somebody else's ship; the second
part of a session (the way there may be in the first); a file that began docked
where the game named no planet.

A landing says more: the game names what is nearest (``NearestDestination``),
which is on the same planet however far it is.

**In orbit, and on the ground where the journals do not say.** Every docking
says how far from the arrival star the station was, and that is where its body
was. A body's own orbit says the nearest and the farthest it ever is from that
star (``reach``): a body that never is that far is not the one. Checked on
every station of twelve real systems whose planet Spansh names (255 of them;
tests/test_which_body.py): the right one was always among those left, and where
one was left it was the right one. (A station that circles the star itself, and is
just as far from it as a planet, would be taken for the planet's.) Which body is NEAREST that distance in the
galaxy file says little: moons move, and it was the wrong one half the time.

**By the orbits** (``by_orbit``; for the system map, routers/v3.py, and for
the likely bodies of a build in orbit, what_stands.py). The
distance is of one moment, and where every body was at that moment can be
worked out (edfinder_api/orbits.py). A body that was not that far then, within
a few of its own radii, is not the one either. On 635 stations in orbit of 96
real colonies whose body players had typed in elsewhere: one body was left for
376, the typed one in 354 of them; in most of the rest the typed one was among
two or three. An asteroid base is only at a body with a ring or a belt.

Nothing is guessed: ``Found.body`` is what the journals say, ``Found.likely``
the bodies left. Where two things disagree, neither is taken.

All of it is for one system by an index: the member's own dockings there (at
most ``MOST_DOCKINGS`` are read), their lines about its planets
(``MOST_LINES``) and landings (``MOST_LANDINGS``), in which of at most
``MOST_FILES`` files those were, and the system's bodies.
"""
from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
import re
from typing import Any, Optional
import uuid

from edfinder_api.haul.standing import plain
from edfinder_api.orbits import Orbits
from shared_contracts.landable import as_of_today

ORBIT, GROUND = "orbital", "surface"
# The ends of the words the file, the feed and the game have for a station's type.
_ON_THE_GROUND = ("planetary", "crater", "surface", "settlement")
_IN_ORBIT = ("coriolis", "orbis", "ocellus", "dodec", "outpost", "asteroid", "space")

MOST_DOCKINGS = 5_000
# A start of the game in the system is a line of its own each time.
MOST_LINES = 5_000
MOST_LANDINGS = 1_000
# The newest sessions of each site are enough, and of all sites together.
FILES_A_SITE = 12
MOST_FILES = 100
MOST_BODIES = 1_000
# More are no help: the page then shows all bodies, the nearest first.
MOST_LIKELY = 12

KM_PER_LS = 299_792.458
# How far a station is from the middle of its planet at the most, and what the
# records are rounded by. In the real systems it was under 0.3.
ROUND_A_PLANET_LS = 2.0
# Round a star it is farther out: at least this, or so many of its radii.
ROUND_A_STAR_LS, STAR_RADII = 40.0, 20.0
AT_THE_PLANET_LS = 1.0
# By its orbit: how many of its body's radii a station is from the middle of it
# at the most, and how far out the sum can be, with so much of the distance.
RADII, OUT_LS, OUT = 5.0, 0.03, 3e-7
# Of a body whose own is not known.
A_RADIUS_KM = 6_000.0

# $1 the account, $2 the system. A docking is one line for each time.
DOCKINGS_SQL = f"""
SELECT docked.market_id, docked.journal_file_id, file.file_name, max(docked.at) AS at,
       min(docked.ls) AS least, max(docked.ls) AS most
  FROM (SELECT event.event_payload->>'MarketID' AS market_id, event.journal_file_id, event.owner_account_id,
               event.event_timestamp AS at,
               CASE WHEN jsonb_typeof(event.event_payload->'DistFromStarLS') = 'number'
                    THEN (event.event_payload->>'DistFromStarLS')::float8 END AS ls
          FROM v3_private.journal_event event
         WHERE event.owner_account_id = $1 AND event.event_type = 'Docked'
           AND event.event_key->>'SystemAddress' = $2
           AND event.event_payload->>'Taxi' IS DISTINCT FROM 'true'
           AND event.event_payload->>'Multicrew' IS DISTINCT FROM 'true'
         LIMIT {MOST_DOCKINGS}) AS docked
  LEFT JOIN v3_private.journal_import_file file
         ON file.journal_file_id = docked.journal_file_id AND file.owner_account_id = docked.owner_account_id
 WHERE docked.market_id ~ '^[1-9][0-9]{{0,17}}$'
 GROUP BY docked.market_id, docked.journal_file_id, file.file_name
"""

LINES_SQL = f"""
SELECT event.journal_event_id, event.event_payload->>'Body' AS body,
       event.event_type = 'Location' AND event.event_payload->>'BodyType' IS DISTINCT FROM 'Planet' AS elsewhere,
       event.event_type = 'Location' AND event.event_payload->>'Docked' = 'true' AS docked,
       event.event_payload->>'StationType' AS station_type
  FROM v3_private.journal_event event
 WHERE event.owner_account_id = $1 AND event.event_type = ANY('{{ApproachBody,LeaveBody,Location}}'::text[])
   AND event.event_key->>'SystemAddress' = $2
 LIMIT {MOST_LINES + 1}
"""

# $1 the files, $2 the lines. By the primary key.
HEARD_IN_SQL = """
SELECT journal_file_id, journal_event_id
  FROM v3_private.journal_file_event
 WHERE journal_file_id = ANY($1::uuid[]) AND journal_event_id = ANY($2::uuid[]) AND owner_account_id = $3
"""

LANDINGS_SQL = f"""
SELECT DISTINCT landed.name, landed.body
  FROM (SELECT coalesce(event.event_payload->>'NearestDestination_Localised',
                        event.event_payload->>'NearestDestination') AS name,
               event.event_payload->>'Body' AS body
          FROM v3_private.journal_event event
         WHERE event.owner_account_id = $1 AND event.event_type = ANY('{{Touchdown,Liftoff}}'::text[])
           AND event.event_key->>'SystemAddress' = $2
         LIMIT {MOST_LANDINGS}) AS landed
 WHERE landed.name IS NOT NULL AND landed.body IS NOT NULL
"""

BODIES_SQL = """
SELECT body.body_pk, body.direct_parent_body_pk AS parent, body.name, body.is_main_star, body.is_landable,
       lower(body_type.display_name) AS kind, body.radius_km, body.semi_major_axis_km AS axis_km, body.eccentricity,
       body.distance_from_arrival_ls AS ls, body.body_class, atmosphere.display_name AS atmosphere,
       body.source_updated_at, body.source_updated_at AS seen_at, body.frontier_body_id AS number,
       body.orbital_period_days AS period_days, body.orbital_inclination_deg AS inclination_deg,
       body.ascending_node_deg AS node_deg, body.argument_of_periapsis_deg AS periapsis_deg, body.mean_anomaly_deg,
       body.axial_tilt_rad AS tilt_rad,
       EXISTS (SELECT 1 FROM {schema}.rings ring
                WHERE ring.system_id64 = body.system_id64 AND ring.body_pk = body.body_pk
                  AND ring.lifecycle_state = 'ACTIVE') AS ringed
  FROM {schema}.bodies body
  LEFT JOIN v3_vocab.body_type body_type USING (body_type_id)
  LEFT JOIN v3_vocab.atmosphere_classification atmosphere USING (atmosphere_classification_id)
 WHERE body.system_id64 = $1 AND body.lifecycle_state = 'ACTIVE'
 ORDER BY body.body_pk
 LIMIT {limit}
"""


def place_of(kind: Optional[str]) -> Optional[str]:
    """Whether a station of this type is in orbit or on the ground."""
    folded = (kind or "").replace("_", "").replace(" ", "").casefold()
    if any(word in folded for word in _ON_THE_GROUND):
        return GROUND
    if folded == "colonisationship" or any(word in folded for word in _IN_ORBIT):
        return ORBIT
    return None


@dataclass
class Found:
    """What is known of where one build is."""
    # The member's journals say it is this one.
    body: Optional[str] = None
    # Else the bodies it can be at, the nearest to its distance first; one
    # alone is the only one that ever is that far from the star.
    likely: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class Session:
    """The dockings of one journal file at one site."""
    file_id: uuid.UUID
    file_name: Optional[str]
    at: Any


@dataclass(frozen=True)
class Journeys:
    """What the member's journals say of one system."""
    # The sessions in which they docked at each station, the newest first.
    sessions: Mapping[int, Sequence[Session]] = field(default_factory=dict)
    # The nearest and the farthest from the star each was.
    distances: Mapping[int, tuple[float, float]] = field(default_factory=dict)
    # The planets each file names; None where it began at one it does not name.
    planets: Mapping[uuid.UUID, Optional[frozenset[str]]] = field(default_factory=dict)
    # What was nearest to each landing, by its plain name, and the planet.
    landings: Mapping[str, frozenset[str]] = field(default_factory=dict)


def whole_session(file_name: Optional[str]) -> bool:
    """Whether the file is the first part of a session: Journal.2026-12-01T190000.01.log."""
    return re.search(r"\.0*1\.log$", file_name or "", re.IGNORECASE) is not None


def on_the_ground(numbers: Iterable[int], name: Optional[str], journeys: Journeys) -> frozenset[str]:
    """The planets one build on the ground can be on, by the journals. None:
    they do not say, or do not agree."""
    said = []
    for number in numbers:
        for session in journeys.sessions.get(number, ()):
            planets = journeys.planets.get(session.file_id)
            if planets:
                said.append(planets)
    landed = journeys.landings.get(plain(name)) if plain(name) else None
    if landed:
        said.append(landed)
    return frozenset.intersection(*said) if said else frozenset()


# -- how far from the arrival star a body ever is ---------------------------------------------


@dataclass(frozen=True)
class Place:
    """A body a build can be at, and between which distances it ever is."""
    name: str
    least: float
    most: float
    # Where it was when somebody scanned it.
    ls: Optional[float]
    landable: bool
    star: bool = False
    # For ``by_orbit``: its key, its radius, and whether it has a ring or a belt.
    key: Any = None
    radius_ls: float = 0.0
    ringed: bool = False

    def can_be(self, least: float, most: float) -> bool:
        return self.least <= least and most <= self.most


def places(bodies: Sequence[Mapping[str, Any]]) -> list[Place]:
    """Every star, planet and moon of the system, with its reach."""
    by_key = {body["body_pk"]: body for body in bodies}
    main = next((body for body in bodies if body["is_main_star"]), None)
    found = []
    for body in map(as_of_today, bodies):
        kind = body["kind"] or ""
        if not ("star" in kind or "planet" in kind) or not body["name"]:
            continue
        round_it = ROUND_A_PLANET_LS
        if "star" in kind:
            round_it = max(ROUND_A_STAR_LS, STAR_RADII * (body["radius_km"] or 0) / KM_PER_LS)
        least, most = reach(body, main, by_key)
        found.append(Place(body["name"], least - round_it, most + round_it, body["ls"],
                           "planet" in kind and body["is_landable"] is not False, "star" in kind, body["body_pk"],
                           (body["radius_km"] or A_RADIUS_KM) / KM_PER_LS, bool(body.get("ringed"))))
    return found


def by_orbit(seen: Sequence[tuple[float, datetime]], everywhere: Sequence[Place], orbits: Orbits, *,
             ring: bool = False) -> list[Place]:
    """The bodies a station can be at, the best first, worked out from how far
    it was from the arrival star and when (``seen``; each time counts). One:
    that is where it is. None: not known.

    A body fits when it was that far itself at that moment. Those that fit, and
    those whose place then cannot be worked out, are what is left; with none of
    either it goes round a star, where only one star can be that far. ``ring``:
    it is built in a ring or a belt (an asteroid base), so only at a body that has one."""
    can = [place for place in everywhere
           if (place.ringed or not ring) and all(place.can_be(far, far) for far, _ in seen)]
    fits, unsure = [], []
    for place in can:
        if place.star:
            continue
        gaps = [None if (away := orbits.away(place.key, moment)) is None else abs(away - far) for far, moment in seen]
        if None in gaps:
            unsure.append((abs((place.ls or 0.0) - seen[0][0]), place))
        elif all(gap <= RADII * place.radius_ls + OUT_LS + OUT * far for gap, (far, _) in zip(gaps, seen, strict=True)):
            fits.append((max(gaps), place))
    left = [place for some in (fits, unsure) for _, place in sorted(some, key=lambda one: one[0])]
    stars = [place for place in can if place.star]
    return left or (stars if len(stars) == 1 else [])


def reach(body: Mapping[str, Any], main: Optional[Mapping[str, Any]],
          by_key: Mapping[Any, Mapping[str, Any]]) -> tuple[float, float]:
    """The nearest and the farthest the body ever is from the arrival star, in
    light seconds: the largest orbit on the way from one to the other, less or
    more all the smaller ones. Where an orbit on the way is not known, or does
    not go with where the body was seen, half and one and a half times that."""
    seen = body["ls"]
    unsure = (0.0, float("inf")) if seen is None else (seen * 0.5, seen * 1.5)
    if main is None:
        return unsure
    up, down = _way_up(body, by_key), _way_up(main, by_key)
    meet = next((one for one in up if one in down), None)
    if meet is None:
        return unsure
    orbits = []
    for key in (*up[:up.index(meet)], *down[:down.index(meet)]):
        axis, off = by_key[key]["axis_km"], by_key[key]["eccentricity"]
        if axis is None:
            return unsure
        orbits.append((axis / KM_PER_LS * (1 - (off or 0)), axis / KM_PER_LS * (1 + (off or 0))))
    if not orbits:
        return 0.0, 0.0
    largest = max(orbits, key=lambda orbit: orbit[1])
    rest = sum(orbit[1] for orbit in orbits) - largest[1]
    least, most = max(0.0, largest[0] - rest), largest[1] + rest
    if seen is not None and not least - ROUND_A_PLANET_LS <= seen <= most + ROUND_A_PLANET_LS:
        # A step of the way is missing from the records.
        return unsure
    return least, most


def _way_up(body: Mapping[str, Any], by_key: Mapping[Any, Mapping[str, Any]]) -> list[Any]:
    """The body, what it orbits, what that orbits, and so on."""
    way = []
    here: Optional[Mapping[str, Any]] = body
    while here is not None and here["body_pk"] not in way:
        way.append(here["body_pk"])
        here = by_key.get(here["parent"])
    return way


# -- together ---------------------------------------------------------------------------------


def find(numbers: Sequence[int], name: Optional[str], ground: Optional[bool], spans: Sequence[tuple[float, float]],
         journeys: Journeys, everywhere: Sequence[Place]) -> Found:
    """Where one build is: ``numbers`` are its own (the site's, the port's),
    ``spans`` the least and most it was from the star, by whoever says it."""
    can = [place for place in everywhere if not (ground and not place.landable)]
    if spans:
        least, most = min(span[0] for span in spans), max(span[1] for span in spans)
        can = [place for place in can if place.can_be(least, most)]
        middle = (least + most) / 2
        can.sort(key=lambda place: abs((place.ls if place.ls is not None else least) - middle))
        if any(not place.star and place.ls is not None and abs(place.ls - middle) <= AT_THE_PLANET_LS for place in can):
            # Round a star it can be at any distance; that it is just a planet's would be chance.
            can = [place for place in can if not place.star]
    flown = on_the_ground(numbers, name, journeys) if ground else frozenset()
    if flown:
        left = [place.name for place in can if place.name in flown]
        if len(left) == 1 and len(flown) == 1:
            return Found(body=left[0])
        # The journals leave several, or one that never is that far away.
        return Found(likely=left[:MOST_LIKELY])
    if not spans:
        return Found()
    return Found(likely=[place.name for place in can] if len(can) <= MOST_LIKELY else [])


async def journeys_of(conn: Any, account_id: uuid.UUID, system_id64: int, sites: Iterable[int]) -> Journeys:
    """The member's own lines about the system. ``sites`` are the builds on the
    ground whose planet nobody says: their sessions are looked into."""
    if not await conn.fetchval("SELECT to_regclass('v3_private.journal_file_event') IS NOT NULL"):
        return Journeys()
    system = str(system_id64)
    sessions: dict[int, list[Session]] = {}
    distances: dict[int, tuple[float, float]] = {}
    for row in await conn.fetch(DOCKINGS_SQL, account_id, system):
        number = int(row["market_id"])
        sessions.setdefault(number, []).append(Session(row["journal_file_id"], row["file_name"], row["at"]))
        if row["least"] is not None:
            least, most = distances.get(number, (row["least"], row["most"]))
            distances[number] = min(least, row["least"]), max(most, row["most"])
    looked = {}
    for number in sites:
        whole = [session for session in sessions.get(number, ()) if whole_session(session.file_name)]
        looked[number] = sorted(whole, key=lambda session: (session.at, session.file_id), reverse=True)[:FILES_A_SITE]
    landings: dict[str, set[str]] = {}
    for row in await conn.fetch(LANDINGS_SQL, account_id, system):
        landings.setdefault(plain(row["name"]), set()).add(row["body"])
    return Journeys(looked, distances, await _planets(conn, account_id, system, looked),
                    {name: frozenset(bodies) for name, bodies in landings.items() if name})


async def _planets(conn: Any, account_id: uuid.UUID, system: str,
                   looked: Mapping[int, Sequence[Session]]) -> dict[uuid.UUID, Optional[frozenset[str]]]:
    """The planets each file names. Each site's newest file comes before any
    site's second."""
    turns = [sessions[turn].file_id for turn in range(FILES_A_SITE) for sessions in looked.values()
             if turn < len(sessions)]
    files = list(dict.fromkeys(turns))[:MOST_FILES]
    if not files:
        return {}
    lines = {row["journal_event_id"]: row for row in await conn.fetch(LINES_SQL, account_id, system)}
    if not lines or len(lines) > MOST_LINES:
        # With some of them not read, a file could seem to name fewer planets than it does.
        return {}
    planets: dict[uuid.UUID, set[str]] = {}
    unsaid = set()
    for row in await conn.fetch(HEARD_IN_SQL, files, list(lines), account_id):
        line = lines[row["journal_event_id"]]
        if line["elsewhere"]:
            # It began docked: at a carrier or a port in orbit it flew down from there.
            flies = "carrier" in (line["station_type"] or "").casefold() or place_of(line["station_type"]) == ORBIT
            if line["docked"] and not flies:
                unsaid.add(row["journal_file_id"])
        elif line["body"] is None:
            unsaid.add(row["journal_file_id"])
        else:
            planets.setdefault(row["journal_file_id"], set()).add(line["body"])
    return {file_id: None if file_id in unsaid else frozenset(names) for file_id, names in planets.items()}
