import { figure } from './figures';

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
