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
