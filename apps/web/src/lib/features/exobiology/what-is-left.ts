// The list once some of its planets are marked: what is left of each system is
// another trip than the one the site worked out, and may belong further down.
// The sums are the site's (apps/api/src/edfinder_api/exobiology/targets.py,
// `with_only` and `in_order`), and the plugin's window goes by them too.
import type { ExobiologyStop, ExobiologyTarget } from '$lib/api/client';
import type { ExobiologyMark } from '$lib/persistence/storage';
import { isWorthALanding } from './poor-ones';

/** The surest first. */
export const SURE = ['known', 'possible', 'not_counted'] as const;
const notSampled = ({ sampled_at }: ExobiologyTarget) => !sampled_at;

/** A stop whose planets are known better by now (renewed.ts): it keeps the trip
 * that the site worked out, and what is left is worked out from that. */
type Renewed = ExobiologyStop & Readonly<{ was?: ExobiologyStop }>;
export const wasOf = (stop: Renewed): ExobiologyStop => stop.was ?? stop;
export const renewedStop = (
  stop: ExobiologyStop,
  targets: ExobiologyTarget[],
): Renewed => ({ ...stop, targets, was: wasOf(stop) });

/** How likely it is that nothing of what is looked for is on any of these: as if
 * each were by itself (ranking.py, `none_there`). */
export const noneThere = (planets: readonly ExobiologyTarget[]): number =>
  planets
    .flatMap(({ kinds }) => kinds)
    .reduce((none, { chance }) => none * (1 - chance), 1);

/** The stop as a trip for these of its planets alone. It is as it was where
 * nothing is marked, and where nothing is left. */
export function withOnly(
  stop: ExobiologyStop,
  open: readonly ExobiologyTarget[],
): ExobiologyStop {
  const was = wasOf(stop);
  const before = was.targets.filter(notSampled);
  if (open.length === 0 || (was === stop && open.length === before.length))
    return stop;
  // Landing, by the chance of it; the flight to the far ones, once; and what a
  // system with nothing costs, by the chance of that.
  const minutesOf = (planets: readonly ExobiologyTarget[]) => {
    const far = planets.filter(({ far_minutes }) => far_minutes);
    return (
      planets.reduce((sum, { minutes }) => sum + minutes, 0) +
      (far[0]?.far_minutes ?? 0) * (1 - noneThere(far)) +
      was.minutes_if_nothing * noneThere(planets)
    );
  };
  const evidence = SURE.find((sure) =>
    open.some((planet) => planet.evidence === sure),
  )!;
  // Only the planets as sure as the surest are in the sums.
  const counted = open.filter((planet) => planet.evidence === evidence);
  const minutes =
    was.minutes -
    minutesOf(before.filter((planet) => planet.evidence === was.evidence)) +
    minutesOf(counted);
  const pay_cr = counted.reduce((sum, planet) => sum + planet.pay_cr, 0);
  return {
    ...stop,
    evidence,
    pay_cr,
    pay_if_there_cr: counted.reduce((sum, one) => sum + one.pay_if_there_cr, 0),
    minutes,
    cr_per_hour: (pay_cr / minutes) * 60,
  };
}

type Listed = Readonly<{
  stop: ExobiologyStop;
  open: readonly ExobiologyTarget[];
}>;

/** One that they are in comes before another that is less than this much better an
 * hour: nobody flies off for 1 in 100. */
export const WORTH_LEAVING = 1.05;

/** The numbers of the systems, best first for what is left of each. With
 * nothing marked it is the site's own order. The system they are in keeps its
 * place, as the way there is behind them; where that is not known, one where
 * they have marked a planet done does. And it goes before those that are hardly
 * better (`WORTH_LEAVING`), where anything there is worth a landing. */
export function bestFirst(
  stops: readonly Listed[],
  marks: Readonly<Record<string, ExobiologyMark>>,
  here: string | null,
): string[] {
  const placed = stops.map(({ stop, open }) => {
    const there = here
      ? here === stop.system.id64
      : stop.targets.some(({ body_id }) => marks[body_id] === 'done');
    const { evidence, cr_per_hour } = there
      ? wasOf(stop)
      : withOnly(stop, open);
    return {
      id64: stop.system.id64,
      worth: open.some(isWorthALanding),
      by: [
        stop.targets.some(notSampled) ? 0 : 1,
        SURE.indexOf(evidence),
        -Math.round(cr_per_hour),
      ],
    };
  });
  // Of two alike, the one that the site has first.
  const inOrder = placed.toSorted(
    (one, other) =>
      one.by
        .map((figure, at) => figure - other.by[at])
        .find((more) => more !== 0) ?? 0,
  );
  const at = inOrder.findIndex(({ id64, worth }) => id64 === here && worth);
  if (at > 0) {
    const [own] = inOrder.splice(at, 1);
    const [done, sure, perHour] = own.by;
    const before = inOrder.findIndex(
      ({ by }) =>
        by[0] === done && by[1] === sure && by[2] > perHour * WORTH_LEAVING,
    );
    inOrder.splice(before < 0 ? at : Math.min(at, before), 0, own);
  }
  return inOrder.map(({ id64 }) => id64);
}
