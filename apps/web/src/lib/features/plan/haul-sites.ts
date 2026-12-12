// Plan's view of the member's real construction sites, which Haul keeps from
// the game's own journal lines. The journal names a site and says how far
// along it is, but not what kind of facility it is, so a site is matched to
// a step of the plan by its name and never added to the plan by itself.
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

/** The step of the plan (counted from 0) with the site's name, or null. A
 * demolished step is not a match. */
export function planStep(
  site: HaulSite,
  planSites: readonly PlannerSite[],
): number | null {
  const name = plainName(site.site_name);
  if (!name) return null;
  const index = planSites.findIndex(
    (planned) =>
      planned.status !== 'demolished' && plainName(planned.name) === name,
  );
  return index === -1 ? null : index;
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
