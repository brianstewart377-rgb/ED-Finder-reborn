// The last answer on the Exobiology page, held in memory while the member
// looks at it on the map, so that it is still there when they come back.
// Nothing is kept past a reload: where they are will have changed.
import type { AutocompleteSystem, ExobiologyTargets } from '$lib/api/client';
import type { GoodOrder } from './good-order';

export type LastSearch = Readonly<{
  account: string;
  answer: ExobiologyTargets;
  /** When it came. */
  now: Date;
  start: AutocompleteSystem | null;
  startNote: string;
  species: string;
  order: GoodOrder | null;
}>;

let held: LastSearch | null = null;
/** Whose targets the page has asked for by itself since it was loaded. */
let askedFor: string | null = null;

export function rememberSearch(search: LastSearch | null): void {
  held = search;
}

/** Only for the account that asked. */
export const lastSearch = (account: string | undefined): LastSearch | null =>
  held && held.account === account ? held : null;

/** Whether the page may ask by itself now: once for each account, and again
 * only after a reload or a new sign-in. */
export function firstAsk(account: string | undefined): boolean {
  const whose = account ?? '';
  if (askedFor === whose) return false;
  askedFor = whose;
  return true;
}

/** The member has signed out. */
export function forgetSearch(): void {
  held = askedFor = null;
}
