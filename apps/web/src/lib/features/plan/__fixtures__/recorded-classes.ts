// Plan's bodies answer for each real system recorded for the tests, with
// each body's class and spectral class as Plan's bodies route now sends them.
//
// The route sends the same two columns Look Up sends (GET
// /api/v1/systems/{id}/bodies), read the same way:
// tests/test_plan_body_facts.py checks that the two give the same for every
// body of twelve real systems. So the two are taken here, unchanged and by
// body id, from the Look Up answer recorded beside each Plan answer (each
// file says where and when it was recorded). The recorded files themselves
// are not changed; the Cypress journeys use them as they are, with no class.
import type { PlanBodiesV1 } from '$lib/api';
import {
  answersOf,
  planOf,
  RECORDED,
  type RecordedName,
} from '$lib/system-map/recorded-systems';
import lpBodies from '../../../../../cypress/fixtures/journeys/lp-634-1/bodies.json';
import lpPlanBodies from '../../../../../cypress/fixtures/journeys/lp-634-1/plan-bodies.json';

interface LookUpBody {
  body_id: string;
  body_class: string | null;
  spectral_class: string | null;
}

/** Plan's answer, with each body's class from Look Up's answer. */
export function withClasses(
  plan: PlanBodiesV1,
  lookUp: readonly LookUpBody[],
): PlanBodiesV1 {
  const byId = new Map(lookUp.map((body) => [body.body_id, body]));
  return {
    ...plan,
    bodies: plan.bodies.map((body) => {
      const found = byId.get(body.body_id);
      if (!found) throw new Error(`No Look Up answer for ${body.name}`);
      return {
        ...body,
        body_class: found.body_class,
        spectral_class: found.spectral_class,
      };
    }),
  };
}

/** Every recorded system, by name, with its classes. */
export const CLASSED: readonly { name: string; plan: PlanBodiesV1 }[] = [
  {
    name: 'LP 634-1',
    plan: withClasses(
      lpPlanBodies as unknown as PlanBodiesV1,
      lpBodies as LookUpBody[],
    ),
  },
  ...(Object.keys(RECORDED) as RecordedName[]).map((name) => ({
    name,
    plan: withClasses(
      planOf(name)!,
      answersOf(name).bodies as unknown as LookUpBody[],
    ),
  })),
];

/** One recorded system's answer with its classes. */
export function classedPlan(name: string): PlanBodiesV1 {
  const found = CLASSED.find((system) => system.name === name);
  if (!found) throw new Error(`No recorded system ${name}`);
  return found.plan;
}
