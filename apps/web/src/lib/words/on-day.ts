import { LANGUAGE } from './figures';

const day = new Intl.DateTimeFormat(LANGUAGE, {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** "21 December 2026", by the game's own clock. */
export function onDay(when: string): string {
  return day.format(new Date(when));
}

/** "20 December", with the year when it is not this one: "20 December 2025".
 * By the reader's own clock, or by a time zone's: the year is counted on the
 * same clock as the day. */
export function dayInYear(when: Date, now: Date, timeZone?: string): string {
  const part = (options: Intl.DateTimeFormatOptions, of = when) =>
    new Intl.DateTimeFormat(LANGUAGE, { ...options, timeZone }).format(of);
  const year = { year: 'numeric' } as const;
  const thisYear =
    !Number.isNaN(now.valueOf()) && part(year) === part(year, now);
  return part({ day: 'numeric', month: 'long', ...(thisYear ? {} : year) });
}
