// What was looked for in the search a page was opened from (its address's "from"),
// and which of a system's economies that makes the one to speak of.
import type { EconomyCardPick, EconomyName } from '$lib/api/client';
import { parseEconomySearchParams } from './economy-state';

/** One, a pair, or none. */
export const lookedFor = (from: string | null): readonly EconomyName[] =>
  from === null
    ? []
    : parseEconomySearchParams(new URLSearchParams(from)).state.economies;

/** The one looked for, or of a pair the one that goes further here; null where
 * no body suits it. With none looked for, what the system is strongest in. */
export function pickFor(
  picks: readonly EconomyCardPick[],
  asked: readonly EconomyName[],
): EconomyCardPick | null {
  if (asked.length === 0) return picks[0] ?? null;
  // They stand in the order of how far they go.
  return (
    picks.find((one) =>
      asked.some((economy) => economy === one.economies[0]),
    ) ?? null
  );
}
