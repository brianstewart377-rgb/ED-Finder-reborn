// A system in three lines, to paste into a chat: what it is good for and where,
// whether it can be claimed and from where, and its page. Nothing of the member's
// is in it: not their notes, nor whose colony it is.
import type { EconomyCardPick } from '$lib/api/client';
import type { ClaimLine } from '$lib/features/claims/can-claim';
import { shortBodyName } from '$lib/features/plan/locations';
import { arrivalWords, economyLabel, upToWords } from './economy-words';

export function forAFriend({
  name,
  pick,
  claim,
  page,
}: {
  name: string;
  /** The economy it is told for: the one looked for, or its strongest. */
  pick: EconomyCardPick | null;
  claim: ClaimLine | null;
  /** The address of its page. */
  page: string;
}): string {
  const good = pick?.numbers.map(
    (numbers) =>
      `${economyLabel(numbers.economy)} up to ${upToWords(numbers.ground_part)}`,
  );
  const own = pick && shortBodyName(pick.body.name, name);
  const where =
    pick &&
    [
      pick.body.name === name
        ? 'at the star'
        : `at ${own === pick.body.name ? own : `body ${own}`}`,
      pick.body.is_main_star ? null : arrivalWords(pick.body),
    ]
      .filter(Boolean)
      .join(', ');
  const mayBeSaid = claim && claim.tone !== 'mine' && claim.tone !== 'news';
  return [
    good?.length ? `${name}: ${good.join(' and ')} ${where}.` : name,
    ...(mayBeSaid ? [`${claim.whole}.`] : []),
    page,
  ].join('\n');
}
