// Which builds count, and what they still need together: one rule and one sum for every
// page that says it. Haul, and the Map's Hauling view (../map/my-hauling.svelte.ts).
//
// The site's own total (`together`) is of the builds it was asked to add up, and of every
// open build where it was not told which. So it is right only beside that question.
import type { HaulAnswer, HaulBuild, HaulTable } from '$lib/api/client';
import { countedIds, tableFor, type CountChoices } from './haul';
import { withPlanned, type PlannedBuild } from './planned';
import { tickedIds } from './sharing';

/** The real builds that count: the member's own by their ticks, and those of others that
 * they help with. */
export function countedBuilds(
  answer: Pick<HaulAnswer, 'builds' | 'shared'>,
  choices: CountChoices,
  now: Date,
): HaulBuild[] {
  const shared = answer.shared ?? [];
  const on = new Set([
    ...countedIds(answer.builds, choices, now),
    ...tickedIds(shared),
  ]);
  return [...answer.builds, ...shared].filter(({ market_id }) =>
    on.has(market_id),
  );
}

/** What these need together, the ticked ones that are only planned among them. */
export const countedTable = (
  builds: readonly HaulBuild[],
  planned: readonly PlannedBuild[],
  hold: number | null | undefined,
): HaulTable => withPlanned(tableFor(builds, hold), planned, hold);
