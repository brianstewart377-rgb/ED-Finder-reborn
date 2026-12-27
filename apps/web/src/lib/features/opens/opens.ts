// What a claim opens, in words. How many systems, and the best of them for each
// economy, is the site's (apps/api/src/edfinder_api/claim_opens.py). It is a fact
// beside the others: nothing is put in order by it, and no system is called better
// for it.
import type { ClaimOpens } from '$lib/api/client';
import type { ClaimLine } from '$lib/features/claims/can-claim';
import { figure } from '$lib/words/figures';

const systems = (count: number): string =>
  `${figure(count, 0)} ${count === 1 ? 'system' : 'systems'}`;

/** On a line of its own, and where the row says already what it is about. */
export function opensWords(
  answer: Pick<ClaimOpens, 'systems'>,
  inARow = false,
): string {
  if (answer.systems === 0) return inARow ? 'Nothing new' : 'Opens nothing new';
  return inARow
    ? systems(answer.systems)
    : `Opens ${systems(answer.systems)} nobody can claim today`;
}

/** What has to be known of it, a sentence each. */
export function opensBehind(answer: ClaimOpens): string[] {
  const { nothing_known: unknown, systems: all, reach_ly: reach } = answer;
  return [
    `Once a first port is finished here: a claim reaches ${reach} ly.`,
    ...(unknown === 0
      ? []
      : [
          unknown === all
            ? `No body is known in ${all === 1 ? 'it' : 'any of them'} yet.`
            : `In ${figure(unknown, 0)} of them no body is known yet.`,
        ]),
    'Only what somebody has reported is counted. The game can refuse a claim, and others may build near here first.',
  ];
}

/** Whether it is worth asking for: a claim here is still to be made. Not known
 * while the claim's own line is on its way. */
export const asksWhatItOpens = (line: ClaimLine | null): boolean =>
  line !== null && (line.tone === 'yes' || line.tone === 'not-yet');
