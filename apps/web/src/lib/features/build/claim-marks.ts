// What the member said of the systems they claimed, kept in this browser for
// each account apart: the day the game shows for a first port, and "No longer
// mine", which the game's own lines do not tell the site.
import { get } from 'svelte/store';
import { auth } from '$lib/auth/auth';
import type { ClaimMark, ClaimMarks } from '$lib/persistence/storage';
import { createClaimMarks } from '$lib/persistence/stores';

export const claimMarks = createClaimMarks(
  () => get(auth).user?.account_id ?? undefined,
);
// Whoever is signed in now: their own marks, and nobody's while signed out.
auth.subscribe(() => claimMarks.hydrate());

type Claimed = Readonly<{ system_id64: string; claimed_at?: string | null }>;

/** What was said of this very claim; one made since starts afresh. */
export function markOf(marks: ClaimMarks, claim: Claimed): ClaimMark | null {
  const mark = marks[claim.system_id64];
  return mark && mark.claimed_at === claim.claimed_at ? mark : null;
}

export function isGone(marks: ClaimMarks, claim: Claimed): boolean {
  return markOf(marks, claim)?.gone === true;
}

/** Keeps a change to what is said of a claim; an undefined one is taken off. */
export function markClaim(
  claim: Claimed,
  change: Partial<Pick<ClaimMark, 'due' | 'gone'>>,
): void {
  if (!claim.claimed_at) return;
  // Another tab may have said something since.
  const kept = claimMarks.latest();
  const { due, gone } = { ...markOf(kept, claim), ...change };
  const { [claim.system_id64]: _, ...others } = kept;
  claimMarks.set(
    due || gone
      ? {
          ...others,
          [claim.system_id64]: {
            claimed_at: claim.claimed_at,
            ...(due ? { due } : {}),
            ...(gone ? { gone } : {}),
          },
        }
      : others,
  );
}
