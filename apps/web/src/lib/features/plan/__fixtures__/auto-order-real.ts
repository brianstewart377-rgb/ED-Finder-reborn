// Plan's own answers to every check "Put in a buildable order" makes for
// four real plans (plan-auto-order-real.json; its `source` says how they were
// recorded), as a check the tests can hand to autoOrder.
import { expect, vi } from 'vitest';
import type {
  PlanBodiesV1,
  PlanEvaluationV1,
  PlanFacilityV1,
  PlanRequestV1,
} from '$lib/api';
import type { CheckPlan } from '../auto-order';
import {
  moveSiteTo,
  toPlanRequest,
  type PlannerModel,
  type PlannerSite,
} from '../model';
import realPlan from './plan-propose-real.json';
import evaluated from './plan-evaluate-real.json';
import changedPlans from './plan-attention-real.json';
import recorded from './plan-auto-order-real.json';
import small from './plan-auto-order-small.json';
// A smaller real system (the one the journeys open), and the page's checks
// of the plan the journey makes there.
import lpBodies from '../../../../../cypress/fixtures/journeys/lp-634-1/plan-bodies.json';
import lpChecks from '../../../../../cypress/fixtures/journeys/lp-634-1/plan-edit-checks.json';

export { recorded };
export const bodies = realPlan.bodies as PlanBodiesV1;
export const facilities = realPlan.facilities as PlanFacilityV1[];
export const systemName = realPlan.system_name;
export type Recorded = keyof typeof recorded.plans;

/** A recorded answer as the page gets it. */
export function recordedAnswer(answer: object): PlanEvaluationV1 {
  return {
    ...structuredClone(
      answer as Omit<PlanEvaluationV1, 'economies' | 'explanations' | 'cargo'>,
    ),
    // Left out of the fixture: the order does not read them.
    economies: { now: [], after_plan: [], notes: [] },
    explanations: {},
    cargo: null,
  };
}

function plan(sites: unknown, slots: unknown): PlannerModel {
  return structuredClone({
    system_id64: bodies.system_id64,
    sites: sites as PlannerSite[],
    slots: slots as PlannerModel['slots'],
  });
}

/** The order the run on the real plan left it in. */
export const REAL_END = recorded.plans.real.answers.at(-1)!.order;

/** Each recorded plan as it was when the button was pressed, and the request
 * the page sends for it. */
export const starts: Record<
  Recorded,
  () => { model: PlannerModel; request: PlanRequestV1 }
> = {
  real: () => ({
    model: plan(realPlan.sites, realPlan.slots),
    request: evaluated.request as PlanRequestV1,
  }),
  satellite: () => {
    const model = plan(realPlan.sites, realPlan.slots);
    model.sites.find((site) => site.site_id === 'site-18')!.status = 'planned';
    const request = structuredClone(evaluated.request) as PlanRequestV1;
    request.sites.find((site) => site.site_id === 'site-18')!.status =
      'planned';
    return { model, request };
  },
  broken: () => ({
    model: plan(changedPlans.broken.sites, changedPlans.broken.slots),
    request: changedPlans.broken.request as PlanRequestV1,
  }),
  dragged: () => {
    const real = plan(realPlan.sites, realPlan.slots);
    const model = moveSiteTo(
      {
        ...real,
        sites: REAL_END.map((id) =>
          real.sites.find((site) => site.site_id === id)!,
        ),
      },
      'site-43',
      49,
    );
    return { model, request: evaluated.request as PlanRequestV1 };
  },
};

/** The plan's request with its sites in the order given. */
export function reordered(
  request: PlanRequestV1,
  order: readonly string[],
): PlanRequestV1 {
  const sites = new Map(request.sites.map((site) => [site.site_id, site]));
  return { ...request, sites: order.map((id) => sites.get(id)!) };
}

/** The recorded answer for the plan in this order, if there is one. */
export function answerFor(
  name: Recorded,
  model: PlannerModel,
): PlanEvaluationV1 | null {
  const order = model.sites.map((site) => site.site_id).join();
  const found = recorded.plans[name].answers.find(
    (item) => item.order.join() === order,
  );
  return found ? recordedAnswer(found.answer) : null;
}

/**
 * Plan's check, from the recording: the n-th check gets the n-th answer, and
 * only if it asks about the plan in the order recorded, with the request the
 * page sends for it. Anything else is an error, so a changed algorithm that
 * asks other questions fails.
 */
export function recordedEngine(name: Recorded) {
  const { model, request } = starts[name]();
  const answers = recorded.plans[name].answers;
  const asked: string[][] = [];
  const check = vi.fn<CheckPlan>(async (next) => {
    const order = next.sites.map((site) => site.site_id);
    const expected = answers[asked.length];
    asked.push(order);
    if (!expected || expected.order.join() !== order.join())
      throw new Error(`No answer recorded for check ${asked.length}`);
    expect(toPlanRequest(next, bodies)).toEqual(reordered(request, order));
    return recordedAnswer(expected.answer);
  });
  return { model, request, check, asked };
}

/** One of the two small plans of plan-auto-order-small.json (its `source` says
 * how they were made), and Plan's check of it, from the recording. Of an
 * answer it has only what the order reads. */
export function smallEngine(name: keyof typeof small.plans) {
  const { sites, answers } = small.plans[name];
  const model = plan(
    sites.map((site) => ({
      schema: 'cpe_site_v1',
      body_ref: 'b',
      name: '',
      ...site,
    })),
    {},
  );
  let asked = 0;
  const check = vi.fn<CheckPlan>(async (next) => {
    const found = answers[asked++];
    if (found?.order.join() !== next.sites.map((site) => site.site_id).join())
      throw new Error(`No answer recorded for check ${asked}`);
    return recordedAnswer({ steps: found.steps });
  });
  return { model, check };
}

/** LP 634-1 with a Space Bar planned (no slot counts entered yet), as the
 * journey that edits a plan keeps it, and Plan's check of it: nothing is
 * blocked. */
export function lpPlan(): {
  model: PlannerModel;
  request: PlanRequestV1;
  bodies: PlanBodiesV1;
  answer: PlanEvaluationV1;
  what: string;
} {
  const [, added] = lpChecks.answers;
  return {
    model: {
      system_id64: lpBodies.system_id64,
      sites: added.request.sites.map((site) => ({
        schema: 'cpe_site_v1' as const,
        ...site,
        slot_kind: site.slot_kind as PlannerSite['slot_kind'],
        status: site.status as PlannerSite['status'],
      })),
      slots: {},
    },
    request: added.request as PlanRequestV1,
    bodies: lpBodies as PlanBodiesV1,
    answer: structuredClone(added.answer) as unknown as PlanEvaluationV1,
    what: added.what,
  };
}
