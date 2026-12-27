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
import { renewedStop } from './what-is-left';

/** The planets of a stop as they are known now. */
function planetsNow(
  { targets }: ExobiologyStop,
  { planets }: ExobiologySystemLife,
  { looking_for: lookingFor, only_new: onlyNew }: ExobiologyTargets,
): ExobiologyTarget[] {
  // The question is about all the well paid species. Of a list for one of them it
  // tells what is sampled, and no more.
  if (lookingFor.id !== SPECIES[0].id)
    return targets.map((one) => {
      const now = planets.find(({ body_id }) => body_id === one.body_id);
      const counted = one.finds.filter((find) => find.counted);
      const at = counted.map(
        ({ species_id }) =>
          now?.target?.finds.find((find) => find.species_id === species_id)
            ?.sampled_at,
      );
      return !one.sampled_at && at.length > 0 && at.every(Boolean)
        ? { ...one, sampled_at: at.toSorted().at(-1) }
        : one;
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
 * was found to have it is. */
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
    stops: answer.stops.flatMap((stop) => {
      if (stop !== before) return stop;
      return targets.length > 0 ? after : [];
    }),
  };
}

/** The list less what they have on board of it by now, all three scans, from any
 * system of it: they may have flown on while no page was open. A planet has one
 * species of a kind, so one of them is all of that kind. */
export function lessSampled(
  answer: ExobiologyTargets,
  samples: readonly ExobiologySample[],
): ExobiologyTargets {
  const whole = samples.filter(({ scans }) => scans === 3);
  if (whole.length === 0) return answer;
  let less = answer;
  for (const stop of answer.stops) {
    const theirs = whole.filter(
      ({ system_id64 }) => system_id64 === stop.system.id64,
    );
    if (theirs.length === 0) continue;
    const targets = stop.targets.map((one) => {
      const on = theirs.filter(({ body_name }) => body_name === one.body_name);
      const all = one.kinds.every(({ genus }) =>
        on.some(({ name }) => name.startsWith(`${genus} `)),
      );
      return !one.sampled_at && on.length > 0 && all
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
