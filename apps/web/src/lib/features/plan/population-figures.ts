/**
 * The one home of ED-Finder's figures for how many people a port holds when it
 * is full, as real colonies showed them in December 2026
 * (docs/development/population.md). Not in the rulebook, whose release tag is
 * part of the version of Find's facts: a figure can change here without the Pi
 * working those out again. Plan (population.ts) and Find's cards read them.
 */

export interface PortKind {
  /** People when full, at a plain body. */
  people: number;
  /** The day it is half full. */
  halfDay: number;
}

const COLONY_OUTPOST: PortKind = { people: 400_000, halfDay: 142 };
const OTHER_OUTPOST: PortKind = { people: 200_000, halfDay: 142 };
const GROUND_OUTPOST: PortKind = { people: 48_000_000, halfDay: 132 };
/** By facility. The day for a port on the ground counts from when its site was
 * placed, and for one in orbit from when it was finished. */
export const PORTS: Readonly<Record<string, PortKind>> = {
  orbital_outpost_civilian: COLONY_OUTPOST,
  orbital_outpost_commercial: COLONY_OUTPOST,
  orbital_outpost_criminal: OTHER_OUTPOST,
  orbital_outpost_industrial: OTHER_OUTPOST,
  orbital_outpost_military: OTHER_OUTPOST,
  orbital_outpost_scientific: OTHER_OUTPOST,
  coriolis_station: { people: 2_000_000, halfDay: 119 },
  asteroid_base: { people: 2_000_000, halfDay: 127 },
  surface_planetary_port_outpost_civilian: GROUND_OUTPOST,
  surface_planetary_port_outpost_industrial: GROUND_OUTPOST,
  surface_planetary_port_outpost_scientific: GROUND_OUTPOST,
  orbis_t3: { people: 60_000_000, halfDay: 116 },
  ocellus_station: { people: 60_000_000, halfDay: 110 },
  dodecahedron_t3: { people: 140_000_000, halfDay: 113 },
  planetary_port: { people: 340_000_000, halfDay: 137 },
};
export const FIRST_HALF_DAY = 113;
export const LAST_HALF_DAY = 142;

/** Port kinds that few real colonies have shown, and how many had. */
export const FEW_PORTS: Readonly<Record<string, number>> = {
  planetary_port: 10,
};

/** What the kind of body multiplies a port's people by. Stars go by class. */
export const BODY_TIMES: Readonly<Record<string, number>> = {
  icy_body: 1,
  high_metal_content_world: 1,
  metal_rich_body: 1,
  rocky_body: 1.1,
  rocky_ice_body: 1.25,
  ammonia_world: 1.5,
  gas_giant: 2,
  water_giant: 2,
  water_world: 30,
  earth_like_world: 50,
  black_hole: 1,
  neutron_star: 1,
  white_dwarf: 1,
  brown_dwarf: 0.8,
  other_star: 1.1,
};

/** Bodies where people alone can decide what to build, and the big ports in
 * orbit there: what each holds when full. */
export const PEOPLE_BODIES = ['earth_like_world', 'water_world'] as const;
export const BIG_PORTS_IN_ORBIT = [
  ['a Dodecahedron', 'dodecahedron_t3'],
  ['an Orbis or Ocellus', 'orbis_t3'],
  ['a Coriolis', 'coriolis_station'],
] as const;
