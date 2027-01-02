// The list once planets are marked. The answers are the ones the site's own code
// gives for real systems, and what is left is held to its own sums for one planet.
import { describe, expect, it } from 'vitest';
import type { ExobiologyStop, ExobiologyTargets } from '$lib/api/client';
import type { ExobiologyMark } from '$lib/persistence/storage';
import recordedAll from '../../../../cypress/fixtures/journeys/exobiology-high-value.json';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-near-eta-carinae.json';
import { openPlanets } from './exobiology';
import { bestFirst, withOnly } from './what-is-left';

const real = recorded as ExobiologyTargets;
const all = recordedAll as ExobiologyTargets;
type Marks = Record<string, ExobiologyMark>;

const ids = (answer: ExobiologyTargets) =>
  answer.stops.map(({ system }) => system.id64);
const order = (
  answer: ExobiologyTargets,
  marks: Marks,
  here: string | null = null,
) =>
  bestFirst(
    answer.stops.map((stop) => ({ stop, open: openPlanets(stop, marks) })),
    marks,
    here,
  );
/** Three planets, the first at 69% and the others at 28% and 18%. */
const THREE = real.stops.find(
  ({ targets }) =>
    targets.map(({ finds }) => finds[0].chance).join() === '0.69,0.28,0.18',
)!;
const [good, ...poor] = THREE.targets;
const marked = (
  planets: readonly { body_id: string }[],
  as: ExobiologyMark,
): Marks => Object.fromEntries(planets.map(({ body_id }) => [body_id, as]));

describe('what is left of a system', () => {
  it('is the same trip where nothing is marked, or nothing is left', () => {
    for (const { stops } of [real, all])
      for (const stop of stops) {
        expect(withOnly(stop, stop.targets)).toBe(stop);
        expect(withOnly(stop, [])).toBe(stop);
      }
  });

  it('is worth less and takes less time, and the way there is as long', () => {
    const left = withOnly(THREE, poor);
    expect(left.pay_cr).toBe(poor[0].pay_cr + poor[1].pay_cr);
    // By hand: the way and the scan, two landings at 28% and 18%, and what it costs that
    // nothing is there, which is likelier than with the good one.
    const miss = THREE.minutes_if_nothing;
    const way =
      THREE.minutes -
      THREE.targets.reduce((sum, { minutes }) => sum + minutes, 0) -
      miss * 0.31 * 0.72 * 0.82;
    expect(left.minutes).toBeCloseTo(
      way + (0.28 + 0.18) * 27 + miss * 0.72 * 0.82,
      5,
    );
    expect(left.pay_if_there_cr).toBe(
      poor[0].pay_if_there_cr + poor[1].pay_if_there_cr,
    );
    expect(left.cr_per_hour).toBeCloseTo((left.pay_cr / left.minutes) * 60, 5);
    expect(left.cr_per_hour).toBeLessThan(THREE.cr_per_hour);
  });

  it('counts a kind of life that is one of several species once', () => {
    // As the site has it for Recepta: 50% this one and 46% that one is 96%.
    const [first, second] = THREE.targets.map((target) => ({
      ...target,
      finds: [
        { ...target.finds[0], chance: 0.5 },
        { ...target.finds[0], chance: 0.46 },
      ],
      kinds: [{ genus: 'Recepta', species: ['this', 'that'], chance: 0.96 }],
    }));
    const stop = {
      ...THREE,
      targets: [first, second],
      minutes_if_nothing: 100,
      minutes: 5 + first.minutes + second.minutes + 100 * 0.04 * 0.04,
    };
    expect(withOnly(stop, [second]).minutes).toBeCloseTo(
      5 + second.minutes + 100 * 0.04,
      5,
    );
  });

  it('flies out to the far planets once, and not where they are marked', () => {
    const far = real.stops.find(
      ({ targets }) => targets.filter((one) => one.far_minutes).length === 2,
    )!;
    const [first, second] = far.targets;
    const none = (one: typeof first) => 1 - one.kinds[0].chance;
    // The site's own minutes of both, less the first by hand.
    expect(withOnly(far, [second]).minutes).toBeCloseTo(
      far.minutes -
        first.minutes +
        5 * (none(first) * none(second) - none(second)) +
        far.minutes_if_nothing * (none(second) - none(first) * none(second)),
      5,
    );
    const near = { ...second, far_minutes: null };
    const mixed = { ...far, targets: [first, near] };
    expect(
      withOnly(mixed, [first]).minutes - withOnly(mixed, [near]).minutes,
    ).toBeCloseTo(
      first.minutes -
        near.minutes +
        5 * (1 - none(first)) +
        far.minutes_if_nothing * (none(first) - none(near)),
      5,
    );
  });

  it('goes by the planets that are left, where the sure one is marked', () => {
    const sure = { ...good, evidence: 'known' as const };
    const other = {
      ...poor[0],
      evidence: 'possible' as const,
      finds: [{ ...poor[0].finds[0], chance: null }],
      kinds: [{ ...poor[0].kinds[0], chance: 1 }],
    };
    const stop = {
      ...THREE,
      targets: [sure, other],
      pay_cr: sure.pay_cr,
      minutes_if_nothing: 2,
      minutes: 5 + sure.minutes + 2 * (1 - sure.finds[0].chance!),
    };
    expect(withOnly(stop, [other])).toMatchObject({
      evidence: 'possible',
      pay_cr: other.pay_cr,
    });
    expect(withOnly(stop, [other]).minutes).toBeCloseTo(5 + other.minutes, 5);
  });
});

