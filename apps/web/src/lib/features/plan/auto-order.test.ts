// "Put in a buildable order" on real plans, with Plan's own answers to every
// check it makes (plan-auto-order-real.json; its `source` says how they were
// recorded). The engine's answer is what decides each move: these tests
// check which steps move, where to, and when it stops.
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '$lib/api';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import {
  bodies,
  facilities,
  lpPlan,
  recorded,
  recordedAnswer as answer,
  recordedEngine as engine,
  REAL_END as realEnd,
  reordered,
  smallEngine,
  starts,
  type Recorded,
} from './__fixtures__/auto-order-real';
import {
  autoOrder,
  autoOrderWords,
  checkLimit,
  orderBlocked,
  type AutoOrderProgress,
  type CheckPlan,
} from './auto-order';
import { facilityName } from './facility-names';
import { toPlanRequest, type PlannerModel, type PlannerSite } from './model';

const names = {
  site: (site: PlannerSite) => {
    const facility = facilities.find((item) => item.id === site.facility_id);
    return site.name || (facility ? facilityName(facility, facilities) : '');
  },
  facility: (id: string) => {
    const facility = facilities.find((item) => item.id === id);
    return facility ? facilityName(facility, facilities) : id;
  },
};

const ids = (model: PlannerModel) => model.sites.map((site) => site.site_id);

describe('the recorded checks', () => {
  it('are of the plans the page keeps, as the page sends them', () => {
    // The starting plans' requests are the page's own: the real plan's is
    // the one Plan's check was asked in plan-evaluate-real.json, and the
    // broken copy's the one in plan-attention-real.json.
    for (const name of Object.keys(starts) as Recorded[]) {
      const { model, request } = starts[name]();
      expect(toPlanRequest(model, bodies)).toEqual(
        reordered(request, ids(model)),
      );
    }
    expect(recorded.plans.real.answers[0].answer.steps).toEqual(
      evaluated.answer.steps,
    );
  });
});

