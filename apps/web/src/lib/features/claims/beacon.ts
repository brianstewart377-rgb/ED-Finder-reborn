// The beacon of a claim: 24 hours from buying it there has to be one in the
// system, or the claim is lost. Nothing tells the site that it is placed, only
// that building has begun after it.
import type { HaulClaim } from '$lib/api/client';
import { isGone } from '$lib/features/build/claim-marks';
import type { ClaimMarks } from '$lib/persistence/storage';
import { LANGUAGE } from '$lib/words/figures';

const HOUR = 3_600_000;
/** Amber with so little of it left. */
const LAST_HOURS = 6;

/** Until when, or null: long past, building has begun, or it is not theirs any
 *  more. */
export function beaconBy(
  claim: HaulClaim | null | undefined,
  marks: ClaimMarks,
  now: Date,
): Date | null {
  if (!claim?.claimed_at || claim.first_port !== 'waiting') return null;
  if (isGone(marks, claim)) return null;
  const by = new Date(Date.parse(claim.claimed_at) + 24 * HOUR);
  return by > now ? by : null;
}

export const isSoon = (by: Date, now: Date): boolean =>
  by.valueOf() - now.valueOf() < LAST_HOURS * HOUR;

const clock = new Intl.DateTimeFormat(LANGUAGE, {
  hour: '2-digit',
  minute: '2-digit',
});

/** "Place the beacon by 21:40 tomorrow, if you have not yet." */
export const beaconWords = (by: Date, now: Date): string =>
  `Place the beacon by ${clock.format(by)} ${
    by.toDateString() === now.toDateString() ? 'today' : 'tomorrow'
  }, if you have not yet.`;
