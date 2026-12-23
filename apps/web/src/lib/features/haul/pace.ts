// "At the pace of your last evenings: done about Saturday": a guess, made only
// from what was really delivered. The site gives the deliveries
// (edfinder_api/haul/pace.py); which evening each belongs to goes by the
// member's own clock, so the rest is worked out here.
//
// A week away does not make the pace look slower: only days with deliveries
// count, and the guess is for one such day after another from now on.
import { figure, LANGUAGE } from '$lib/words/figures';
import type { HaulDelivery } from '$lib/api/client';

/** Fewer than these say nothing of a pace. */
export const LEAST_DELIVERIES = 3;
export const LEAST_DAYS = 2;
/** How many of the last days with deliveries count. */
const LAST_DAYS = 5;
/** Nothing is guessed from a pace older than this. */
const OLD_AFTER_DAYS = 14;
/** Nor for a day further off than this: too much can change. */
const FURTHEST_DAYS = 120;
/** What is brought before this hour belongs to the evening before. */
const DAY_TURNS_AT = 5;
const DAY = 86_400_000;

export type Pace = Readonly<{
  /** How many days with deliveries it is from. */
  days: number;
  /** The share of the build that came in on one of them, from 0 to 1. */
  share: number;
  /** Whole days from today to the guess; 0 is today. */
  daysOff: number;
  doneOn: Date;
}>;

/** The day a moment belongs to, as that day's midnight. */
function dayOf(moment: Date): Date {
  const moved = new Date(moment);
  moved.setHours(moved.getHours() - DAY_TURNS_AT);
  return new Date(moved.getFullYear(), moved.getMonth(), moved.getDate());
}

export function paceOf(
  deliveries: readonly HaulDelivery[],
  progress: number,
  now: Date,
): Pace | null {
  const left = 1 - progress;
  if (left <= 0 || deliveries.length < LEAST_DELIVERIES) return null;
  const today = dayOf(now);
  const byDay = new Map<number, number>();
  for (const one of deliveries) {
    const day = dayOf(new Date(one.at)).valueOf();
    byDay.set(day, (byDay.get(day) ?? 0) + one.share);
  }
  if (byDay.size < LEAST_DAYS) return null;
  const days = [...byDay].sort(([a], [b]) => b - a);
  if (today.valueOf() - days[0][0] > OLD_AFTER_DAYS * DAY) return null;
  // Today may be only half flown: it counts as a day of its own only when
  // there are not enough others.
  const before = days.filter(([day]) => day !== today.valueOf());
  const counted = (before.length >= LEAST_DAYS ? before : days).slice(
    0,
    LAST_DAYS,
  );
  const share =
    counted.reduce((sum, [, risen]) => sum + risen, 0) / counted.length;
  if (share <= 0) return null;
  // What today still brings, and then whole days.
  const toCome = Math.max(0, share - (byDay.get(today.valueOf()) ?? 0));
  // A hair over a whole number of days is that number.
  const daysOff = Math.max(0, Math.ceil((left - toCome) / share - 1e-6));
  if (daysOff > FURTHEST_DAYS) return null;
  return {
    days: counted.length,
    share,
    daysOff,
    doneOn: new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() + daysOff,
    ),
  };
}

const weekday = new Intl.DateTimeFormat(LANGUAGE, { weekday: 'long' });
const date = new Intl.DateTimeFormat(LANGUAGE, {
  day: 'numeric',
  month: 'long',
});

/** "done about Saturday", or "done about 9 January" once a weekday alone would
 * not say which. */
export function doneText({ daysOff, doneOn }: Pace): string {
  if (daysOff === 0) return 'could be done today';
  return `done about ${(daysOff < 7 ? weekday : date).format(doneOn)}`;
}

/** What the guess is made from. `asked` is all the build asks for, in tonnes. */
export function paceHelp({ days, share }: Pace, asked: number): string {
  const tonnes = Math.round((share * asked) / 100) * 100;
  const much =
    tonnes > 0
      ? `about ${figure(tonnes)} t a day`
      : `about ${Math.max(1, Math.round(share * 100))}% a day`;
  return `A guess. On the last ${days} days with deliveries ${much} came in, whoever brought it. This is one such day after another from now on.`;
}
