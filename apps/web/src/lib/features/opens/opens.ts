// What a claim opens, in words. How many systems, and the best of them for each
// economy, is the site's (apps/api/src/edfinder_api/claim_opens.py). It is a fact
// beside the others: nothing is put in order by it, and no system is called better
// for it.
import type { ClaimOpens } from '$lib/api/client';
import type { ClaimLine } from '$lib/features/claims/can-claim';
import { figure } from '$lib/words/figures';

const systems = (count: number): string =>
  `${figure(count, 0)} ${count === 1 ? 'system' : 'systems'}`;

/** On a line of its own, and where the row says already what it is about. None is
 * only none that is known: at the edge of what is explored nobody may have
 * reported what lies round it. */
export function opensWords(
  answer: Pick<ClaimOpens, 'systems'>,
  inARow = false,
): string {
  if (answer.systems === 0)
    return inARow ? 'Nothing new known' : 'Opens nothing new that is known';
  return inARow
    ? systems(answer.systems)
    : `Opens ${systems(answer.systems)} nobody can claim today`;
}

type Best = ClaimOpens['best'][number];

/** The best of them, each once, with every economy it is the best for: one system
 * often is for most of them. The strongest first, as the answer has them. */
export function bestSystems(answer: ClaimOpens): {
  id64: string;
  name: string | null;
  distance_ly: number;
  economies: Pick<Best, 'economy' | 'up_to'>[];
}[] {
  return [...new Set(answer.best.map((one) => one.system_id64))].map((id64) => {
    const its = answer.best.filter((one) => one.system_id64 === id64);
    return {
      id64,
      name: its[0].system_name ?? null,
      distance_ly: its[0].distance_ly,
      economies: its,
    };
  });
}

/** What has to be known of it, a sentence each. */
export function opensBehind(answer: ClaimOpens): string[] {
  const { nothing_known: unknown, systems: all, reach_ly: reach } = answer;
  const from = `Once a first port is finished here: a claim reaches ${reach}\u00a0ly.`;
  if (all === 0)
    return [
      from,
      'No system known there would be new.',
      'Only what somebody has reported is counted. There may be others that nobody has reported yet.',
    ];
  return [
    from,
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

/** Whether it is worth asking for: a claim here is still to be made, and the game
 * is not known to refuse it. Not known while the claim's own line is on its way. */
export const asksWhatItOpens = (line: ClaimLine | null): boolean =>
  line !== null &&
  (line.tone === 'yes' || line.tone === 'not-yet') &&
  !line.mayBeRefused;