describe('putting a real plan in a buildable order', () => {
  it('moves a Tier 2 earner in front of each step short of Tier 2 points, until the first step left blocked has no cure', async () => {
    const { model, check } = engine('real');
    const progress: AutoOrderProgress[] = [];
    const result = await autoOrder(model, facilities, check, {
      onprogress: (now) => progress.push(now),
    });
    // The real plan: four steps short of Tier 2 points (a Space bar and
    // three Tourism settlements), and two Dodecahedrons short of Tier 3.
    expect(
      orderBlocked(model, answer(recorded.plans.real.answers[0].answer)).map(
        (item) => [item.index + 1, item.site.site_id, item.reasons],
      ),
    ).toEqual([
      [26, 'site-26', ['INSUFFICIENT_T2']],
      [28, 'site-28', ['INSUFFICIENT_T2']],
      [30, 'site-30', ['INSUFFICIENT_T2']],
      [32, 'site-32', ['INSUFFICIENT_T2']],
      [48, 'site-48', ['INSUFFICIENT_T3']],
      [50, 'site-50', ['INSUFFICIENT_T3']],
    ]);
    expect(check).toHaveBeenCalledTimes(10);
    expect(result.checks).toBe(10);
    expect(result.moves).toBe(9);
    // Each one moved earns Tier 2 points by the catalogue.
    expect(result.moved).toEqual([
      'site-33',
      'site-36',
      'site-37',
      'site-38',
      'site-42',
      'site-44',
      'site-45',
      'site-46',
      'site-47',
    ]);
    for (const id of result.moved) {
      const site = model.sites.find((item) => item.site_id === id)!;
      expect(site.status).toBe('planned');
      expect(
        facilities.find((item) => item.id === site.facility_id)!
          .yellow_cp_generated,
      ).toBeGreaterThan(0);
    }
    // The first went to the place of the first step short of points, just
    // before it (step 27 is being built, and keeps its place).
    expect(ids(result.model).slice(24, 28)).toEqual([
      'site-25',
      'site-33',
      'site-27',
      'site-26',
    ]);
    expect(ids(result.model)).toEqual(realEnd);
    // Nothing is short of Tier 2 points now; the Dodecahedrons still are,
    // and no step after the first of them earns Tier 3 points.
    expect(result.stop).toBe('stuck');
    expect(result.stuck).toEqual({
      siteId: 'site-48',
      reason: 'INSUFFICIENT_T3',
      short: 5,
      later: 0,
    });
    expect(
      result.stillBlocked.map((item) => [item.index + 1, item.site.site_id]),
    ).toEqual([
      [48, 'site-48'],
      [50, 'site-50'],
    ]);
    expect(
      result.evaluation.steps
        .filter((step) => step.reasons.includes('INSUFFICIENT_T2'))
        .map((step) => step.site_id),
    ).toEqual([]);
    expect(
      ['site-26', 'site-28', 'site-30', 'site-32'].map(
        (id) =>
          result.evaluation.steps.find((step) => step.site_id === id)!.result,
      ),
    ).toEqual(['OK', 'OK', 'OK', 'OK']);
    expect(autoOrderWords(result, names)).toBe(
      'Moved 9 steps. Still blocked: Step 48 Dodecahedron (no later step earns Tier 3 points). 1 more step further down is also blocked.',
    );
    expect(progress.at(-1)).toEqual({ checks: 10, moves: 9, waiting: 0 });
    // After each check, and after each move.
    expect(progress.map((now) => [now.checks, now.moves])).toEqual([
      [1, 0],
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((move) => [
        [move, move],
        [move + 1, move],
      ]),
    ]);
  });

  it('moves only planned steps, never the Primary Port, and changes nothing but the order', async () => {
    const { model, check } = engine('real');
    const before = structuredClone(model);
    const result = await autoOrder(model, facilities, check);
    expect(model).toEqual(before);
    expect(result.model.slots).toEqual(model.slots);
    expect(result.model.system_id64).toBe(model.system_id64);
    // Every step is still there, unchanged.
    expect(
      [...result.model.sites].sort((a, b) =>
        a.site_id.localeCompare(b.site_id),
      ),
    ).toEqual(
      [...model.sites].sort((a, b) => a.site_id.localeCompare(b.site_id)),
    );
    // Finished, building and demolished steps, and the Primary Port, keep
    // their places.
    model.sites.forEach((site, index) => {
      if (index === 0 || site.status !== 'planned')
        expect(result.model.sites[index]).toEqual(site);
    });
    expect(result.model.sites[0].site_id).toBe('site-01');
  });

  it('moves a later step that is the facility a blocked step needs in front of it', async () => {
    // The Satellite at step 18 not built yet: the Tourism settlement at
    // step 17 needs one before it.
    const { model, check } = engine('satellite');
    const first = orderBlocked(
      model,
      answer(recorded.plans.satellite.answers[0].answer),
    )[0];
    expect([first.site.site_id, first.reasons]).toEqual([
      'site-17',
      ['PREREQUISITE_MISSING'],
    ]);
    const result = await autoOrder(model, facilities, check, { limit: 2 });
    expect(result.moved).toEqual(['site-18']);
    expect(ids(result.model).slice(15, 19)).toEqual([
      'site-16',
      'site-18',
      'site-17',
      'site-19',
    ]);
    expect(
      result.evaluation.steps.find((step) => step.site_id === 'site-17')!
        .result,
    ).toBe('OK');
    expect(result.stop).toBe('limit');
    expect(autoOrderWords(result, names)).toBe(
      'Moved 1 step, then stopped after 2 checks. Still blocked: Step 26 Space bar (needs more Tier 2 points). 5 more steps further down are also blocked.',
    );
  });

  it('stops at the safety limit, with the plan as the last check saw it', async () => {
    const { model, check, asked } = engine('real');
    // Twice as many checks as planned steps, unless told otherwise.
    expect(checkLimit(model)).toBe(48);
    const result = await autoOrder(model, facilities, check, { limit: 3 });
    expect(check).toHaveBeenCalledTimes(3);
    expect(result.checks).toBe(3);
    expect(result.moves).toBe(2);
    expect(result.stop).toBe('limit');
    expect(result.stuck).toBeNull();
    expect(ids(result.model)).toEqual(asked[2]);
    expect(result.evaluation.steps).toEqual(
      recorded.plans.real.answers[2].answer.steps,
    );
    expect(result.stillBlocked[0].site.site_id).toBe('site-30');
  });

  it('moves nothing when the first blocked step has no later cure, and says what it needs', async () => {
    const { model, check } = engine('broken');
    const result = await autoOrder(model, facilities, check);
    expect(check).toHaveBeenCalledTimes(1);
    expect(result.model).toBe(model);
    expect(result.moves).toBe(0);
    expect(result.stop).toBe('stuck');
    expect(result.stuck).toEqual({
      siteId: 'site-17',
      reason: 'PREREQUISITE_MISSING',
      needs: ['orbital_installation_satellite'],
    });
    // Only planned steps blocked for points or a missing facility count; a
    // step also blocked for a reason the order cannot cure says only those.
    const still = result.stillBlocked.map((item) => [
      item.site.site_id,
      item.reasons,
    ]);
    expect(still).toContainEqual(['site-47', ['INSUFFICIENT_T2']]);
    expect(still.map(([id]) => id)).not.toContain('site-36'); // No free slot.
    expect(still).toHaveLength(10);
    expect(autoOrderWords(result, names)).toBe(
      'Nothing could be moved. Still blocked: Step 17 Large tourism settlement (no later step is the Satellite it needs first). 9 more steps further down are also blocked.',
    );
  });

  it('moves nothing when every later earner together would not pay for the step', async () => {
    // A Large bio research settlement (+2 Tier 3) dragged below the Dodecahedron, which
    // is 7 short.
    const { model, check } = engine('dragged');
    const result = await autoOrder(model, facilities, check);
    expect(result.model).toBe(model);
    expect(result.stuck).toEqual({
      siteId: 'site-48',
      reason: 'INSUFFICIENT_T3',
      short: 7,
      later: 2,
    });
    expect(autoOrderWords(result, names)).toBe(
      'Nothing could be moved. Still blocked: Step 47 Dodecahedron (it needs 7 more Tier 3 points, and the later steps earn only 2). 1 more step further down is also blocked.',
    );
  });

  it('counts later steps that are blocked themselves, where the order cures them too', async () => {
    // An Orbis 3 Tier 3 points short. The later steps earn just those 3: a
    // Refinery hub that waits for Tier 2 points as well, and a Large mining
    // settlement.
    const { model, check } = smallEngine('eight_builds');
    const result = await autoOrder(model, facilities, check);
    expect(result).toMatchObject({ stop: 'done', stuck: null, moves: 5 });
    expect(result.stillBlocked).toEqual([]);
    expect(result.evaluation.steps.map((step) => step.result)).toEqual([
      'COUNTED',
      ...Array<string>(7).fill('OK'),
    ]);
    // The Orbis comes last but for what it does not need.
    const order = result.model.sites.map((site) => site.facility_id);
    expect(order.indexOf('refinery')).toBeLessThan(order.indexOf('orbis_t3'));
  });

  it('moves a blocked step up also where the slots of its body are not known', async () => {
    // A Tourist installation needs a Tourism settlement, which needs a
    // Satellite: each is the very next step.
    const { model, check } = smallEngine('slots_not_known');
    const result = await autoOrder(model, facilities, check);
    expect(result).toMatchObject({ stop: 'done', stuck: null, moves: 2 });
    expect(ids(result.model)).toEqual([
      'site-01',
      'site-02',
      'site-05',
      'site-04',
      'site-03',
    ]);
    expect(
      result.evaluation.steps.map((step) => [step.result, step.reasons]),
    ).toEqual([
      ['COUNTED', []],
      ['COUNTED', []],
      ...Array<unknown>(3).fill(['NEEDS_INFO', ['SLOTS_UNKNOWN']]),
    ]);
  });

  it('leaves a plan with nothing blocked as it is', async () => {
    // LP 634-1 with a Space bar planned (no slot counts entered yet).
    const lp = lpPlan();
    expect(lp.what).toMatch(/^after Add to plan/);
    const model = lp.model;
    expect(toPlanRequest(model, lp.bodies)).toEqual(lp.request);
    const check = vi.fn<CheckPlan>(async () => lp.answer);
    const result = await autoOrder(model, facilities, check);
    expect(check).toHaveBeenCalledTimes(1);
    expect(result.model).toBe(model);
    expect(result).toMatchObject({
      moves: 0,
      moved: [],
      stop: 'done',
      stuck: null,
      stillBlocked: [],
    });
    expect(autoOrderWords(result, names)).toBe(
      'Nothing needed moving: no planned build is short of points or waiting for a facility it needs.',
    );
  });
});

