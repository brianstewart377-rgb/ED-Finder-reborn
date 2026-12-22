"""EDDN messages about planets -> the records of ``body_sightings``.

Pure functions, no I/O, shaped like ``eddn_docked``. Five messages are read:

* ``journal/1`` ``Scan``: walked on, mapped, discovered. Kept only for a
  planet that can be landed on and has an atmosphere, because the life the
  Odyssey expansion added needs both;
* ``journal/1`` ``SAASignalsFound`` (a surface map) and ``fssbodysignals/1``
  (the system scan): the life signals. Kept only where there are some;
* ``codexentry/1``: a species seen;
* ``scanorganic/1``: a species sampled on foot.

A ``Scan`` from which ``WasFootfalled`` is missing leaves "walked" not known.
About four scans in ten come from apps that never send it, so reading a
missing one as "not walked" would be wrong every time it mattered.

Privacy: as in ``eddn_docked``, only the allowlisted header fields are read,
and from the message only the fields named here.
"""
from __future__ import annotations

import math
import re
from collections.abc import Mapping
from datetime import datetime, timedelta

from .body_sightings import BodyFlags, BodySighting, BodySignals, SpeciesSeen
from .eddn_docked import (
    JOURNAL_SCHEMA,
    Filtered,
    allowlisted_header,
    is_live_game_version,
    message_times,
)
from .sightings import (
    MAX_BODY_ID,
    MAX_TYPE_TEXT,
    SightingRejected,
    _bounded_text,
    _positive_id,
)

# Which message is which: its schema and its event, both exactly.
EVENTS = {
    (JOURNAL_SCHEMA, 'Scan'): 'Scan',
    (JOURNAL_SCHEMA, 'SAASignalsFound'): 'SAASignalsFound',
    ('https://eddn.edcd.io/schemas/fssbodysignals/1', 'FSSBodySignals'): 'FSSBodySignals',
    ('https://eddn.edcd.io/schemas/codexentry/1', 'CodexEntry'): 'CodexEntry',
    ('https://eddn.edcd.io/schemas/scanorganic/1', 'ScanOrganic'): 'ScanOrganic',
}

BIOLOGICAL = '$SAA_SignalType_Biological;'
# The codex files living things and geology under one category; this is the
# part of it that is alive.
ORGANIC = '$Codex_SubCategory_Organic_Structures;'
MAX_SIGNAL_COUNT = 255
MAX_GENERA = 32

_CODEX_NAME = re.compile(r'^\$Codex_Ent_(?P<code>\w{1,100})_Name;$', re.ASCII)
_REGION = re.compile(r'^\$Codex_RegionName_(?P<number>\d{1,2});$', re.ASCII)


def body_event(frame: Mapping[str, object]) -> str | None:
    """The event's name if this is one of the five messages, else ``None``."""
    message = frame.get('message')
    schema, event = frame.get('$schemaRef'), message.get('event') if isinstance(message, dict) else None
    if not isinstance(schema, str) or not isinstance(event, str):
        return None
    return EVENTS.get((schema, event))


def normalise_body(
    frame: Mapping[str, object],
    *,
    received_at: datetime,
    max_event_age: timedelta,
    max_clock_skew: timedelta,
) -> BodySighting:
    """One decoded message as a record, or raise Filtered/SightingRejected."""
    event = body_event(frame)
    if event is None:
        raise Filtered('event')
    message = frame['message']
    header = allowlisted_header(frame.get('header'))
    if not is_live_game_version(header.get('gameversion')):
        raise Filtered('legacy')
    # What is not wanted goes first: it is most of the feed.
    if event == 'Scan':
        _wanted_planet(message)
    event_ts, _ = message_times(header, message, received_at=received_at,
                                max_event_age=max_event_age, max_clock_skew=max_clock_skew)
    shared = {
        'system_id64': _positive_id(message.get('SystemAddress'), 'invalid_system_id64'),
        'body_name': _bounded_text(message.get('BodyName'), 'invalid_body'),
        'source_record_ts': event_ts,
        'observed_at': received_at,
        'software_name': _bounded_text(header.get('softwareName'), 'invalid_header'),
        'software_version': _bounded_text(header.get('softwareVersion'), 'invalid_header'),
    }
    if event == 'Scan':
        return _flags(message, shared)
    if event == 'CodexEntry':
        return _codex(message, shared)
    if event == 'ScanOrganic':
        return _sampled(message, shared)
    return _signals(message, shared, 'surface_map' if event == 'SAASignalsFound' else 'system_scan')


