// A real change to a real plan: the real 50-site plan and Plan's own check of
// it, then the same plan changed in four ways and Plan's own check of that.
// plan-snapshot-after-real.json's `source` says how each was made, and its
// `changes` lists the four.
import type {
  PlanBodiesV1,
  PlanCatalogueV1,
  PlanEvaluationV1,
  PlanFacilityV1,
} from '$lib/api';
import recorded from '../../../../../cypress/fixtures/journeys/plan-catalogue.json';
import type { PlannerModel, PlannerSite } from '../model';
import real from './plan-propose-real.json';
import evaluated from './plan-evaluate-real.json';
import stats from './plan-stats-weighted-real.json';
import after from './plan-snapshot-after-real.json';

export const systemName = real.system_name;
export const bodies = real.bodies as PlanBodiesV1;
export const facilities = (recorded as unknown as PlanCatalogueV1)
  .facilities as PlanFacilityV1[];

function plan(sites: unknown): PlannerModel {
  return {
    system_id64: bodies.system_id64,
    sites: sites as PlannerSite[],
    slots: real.slots,
  };
}
export const modelBefore = plan(real.sites);
export const modelAfter = plan(after.sites);

export const checkBefore = {
  ...evaluated.answer,
  stats: stats.stats,
  stats_weighted: stats.stats_weighted,
} as unknown as PlanEvaluationV1;
/** The rule explanations are left out of the fixture; no figure reads them. */
export const checkAfter = {
  ...after.answer,
  explanations: {},
} as unknown as PlanEvaluationV1;
