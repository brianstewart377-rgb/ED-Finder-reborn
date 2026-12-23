// Plan's view of the member's real construction sites, which Haul keeps from
// the game's own journal lines. The journal names a site and says how far
// along it is, but not what kind of facility it is, so a site is matched to
// a step of the plan by its name and never added to the plan by itself.
//
// The member can also say which step a site is, from either end: in "Your
// sites" ("Which step of the plan is this?"), or on the step itself with
// "Docked? Build it", once they have docked at the site they placed for it.
// The step knows what is being built and where; the game knows the site.
import type { HaulSite } from '$lib/api/client';
import { percentDone, tonnes } from '$lib/features/haul/haul';
import type { PlannerSite } from './model';

export const HAUL_SITES_KEY = ['ed-finder', 'haul-sites'] as const;

/** One system the member has construction sites in. */
export interface SystemSites {
  system_id64: string;
  system_name: string | null;
  building: number;
  complete: number;
  failed: number;
}

/** The systems the member has sites in, in the order of their newest
 * reading. A site whose system the game did not give is left out. */
export function sitesBySystem(sites: readonly HaulSite[]): SystemSites[] {
  const found = new Map<string, SystemSites>();
  for (const site of sites) {
    if (!site.system_id64) continue;
    let system = found.get(site.system_id64);
    if (!system) {
      system = {
        system_id64: site.system_id64,
        system_name: site.system_name ?? null,
        building: 0,
        complete: 0,
        failed: 0,
      };
      found.set(site.system_id64, system);
    }
    system.system_name ??= site.system_name ?? null;
    system[site.state] += 1;
  }
  return [...found.values()];
}

/** "2 being built, 1 finished". */
export function countsText(system: SystemSites): string {
  const parts = [];
  if (system.building) parts.push(`${system.building} being built`);
  if (system.complete) parts.push(`${system.complete} finished`);
  if (system.failed) parts.push(`${system.failed} failed`);
  return parts.join(', ');
}

export function sitesIn(
  sites: readonly HaulSite[],
  systemId: string,
): HaulSite[] {
  return sites.filter((site) => site.system_id64 === systemId);
}

