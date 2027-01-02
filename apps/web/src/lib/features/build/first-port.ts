// The claim's clock in words: by when a system's first port is due, and how
// many days that leaves. The four weeks are players' count and not Frontier's
// (haul/first_port.py), so they are said with "about" until the member has set
// the day the game itself shows.
import { LANGUAGE } from '$lib/words/figures';
import type { HaulClaim } from '$lib/api/client';
import type { ClaimMarks } from '$lib/persistence/storage';
import { isGone, markOf } from './claim-marks';

const DAY = 86_400_000;
/** Amber from this many days left. */
export const LAST_WEEK = 7;
/** How long a day that has passed is still spoken of. By then the port is
 * finished or the claim is lost, and the site has not heard which. */
export const SAID_FOR = 14;

export type Clock = Readonly<{
  /** The day, by the member's own clock. */
  day: Date;
  daysLeft: number;
  /** The member set the day from the game. */
  own: boolean;
}>;

const midnight = (date: Date): Date =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());

/** "2027-01-17" as that day here, not as midnight in Greenwich. */
export function dayOf(text: string): Date {
  const [year, month, day] = text.split('-').map(Number);
  return new Date(year, month - 1, day);
}

/** The day as a date box writes it. */
export function dayText(day: Date): string {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`;
}

/** The clock of a claim, or null when there is none to show: the first port is
 * finished, the system is no longer the member's, or the day is long past. */
export function clockOf(
  claim: HaulClaim | null | undefined,
  marks: ClaimMarks,
  now: Date,
): Clock | null {
  if (!claim?.due_at || isGone(marks, claim)) return null;
  const own = markOf(marks, claim)?.due;
  const day = own ? dayOf(own) : midnight(new Date(claim.due_at));
  // Two midnights are an hour more or less than whole days apart when the
  // clocks change between them.
  const daysLeft = Math.round((day.valueOf() - midnight(now).valueOf()) / DAY);
  if (!(daysLeft >= -SAID_FOR)) return null;
  return { day, daysLeft, own: own !== undefined };
}

const dayAndMonth = new Intl.DateTimeFormat(LANGUAGE, {
  day: 'numeric',
  month: 'long',
});

/** "about 17 January", or "17 January" when the game said so. */
export const byWhen = ({ day, own }: Clock): string =>
  `${own ? '' : 'about '}${dayAndMonth.format(day)}`;

/** "26 days left". Empty once the day has passed. */
export function timeLeft({ daysLeft }: Clock): string {
  if (daysLeft < 0) return '';
  if (daysLeft === 0) return 'today';
  return daysLeft === 1 ? '1 day left' : `${daysLeft} days left`;
}

/** Whether it is said in amber. */
export const isLate = ({ daysLeft }: Clock): boolean => daysLeft <= LAST_WEEK;

export const whoseCount = ({ own, daysLeft }: Clock): string =>
  own
    ? 'If the first port is not finished by then, you lose the claim. It is the day you set from the game.'
    : daysLeft < 0
      ? 'Four weeks after the claim, as players count it. ED-Finder has not seen the port finished. Dock there once, or look in the game.'
      : 'If the first port is not finished by then, you lose the claim. Players count four weeks from the claim. Frontier gives no figure, so the game’s own panel has the last word: set the day it shows.';

/** The clocks to show, the one that runs out first in front. */
export function clocksOf(
  claims: readonly HaulClaim[],
  marks: ClaimMarks,
  now: Date,
): { claim: HaulClaim; clock: Clock }[] {
  return claims
    .flatMap((claim) => {
      const clock = clockOf(claim, marks, now);
      return clock ? [{ claim, clock }] : [];
    })
    .sort((a, b) => a.clock.daysLeft - b.clock.daysLeft);
}

export const claimName = (claim: HaulClaim): string =>
  claim.system_name ?? `System ${claim.system_id64}`;
