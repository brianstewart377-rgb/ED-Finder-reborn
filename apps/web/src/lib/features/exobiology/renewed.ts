// The list once more is known of one of its systems. While the member is at a
// target the page asks again about that one system (SystemLife's question): what
// they have scanned there, mapped and sampled is known to the site within minutes,
// and nobody has to press Done for it. It is the target list's own reading of the
// system (apps/api/src/edfinder_api/exobiology/in_system.py), so this is what a new
// search would say of it.
import type {
  ExobiologySample,
  ExobiologyStop,
  ExobiologySystemLife,
  ExobiologyTarget,
  ExobiologyTargets,
} from '$lib/api/client';
import { SPECIES, unsampled } from './exobiology';
import { isFinished } from './my-samples';
import { renewedStop } from './what-is-left';

/** What is known now of one species on a planet: when it was sampled there, 'none'
 * where it is not there after all, and null where there is still something to do. */
export function ofOneSpecies(
  species: string,
  body: string,
  planets: ExobiologySystemLife['planets'],
): string | null {
  const find = planets
    .find(({ body_id }) => body_id === body)
    ?.target?.finds.find(({ species_id }) => species_id === species);
  return find ? (find.sampled_at ?? null) : 'none';
}

/** The planets of a stop as they are known now. */
function planetsNow(
  { targets }: ExobiologyStop,
  { planets }: ExobiologySystemLife,
  { looking_for: lookingFor, only_new: onlyNew }: ExobiologyTargets,
): ExobiologyTarget[] {
  // The question is about all the well paid species. Of a list for one of them it
  // tells where that is sampled, and where it turned out not to be.
  if (lookingFor.id !== SPECIES[0].id)
    return targets.flatMap((one) => {
      const state = ofOneSpecies(
        lookingFor.species[0].id,
        one.body_id,
        planets,
      );
      if (state === 'none') return [];
      return state && !one.sampled_at ? { ...one, sampled_at: state } : one;
    });
  const listed = new Set(targets.map(({ body_id }) => body_id));
  return planets
    .flatMap(({ target }) => target ?? [])
    .filter(({ body_id }) => !onlyNew || listed.has(body_id))
    .toSorted(
      (one, other) =>
        Number(Boolean(one.sampled_at)) - Number(Boolean(other.sampled_at)) ||
        other.pay_cr - one.pay_cr,
    );
}

/** The list with what is known by now of the system they are in. A planet that
 * turned out to have none of what is looked for is not on it any more, and one that
 * was found to have it is. A system can be left with no planet. */
export function renewed(
  answer: ExobiologyTargets,
  life: ExobiologySystemLife,
): ExobiologyTargets {
  const before = answer.stops.find(
    ({ system }) => system.id64 === life.system.id64,
  );
  if (!before) return answer;
  const targets = planetsNow(before, life, answer);
  return JSON.stringify(targets) === JSON.stringify(before.targets)
    ? answer
    : withTargets(answer, before, targets);
}

/** The list with these planets in one of its systems. */
function withTargets(
  answer: ExobiologyTargets,
  before: ExobiologyStop,
  targets: ExobiologyTarget[],
): ExobiologyTargets {
  const after = renewedStop(before, targets);
  const [left, were] = [unsampled(after).length, unsampled(before).length];
  return {
    ...answer,
    total: answer.total + left - were,
    total_stops: answer.total_stops + Number(left > 0) - Number(were > 0),
    // It stays in the list with nothing in it too: a trip through the list goes past
    // it then, and does not take it for a place that is no target.
    stops: answer.stops.map((stop) => (stop === before ? after : stop)),
  };
}

/** Whether these samples of a planet are all that it was listed for. A planet has
 * one species of a kind, so one of them is all of that kind. */
export const allOnBoard = (
  genera: readonly string[],
  samples: readonly Pick<ExobiologySample, 'name'>[],
): boolean =>
  samples.length > 0 &&
  genera.every((genus) =>
    samples.some(({ name }) => name.startsWith(`${genus} `)),
  );

/** The list less what they have on board of it by now, finished, from any
 * system of it: they may have flown on while no page was open. */
export function lessSampled(
  answer: ExobiologyTargets,
  samples: readonly ExobiologySample[],
): ExobiologyTargets {
  const whole = samples.filter(isFinished);
  if (whole.length === 0) return answer;
  let less = answer;
  for (const stop of answer.stops) {
    const theirs = whole.filter(
      ({ system_id64 }) => system_id64 === stop.system.id64,
    );
    if (theirs.length === 0) continue;
    const targets = stop.targets.map((one) => {
      const on = theirs.filter(({ body_name }) => body_name === one.body_name);
      const genera = one.kinds.map(({ genus }) => genus);
      return !one.sampled_at && allOnBoard(genera, on)
        ? {
            ...one,
            sampled_at: on
              .map(({ scanned_at }) => scanned_at)
              .toSorted()
              .at(-1),
          }
        : one;
    });
    if (targets.some((one, at) => one !== stop.targets[at]))
      less = withTargets(less, stop, targets);
  }
  return less;
}
