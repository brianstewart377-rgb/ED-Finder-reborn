"""A system's bodies as the planner's rules take them, from the galaxy tables.

One place for it, so that its two readers cannot disagree: the nightly
scoring (``apps/importer/src/spansh_delta``) reads the systems it works out,
to store where each one's best body stands in Find's orders; and Find's
search (``find_economy.py``) reads the systems of the page it is about to
answer, to work their cards out again ("Ratings rebuild — design": the card's
details are not stored). The Plan page's route (``routers/plan.py``) reads one
system with statements of its own; tests/test_speed_trial.py holds the two to
the same answer for every body of the real fixture systems.

The statements name the galaxy tables' schema as ``{schema}`` and the systems
asked for as ``{ids}``. The nightly work (psycopg) and the API (asyncpg) each
put their own in.

Moved here from ``spansh_delta/speed_trial.py`` on 2 December 2026, unchanged
but for the body's distance from the arrival star, which the card shows.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace
from typing import Any

from edfinder_api.cpe.body_facts import BodyFacts, body_facts
from edfinder_api.cpe.economy import EconomyBody, EconomySystem
from edfinder_api.routers.plan_economy_facts import (
    aggregate_reserve_levels,
    economy_kind,
    economy_topology,
    galaxy_body_facts,
)
from edfinder_api.routers.plan_slot_predictions import predict_surface_slots
from shared_contracts.landable import as_of_today

# As the Plan page reads a system's bodies (routers/plan.py), for many systems
# at once, with the facts it makes from them: the class (migration 027), tidal
# lock, and the words for volcanism and terraforming.
BODIES_SQL = """
SELECT body.system_id64, body.body_pk, body.name, body.direct_parent_body_pk,
       body_type.public_code AS body_type, body.is_main_star, body.is_landable,
       body.radius_km, body.surface_gravity_g, body.surface_temperature_k,
       body.surface_pressure_atm, atmosphere.display_name AS atmosphere,
       terraforming.display_name AS terraforming_state,
       volcanism.display_name AS volcanism, body.is_tidally_locked, body.body_class,
       body.spectral_class, body.signals_complete, body.lifecycle_state,
       body.distance_from_arrival_ls, body.source_updated_at
  FROM {schema}.bodies body
  LEFT JOIN v3_vocab.body_type body_type USING (body_type_id)
  LEFT JOIN v3_vocab.atmosphere_classification atmosphere USING (atmosphere_classification_id)
  LEFT JOIN v3_vocab.terraforming_state terraforming USING (terraforming_state_id)
  LEFT JOIN v3_vocab.volcanism_type volcanism USING (volcanism_type_id)
 WHERE body.system_id64 = ANY({ids}::bigint[])
"""
RINGS_SQL = """
SELECT ring.system_id64, ring.body_pk, ring.kind, reserve_type.display_name AS reserve,
       ring.lifecycle_state
  FROM {schema}.rings ring
  LEFT JOIN v3_vocab.reserve_type reserve_type USING (reserve_type_id)
 WHERE ring.system_id64 = ANY({ids}::bigint[])
"""
SIGNALS_SQL = """
SELECT body.system_id64, signal.body_pk,
       COALESCE(SUM(signal.signal_count) FILTER
           (WHERE signal_type.display_name = 'Geological'), 0) AS geological_signals,
       COALESCE(SUM(signal.signal_count) FILTER
           (WHERE signal_type.display_name = 'Biological'), 0) AS biological_signals
  FROM {schema}.body_signal_current signal
  JOIN {schema}.bodies body USING (body_pk)
  JOIN v3_vocab.signal_type signal_type USING (signal_type_id)
 WHERE body.system_id64 = ANY({ids}::bigint[])
   AND signal_type.display_name IN ('Geological', 'Biological')
 GROUP BY body.system_id64, signal.body_pk
"""
# The body types counted as a system's known bodies: not barycentres or belt
# clusters. A barycentre is the empty point two bodies circle. Spansh's file
# lists those that were scanned among the bodies, and ``systems.loaded_body_count``
# counts them; the game's own count of a system's bodies does not.
COUNTED_BODY_TYPES = ("star", "planet")


@dataclass
class SystemRows:
    """One system's rows, as the statements above give them."""

    bodies: list[dict[str, Any]] = field(default_factory=list)
    rings: list[dict[str, Any]] = field(default_factory=list)
    signals: dict[int, dict[str, Any]] = field(default_factory=dict)


def gather(system_ids: Sequence[int], bodies: Sequence[Mapping[str, Any]],
           rings: Sequence[Mapping[str, Any]],
           signals: Sequence[Mapping[str, Any]]) -> dict[int, SystemRows]:
    """The three statements' rows, sorted out by system; each system's bodies
    in the order of their keys, and landable as they are today
    (``shared_contracts/landable.py``)."""
    found = {system_id: SystemRows() for system_id in system_ids}
    for row in bodies:
        found[row["system_id64"]].bodies.append(as_of_today(row))
    for row in rings:
        found[row["system_id64"]].rings.append(dict(row))
    for row in signals:
        found[row["system_id64"]].signals[row["body_pk"]] = dict(row)
    for rows in found.values():
        rows.bodies.sort(key=lambda body: body["body_pk"])
    return found


