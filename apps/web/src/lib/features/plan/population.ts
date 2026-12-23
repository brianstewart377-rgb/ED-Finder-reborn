import { figure } from '$lib/words/figures';
import type { PlanFacilityV1, PlanSystemBodyV1 } from '$lib/api';
import { bodyClassWords } from './body-card';
import type { PlannerLocation } from './locations';
import type { PlannerSite } from './model';
import {
  BODY_TIMES,
  FEW_PORTS,
  FIRST_HALF_DAY,
  LAST_HALF_DAY,
  PORTS,
} from './population-figures';

/**
 * How many people a system has once its ports are full, as real colonies show
 * it (docs/development/population.md). A system's people are the sum of its
 * ports: each port heads for a size of its own, set by what kind of port it is
 * and what kind of body it is at. Worked out here, from the plan alone; it is
 * no part of the rulebook, nor of anything the Pi keeps.
 */

/** What real colonies held, for "how sure": 56 with every build known. */
export const HOW_SURE = {
  colonies: 56,
  withinFive: 36,
  withinTen: 44,
} as const;

/** Dim stars: M, L and T hold fewer. A Y dwarf is as a bright star. */
const STAR_TIMES: Readonly<Record<string, number>> = {
  star_m: 0.8,
  star_l: 0.8,
  star_t: 0.8,
  star_y: 1.1,
};
/** Bodies few real ports have been read at, and how many. */
const FEW_BODIES: Partial<
  Record<
    NonNullable<PlanSystemBodyV1['economy_kind']>,
    { ports: number; words: string }
  >
> = {
  ammonia_world: { ports: 5, words: 'ammonia worlds' },
  black_hole: { ports: 6, words: 'black holes and neutron stars' },
  neutron_star: { ports: 6, words: 'black holes and neutron stars' },
};

/** Whether the kind of body is one this can count at, and what it does. */
export function bodyTimes(body: PlanSystemBodyV1 | null): number | null {
  if (!body) return null;
  const key = bodyClassWords(body)?.key ?? null;
  if (key && key in STAR_TIMES) return STAR_TIMES[key];
  // Plan's answer may have no kind for a water giant: its class says it.
  const kind = key === 'water_giant' ? key : body.economy_kind;
  return (kind && BODY_TIMES[kind]) || null;
}

export interface PortPeople {
  site_id: string;
  facility_id: string;
  /** Null where the site is on no body yet, or on one of no known kind. */
  people: number | null;
  halfDay: number;
}

/** One port's people when it is full; null for a build that is no port. */
export function portPeople(
  site: Pick<PlannerSite, 'site_id' | 'facility_id' | 'body_ref'>,
  locations: readonly PlannerLocation[],
): PortPeople | null {
  const kind = PORTS[site.facility_id];
  if (!kind) return null;
  const times = bodyTimes(bodyOf(site.body_ref, locations));
  return {
    site_id: site.site_id,
    facility_id: site.facility_id,
    people: times === null ? null : Math.round(kind.people * times),
    halfDay: kind.halfDay,
  };
}

/** The body a port's people go by: a belt's is the star it is around. */
function bodyOf(
  ref: string | null,
  locations: readonly PlannerLocation[],
): PlanSystemBodyV1 | null {
  const location = locations.find((item) => item.body_ref === ref);
  if (!location) return null;
  return location.kind === 'belt'
    ? (locations.find((item) => item.body_ref === location.parent_ref)?.body ??
        null)
    : location.body;
}

export interface SystemPeople {
  /** Every port counted, the biggest first. */
  ports: PortPeople[];
  /** The people of all of them together; 0 when none could be counted. */
  total: number;
  /** Ports left out: on no body yet, or on a body whose kind is not known. */
  leftOut: number;
  /** Why this is less sure than most, in words; one for each reason. */
  few: string[];
}

/** The people of the ports a view counts, as the stats count builds. */
export function systemPeople(
  sites: readonly PlannerSite[],
  locations: readonly PlannerLocation[],
  view: 'now' | 'after_plan',
): SystemPeople {
  const counted = sites.filter((site) =>
    view === 'now' ? site.status === 'complete' : site.status !== 'demolished',
  );
  const ports = counted.flatMap((site) => portPeople(site, locations) ?? []);
  const known = ports.filter((port) => port.people !== null);
  const few = new Set<string>();
  for (const port of known) {
    if (port.facility_id in FEW_PORTS)
      few.add(
        `Only about ${FEW_PORTS[port.facility_id]} real Tier 3 ground ports have been read.`,
      );
    const site = counted.find((item) => item.site_id === port.site_id)!;
    const kind = bodyOf(site.body_ref, locations)?.economy_kind;
    const body = kind ? FEW_BODIES[kind] : undefined;
    if (body)
      few.add(
        `Only about ${body.ports} real ports at ${body.words} have been read.`,
      );
  }
  return {
    ports: known.sort((a, b) => b.people! - a.people!),
    total: known.reduce((sum, port) => sum + port.people!, 0),
    leftOut: ports.length - known.length,
    few: [...few],
  };
}

const twoFigures = (value: number): number => Number(value.toPrecision(2));

function amount(value: number): { figure: string; unit: string } {
  const [size, unit] =
    value >= 1_000_000_000
      ? [1_000_000_000, ' billion']
      : value >= 1_000_000
        ? [1_000_000, ' million']
        : [1, ''];
  return { figure: figure(value / size), unit };
}

/**
 * "410 to 500 million": a tenth less to a tenth more, in two figures, as that
 * is how close it came for most real colonies. Never one exact number.
 */
export function peopleRange(people: number): string {
  const low = amount(twoFigures(people * 0.9));
  const high = amount(twoFigures(people * 1.1));
  return low.unit === high.unit
    ? `${low.figure} to ${high.figure}${high.unit}`
    : `${low.figure}${low.unit} to ${high.figure}${high.unit}`;
}

/** How much of the system's people one port has: "nearly all", "most", "about
 * a third", "a small part". */
export function partWords(people: number, total: number): string {
  const share = total > 0 ? people / total : 0;
  if (share >= 0.95) return 'nearly all';
  if (share >= 0.55) return 'most';
  if (share >= 0.45) return 'about half';
  if (share >= 0.29) return 'about a third';
  if (share >= 0.225) return 'about a quarter';
  if (share >= 0.15) return 'about a fifth';
  if (share >= 0.08) return 'about a tenth';
  return 'a small part';
}

export const PEOPLE_HELP =
  `People move in until each port is full. How many depends on the kind of port and the body it is at. ` +
  `On ${HOW_SURE.colonies} real colonies with every build known, this came within 5% for ${HOW_SURE.withinFive} and within 10% for ${HOW_SURE.withinTen}. ` +
  `A settlement adds only about 5,000.`;

export const GROWTH_WORDS =
  `Ports fill slowly: about a fifth by day 15, and half by about day ` +
  `${FIRST_HALF_DAY} to ${LAST_HALF_DAY}.`;

export function portGrowthHelp(port: PortPeople): string {
  return (
    `When it is full. About a fifth by day 15 and half by about day ${port.halfDay}, ` +
    `sooner at a water world or an Earth-like world.`
  );
}

/** Whether a facility is a port this can count; a test holds that it is every
 * port of the catalogue. */
export const isCountedPort = (facility: Pick<PlanFacilityV1, 'id'>): boolean =>
  facility.id in PORTS;
