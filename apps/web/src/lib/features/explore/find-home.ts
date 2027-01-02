import { serializeEconomySearchParams } from './economy-state';
import { findStart } from './find-start';
import { CLAIMABLE_ON, CLAIMABLE_URL_PARAMETER } from './search-state';

export { findHome } from './find-link';

/**
 * Options for a search started from outside Find with no search of its
 * own: Find by economy (no economy chosen), then the other options given, in
 * their order, and what every search starts with.
 */
export function findOptions(options: URLSearchParams): URLSearchParams {
  const all = new URLSearchParams(options);
  if (findStart().claimable) all.set(CLAIMABLE_URL_PARAMETER, CLAIMABLE_ON);
  return serializeEconomySearchParams({ on: true }, all);
}
