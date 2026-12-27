import { figure, LANGUAGE } from './figures';

const some = (count: number, one: string): string =>
  `${figure(count)} ${one}${count === 1 ? '' : 's'} ago`;

/** "14 minutes ago", counted from `nowMs`. From `daysFrom` hours on it is said
 * in days: of where somebody was, "30 hours ago" says more than "1 day ago". */
export function ago(
  when: string | number,
  nowMs: number,
  daysFrom = 48,
): string {
  const then = typeof when === 'number' ? when : Date.parse(when);
  if (Number.isNaN(then)) return 'a while ago';
  const minutes = Math.max(0, Math.floor((nowMs - then) / 60_000));
  if (minutes < 1) return 'less than a minute ago';
  if (minutes < 60) return some(minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  return hours < daysFrom
    ? some(hours, 'hour')
    : some(Math.floor(hours / 24), 'day');
}

/** The day of a moment, by a clock: the reader's own, or that of a time zone. */
const dayOf = (when: Date, timeZone?: string): number =>
  Date.parse(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(when),
  );

/** How many midnights lie between then and now: 0 is today, 1 is yesterday,
 * and a day to come is less than 0. NaN for what is not a time. Whole 24 hours
 * are not counted: at nine in the morning, half past nine last night is
 * yesterday. Nor is a day always 24 hours, when the clocks change. */
export function daysBefore(
  when: string | Date,
  now: Date,
  timeZone?: string,
): number {
  const then = new Date(when);
  if (Number.isNaN(then.valueOf())) return NaN;
  return (dayOf(now, timeZone) - dayOf(then, timeZone)) / 86_400_000;
}

/** What a day so many midnights back is called; null where it has no name. */
export const nearDay = (days: number): 'today' | 'yesterday' | null =>
  days === 0 ? 'today' : days === 1 ? 'yesterday' : null;

const month = new Intl.DateTimeFormat(LANGUAGE, {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
/** By the day: "today", "yesterday", "3 days ago", or "in March 2026" once it
 * is long ago. */
export function daysAgo(when: string, now: Date): string {
  const days = Math.max(0, daysBefore(when, now));
  return (
    nearDay(days) ??
    (days < 60
      ? `${figure(days)} days ago`
      : `in ${month.format(new Date(when))}`)
  );
}

/** How old figures are: "today", "yesterday", "45 days old". Empty when the
 * time is not a time. */
export function daysOld(when: string | null | undefined, now: Date): string {
  const days = Math.max(0, daysBefore(when ?? '', now));
  if (Number.isNaN(days)) return '';
  return nearDay(days) ?? `${figure(days)} days old`;
}
