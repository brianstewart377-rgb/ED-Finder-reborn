import { serializeEconomySearchParams } from './economy-state';

/**
 * Where the app's links into Find go, and what a search started from
 * outside Find (Home's box, Inspect's "Search near this system") asks for.
 *
 * Find opens on Find by economy (ratings rebuild, step 6, from 4 December
 * 2026). The Find of colony types still answers at its own addresses, which
 * nothing in the app links to any more, until step 8 retires it.
 */
export function findHome(): `/explore?${string}` {
  return `/explore?${serializeEconomySearchParams({ on: true })}`;
}

/**
 * Options for a search started from outside Find with no search of its
 * own: Find by economy (no economy chosen), then the other options given, in
 * their order.
 */
export function findOptions(options: URLSearchParams): URLSearchParams {
  return serializeEconomySearchParams({ on: true }, options);
}
