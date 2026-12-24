import { serializeEconomySearchParams } from './economy-state';

export { findHome } from './find-link';

/**
 * Options for a search started from outside Find with no search of its
 * own: Find by economy (no economy chosen), then the other options given, in
 * their order.
 */
export function findOptions(options: URLSearchParams): URLSearchParams {
  return serializeEconomySearchParams({ on: true }, options);
}
