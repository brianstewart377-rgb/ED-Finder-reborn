// Plan's opening page: one card for each system the member is colonising,
// made from the construction sites Haul knows of and the member's plans,
// joined by the system's number.
import type { HaulClaim, HaulSite } from '$lib/api/client';
import type { Id64 } from '$lib/domain/id64';
import type {
  ColonyProjectRecord,
  PlanFavourites,
} from '$lib/persistence/storage';
import {
  planStep,
  sitesBySystem,
  sitesIn,
  statusToSet,
  type JoinedSites,
} from './haul-sites';
import {
  findPlannerProject,
  recordToPlanner,
  type PlannerModel,
} from './model';

export interface SiteCounts {
  complete: number;
  building: number;
  planned: number;
  failed: number;
}

/** A site being built, as the member last saw it when docked there. */
export interface BuildingSite {
  market_id: number;
  name: string;
  /** From 0 to 1, the game's own figure. */
  progress: number;
}

/** A finished build the member has not been back to: another player docked
 * at the port, first on this day. */
export interface FinishedSite {
  market_id: number;
  name: string;
  at: string;
}

export interface SystemOverview {
  id64: string;
  /** Null when neither Haul nor the plan has a name for it. */
  name: string | null;
  /** The member's plan, with its steps moved on as opening it
   * would move them; null when there is none. */
  plan: PlannerModel | null;
  counts: SiteCounts;
  /** The real sites being built, the furthest along first. */
  building: BuildingSite[];
  /** The ones other players say are finished, the newest first. */
  finished: FinishedSite[];
  /** Real sites that are no step of the plan, by market number: its points
   * leave them out. */
  notInPlan: number[];
  /** The newest of the sites' readings, the plan's last change and, where
   * there is neither yet, the claim. */
  changedAt: string | null;
  /** The member's claim of it, while its first port is still due. */
  claim: HaulClaim | null;
}

export function hasPlannerSites(project: ColonyProjectRecord): boolean {
  return (
    !project.archived_at &&
    project.build_plan_placements.some(
      (placement) => placement.schema === 'cpe_site_v1',
    )
  );
}

function savedName(project: ColonyProjectRecord | undefined): string | null {
  const name = project?.system_name;
  return typeof name === 'string' && name && !/^System \d+$/.test(name)
    ? name
    : null;
}

function timeOf(value: unknown): number {
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isNaN(time) ? -Infinity : time;
}

/** One entry for each system, the most recently changed first. ``follow`` is
 * the member's own choice, on a plan's page, that a plan moves on by itself
 * with the game: the counts then say what the plan will when it is opened.
 * ``due`` are the claims whose first port is still due: each has its entry at
 * once, before the member has docked anywhere in it. */