describe('asking Plan’s check', () => {
  const { model: lpModel, answer: lpAnswer } = lpPlan();

  it('waits as long as the server asks when it is asked too often, then asks again', async () => {
    const busy = Object.assign(
      new ApiError(429, '/api/v1/plan/evaluate', null),
      { retryAfterSeconds: 3 },
    );
    const check = vi
      .fn<CheckPlan>()
      .mockRejectedValueOnce(busy)
      .mockResolvedValueOnce(lpAnswer);
    const wait = vi.fn(async () => {});
    const progress: AutoOrderProgress[] = [];
    const result = await autoOrder(lpModel, facilities, check, {
      wait,
      onprogress: (now) => progress.push(now),
    });
    expect(wait).toHaveBeenCalledWith(3, undefined);
    expect(progress[0]).toEqual({ checks: 0, moves: 0, waiting: 3 });
    expect(check).toHaveBeenCalledTimes(2);
    expect(result.checks).toBe(1);
    expect(result.stop).toBe('done');
  });

  it('gives up on any other failure, without waiting', async () => {
    const down = new ApiError(503, '/api/v1/plan/evaluate', null);
    const wait = vi.fn(async () => {});
    await expect(
      autoOrder(
        lpModel,
        facilities,
        vi.fn<CheckPlan>().mockRejectedValue(down),
        {
          wait,
        },
      ),
    ).rejects.toBe(down);
    expect(wait).not.toHaveBeenCalled();
  });

  it('stops when told to', async () => {
    const controller = new AbortController();
    controller.abort();
    const check = vi.fn<CheckPlan>(async () => lpAnswer);
    await expect(
      autoOrder(lpModel, facilities, check, { signal: controller.signal }),
    ).rejects.toThrow();
    expect(check).not.toHaveBeenCalled();
  });
});
