// "Flown past", in words: planets in the member's own journals with life they
// never sampled. The planets and their worth come from the site
// (apps/api/src/edfinder_api/exobiology/flown_past.py), as those of the target list do.
import { figure } from '$lib/words/figures';
import type {
  ExobiologyFlownPast,
  ExobiologyPassed,
  ExobiologyTarget,
} from '$lib/api/client';
import { lightYears } from '$lib/features/haul/haul';
import type { ExobiologyMark } from '$lib/persistence/storage';
import { wordsForAStop } from '$lib/features/trips-ahead/trip-ahead';
import {
  IF_ALL_THERE,
  allWithBonus,
  lifeOn,
  millions,
  onDay,
} from './exobiology';
import { counted } from './my-samples';

/** The nearest first, or the best paid. */
export type PassedOrder = 'near' | 'best';

/** One system they flew through, with the planets they left. */
export type PassedSystem = Readonly<{
  id64: string;
  name: string;
  /** "45.2 ly"; null where nobody knows where the member is. */
  away: string | null;
  /** "18 December 2026" */
  passedOn: string;
  planets: readonly ExobiologyTarget[];
  /** The pay together: on average of those that are known, else all of it with the bonus. */
  worthCr: number;
  known: boolean;
}>;

/** Whether the site knows how far away they are. */
export const placeKnown = (answer: ExobiologyFlownPast): boolean =>
  typeof answer.within_100_ly === 'number';

/** The planets to list, in this order. The site sends the best paid and the
 * nearest together, the best paid first. */
export function inOrder(
  { planets, listed }: ExobiologyFlownPast,
  order: PassedOrder,
): ExobiologyPassed[] {
  const sorted =
    order === 'near'
      ? planets.toSorted(
          (one, other) => (one.distance_ly ?? 0) - (other.distance_ly ?? 0),
        )
      : planets;
  return sorted.slice(0, listed);
}

/** The planets by system, in the order of the first of each, less those the
 * member has marked as done or skipped. */
export function bySystem(
  planets: readonly ExobiologyPassed[],
  marks: Readonly<Record<string, ExobiologyMark>>,
): PassedSystem[] {
  const systems = new Map<string, ExobiologyPassed[]>();
  for (const one of planets) {
    if (marks[one.target.body_id]) continue;
    const { id64 } = one.system;
    systems.set(id64, [...(systems.get(id64) ?? []), one]);
  }
  return [...systems.values()].map((passed) => {
    const [{ system, distance_ly, target: best }] = passed;
    const here = passed.map((one) => one.target);
    const last = passed
      .map((one) => one.passed_at)
      .toSorted()
      .at(-1)!;
    return {
      id64: system.id64,
      name: system.name,
      away: typeof distance_ly === 'number' ? lightYears(distance_ly) : null,
      passedOn: onDay(last),
      planets: here,
      worthCr:
        best.evidence === 'known'
          ? here
              .filter((one) => one.evidence === 'known')
              .reduce((sum, one) => sum + one.pay_cr, 0)
          : allWithBonus(here),
      known: best.evidence === 'known',
    };
  });
}

/** What the figure beside a system is: its best paid with their chance in it. */
export const payMeans = ({ known }: PassedSystem): string =>
  known ? 'on average' : IF_ALL_THERE;

/** One as a stop, of a planned trip or in EDMC: the planets to land on are its
 * words. */
export const passedStop = (system: PassedSystem) => ({
  system_id64: system.id64,
  system: system.name,
  words: wordsForAStop(
    `${lifeOn(system.planets, system.name)}, ${millions(system.worthCr, 0)} ${payMeans(system)}`,
  ),
});

/** How many there are, and what is listed of them. */
export function totalPassed(answer: ExobiologyFlownPast): string {
  const { with_life, total } = answer;
  if (with_life === 0) return 'No life left behind';
  return `${counted(with_life, 'planet')} with life and no sample of yours${
    total === with_life
      ? ''
      : `, ${total === 0 ? 'none' : figure(total)} where a high-value species may be`
  }`;
}

/** How many of those are near, and near where; null where nobody knows where
 * they are. `whose`: the commander's name, where they have two. */
export function nearLine(
  answer: ExobiologyFlownPast,
  whose: string | null = null,
): string | null {
  const { within_100_ly: close, within_1000_ly: near, total } = answer;
  if (typeof close !== 'number' || typeof near !== 'number' || total === 0)
    return null;
  const seen = `${whose ?? 'you'} ${whose ? 'was' : 'were'} last seen`;
  const { system } = answer.last_seen;
  const there = system ? `${system.name}, where ${seen}` : `where ${seen}`;
  if (near === 0) return `None within 1,000 ly of ${there}.`;
  const count = (many: number) => (many === 0 ? 'None' : figure(many));
  return `${count(close)} within 100 ly of ${there}${
    close === near ? '' : `, and ${figure(near)} within 1,000 ly`
  }.`;
}

/** What the list leaves out, or null. */
export function leftOut(
  answer: ExobiologyFlownPast,
  order: PassedOrder,
  marked: number,
): string | null {
  const parts = [
    ...(answer.total > answer.listed
      ? [
          `These are the ${order === 'near' ? 'nearest' : 'best'} ${answer.listed}.`,
        ]
      : []),
    ...(answer.complete
      ? []
      : [
          `There are more in your journals: the ${placeKnown(answer) ? 'nearest' : 'newest'} were looked at.`,
        ]),
    ...(marked > 0
      ? [`Left out: ${counted(marked, 'planet')} you marked under Targets.`]
      : []),
  ];
  return parts.length ? parts.join(' ') : null;
}
