// The real 50-site plan of plan-propose-real.json, as this browser keeps a
// plan.
import type { ColonyProjectRecord } from '$lib/persistence/storage';
import { colonyProjects } from '$lib/persistence/stores';
import { plannerToRecord, type PlannerModel, type PlannerSite } from '../model';
import real from './plan-propose-real.json';

export function realModel(): PlannerModel {
  return structuredClone({
    system_id64: real.bodies.system_id64,
    sites: real.sites as PlannerSite[],
    slots: real.slots as PlannerModel['slots'],
  });
}

export function realRecord(now = '2025-01-01T00:00:00.000Z') {
  return plannerToRecord(realModel(), undefined, {
    now,
    systemName: real.system_name,
  });
}

/** Keeps plans in the test's browser, and no others. */
export function keep(...records: ColonyProjectRecord[]): void {
  colonyProjects.set({
    version: 3,
    state: {
      projects: Object.fromEntries(records.map((one) => [one.id, one])),
    },
  });
}
