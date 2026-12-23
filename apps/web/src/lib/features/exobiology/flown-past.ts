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
import { onDay } from './exobiology';
import { counted } from './my-samples';

/** One system they flew through, with the planets they left. */
export type PassedSystem = Readonly<{
  id64: string;
  name: string;
  /** "45.2 ly away, passed on 18 December 2026" */
  under: string;
  planets: readonly ExobiologyTarget[];
  /** The pay together, of those as sure as the first. */
  worthCr: number;
  known: boolean;
}>;

/** The planets by system, the system with the best planet first, less those
 * the member has marked as done or skipped. */
export function bySystem(
  answer: ExobiologyFlownPast,
  marks: Readonly<Record<string, ExobiologyMark>>,
): PassedSystem[] {
  const systems = new Map<string, ExobiologyPassed[]>();
  for (const one of answer.planets) {
    if (marks[one.target.body_id]) continue;
    const { id64 } = one.system;
    systems.set(id64, [...(systems.get(id64) ?? []), one]);
  }
  return [...systems.values()].map((passed) => {
    const [{ system, distance_ly, target: best }] = passed;
    const planets = passed.map((one) => one.target);
    const last = passed
      .map((one) => one.passed_at)
      .toSorted()
      .at(-1)!;
    return {
      id64: system.id64,
      name: system.name,
      under: [
        ...(typeof distance_ly === 'number'
          ? [`${lightYears(distance_ly)} away`]
          : []),
        `passed on ${onDay(last)}`,
      ].join(', '),
      planets,
      worthCr: planets
        .filter((one) => one.evidence === best.evidence)
        .reduce((sum, one) => sum + one.pay_cr, 0),
      known: best.evidence === 'known',
    };
  });
}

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

/** What the list leaves out, or null. */
export function leftOut(
  answer: ExobiologyFlownPast,
  marked: number,
): string | null {
  const parts = [
    ...(answer.total > answer.planets.length
      ? [`These are the best ${answer.planets.length}.`]
      : []),
    ...(answer.complete
      ? []
      : ['There are more in your journals: the newest were looked at.']),
    ...(marked > 0
      ? [`Left out: ${counted(marked, 'planet')} you marked under Targets.`]
      : []),
  ];
  return parts.length ? parts.join(' ') : null;
}