/** A name for comparing: case and extra spaces do not count. */
export function plainName(name: string | null | undefined): string {
  return (name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Which step of the plan the member has said a real site is, by the site's
 * market number: the step's id. Kept with the plans (site-links.svelte.ts). */
export type JoinedSites = Record<string, string>;

/** The step of the plan (counted from 0) the site is: the one the member said
 * it is, if that step is still in the plan, otherwise the one with the site's
 * name. A demolished step is not a match. */
export function planStep(
  site: Pick<HaulSite, 'market_id' | 'site_name'>,
  planSites: readonly PlannerSite[],
  joined: JoinedSites = {},
): number | null {
  const said = joined[String(site.market_id)];
  if (said !== undefined) {
    const index = planSites.findIndex(
      (planned) => planned.site_id === said && planned.status !== 'demolished',
    );
    if (index !== -1) return index;
  }
  const name = plainName(site.site_name);
  if (!name) return null;
  const index = planSites.findIndex(
    (planned) =>
      planned.status !== 'demolished' && plainName(planned.name) === name,
  );
  return index === -1 ? null : index;
}

/** Whether the game says a site is in orbit or on the surface, in the plan's
 * own words; null when it did not say. A system's first port is built at its
 * colonisation ship, which is in orbit. */
export function siteSlotKind(
  type: string | null | undefined,
): PlannerSite['slot_kind'] | null {
  if (type === 'PlanetaryConstructionDepot') return 'surface';
  if (type === 'SpaceConstructionDepot' || type === 'ColonisationShip')
    return 'orbital';
  return null;
}

/** The real site that is this step of the plan (counted from 0), by what the
 * member said or by its name; null when there is none. */
export function siteOfStep(
  index: number,
  sites: readonly HaulSite[],
  planSites: readonly PlannerSite[],
  joined: JoinedSites = {},
): HaulSite | null {
  return (
    sites.find((site) => planStep(site, planSites, joined) === index) ?? null
  );
}

/** The real sites a step of the plan could be, for "Docked? Build it".
 * ``fits``: the sites here that are no step of the plan yet, were not a
 * failed build, and are in orbit or on the surface as the step is (a site
 * the game gave no kind for fits either), the one read most recently first:
 * that is the one the member has just docked at. ``otherKind``: how many
 * more there are that cannot be this step because they are of the other
 * kind. */
export function sitesForStep(
  step: PlannerSite,
  sites: readonly HaulSite[],
  planSites: readonly PlannerSite[],
  joined: JoinedSites = {},
): { fits: HaulSite[]; otherKind: number } {
  const free = sites.filter(
    (site) =>
      site.state !== 'failed' && planStep(site, planSites, joined) === null,
  );
  const fits = free
    .filter((site) => {
      const kind = siteSlotKind(site.site_type);
      return kind === null || kind === step.slot_kind;
    })
    .sort((a, b) => b.read_at.localeCompare(a.read_at));
  return { fits, otherKind: free.length - fits.length };
}

/** What linking a real site changes on its step: the status the game says
 * (never backwards), and the site's own name when the member wants it. */
export function linkPatch(
  step: PlannerSite,
  site: HaulSite,
  rename: boolean,
): Partial<Pick<PlannerSite, 'status' | 'name'>> {
  const patch: Partial<Pick<PlannerSite, 'status' | 'name'>> = {};
  const status = statusToSet(step.status, site.state);
  if (status) patch.status = status;
  const name = (site.site_name ?? '').trim().slice(0, 64);
  if (rename && name && name !== step.name) patch.name = name;
  return patch;
}

/** The steps (counted from 0) the member may say a real site is: every step
 * that is still in the plan and not already said to be another site. */
export function stepsToChoose(
  site: Pick<HaulSite, 'market_id'>,
  planSites: readonly PlannerSite[],
  joined: JoinedSites,
): number[] {
  const taken = new Set(
    Object.entries(joined)
      .filter(([market]) => market !== String(site.market_id))
      .map(([, step]) => step),
  );
  const open: number[] = [];
  planSites.forEach((planned, index) => {
    if (planned.status !== 'demolished' && !taken.has(planned.site_id))
      open.push(index);
  });
  return open;
}

/** The status the plan's step should move on to, by what the game says, or
 * null when the plan is already there. A plan never moves back, and a
 * failed build changes nothing. */
export function statusToSet(
  planned: PlannerSite['status'],
  state: HaulSite['state'],
): 'building' | 'complete' | null {
  if (state === 'building' && planned === 'planned') return 'building';
  if (state === 'complete' && (planned === 'planned' || planned === 'building'))
    return 'complete';
  return null;
}

const STATUS_WORDS: Readonly<Record<PlannerSite['status'], string>> = {
  planned: 'planned',
  building: 'being built',
  complete: 'finished',
  demolished: 'demolished',
};

export function statusWord(status: PlannerSite['status']): string {
  return STATUS_WORDS[status];
}

/** "62% done, 12,345 t still to deliver", "Finished" or "Build failed". */
export function progressText(site: HaulSite): string {
  if (site.state === 'complete') return 'Finished';
  if (site.state === 'failed') return 'Build failed';
  return `${percentDone(site.progress)}% done, ${tonnes(site.left_t)} still to deliver`;
}

const FOLLOW_KEY = 'edfinder.plan.follow-the-game';

/** Whether the plan moves on by itself when the game says a site is being
 * built or finished. On until the member turns it off in this browser. */
export function followsTheGame(
  storage: Pick<Storage, 'getItem'> | null | undefined,
): boolean {
  try {
    return storage?.getItem(FOLLOW_KEY) !== 'off';
  } catch {
    return true;
  }
}

/** Keeps the choice in this browser. Does nothing when it cannot. */
export function rememberFollowing(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  follow: boolean,
): void {
  try {
    storage?.setItem(FOLLOW_KEY, follow ? 'on' : 'off');
  } catch {
    // Private windows and full storage: the choice lasts until the page closes.
  }
}

const PUT_BACK_KEY = 'edfinder.plan.put-back';

/** A move the game made in a plan: which step, and to what. */
export function moveKey(stepId: string, to: PlannerSite['status']): string {
  return `${stepId}:${to}`;
}

/** The moves the member has undone, kept in this browser: the plan does not
 * make them again by itself. */
export function movesPutBack(
  storage: Pick<Storage, 'getItem'> | null | undefined,
): string[] {
  try {
    const kept: unknown = JSON.parse(storage?.getItem(PUT_BACK_KEY) ?? '[]');
    return Array.isArray(kept)
      ? kept.filter((key): key is string => typeof key === 'string')
      : [];
  } catch {
    return [];
  }
}

export function putMovesBack(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null | undefined,
  keys: readonly string[],
): string[] {
  const kept = [...new Set([...movesPutBack(storage), ...keys])].slice(-200);
  try {
    storage?.setItem(PUT_BACK_KEY, JSON.stringify(kept));
  } catch {
    // Private windows and full storage: it lasts until the page closes.
  }
  return kept;
}
