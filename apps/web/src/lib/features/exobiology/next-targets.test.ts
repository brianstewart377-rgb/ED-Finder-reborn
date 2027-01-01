// What the system somebody is in has for them, as the front page says it. The answers
// are the site's own for real systems (tests/test_exobiology.py, test_in_system.py).
import { describe, expect, it } from 'vitest';
import type {
  ExobiologyStop,
  ExobiologySystemLife,
  ExobiologyTarget,
  ExobiologyTargets,
} from '$lib/api/client';
import nearEtaCarinae from '../../../../cypress/fixtures/journeys/exobiology-near-eta-carinae.json';
import system from '../../../../cypress/fixtures/journeys/exobiology-system.json';
import { nextTargetsCodec } from '$lib/persistence/storage';
import { asKept, isOverHere, targetHere } from './next-targets';
import { isWorthALanding } from './poor-ones';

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
    targetHere(marked([{ commander: null }]), {}, PLACE, { newFor })?.planets,
  ).toHaveLength(1);
});

describe('worth a landing before any other target', () => {
  const onlyGood = true;
  const names = (life: ExobiologySystemLife, more = {}) =>
    targetHere(life, {}, PLACE, { onlyGood, ...more })?.planets.length ?? 0;
  /** With these chances of what is looked for, one planet each. */
  const withChances = (...chances: number[]) => {
    const targets = most.targets.map((target, at) => ({
      ...target,
      kinds: target.kinds.map((kind) => ({ ...kind, chance: chances[at] })),
    }));
    return lifeOf({ ...most, targets });
  };

  it('are not those with hardly a chance, whatever else is there', () => {
    expect(names(lifeOf(LIST.at(-1)!))).toBe(0);
    expect(names(lifeOf(most))).toBe(4);
    expect(names(withChances(1, 0.09, 0.09, 0.02))).toBe(1);
    // Together it is 1 in 2 that one of them has it, and nobody can say which.
    expect(names(withChances(0.15, 0.15, 0.15, 0.15))).toBe(0);
    expect(
      targetHere(withChances(1, 0.09, 0.09, 0.02), {}, PLACE)!.planets,
    ).toHaveLength(4);
  });

  it('are not those of which nobody knows how likely it is', () => {
    const [first] = most.targets;
    const life = lifeOf(most, (target) =>
      target === first ? target : { ...target, evidence: 'not_counted' },
    );
    expect(names(life)).toBe(1);
    expect(
      names(lifeOf(most, (one) => ({ ...one, evidence: 'possible' }))),
    ).toBe(0);
  });

  it('are all where they want what is new in a codex', () => {
    const poor = LIST.at(-1)!;
    const life = lifeOf(poor, (target) => ({
      ...target,
      kinds: target.kinds.map((kind) => ({
        ...kind,
        new_for_codex: [{ commander: null, what: 'species' as const }],
      })),
    }));
    expect(names(life)).toBe(0);
    expect(names(life, { newFor: { whose: null } })).toBe(1);
  });
});

it('keeps which planets are worth a landing before any other target, by the rule of the page', () => {
  const landed = (stop: (typeof LIST)[number], onlyNew = false) =>
    asKept(stop, stop.targets, false, onlyNew).planets.map(
      ({ worth_landing }) => worth_landing === true,
    );
  for (const stop of LIST)
    expect(landed(stop)).toEqual(stop.targets.map(isWorthALanding));
  const poor = LIST.find((stop) => landed(stop).includes(false))!;
  // Where the chance of something new is what they fly for it is every one.
  expect(landed(poor, true)).not.toContain(false);
  const kept = {
    ...asKept(LIST[0], LIST[0].targets, false),
    jumps: 1,
    distance_ly: 1,
  };
  const read = nextTargetsCodec.decode(
    nextTargetsCodec.encode({
      found_at: '2026-12-27',
      start: 'x',
      stops: [kept],
    }),
  );
  if (!read.ok) throw new Error(read.detail);
  expect(read.value.stops[0].planets[0].worth_landing).toBe(true);
});

it('keeps the main star of each in the browser, for the map, and none where it is not known', () => {
  const [first, second] = LIST;
  expect(first.main_star).toBeTruthy();
  const stops = [first, { ...second, main_star: null }].map((stop) => ({
    ...asKept(stop, stop.targets, false),
    jumps: 1,
    distance_ly: 1,
  }));
  // As another page reads it again.
  const read = nextTargetsCodec.decode(
    nextTargetsCodec.encode({ found_at: '2026-12-27', start: 'x', stops }),
  );
  if (!read.ok) throw new Error(read.detail);
  const [one, other] = read.value.stops;
  expect(one.main_star).toBe(first.main_star);
  expect(other.main_star).toBeUndefined();
});
