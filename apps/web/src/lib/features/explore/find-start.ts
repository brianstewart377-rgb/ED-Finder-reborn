// What Find starts with where nobody has said otherwise: the cleaner markets first, in
// the spirit of the System page, and only what can be claimed now. What a member chose
// themselves last time comes before that.
//
// It is for a search that is begun, and no more. An address says all of its search: one
// without an order or a tick means what it always did, so a link that was shared, a
// saved search and the browser's Back show what they showed before.
import { PERSISTENCE_KEYS } from '$lib/persistence/storage';
import type { EconomyOrder } from './economy-state';

export interface FindStart {
  readonly order: EconomyOrder;
  /** "Only what I can claim now" is ticked. */
  readonly claimable: boolean;
}
export const FIND_STARTS: FindStart = { order: 'purest', claimable: true };

const KEPT_AS = PERSISTENCE_KEYS.findStart;

/** What they chose themselves, kept in this browser. */
function chosen(): Partial<FindStart> {
  try {
    const kept = JSON.parse(localStorage.getItem(KEPT_AS) ?? '{}') as Partial<
      Record<keyof FindStart, unknown>
    > | null;
    return {
      ...(kept?.order === 'strongest' || kept?.order === 'purest'
        ? { order: kept.order }
        : {}),
      ...(typeof kept?.claimable === 'boolean'
        ? { claimable: kept.claimable }
        : {}),
    };
  } catch {
    return {};
  }
}

export const findStart = (): FindStart => ({ ...FIND_STARTS, ...chosen() });

/** They pressed it themselves. */
export function chooseStart(change: Partial<FindStart>): void {
  try {
    localStorage.setItem(KEPT_AS, JSON.stringify({ ...chosen(), ...change }));
  } catch {
    // Storage is blocked or full: the next search starts as for everybody.
  }
}
