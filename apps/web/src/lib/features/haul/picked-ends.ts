// Where the member has picked that a list ends at the building site, and not at their
// carrier. It is for that one list: a new search starts from the rule again, so that
// one odd trip does not change every later one. So it is known by when the search was
// made, and is held in memory alone: it is there on the way back from the map, and
// gone with the page.
import { SvelteSet } from 'svelte/reactivity';

const sites = new SvelteSet<string>();
const key = (searchedAt: string | null, fid: string | null): string =>
  `${searchedAt} ${fid ?? 'all'}`;

/** `fid`: whose part of it, where two share it out. */
export const endsAtSite = (
  searchedAt: string | null,
  fid: string | null,
): boolean => sites.has(key(searchedAt, fid));

export function pickEnd(
  searchedAt: string | null,
  fid: string | null,
  atSite: boolean,
): void {
  if (atSite) sites.add(key(searchedAt, fid));
  else sites.delete(key(searchedAt, fid));
}
