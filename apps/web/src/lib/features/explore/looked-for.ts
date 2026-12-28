// What was looked for (in the search a page was opened from, by its address's
// "from"; in Find itself; in Compare), and what Find says of a system for it.
import type {
  EconomyCard,
  EconomyCardPick,
  EconomyName,
  SystemEconomies,
} from '$lib/api/client';
import {
  DEFAULT_ECONOMY_ORDER,
  parseEconomySearchParams,
  type EconomyOrder,
} from './economy-state';

export interface LookedFor {
  /** One, a pair, or none. */
  readonly economies: readonly EconomyName[];
  /** For one economy: a pair has an order of its own. */
  readonly order: EconomyOrder;
}
export const ANY_ECONOMY: LookedFor = {
  economies: [],
  order: DEFAULT_ECONOMY_ORDER,
};

export function lookedFor(from: string | null): LookedFor {
  if (from === null) return ANY_ECONOMY;
  const { economies, order } = parseEconomySearchParams(
    new URLSearchParams(from),
  ).state;
  return { economies, order };
}

/** Whether Find's own card has to be asked for. One economy by Strongest is
 * among the seven that every answer has (tests/test_find_economy_system.py
 * holds the two together). A pair shares the ground slots of one body, and
 * Purest can name another body than Strongest does. */
export const needsItsCard = ({ economies, order }: LookedFor): boolean =>
  economies.length > 1 || (economies.length === 1 && order === 'purest');

/** What Find says of the system for it: one pick for an economy or a pair, none
 * where no body suits it; with nothing looked for, each economy, the strongest
 * first. Null where the answer does not say. */
export function picksFor(
  answer: Pick<SystemEconomies, 'card' | 'asked'>,
  looking: LookedFor,
): EconomyCardPick[] | null {
  if (needsItsCard(looking)) return answer.asked?.picks ?? null;
  const [only] = looking.economies;
  return only
    ? answer.card.picks.filter(({ economies }) => economies[0] === only)
    : answer.card.picks;
}

/** The card a search for it shows, by the slots the member counted: only an
 * answer that goes by those has it with nothing looked for. */
export function cardFor(
  answer: Pick<SystemEconomies, 'card' | 'asked'>,
  looking: LookedFor,
): EconomyCard | null {
  if (needsItsCard(looking) || looking.economies.length === 0)
    return answer.asked;
  return { ...answer.card, picks: picksFor(answer, looking) ?? [] };
}
