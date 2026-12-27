// What the system somebody is in has for them, as the front page says it. The answers
// are the site's own for real systems (tests/test_exobiology.py, test_in_system.py).
import { expect, it } from 'vitest';
import type {
  ExobiologyStop,
  ExobiologySystemLife,
  ExobiologyTarget,
  ExobiologyTargets,
} from '$lib/api/client';
import nearEtaCarinae from '../../../../cypress/fixtures/journeys/exobiology-near-eta-carinae.json';
import system from '../../../../cypress/fixtures/journeys/exobiology-system.json';
import { isOverHere, targetHere } from './next-targets';

/** A 4 has four kinds of the well paid life; on A 7 and A 8 there is other life. */
const LIFE = system as unknown as ExobiologySystemLife;
const A_4 = LIFE.planets[0].target!;
const PLACE = { x: 1, y: 2, z: 3 };
const LIST = (nearEtaCarinae as unknown as ExobiologyTargets).stops;
const lifeOf = (
  stop: ExobiologyStop,
  as: (target: ExobiologyTarget) => ExobiologyTarget = (target) => target,
): ExobiologySystemLife => ({
  system: stop.system,
  lived_in: false,
  planets: stop.targets.map((target) => ({
    ...LIFE.planets[0],
    body_id: target.body_id,
    body_name: target.body_name,
    target: as(target),
  })),
});
const most = LIST.find(({ targets }) => targets.length === 4)!;

it('is the planets where something well paid is left, the best first', () => {
  const here = targetHere(LIFE, {}, PLACE)!;
  expect(here).toMatchObject({
    id64: LIFE.system.id64,
    name: LIFE.system.name,
    jumps: 0,
    place: PLACE,
    known: true,
    first: true,
  });
  expect(here.planets.map((one) => [one.id, one.name, one.worth_cr])).toEqual([
    [A_4.body_id, 'A 4', A_4.pay_cr],
  ]);
  const [first, ...others] = targetHere(lifeOf(most), {}, PLACE)!.planets;
  expect(others).toHaveLength(3);
  for (const one of others)
    expect(first.worth_cr).toBeGreaterThanOrEqual(one.worth_cr);
});

it('has nothing left once all of it is marked or sampled, or where people live', () => {
  const [first, ...others] = most.targets;
  const marks = Object.fromEntries(
    others.map(({ body_id }) => [body_id, 'skip'] as const),
  );
  const life = lifeOf(most, (target) =>
    target === first
      ? { ...target, sampled_at: '2026-12-27T12:00:00Z' }
      : target,
  );
  expect(targetHere(life, {}, PLACE)!.planets).toHaveLength(3);
  expect(isOverHere(life, {})).toBe(false);
  expect(targetHere(life, marks, PLACE)).toBeNull();
  expect(isOverHere(life, marks)).toBe(true);
  // A place to sell has nothing to be done with.
  expect(isOverHere({ ...life, planets: [] }, {})).toBe(false);
  expect(targetHere({ ...LIFE, lived_in: true }, {}, PLACE)).toBeNull();
});

it('goes by what they look for', () => {
  const only = (species: string) => targetHere(LIFE, {}, PLACE, { species });
  expect(only('stratum-tectonicas')?.planets).toHaveLength(1);
  expect(only('fumerola-extremus')).toBeNull();
  const newFor = { whose: null };
  const marked = (of: { commander: null }[]): ExobiologySystemLife => ({
    ...LIFE,
    planets: LIFE.planets.map((planet) => ({
      ...planet,
      target: planet.target && {
        ...planet.target,
        kinds: planet.target.kinds.map((kind) => ({
          ...kind,
          new_for_codex: of.map((one) => ({
            ...one,
            what: 'species' as const,
          })),
        })),
      },
    })),
  });
  expect(targetHere(marked([]), {}, PLACE, { newFor })).toBeNull();
  expect(
    targetHere(marked([{ commander: null }]), {}, PLACE, { newFor }),
  ).toMatchObject({ first: true });
});

it('comes before no other with hardly a chance, or one that nobody knows', () => {
  const poor = LIST.at(-1)!;
  expect(targetHere(lifeOf(poor), {}, PLACE)).toMatchObject({ first: false });
  // For what is new in a codex that is what they fly for.
  const life = lifeOf(most, (target) => ({ ...target, evidence: 'possible' }));
  expect(targetHere(life, {}, PLACE)).toMatchObject({
    first: false,
    known: false,
  });
});
