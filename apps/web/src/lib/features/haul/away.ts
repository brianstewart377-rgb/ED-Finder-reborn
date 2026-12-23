// When the member was away from Haul, by this browser: a trip of three weeks
// must not hide the news that a port was finished meanwhile.
import { STALE_AFTER_DAYS } from './haul';

const DAY = 24 * 60 * 60 * 1000;
const LONG = STALE_AFTER_DAYS * DAY;
const KEY = 'edfinder.haul.looks';

export interface Looks {
  /** The last time Haul was looked at here. */
  last: string;
  /** The last time they were away for more than a fortnight. */
  away?: { from: string; back: string };
}

const time = (value: unknown): number =>
  typeof value === 'string' ? Date.parse(value) : NaN;

function kept(storage: Pick<Storage, 'getItem'> | null): Looks | null {
  try {
    const found = JSON.parse(storage?.getItem(KEY) ?? 'null') as Looks | null;
    if (Number.isNaN(time(found?.last))) return null;
    const { from, back } = found!.away ?? {};
    return Number.isNaN(time(from) + time(back))
      ? { last: found!.last }
      : found;
  } catch {
    return null;
  }
}

/** Haul is looked at now: what is kept of the looks from here on. */
export function looksNow(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null,
  now: Date,
): Looks {
  const before = kept(storage);
  const last = now.toISOString();
  const looks: Looks =
    before && now.valueOf() - time(before.last) > LONG
      ? { last, away: { from: before.last, back: last } }
      : { ...before, last };
  try {
    storage?.setItem(KEY, JSON.stringify(looks));
  } catch {
    // Private windows and full storage: the fortnight alone counts then.
  }
  return looks;
}

/** From when on a finished port is still news: a fortnight, and for a fortnight
 * after they came back, all the time they were away. */
export function newsFrom({ away }: Looks, now: Date): Date {
  const fortnight = now.valueOf() - LONG;
  return new Date(
    away && time(away.back) >= fortnight
      ? Math.min(fortnight, time(away.from))
      : fortnight,
  );
}