def known_bodies(rows: SystemRows) -> int:
    """How many of the system's stars, planets and moons are held."""
    return sum(1 for body in rows.bodies
               if body["lifecycle_state"] == "ACTIVE" and body["body_type"] in COUNTED_BODY_TYPES)


def known_bodies_sql(schema: str, system: str) -> str:
    """The same count, as a value in a statement, for a page that shows it and
    reads no bodies. ``system``: the column that has the system's number. It
    reads that system's own bodies and no others, by bodies_system_idx."""
    counted = ", ".join(f"'{code}'" for code in COUNTED_BODY_TYPES)
    return f"""(SELECT count(*)
              FROM {schema}.bodies body
              JOIN v3_vocab.body_type body_type USING (body_type_id)
             WHERE body.system_id64 = {system} AND body.lifecycle_state = 'ACTIVE'
               AND body_type.public_code IN ({counted}))"""


@dataclass(frozen=True)
class PlannerInputs:
    """What the Plan page gives the planner for one system, made from the
    galaxy tables alone."""

    bodies: tuple[EconomyBody, ...]
    system: EconomySystem
    # The Plan page's ground-slot prediction for each body (None: none made).
    slots: Mapping[str, int | None]
    rows: Mapping[str, Mapping[str, Any]]
    # The bodies whose ground slots a member counted (``with_counts``).
    counted: frozenset[str] = frozenset()


def mechanics(rows: SystemRows) -> tuple[dict[int, dict[str, Any]], list[dict[str, Any]], set[int]]:
    """The body facts the Plan page makes (``galaxy_body_facts``), the belts, and the
    bodies that have rings."""
    belts, ringed = [], set()
    for ring in rows.rings:
        if ring["lifecycle_state"] != "ACTIVE":
            continue
        if ring["kind"] == "BELT":
            belts.append({"body_pk": ring["body_pk"], "reserve": ring["reserve"],
                          "lifecycle_state": ring["lifecycle_state"]})
        else:
            ringed.add(ring["body_pk"])
    return galaxy_body_facts(rows.bodies, rows.rings), belts, ringed


def planner_inputs(rows: SystemRows) -> PlannerInputs:
    """The planner's inputs for one system, as the Plan page makes them
    (routers/plan.py), from these rows alone."""
    facts, belts, ringed = mechanics(rows)
    topology = economy_topology(rows.bodies)
    reserve, _ = aggregate_reserve_levels(rows.bodies, facts, belts)
    kinds = {body_pk: economy_kind(fact["body_class"], fact["spectral_class"])
             for body_pk, fact in facts.items()}
    belt_parents = {belt["body_pk"] for belt in belts}
    bodies, slots, by_ref = [], {}, {}
    for row in rows.bodies:
        if row["lifecycle_state"] != "ACTIVE":
            continue
        body_pk, ref = row["body_pk"], str(row["body_pk"])
        fact = facts.get(body_pk)
        signal = rows.signals.get(body_pk)
        parent, binary = topology.get(body_pk, (None, None))
        bodies.append(EconomyBody(
            body_ref=ref, parent_ref=parent, in_binary_pair=bool(binary),
            kind=kinds.get(body_pk),
            tidally_locked=fact["tidally_locked"] if fact else None,
            volcanism=fact["volcanism"] if fact else None,
            terraformable=fact["terraformable"] if fact else None,
            has_rings=body_pk in ringed or body_pk in belt_parents,
            geological_signals=signal["geological_signals"] if signal else 0,
            biological_signals=signal["biological_signals"] if signal else 0,
        ))
        slots[ref] = predict_surface_slots(row, fact, signal).predicted_surface_slots
        by_ref[ref] = row
    active = set(kinds.values())
    system = EconomySystem(
        reserve=reserve, has_black_hole="black_hole" in active,
        has_white_dwarf="white_dwarf" in active, has_neutron_star="neutron_star" in active)
    return PlannerInputs(tuple(bodies), system, slots, by_ref)


def with_counts(inputs: PlannerInputs, counts: Mapping[str, int]) -> PlannerInputs:
    """The same system with the ground slots a member counted in the game in
    the place of the predicted ones. A body it does not have is left out."""
    counted = {ref: slots for ref, slots in counts.items() if ref in inputs.slots}
    return replace(inputs, slots={**inputs.slots, **counted}, counted=frozenset(counted))


def landable(inputs: PlannerInputs) -> dict[str, bool]:
    """Whether each body can be landed on."""
    return {ref: row["is_landable"] is True for ref, row in inputs.rows.items()}


def facts_for(inputs: PlannerInputs) -> list[BodyFacts]:
    """Each body's facts, by the planner's own code (cpe/body_facts.py)."""
    return body_facts(inputs.bodies, inputs.system, inputs.slots, landable(inputs))


def landable_bodies(rows: SystemRows) -> int:
    """How many of the system's bodies can be landed on."""
    return sum(1 for body in rows.bodies if body["lifecycle_state"] == "ACTIVE" and body["is_landable"] is True)


def system_ground_slots(inputs: PlannerInputs) -> int:
    """The ground slots of all the system's bodies together, as predicted, or
    as counted where a member counted them."""
    return sum(slots for ref, slots in inputs.slots.items()
               if slots and inputs.rows[ref]["is_landable"] is True)
