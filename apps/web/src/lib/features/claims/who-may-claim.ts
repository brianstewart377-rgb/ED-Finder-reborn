// Who of a member's commanders may claim now. The game gives a commander one
// claim at a time, and the next once its first port is finished. The one rule
// for every page that says a claim can be bought: Now, Build, Find, Compare,
// the Map and a system's own page.
import type { HaulClaim, HaulCommander } from '$lib/api/client';
import { claimName, type Clock } from '$lib/features/build/first-port';

export interface MayClaim {
  /** Everybody (`all`), nobody (null), or the first of them with no first port
   *  that is due. */
  readonly who: 'all' | HaulCommander | null;
  /** What keeps the others from it: a sentence for each first port. */
  readonly waits: readonly string[];
}

export const ANYBODY: MayClaim = { who: 'all', waits: [] };

export function mayClaim(
  /** Their claims with a clock (`clocksOf`). */
  clocks: readonly { claim: HaulClaim; clock: Clock }[],
  commanders: readonly HaulCommander[],
): MayClaim {
  // Once its day has passed the port is finished or the claim is lost: either way
  // they may claim again, though the site has not heard which it was.
  const due = clocks
    .filter(({ clock }) => clock.daysLeft >= 0)
    .map(({ claim }) => claim);
  if (due.length === 0) return ANYBODY;
  const waits = due.map((claim) => {
    const theirs =
      commanders.length > 1
        ? commanders.find((one) => one.journal_fid === claim.journal_fid)
        : undefined;
    return `${theirs ? `${theirs.commander_name} has` : 'You have'} a first port to finish in ${claimName(claim)}.`;
  });
  return {
    // Whose one of them is may not be known: then it could be anybody's.
    who: due.some((one) => !one.journal_fid)
      ? null
      : (commanders.find(
          (one) => !due.some((claim) => claim.journal_fid === one.journal_fid),
        ) ?? null),
    waits,
  };
}
