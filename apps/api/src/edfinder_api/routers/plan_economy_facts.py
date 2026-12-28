"""Pure adapters from the galaxy tables' body facts to the planner's economy
inputs.

The facts are made from the galaxy tables themselves (``galaxy_body_facts``), the
way Ratings V4 made them for its own table (v3_derived.body_mechanics), which
the Plan page read until 22 November 2026. Ratings V4 is frozen and is being
retired ("Ratings rebuild — design", build step 2). These mappings belong to
the planner and deliberately do not import its scorer or canonical adapter.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any, Literal, cast

from edfinder_api.cpe.economy import BodyKind


ReserveLevel = Literal['pristine', 'major', 'common', 'low', 'depleted']
_RESERVES = frozenset({'pristine', 'major', 'common', 'low', 'depleted'})
_SKIPPED_PARENTS = frozenset({'barycentre', 'belt cluster'})
_BODY_KINDS: dict[str, BodyKind] = {
    'earth like world': 'earth_like_world',
    'water world': 'water_world',
    'ammonia world': 'ammonia_world',
    'high metal content world': 'high_metal_content_world',
    'high metal content body': 'high_metal_content_world',
    'metal rich body': 'metal_rich_body',
    'rocky ice world': 'rocky_ice_body',
    'rocky ice body': 'rocky_ice_body',
    'rocky body': 'rocky_body',
    'icy body': 'icy_body',
    'black hole': 'black_hole',
    'supermassive black hole': 'black_hole',
    'neutron star': 'neutron_star',
}


def _normalise(value: str | None) -> str:
    return ' '.join((value or '').casefold().replace('-', ' ').split())


def economy_kind(body_class: str | None, spectral_class: str | None = None) -> BodyKind | None:
    """Map a Spansh subtype (or a broad Star with spectra) to RB-0010."""
    kind = _normalise(body_class)
    if kind in _BODY_KINDS:
        return _BODY_KINDS[kind]
    if 'water giant' in kind:
        return 'water_giant'
    if 'gas giant' in kind:
        return 'gas_giant'
    if 'white dwarf' in kind:
        return 'white_dwarf'
    if kind.endswith('(brown dwarf) star'):
        return 'brown_dwarf'
    if kind.endswith(' star'):
        return 'other_star'
    if kind != 'star':
        return None

    spectral = ''.join(char for char in (spectral_class or '') if not char.isdigit()).strip().upper()
    if spectral == 'H':
        return 'black_hole'
    if spectral == 'N':
        return 'neutron_star'
    if spectral.startswith('D'):
        return 'white_dwarf'
    if spectral in {'L', 'T', 'Y'}:
        return 'brown_dwarf'
    return 'other_star' if spectral else None


def own_class(body_class: str | None, body_type: str | None) -> str | None:
    """A body's class as Look Up reports it (routers/v3.py, ``bodies``): its
    own sub-type, or None where the galaxy tables hold only its plain type.

    bodies.body_class holds Spansh's sub-type where Spansh gave one, and
    otherwise the plain type (star, planet, barycentre, belt_cluster) or
    "Unknown" (migration 027). Look Up drops that fallback in its SQL
    (``nullif(body_class, coalesce(public_code, 'Unknown'))``); this is the
    same rule, so both routes give the same class for a body.
    """
    return None if body_class == (body_type or 'Unknown') else body_class


def _words(value: str | None) -> str:
    return ' '.join((value or '').casefold().split())


def _volcanism(body: Mapping[str, Any]) -> bool | None:
    """Whether a body has volcanism; None where nobody has said.

    The game's scan of a planet always says, and says "none" with an empty
    word, which Spansh's file passes on as nothing at all. So a planet that has
    been scanned, which its temperature shows, and has no word for volcanism has
    none. Without a temperature nothing is known of it yet. A star has no
    volcanism to scan for.
    """
    said = _words(body['volcanism'])
    if said:
        return said != 'no volcanism'
    scanned = _words(body['body_type']) == 'planet' and body['surface_temperature_k'] is not None
    return False if scanned else None


def galaxy_body_facts(
    bodies: Sequence[Mapping[str, Any]],
    rings: Sequence[Mapping[str, Any]],
) -> dict[int, dict[str, Any]]:
    """Each body's facts for the planner, from the galaxy tables: its class,
    spectral class, tidal lock, volcanism, whether it is terraformable, and
    its reserve.

    Made as Ratings V4 made them: only for a
    body that is still there and is not a barycentre or a belt cluster, and a
    reserve only where the body's own rings and belts that are still there
    agree on one. On 22 November 2026 every fact of every such body of the
    twelve real test systems came out the same as Ratings V4's. Since 27 December
    2026 one differs, on purpose: a scanned planet with no word for volcanism has
    none (``_volcanism``), where it was "not known".

    ``bodies``: body_pk, body_type, lifecycle_state, body_class,
    spectral_class, surface_temperature_k, is_tidally_locked, and the words for
    volcanism and terraforming_state. ``rings`` (rings and belts): body_pk, reserve (its
    words) and lifecycle_state.
    """
    reserves: dict[int, set[str]] = {}
    for ring in rings:
        if ring['lifecycle_state'] == 'ACTIVE' and ring['reserve'] is not None:
            reserves.setdefault(ring['body_pk'], set()).add(_words(ring['reserve']))
    facts = {}
    for body in bodies:
        if body['lifecycle_state'] != 'ACTIVE' or _words(body['body_type']).replace('_', ' ') in (
                'barycentre', 'belt cluster'):
            continue
        terraforming = _words(body['terraforming_state'])
        own = reserves.get(body['body_pk'], set())
        facts[body['body_pk']] = {
            'body_class': body['body_class'],
            'spectral_class': body['spectral_class'],
            'volcanism': _volcanism(body),
            'terraformable': terraforming != 'not terraformable' if terraforming else None,
            'tidally_locked': body['is_tidally_locked'],
            'reserve_level': next(iter(own)) if len(own) == 1 else None,
        }
    return facts


def _middle_point(body: Mapping[str, Any], by_id: Mapping[int, Mapping[str, Any]]) -> int | None:
    """The empty point in the middle of everything a body goes round: a
    barycentre at the end of its way up, which goes round nothing itself. None
    where the way ends at a body, or at one that is not on record."""
    here = by_id.get(body['direct_parent_body_pk'])
    visited = {body['body_pk']}
    while here is not None and here['body_pk'] not in visited:
        if here['direct_parent_body_pk'] is None:
            return here['body_pk'] if _normalise(here['body_type']) == 'barycentre' else None
        visited.add(here['body_pk'])
        here = by_id.get(here['direct_parent_body_pk'])
    return None


def economy_topology(
    bodies: Sequence[Mapping[str, Any]],
) -> dict[int, tuple[str | None, bool]]:
    """Return physical parents and binary-planet flags using canonical IDs.

    Barycentres and belt clusters are topology nodes, not economy parents.
    A broken reference or cycle cannot establish an economy parent.

    A planet that goes round several stars at once goes round the empty point
    they circle, and round no star of its own. The game counts it as locked to
    its star all the same (RB-0018), so its parent is the first of those stars.
    """
    by_id = {body['body_pk']: body for body in bodies}
    active_planets: dict[int, set[int]] = {}
    for body in bodies:
        if body['lifecycle_state'] == 'ACTIVE' and _normalise(body['body_type']) == 'planet':
            active_planets.setdefault(body['direct_parent_body_pk'], set()).add(body['body_pk'])
    first_star: dict[int | None, int] = {}
    for body in sorted(bodies, key=lambda each: each['body_pk']):
        if body['lifecycle_state'] == 'ACTIVE' and _normalise(body['body_type']) == 'star':
            first_star.setdefault(_middle_point(body, by_id), body['body_pk'])

    result = {}
    for body in bodies:
        body_id = body['body_pk']
        direct_parent = body['direct_parent_body_pk']
        parent = by_id.get(direct_parent)
        in_binary_pair = (
            _normalise(body['body_type']) == 'planet'
            and parent is not None
            and _normalise(parent['body_type']) == 'barycentre'
            and bool(active_planets.get(direct_parent, set()) - {body_id})
        )
        parent_ref = None
        visited = {body_id}
        while parent is not None and parent['body_pk'] not in visited:
            parent_id = parent['body_pk']
            visited.add(parent_id)
            if _normalise(parent['body_type']) not in _SKIPPED_PARENTS:
                parent_ref = str(parent_id)
                break
            parent = by_id.get(parent['direct_parent_body_pk'])
        if parent_ref is None and _normalise(body['body_type']) == 'planet':
            point = _middle_point(body, by_id)
            if point is not None and point in first_star:
                parent_ref = str(first_star[point])
        result[body_id] = (parent_ref, in_binary_pair)
    return result


def aggregate_reserve_levels(
    bodies: Sequence[Mapping[str, Any]],
    mechanics_by_body: Mapping[int, Mapping[str, Any]],
    belts: Sequence[Mapping[str, Any]],
) -> tuple[ReserveLevel | None, list[str]]:
    """Combine active body and belt observations without guessing a reserve."""
    observed = [
        mechanics_by_body[body['body_pk']]['reserve_level']
        for body in bodies
        if body['lifecycle_state'] == 'ACTIVE' and body['body_pk'] in mechanics_by_body
    ]
    observed.extend(belt['reserve'] for belt in belts if belt['lifecycle_state'] == 'ACTIVE')
    values = {
        _normalise(value).removesuffix(' resources').strip()
        for value in observed if value is not None
    }
    values &= _RESERVES
    if len(values) > 1:
        return None, [f'reserve levels disagree: {", ".join(sorted(values))}']
    return cast(ReserveLevel | None, next(iter(values), None)), []
