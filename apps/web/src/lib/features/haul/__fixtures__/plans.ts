// A real plan for the tests of Haul's planned builds: the 50 steps of a real
// system in plan/__fixtures__/plan-propose-real.json, with the catalogue it
// was made from, kept as the Plan page keeps a plan. What each facility takes
// is read from the site's own file, as GET /api/v1/plan/cargo sends it
// (tests/test_plan_cargo.py holds the two to each other).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PlanCargoFiguresV1, PlanFacilityV1 } from '$lib/api/client';
import {
  plannerToRecord,
  type PlannerModel,
  type PlannerSite,
} from '$lib/features/plan/model';
import type { ColonyProjectRecord } from '$lib/persistence/storage';
import real from '../../plan/__fixtures__/plan-propose-real.json';

export const PLAN_SYSTEM = real.bodies.system_id64;
export const PLAN_SYSTEM_NAME = real.system_name;
export const FACILITIES = real.facilities as PlanFacilityV1[];
export const STEPS = real.sites as PlannerSite[];
export const BODIES = real.bodies;

export function cargoFigures(): PlanCargoFiguresV1 {
  const file = JSON.parse(
    readFileSync(
      resolve(process.cwd(), '../api/src/cpe/data/cargo.json'),
      'utf8',
    ),
  ) as {
    goods: Record<string, string>;
    facilities: Record<
      string,
      {
        goods: Record<string, number>;
        first_port?: { goods: Record<string, number> };
      }
    >;
  };
  return {
    source: 'the sheet',
    goods: file.goods,
    facilities: Object.fromEntries(
      Object.entries(file.facilities).map(([id, { goods, first_port }]) => [
        id,
        { goods, first_port: first_port?.goods ?? null },
      ]),
    ),
  };
}

/** The plan as the browser keeps it, for its own system or another. */
export function planRecord(
  sites: PlannerSite[] = STEPS,
  system = PLAN_SYSTEM,
  systemName = PLAN_SYSTEM_NAME,
  now = '2026-12-01T12:00:00.000Z',
): ColonyProjectRecord {
  const model = { system_id64: system, sites, slots: {} } as PlannerModel;
  return plannerToRecord(model, undefined, {
    id: `plan-${system}`,
    now,
    systemName,
  });
}

/** Every step as it was before anything was built. */
export const untouched = (): PlannerSite[] =>
  STEPS.map((step) => ({ ...step, status: 'planned' }));