export function systemOverviews(
  projects: Record<string, ColonyProjectRecord>,
  haulSites: readonly HaulSite[],
  joined: JoinedSites = {},
  follow = true,
  due: readonly HaulClaim[] = [],
): SystemOverview[] {
  const inHaul = new Map(
    sitesBySystem(haulSites).map((system) => [system.system_id64, system]),
  );
  const claims = new Map(due.map((claim) => [claim.system_id64, claim]));
  const ids = new Set<string>([
    ...inHaul.keys(),
    ...claims.keys(),
    ...Object.values(projects)
      .filter(hasPlannerSites)
      .map((project) => project.system_id64),
  ]);
  return [...ids]
    .map((id64): SystemOverview => {
      const sites = sitesIn(haulSites, id64);
      const project = findPlannerProject(projects, id64);
      const kept =
        project && hasPlannerSites(project) ? recordToPlanner(project) : null;
      const counts = { complete: 0, building: 0, planned: 0, failed: 0 };
      const steps = kept ? kept.sites.map((site) => ({ ...site })) : [];
      const taken = new Set<number>();
      const notInPlan: number[] = [];
      for (const site of sites) {
        if (site.state === 'failed') counts.failed += 1;
        const step = planStep(site, steps, joined);
        // Two real sites of one name are two sites, not one step twice.
        if (step !== null && !taken.has(step)) {
          taken.add(step);
          const next = statusToSet(steps[step].status, site.state);
          if (follow && next) steps[step].status = next;
        } else if (site.state !== 'failed') {
          counts[site.state] += 1;
          if (kept) notInPlan.push(site.market_id);
        }
      }
      for (const step of steps)
        if (step.status !== 'demolished') counts[step.status] += 1;
      const newest = [
        ...sites.map((site) => site.read_at),
        kept ? project?.updated_at : null,
      ].reduce<unknown>(
        (best, at) => (timeOf(at) > timeOf(best) ? at : best),
        null,
      );
      return {
        id64,
        name:
          inHaul.get(id64)?.system_name ||
          savedName(project) ||
          (claims.get(id64)?.system_name ?? null),
        plan: kept && { ...kept, sites: steps },
        counts,
        building: sites
          .filter((site) => site.state === 'building')
          .map((site) => ({
            market_id: site.market_id,
            name: site.site_name || 'Site not named yet',
            progress: site.progress,
          }))
          .sort((a, b) => b.progress - a.progress),
        finished: sites
          // The member's own reading says so on the day it was read.
          .filter(
            (site) =>
              site.state === 'complete' &&
              timeOf(site.finished_at) > timeOf(site.read_at),
          )
          .map((site) => ({
            market_id: site.market_id,
            name: site.site_name || 'Site not named yet',
            at: site.finished_at!,
          }))
          .sort((a, b) => timeOf(b.at) - timeOf(a.at)),
        notInPlan,
        changedAt:
          typeof newest === 'string'
            ? newest
            : (claims.get(id64)?.claimed_at ?? null),
        claim: claims.get(id64) ?? null,
      };
    })
    .sort(
      (a, b) =>
        // Two with no date are equal; -Infinity less itself is no number.
        (timeOf(b.changedAt) === timeOf(a.changedAt)
          ? 0
          : timeOf(b.changedAt) - timeOf(a.changedAt)) ||
        systemLabel(a).localeCompare(systemLabel(b)),
    );
}

/** Whether there is something to do there or to hear of: a build under way or
 * planned, a claim that waits for its first port, one that was finished since
 * the member was there. The others are a line each on the Build page. */
export function goesOn(system: SystemOverview): boolean {
  return (
    system.counts.building + system.counts.planned > 0 ||
    system.claim !== null ||
    system.finished.length > 0
  );
}

export function systemLabel(system: SystemOverview): string {
  return system.name ?? `System ${system.id64}`;
}

/** The favourites first, each part in the order it came in; with "Favourites
 * only" on, nothing else. */
export function favouritesFirst(
  systems: readonly SystemOverview[],
  favourites: PlanFavourites,
): SystemOverview[] {
  const starred = new Set<string>(favourites.systems);
  return [
    ...systems.filter((system) => starred.has(system.id64)),
    ...(favourites.only
      ? []
      : systems.filter((system) => !starred.has(system.id64))),
  ];
}

export function toggleFavourite(
  favourites: PlanFavourites,
  id64: string,
): PlanFavourites {
  const systems = favourites.systems.filter((id) => id !== id64);
  return {
    ...favourites,
    systems:
      systems.length === favourites.systems.length
        ? [...systems, id64 as Id64]
        : systems,
  };
}

/** The share of a system's builds that are finished, as a whole percentage,
 * never rounded up; null with no builds. */
export function finishedShare(counts: SiteCounts): number | null {
  const all = counts.complete + counts.building + counts.planned;
  // Multiplied first: 29 / 50 * 100 is a hair under 58.
  return all > 0 ? Math.floor((counts.complete * 100) / all) : null;
}

/** Every count of the systems shown, added up. */
export function totalCounts(systems: readonly SystemOverview[]): SiteCounts {
  const total = { complete: 0, building: 0, planned: 0, failed: 0 };
  for (const { counts } of systems)
    for (const key of ['complete', 'building', 'planned', 'failed'] as const)
      total[key] += counts[key];
  return total;
}
