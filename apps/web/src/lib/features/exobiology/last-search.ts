// The last answer on the Exobiology page, held in memory while the member
// looks at it on the map, so that it is still there when they come back.
// Nothing is kept past a reload: where they are will have changed.
import type { AutocompleteSystem, ExobiologyTargets } from '$lib/api/client';
import type { Begun } from '$lib/features/last-seen/whose-place';
import type { GoodOrder } from './good-order';

export type LastSearch = Readonly<{
  account: string;
  answer: ExobiologyTargets;
  /** When it came. */
  now: Date;
  start: AutocompleteSystem | null;
  /** The system the page has put in the box itself. */
  filled: string | null;
  /** It was looked for from there, and not from a start they typed. */
  follows: boolean;
  /** The commander it was found for, and whether they fly along it. */
  begun: Begun;
  species: string;
  order: GoodOrder | null;
}>;

/** Between two searches that the page makes by itself: it is the largest
 * question it asks. */
export const BY_ITSELF_EVERY_MS = 2 * 60_000;

let held: LastSearch | null = null;
/** Where the page has looked from last since it was loaded, and for whom. */
let looked: Readonly<{ account: string; from: string; at: number }> | null =
  null;

export function rememberSearch(search: LastSearch | null): void {
  held = search;
}

/** Only for the account that asked. */
export const lastSearch = (account: string | undefined): LastSearch | null =>
  held && held.account === account ? held : null;

/** The site is asked for targets from here. */
export function lookedFrom(account: string | undefined, from: string): void {
  looked = { account: account ?? '', from, at: Date.now() };
}

/** Whether the page may look by itself from here now: once from each place,
 * also where no answer came, and not twice in two minutes. */
export function mayLookFrom(
  account: string | undefined,
  from: string,
): boolean {
  if (looked?.account !== (account ?? '')) return true;
  return looked.from !== from && Date.now() - looked.at >= BY_ITSELF_EVERY_MS;
}

/** The member has signed out. */
export function forgetSearch(): void {
  held = looked = null;
}
