"""How many slots a body has on its ground, for Plan and for Find: the one place
that says it. Where something it goes by is not known, it says what is missing
and no number.

Ground slots follow Raven Colonial's rule, unchanged there since
19 November 2025 (``src/slot-prediction.ts`` in njthomson/RavenColonialWeb),
written here in our own words:

  * a body that cannot be landed on, is hotter than 700 K or pulls more than
    2.7 g has none;
  * otherwise a base from the radius: under 1,500 km 1, under 3,750 km 2,
    under 6,000 km 3, bigger 4;
  * plus 1 for a high metal content world, 1 for terraformable, 1 for
    volcanism or geological signals, and 2 for any atmosphere, thin or not;
  * never more than 7.

Life signals add nothing. Until 22 November 2026 this file had drifted from
that rule in four ways: a slot for life signals, 1 rather than 2 for a thin
atmosphere, at most 3 for all the bonuses together, and the step to 4 at
5,500 km. Checked that day against counts read in the game's System Architect
view: Raven's rule was right on all six bodies whose count was certain, and
on one system's whole total; the drifted rule on three of the six. On the
owner's sheet of 7,403 bodies with in-game counts (tests/fixtures/slot_counts),
Raven's rule is right on 4,596 of the 4,599 that can be landed on (99.93%),
and the drifted rule was on 4,273 (92.91%).

Orbital slots are never predicted: nobody has found a rule for them. A search
of code, data, game data feeds and community research on 23 November 2026
found none, and the radius guess this file used to make was wrong for 25 of
42 bodies checked in the game on 31 October 2026.
"""
from __future__ import annotations

from typing import Any, Mapping, NamedTuple, Optional

PREDICTION_VERSION = 'raven-slot-v1'
INSUFFICIENT_DATA_REASON = 'insufficient data for validated prediction algorithm'

HIGH_METAL_CONTENT = {'high metal content world', 'high metal content body'}
TOO_HOT_K, TOO_HEAVY_G, MOST = 700, 2.7, 7


class SlotPrediction(NamedTuple):
    # None where something is missing.
    predicted_ground_slots: Optional[int]
    required_input_missing: list[str]


def predict_body_slots(body: Mapping[str, Any]) -> SlotPrediction:
    """A body's ground slots by Raven Colonial's rule. ``radius`` is in metres."""
    landable = body['is_landable']
    needed = ('is_landable', 'radius', *(('surface_temp', 'gravity', 'atmosphere') if landable else ()))
    missing = sorted(name for name in needed if not _text(body[name]))
    if missing:
        return SlotPrediction(None, missing)
    if not landable or body['surface_temp'] > TOO_HOT_K or body['gravity'] > TOO_HEAVY_G:
        return SlotPrediction(0, [])
    slots = _from_radius(body['radius'] / 1000)
    if _text(body['planet_class']) in HIGH_METAL_CONTENT:
        slots += 1
    if _text(body['terraform_state']) == 'terraformable':
        slots += 1
    if (body['geo_signal_count'] or 0) > 0 or _text(body['volcanism']) not in {'', 'no volcanism', 'none'}:
        slots += 1
    if _text(body['atmosphere']) != 'no atmosphere':
        slots += 2
    return SlotPrediction(min(slots, MOST), [])


def _text(value: Any) -> str:
    return '' if value is None else str(value).strip().lower()


def _from_radius(radius_km: float) -> int:
    return 1 if radius_km < 1500 else 2 if radius_km < 3750 else 3 if radius_km < 6000 else 4
