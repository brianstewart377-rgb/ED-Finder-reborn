// The last search on Find that found something, kept in this browser for whoever
// is signed in: its address has all of it. Opened again from the menu, Find
// offers it with one press. It goes when they sign out here.
import { PERSISTENCE_KEYS } from '$lib/persistence/storage';

const KEPT_AS = PERSISTENCE_KEYS.lastSearch;

export interface LastSearch {
  /** The address's options, without a page or a chosen system. */
  search: string;
  /** What was searched for, in words. */
  words: string;
  /** Whether it was only for what can be claimed now. */
  claimable: boolean;
}

export function keepLastSearch(
  account: string,
  { search, ...rest }: LastSearch,
): void {
  const options = new URLSearchParams(search);
  for (const name of ['offset', 'selected', 'open']) options.delete(name);
  try {
    localStorage.setItem(
      KEPT_AS,
      JSON.stringify({ account, search: options.toString(), ...rest }),
    );
  } catch {
    // Storage is blocked or full: it is not offered.
  }
}

/** Only for the account that searched. */
export function lastSearch(account: string): LastSearch | null {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEPT_AS) ?? 'null');
    if (typeof kept !== 'object' || kept === null) return null;
    const {
      account: whose,
      search,
      words,
      claimable,
    } = kept as Partial<LastSearch & { account: string }>;
    return whose === account && typeof search === 'string' && search && words
      ? { search, words: String(words), claimable: claimable === true }
      : null;
  } catch {
    return null;
  }
}

/** Signing out of this browser takes it along. */
export function forgetLastSearch(): void {
  try {
    localStorage.removeItem(KEPT_AS);
  } catch {
    // Storage is blocked: nothing is kept there.
  }
}
