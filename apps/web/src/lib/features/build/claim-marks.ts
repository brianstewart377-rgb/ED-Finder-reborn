// What the member said of the systems they claimed, on their account: the day the
// game shows for a first port, and "No longer mine", which the game's own lines
// do not tell the site. So it is the same on every device. Until December 2026
// each browser kept its own; those go to the account at the next visit.
import { derived, get } from 'svelte/store';
import type { Marks } from '$lib/api/client';
import { auth } from '$lib/auth/auth';
import { createAccountMarks, type MarkMade } from '$lib/marks/account-marks';
import {
  isDay,
  PERSISTENCE_KEYS,
  type ClaimMark,
  type ClaimMarks,
} from '$lib/persistence/storage';
import { createClaimMarks } from '$lib/persistence/stores';

type Claimed = Readonly<{ system_id64: string; claimed_at?: string | null }>;

/** A claim by the second it was made in, as the game writes it. */
const second = (claimedAt: string): number =>
  Math.floor(Date.parse(claimedAt) / 1000);

/** What is said of each claim, as the account keeps it: "gone.10477373803.1766232000"
 * and "due." with the same (apps/api/src/edfinder_api/member_marks.py). */
const listed = (
  id64: string,
  { claimed_at, due, gone }: Pick<ClaimMark, 'claimed_at' | 'due' | 'gone'>,
): MarkMade[] => {
  const which = `${id64}.${second(claimed_at)}`;
  return [
    { kind: 'claim', thing: `gone.${which}`, mark: gone ? 'gone' : null },
    { kind: 'claim', thing: `due.${which}`, mark: isDay(due) ? due : null },
  ];
};
const asMarks = (claims: ClaimMarks): Marks => ({
  claim: Object.fromEntries(
    Object.entries(claims)
      .filter(([, mark]) => second(mark.claimed_at) > 0)
      .flatMap(([id64, mark]) => listed(id64, mark))
      .flatMap(({ thing, mark }) => (mark ? [[thing, mark]] : [])),
  ),
});
/** Of a system claimed twice, what was said of the later claim. */
function asClaims(marks: Marks): ClaimMarks {
  const found: ClaimMarks = {};
  for (const [thing, mark] of Object.entries(marks.claim ?? {})) {
    const [what, id64, at] = thing.split('.');
    if (!/^\d{1,11}$/u.test(at ?? '')) continue;
    const claimed_at = new Date(Number(at) * 1000).toISOString();
    const known = found[id64];
    if (known && known.claimed_at > claimed_at) continue;
    found[id64] = {
      ...(known?.claimed_at === claimed_at ? known : { claimed_at }),
      ...(what === 'gone' ? { gone: true as const } : { due: mark }),
    };
  }
  return found;
}

const inThisBrowser = createClaimMarks(
  () => get(auth).user?.account_id ?? undefined,
);
export const claimsMarked = createAccountMarks({
  kinds: ['claim'],
  key: PERSISTENCE_KEYS.claimsMarked,
  before: {
    read: () => asMarks(inThisBrowser.latest()),
    write: (marks) => inThisBrowser.set(asClaims(marks)),
    apart: true,
  },
});

/** What was said of each claim, by its system's number. */
export const claimMarks = derived(claimsMarked, ({ marks }) => ({
  value: asClaims(marks),
}));

/** What was said of this very claim; one made since starts afresh. */
export function markOf(marks: ClaimMarks, claim: Claimed): ClaimMark | null {
  const mark = marks[claim.system_id64];
  return mark &&
    claim.claimed_at &&
    second(mark.claimed_at) === second(claim.claimed_at)
    ? mark
    : null;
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
  const said = listed(claim.system_id64, {
    claimed_at: claim.claimed_at,
    ...change,
  });
  void claimsMarked.mark(
    said.filter(({ thing }) => thing.split('.')[0] in change),
  );
}
