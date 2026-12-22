// The sites table in System layout: the order its rows are shown in, and the
// words for a step's own construction points.
import type { PlanStepV1 } from '$lib/api';
import type { PlannerSite } from './model';

export type SitesSortKey = 'body' | 'name' | 'facility' | 'status';

export interface SitesSort {
  key: SitesSortKey;
  descending: boolean;
}

/** As Raven Colonial's table opens: by body, in the order the bodies are listed. */
export const DEFAULT_SITES_SORT: SitesSort = { key: 'body', descending: false };

/** Pressing a heading sorts by it; pressing it again turns the order round. */
export function nextSitesSort(sort: SitesSort, key: SitesSortKey): SitesSort {
  return sort.key === key
    ? { key, descending: !sort.descending }
    : { key, descending: false };
}

/** Statuses in the order the status choices list them. */
const STATUS_ORDER: readonly PlannerSite['status'][] = [
  'planned',
  'building',
  'complete',
  'demolished',
];

export interface SitesTableRow {
  site: PlannerSite;
  /** Its place in the build order: 0 is the Primary Port. */
  index: number;
  /** The first row of a new body, facility or status (not for names). */
  groupStart: boolean;
}

export interface SitesSortContext {
  /** Each body's place in the body list; a site elsewhere is not on a body. */
  bodyOrder: ReadonlyMap<string, number>;
  /** What the Name column shows for a site. */
  name: (site: PlannerSite) => string;
  /** What the Facility column shows for a site. */
  facility: (site: PlannerSite) => string;
}

const collator = new Intl.Collator('en-GB', {
  numeric: true,
  sensitivity: 'base',
});

/**
 * The rows in the order asked for. Sites with the same value keep their
 * build order. A site with no body here (Unplaced, or on a body no longer
 * in the galaxy data) comes last when sorting by body, either way round.
 */
export function sortSites(
  sites: readonly PlannerSite[],
  sort: SitesSort,
  context: SitesSortContext,
): SitesTableRow[] {
  const bodyPlace = (site: PlannerSite) =>
    site.body_ref === null ? undefined : context.bodyOrder.get(site.body_ref);
  const group = (site: PlannerSite): string => {
    switch (sort.key) {
      case 'body':
        return site.body_ref ?? '';
      case 'name':
        return context.name(site);
      case 'facility':
        return context.facility(site);
      case 'status':
        return site.status;
    }
  };
  const compare = (a: PlannerSite, b: PlannerSite): number => {
    switch (sort.key) {
      case 'body': {
        const [first, second] = [bodyPlace(a), bodyPlace(b)];
        if (first === undefined || second === undefined) return 0;
        return first - second;
      }
      case 'status':
        return STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status);
      default:
        return collator.compare(group(a), group(b));
    }
  };
  const direction = sort.descending ? -1 : 1;
  const rows = sites
    .map((site, index) => ({ site, index }))
    .sort((a, b) => {
      if (sort.key === 'body') {
        const [first, second] = [bodyPlace(a.site), bodyPlace(b.site)];
        // Off the body list: always after every body.
        if ((first === undefined) !== (second === undefined))
          return first === undefined ? 1 : -1;
      }
      return direction * compare(a.site, b.site) || a.index - b.index;
    });
  return rows.map((row, at) => ({
    ...row,
    groupStart:
      at > 0 &&
      sort.key !== 'name' &&
      group(row.site) !== group(rows[at - 1].site),
  }));
}

type Tier = 2 | 3;

const points = (count: number, tier: Tier) =>
  `${count} Tier ${tier} point${count === 1 ? '' : 's'}`;

/**
 * What a step itself costs (−) and earns (+), the way Build order's points
 * columns show it: "−3 T2 · +1 T3". `said` is the same in words, for a
 * screen reader. A demolished site is not counted.
 */
export function stepPoints(step: PlanStepV1): { shown: string; said: string } {
  if (step.result === 'IGNORED')
    return { shown: 'not counted', said: 'Not counted.' };
  const shown: string[] = [];
  const said: string[] = [];
  for (const tier of [2, 3] as const) {
    const paid = tier === 2 ? step.cost_t2 : step.cost_t3;
    const earned = tier === 2 ? step.reward_t2 : step.reward_t3;
    const parts = [paid > 0 ? `−${paid}` : '', earned > 0 ? `+${earned}` : '']
      .filter(Boolean)
      .join(' ');
    if (parts) shown.push(`${parts} T${tier}`);
    if (paid && earned)
      said.push(`Costs ${paid} and earns ${points(earned, tier)}.`);
    else if (paid) said.push(`Costs ${points(paid, tier)}.`);
    else if (earned) said.push(`Earns ${points(earned, tier)}.`);
  }
  return shown.length
    ? { shown: shown.join(' · '), said: said.join(' ') }
    : { shown: '0', said: 'No construction points.' };
}
