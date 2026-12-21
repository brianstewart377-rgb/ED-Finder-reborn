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

/** A figure to one decimal place, the precision the page shows; a half
 * goes away from 0, so that a minus figure is written as its plus one is. */
function tenths(value: number): number {
  return (Math.sign(value) * Math.round(Math.abs(value) * 10)) / 10;
}

/** "+14", "−29" (a true minus sign) or "0"; one decimal only when the
 * figure is not whole. */
export function signedStat(value: number): string {
  const shown = tenths(value);
  if (shown === 0) return '0';
  const size = Math.abs(shown);
  return `${shown > 0 ? '+' : '\u2212'}${Number.isInteger(size) ? size : size.toFixed(1)}`;
}

/** Which way a figure's bar grows: right for plus, left for minus, none
 * for a figure that shows as 0. */
export function statDirection(value: number): 'plus' | 'minus' | null {
  const shown = tenths(value);
  return shown > 0 ? 'plus' : shown < 0 ? 'minus' : null;
}

/** The largest figure, either way, of every stat in both views: one scale,
 * so that bars can be compared between rows and between Now and After the
 * plan. 0 when every figure is 0. */
export function statScale(stats: NonNullable<PlanEvaluationV1['stats']>) {
  return Math.max(
    0,
    ...STAT_ROWS.flatMap(([key]) => [
      Math.abs(tenths(stats.now[key])),
      Math.abs(tenths(stats.after_plan[key])),
    ]),
  );
}

/** How much of its half of the track a figure's bar fills, in per cent. */
export function statBarPercent(value: number, scale: number): number {
  return scale > 0 ? (Math.abs(tenths(value)) / scale) * 100 : 0;
}
