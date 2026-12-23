// "Leave empty": the marks go wherever the plan goes, and a plan without any is
// exactly what it was before there were marks. A real plan of 50 builds.
import { expect, it } from 'vitest';
import type { PlanBodiesV1 } from '$lib/api';
import real from './__fixtures__/plan-propose-real.json';
import { copyOf, planMark, planOf, rawCopy } from './account/plan-content';
import { countedSlots } from './counted-slots';
import { describeChange, type ChangeWords } from './history';
import { ALL, keepFreeOf, keptFree, keptInAll, setKeptFree } from './kept-free';
import {
  emptyPlan,
  exportPlan,
  importPlan,
  plannerToRecord,
  recordToPlanner,
  setSlotCount,
  toPlanRequest,
  type PlannerModel,
  type PlannerSite,
} from './model';

const bodies = real.bodies as PlanBodiesV1;
const model: PlannerModel = {
  system_id64: bodies.system_id64,
  sites: real.sites as PlannerSite[],
  slots: real.slots,
};
const ref = (short: string) =>
  bodies.bodies.find((body) => body.name === `${real.system_name} ${short}`)!
    .body_id;
const MOON = ref('11 c');
const marked = setKeptFree(model, bodies, MOON, { surface: 1 });

it('is of a body and a kind of slot, and nothing is left of one taken off', () => {
  expect(keptFree(marked, bodies, MOON)).toEqual({ orbital: 0, surface: 1 });
  expect(keptFree(marked, bodies, ref('3'))).toEqual({
    orbital: 0,
    surface: 0,
  });
  const both = setKeptFree(marked, bodies, MOON, { orbital: ALL });
  expect(keptFree(both, bodies, MOON)).toEqual({ orbital: ALL, surface: 1 });
  expect(setKeptFree(both, bodies, MOON, { orbital: 0, surface: 0 })).toEqual(
    model,
  );
  expect(
    keptFree(setSlotCount(both, MOON, 'surface', 4), bodies, MOON),
  ).toEqual({ orbital: ALL, surface: 1 });
});

it('changes nothing in what Plan checks, and is sent beside it', () => {
  const request = toPlanRequest(marked, bodies);
  expect(request).toEqual(toPlanRequest(model, bodies));
  expect(keepFreeOf(model, bodies, request)).toEqual([]);
  expect(keepFreeOf(marked, bodies, request)).toEqual([
    { body_ref: MOON, orbital: 0, surface: 1 },
  ]);
  const inAll = (short: string) => {
    const plan = setKeptFree(model, bodies, ref(short), {
      orbital: ALL,
      surface: ALL,
    });
    return keptInAll(plan, bodies, keepFreeOf(plan, bodies, request));
  };
  // Two free in orbit there and one on the ground; a full world has none.
  expect(inAll('11 c')).toEqual({ slots: 3, bodies: 1 });
  expect(inAll('4')).toEqual({ slots: 0, bodies: 0 });
});

it('goes with the plan: this browser, the account, a copy and a file', () => {
  const record = plannerToRecord(marked);
  expect(recordToPlanner(record)).toEqual(marked);
  const onAccount = planOf(record, {})!;
  expect(onAccount.slots).toEqual(marked.slots);
  const copy = rawCopy(marked.system_id64 as never, {
    ...onAccount,
    kept_as: { name: 'One', saved_at: '2026-12-23T10:00:00.000Z' },
  });
  expect(copyOf(copy)?.plan.slots).toEqual(marked.slots);
  expect(importPlan(exportPlan(marked), marked.system_id64).slots).toEqual(
    marked.slots,
  );
  // Another mark is another plan; one with none is as it always was.
  const before = planOf(plannerToRecord(model), {})!;
  expect(planMark(onAccount)).not.toBe(planMark(before));
  expect(before.slots).toEqual(real.slots);
});

it('is no body whose slots were counted', () => {
  const counted = (plan: PlannerModel) => {
    const record = plannerToRecord(plan);
    return countedSlots({ [record.id]: record }, plan.system_id64);
  };
  const [was, is] = [counted(model)!, counted(marked)!];
  expect([is.ground, is.orbital]).toEqual([was.ground, was.orbital]);
  const alone = setKeptFree(emptyPlan(model.system_id64), bodies, MOON, {
    surface: 1,
  });
  expect(counted(alone)).toBeNull();
});

it('has words of its own for Undo', () => {
  const words = {
    body: (id: string | null) => (id === MOON ? '11 c' : '?'),
  } as ChangeWords;
  expect(describeChange(model, marked, words)).toBe(
    'Slots to leave empty changed on 11 c',
  );
  expect(
    describeChange(marked, setSlotCount(marked, MOON, 'surface', 2), words),
  ).toMatch(/slots on 11 c set to 2$/);
});