describe('the order', () => {
  it("is the site's own while nothing is marked", () => {
    expect(order(real, {})).toEqual(ids(real));
    expect(order(all, {})).toEqual(ids(all));
  });

  it('puts a system down once its good planet is skipped', () => {
    const after = order(real, marked([good], 'skip'));
    const { id64 } = THREE.system;
    expect(after.indexOf(id64)).toBeGreaterThan(ids(real).indexOf(id64));
    expect(after.filter((one) => one !== id64)).toEqual(
      ids(real).filter((one) => one !== id64),
    );
  });

  it('leaves the system where they are in its place', () => {
    const { id64 } = THREE.system;
    expect(order(real, marked([good], 'skip'), id64)).toEqual(ids(real));
    // It is not known where they are: they have been on one of its planets.
    expect(order(real, marked([good], 'done'))).toEqual(ids(real));
    // They are somewhere else by now.
    expect(order(real, marked([good], 'done'), 'elsewhere')).not.toEqual(
      ids(real),
    );
  });

  it('has the system they are in before one that is hardly better an hour, and no other', () => {
    const at = (hour: number, place: number): ExobiologyStop => ({
      ...real.stops[place],
      evidence: 'known',
      cr_per_hour: hour,
    });
    // The fourth is 4% worse than the third, 6% than the second.
    const answer = {
      ...real,
      stops: [
        at(150e6, 0),
        at(106e6, 1),
        at(104e6, 2),
        at(100e6, 3),
        at(50e6, 4),
      ],
    };
    const [one, two, three, here, five] = ids(answer);
    expect(order(answer, {}, here)).toEqual([one, two, here, three, five]);
    // At the best, far behind, or nowhere on the list: as it was.
    for (const place of [one, five, 'elsewhere'])
      expect(order(answer, {}, place)).toEqual(ids(answer));
    // Nor where nothing there is worth a landing.
    const poorly = {
      ...answer,
      stops: answer.stops.map((stop, place) =>
        place === 3
          ? {
              ...stop,
              targets: stop.targets.map((one) => ({
                ...one,
                kinds: one.kinds.map((kind) => ({ ...kind, chance: 0.05 })),
              })),
            }
          : stop,
      ),
    };
    expect(order(poorly, {}, here)).toEqual(ids(answer));
    // Not before one where the life is surer.
    const unsure = {
      ...answer,
      stops: answer.stops.map((stop, place) =>
        place === 3 ? { ...stop, evidence: 'possible' as const } : stop,
      ),
    };
    expect(order(unsure, {}, here)).toEqual([one, two, three, five, here]);
  });
});