def _wanted_planet(message: Mapping[str, object]) -> None:
    """Only a planet that can be landed on and has an atmosphere."""
    if not isinstance(message.get('PlanetClass'), str):
        raise Filtered('not_a_planet')         # a star, a belt or a ring
    if message.get('Landable') is not True:
        raise Filtered('not_landable')
    # The game gives the atmosphere twice, as a kind and in words; an airless
    # planet has "None" and "".
    for key in ('AtmosphereType', 'Atmosphere'):
        said = message.get(key)
        if isinstance(said, str) and said.strip().casefold() not in ('', 'none', 'no atmosphere'):
            return
    raise Filtered('no_atmosphere')


def _flags(message: Mapping[str, object], shared: dict) -> BodyFlags:
    walked, mapped, discovered = (
        _flag(message, key) for key in ('WasFootfalled', 'WasMapped', 'WasDiscovered'))
    if walked is None and mapped is None and discovered is None:
        raise Filtered('no_flags')
    return BodyFlags(
        body_id=_body_id(message), walked=walked, mapped=mapped, discovered=discovered,
        scan_type=_bounded_text(message.get('ScanType'), 'invalid_scan_type', limit=MAX_TYPE_TEXT),
        **shared)


def _flag(message: Mapping[str, object], key: str) -> bool | None:
    value = message.get(key)
    if value is not None and not isinstance(value, bool):
        raise SightingRejected('invalid_flag')
    return value


def _body_id(message: Mapping[str, object]) -> int:
    value = message.get('BodyID')
    if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= MAX_BODY_ID:
        raise SightingRejected('invalid_body')
    return value


def _signals(message: Mapping[str, object], shared: dict, origin: str) -> BodySignals:
    listed = message.get('Signals')
    if not isinstance(listed, list) or not all(isinstance(item, dict) for item in listed):
        raise SightingRejected('invalid_signals')
    count = next((item.get('Count') for item in listed if item.get('Type') == BIOLOGICAL), 0)
    if isinstance(count, bool) or not isinstance(count, int) or not 0 <= count <= MAX_SIGNAL_COUNT:
        raise SightingRejected('invalid_signals')
    if count == 0:
        raise Filtered('no_life')
    return BodySignals(body_id=_body_id(message), origin=origin, biological_count=count,
                       genera=_genera(message.get('Genuses')), **shared)


def _genera(listed: object) -> tuple[str, ...] | None:
    """The genera, or ``None`` where the message does not say."""
    if listed is None or listed == []:
        return None
    if (not isinstance(listed, list) or len(listed) > MAX_GENERA
            or not all(isinstance(item, dict) for item in listed)):
        raise SightingRejected('invalid_signals')
    return tuple(sorted({_code(item.get('Genus'), 'invalid_signals').removesuffix('_Genus')
                         for item in listed}))


def _code(name: object, reason: str) -> str:
    """``$Codex_Ent_Stratum_07_K_Name;`` -> ``Stratum_07_K``; else unchanged."""
    text = _bounded_text(name, reason, required=True)
    match = _CODEX_NAME.match(text)
    return match.group('code') if match else text


def _codex(message: Mapping[str, object], shared: dict) -> SpeciesSeen:
    if message.get('SubCategory') != ORGANIC:
        raise Filtered('not_life')
    region = message.get('Region')
    match = _REGION.match(region) if isinstance(region, str) else None
    number = int(match.group('number')) if match else 0
    return SpeciesSeen(
        body_id=None if message.get('BodyID') is None else _body_id(message),
        origin='codex', species_code=_code(message.get('Name'), 'invalid_species'),
        entry_id=_positive_id(message.get('EntryID'), 'invalid_species'),
        region=number or None, **_position(message), **shared)


def _sampled(message: Mapping[str, object], shared: dict) -> SpeciesSeen:
    # EDDN leaves "Analyse" out: the game can write that line late, in another
    # system, so it would put the species (and the footfall) on a wrong planet.
    if message.get('ScanType') not in ('Log', 'Sample'):
        raise Filtered('unreliable_sample')
    # The variant is the codex's name for it, colour and all; older games
    # give the species only.
    name = message.get('Variant') if message.get('Variant') is not None else message.get('Species')
    return SpeciesSeen(
        body_id=_body_id(message), origin='sampled', species_code=_code(name, 'invalid_species'),
        entry_id=None, region=None, **_position(message), **shared)


def _position(message: Mapping[str, object]) -> dict[str, float | None]:
    """Both of latitude and longitude, or neither."""
    given = [message.get('Latitude'), message.get('Longitude')]
    if None in given:
        return {'latitude': None, 'longitude': None}
    for value, limit in zip(given, (90.0, 180.0), strict=True):
        if (isinstance(value, bool) or not isinstance(value, (int, float))
                or not math.isfinite(value) or abs(value) > limit):
            raise SightingRejected('invalid_position')
    return {'latitude': float(given[0]), 'longitude': float(given[1])}
