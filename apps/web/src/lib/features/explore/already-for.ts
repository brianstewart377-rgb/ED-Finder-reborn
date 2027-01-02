/**
 * What a system's bodies are already for: the economy of each port that stands,
 * and of each body the member's own plan puts a port at. The System page starts
 * with these taken.
 */
import type { EconomyName, SeenPort } from '$lib/api/client';
import { recordToPlanner, findPlannerProject } from '$lib/features/plan/model';
import type { ColonyProjectRecord } from '$lib/persistence/storage';
import type { MapTree } from '$lib/system-map/tree';
import { ECONOMY_NAMES } from './economy-state';
import type { Taken } from './where-to-build';

/** Which builds add to which economy, as the planner's catalogue has them
 * (already-for.test.ts holds the two together): the page does not fetch the
 * catalogue only for this. */
export const BUILDS_FOR: Readonly<Record<EconomyName, readonly string[]>> = {
  Agriculture: [
    'orbital_installation_space_farm',
    'surface_settlement_agriculture_t1_m',
    'surface_settlement_agriculture_t1_s',
    'surface_settlement_agriculture_t2_l',
  ],
  Extraction: [
    'asteroid_base',
    'extraction_facility',
    'orbital_installation_mining_outpost',
    'surface_settlement_extraction_t1_m',
    'surface_settlement_extraction_t1_s',
    'surface_settlement_extraction_t2_l',
  ],
  HighTech: [
    'hightech_research',
    'orbital_installation_medical',
    'orbital_installation_relay_station',
    'orbital_installation_research_station',
    'orbital_outpost_scientific',
    'surface_hub_scientific',
    'surface_planetary_port_outpost_scientific',
    'surface_settlement_research_bio_t1_m',
    'surface_settlement_research_bio_t1_s',
    'surface_settlement_research_bio_t2_l',
  ],
  Industrial: [
    'industrial_facility',
    'orbital_outpost_industrial',
    'surface_planetary_port_outpost_industrial',
    'surface_settlement_industrial_t1_m',
    'surface_settlement_industrial_t1_s',
    'surface_settlement_industrial_t2_l',
  ],
  Military: [
    'military_installation',
    'orbital_installation_military',
    'orbital_installation_security_station',
    'orbital_outpost_military',
    'surface_settlement_military_t1_m',
    'surface_settlement_military_t1_s',
    'surface_settlement_military_t2_l',
  ],
  Refinery: ['refinery'],
  Tourism: [
    'orbital_installation_space_bar',
    'surface_hub_exploration',
    'surface_settlement_tourism_t1_m',
    'surface_settlement_tourism_t1_s',
    'surface_settlement_tourism_t2_l',
    'tourism_installation',
  ],
};
export const PORTS: ReadonlySet<string> = new Set([
  'asteroid_base',
  'coriolis_station',
  'dodecahedron_t3',
  'ocellus_station',
  'orbis_t3',
  'orbital_outpost_civilian',
  'orbital_outpost_commercial',
  'orbital_outpost_criminal',
  'orbital_outpost_industrial',
  'orbital_outpost_military',
  'orbital_outpost_scientific',
  'planetary_port',
  'surface_planetary_port_outpost_civilian',
  'surface_planetary_port_outpost_industrial',
  'surface_planetary_port_outpost_scientific',
]);

const economyOf = (facility: string): EconomyName | undefined =>
  ECONOMY_NAMES.find((economy) => BUILDS_FOR[economy].includes(facility));

/** Each body of the plan with a port, and the economy most of its builds are
 * for. One with no port, or with nothing but a port that takes what the body
 * gives, is for nothing yet. */
export function plannedFor(
  projects: Record<string, ColonyProjectRecord>,
  id64: string,
): Taken[] {
  const project = findPlannerProject(projects, id64);
  const builds = new Map<string, string[]>();
  for (const site of project ? recordToPlanner(project).sites : [])
    if (site.status !== 'demolished' && site.body_ref)
      builds.set(site.body_ref, [
        ...(builds.get(site.body_ref) ?? []),
        site.facility_id,
      ]);
  return [...builds].flatMap(([body, facilities]): Taken[] => {
    if (!facilities.some((one) => PORTS.has(one))) return [];
    const times = new Map<EconomyName, number>();
    for (const one of facilities) {
      const economy = economyOf(one);
      if (economy) times.set(economy, (times.get(economy) ?? 0) + 1);
    }
    const [most] = [...times].toSorted(([, one], [, other]) => other - one);
    return most ? [{ economy: most[0], body, from: 'plan' }] : [];
  });
}

/** Each finished port that is known to be at one body, and the strongest of its
 * economies. */
export function portsFor(
  ports: readonly SeenPort[],
  tree: MapTree | null,
): Taken[] {
  const found: Taken[] = [];
  for (const node of tree?.nodes.values() ?? [])
    for (const station of [...node.orbit, ...node.ground]) {
      const port = ports.find(
        (one) => !one.building && one.market_id === station.id,
      );
      const main = port?.economies.toSorted(
        (one, other) =>
          (other.share ?? 0) - (one.share ?? 0) ||
          (one.rank ?? 9) - (other.rank ?? 9),
      )[0]?.name;
      const economy = ECONOMY_NAMES.find((one) => one === main);
      if (
        economy &&
        !station.either &&
        !found.some((one) => one.body === node.id && one.economy === economy)
      )
        found.push({ economy, body: node.id, from: 'port' });
    }
  return found;
}

/** The two together: where a port stands, that is what the body is for. */
export const alreadyFor = (
  ports: readonly Taken[],
  planned: readonly Taken[],
): Taken[] => [
  ...ports,
  ...planned.filter(({ body }) => !ports.some((one) => one.body === body)),
];
