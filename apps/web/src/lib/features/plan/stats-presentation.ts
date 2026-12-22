import type { PlanEvaluationV1 } from '$lib/api';

export type PlanStats = NonNullable<PlanEvaluationV1['stats']>['now'];

/** The five system stats Plan adds up, each with the name the page uses. */
export const STAT_ROWS = [
  ['security', 'Security'],
  ['tech_level', 'Tech level'],
  ['wealth', 'Wealth'],
  ['standard_of_living', 'Standard of living'],
  ['development_level', 'Development level'],
] as const satisfies readonly (readonly [keyof PlanStats, string])[];

/** A figure to two decimal places, the most the page shows; a half goes
 * away from 0, so that a minus figure is written as its plus one is. */
function hundredths(value: number): number {
  return (Math.sign(value) * Math.round(Math.abs(value) * 100)) / 100;
}

/** "+14", "−29" (a true minus sign) or "0"; decimals only when the
 * figure is not whole, and two at most: "+6.45", "+6.6". */
export function signedStat(value: number): string {
  const shown = hundredths(value);
  if (shown === 0) return '0';
  const size = Math.abs(shown);
  return `${shown > 0 ? '+' : '\u2212'}${size}`;
}

/** Which way a figure's bar grows: right for plus, left for minus, none
 * for a figure that shows as 0. */
export function statDirection(value: number): 'plus' | 'minus' | null {
  const shown = hundredths(value);
  return shown > 0 ? 'plus' : shown < 0 ? 'minus' : null;
}

/** The largest figure, either way, of every stat in both views, and in the
 * weighted answer too where there is one: one scale, so that bars can be
 * compared between rows, between Now and After the plan, and with the
 * weighting on and off. 0 when every figure is 0. */
export function statScale(
  ...answers: readonly NonNullable<PlanEvaluationV1['stats']>[]
): number {
  return Math.max(
    0,
    ...answers.flatMap((stats) =>
      STAT_ROWS.flatMap(([key]) => [
        Math.abs(hundredths(stats.now[key])),
        Math.abs(hundredths(stats.after_plan[key])),
      ]),
    ),
  );
}

/** How much of its half of the track a figure's bar fills, in per cent. */
export function statBarPercent(value: number, scale: number): number {
  return scale > 0 ? (Math.abs(hundredths(value)) / scale) * 100 : 0;
}
