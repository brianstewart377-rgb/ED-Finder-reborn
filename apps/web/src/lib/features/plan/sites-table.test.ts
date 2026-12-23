// The sites table's order and points words, on a real 50-site plan and Plan's
// own check of it (plan-propose-real.json, plan-evaluate-real.json).
import { describe, expect, it } from 'vitest';
import type { PlanEvaluationV1 } from '$lib/api';
import real from './__fixtures__/plan-propose-real.json';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import type { PlannerSite } from './model';
import {
  DEFAULT_SITES_SORT,
  nextSitesSort,
  sortSites,
  stepPoints,
} from './sites-table';

const sites = real.sites as PlannerSite[];
const steps = new Map(
  (evaluated.answer as PlanEvaluationV1).steps.map((step) => [
    step.site_id,
    step,
  ]),
);

describe('nextSitesSort', () => {
  it('sorts by a new heading from the top, and turns the same one round', () => {
    expect(DEFAULT_SITES_SORT).toEqual({ key: 'body', descending: false });
    const name = nextSitesSort(DEFAULT_SITES_SORT, 'name');
    expect(name).toEqual({ key: 'name', descending: false });
    expect(nextSitesSort(name, 'name')).toEqual({
      key: 'name',
      descending: true,
    });
    expect(nextSitesSort(nextSitesSort(name, 'name'), 'status')).toEqual({
      key: 'status',
      descending: false,
    });
  });
});

describe('sortSites', () => {
  it('keeps build order for sites with the same value, and marks where each group starts', () => {
    // Every site on one body: one group, in build order.
    const bodyOrder = new Map([[sites[23].body_ref!, 0]]);
    const rows = sortSites(
      sites.filter((site) => site.body_ref === sites[23].body_ref),
      DEFAULT_SITES_SORT,
      { bodyOrder, name: (site) => site.site_id, facility: () => '' },
    );
    expect(rows.map((row) => row.site.site_id)).toEqual(['site-24', 'site-26']);
    expect(rows.map((row) => row.groupStart)).toEqual([false, false]);
    expect(rows.map((row) => row.index)).toEqual([0, 1]);
  });
});

describe('stepPoints', () => {
  it("says a step's own cost and earnings, as Build order's points columns do", () => {
    // The Coriolis at step 4: 3 Tier 2 points paid, 1 Tier 3 point earned.
    expect(stepPoints(steps.get('site-04')!)).toEqual({
      shown: '−3 T2 · +1 T3',
      said: 'Costs 3 Tier 2 points. Earns 1 Tier 3 point.',
    });
    // An Industrial outpost earns 1 Tier 2 point.
    expect(stepPoints(steps.get('site-01')!)).toEqual({
      shown: '+1 T2',
      said: 'Earns 1 Tier 2 point.',
    });
    // A blocked Dodecahedron would pay 18 Tier 3 points.
    expect(stepPoints(steps.get('site-48')!).shown).toBe('−18 T3');
    // Step 15, a Scientific outpost being built: the check gives it none.
    expect(stepPoints(steps.get('site-15')!)).toEqual({
      shown: '0',
      said: 'No construction points.',
    });
    // A demolished Space farm is not counted.
    expect(stepPoints(steps.get('site-07')!)).toEqual({
      shown: 'not counted',
      said: 'Not counted.',
    });
  });
});
