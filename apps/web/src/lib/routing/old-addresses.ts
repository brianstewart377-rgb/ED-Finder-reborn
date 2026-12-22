import { resolve } from '$app/paths';
import { legacyHashDestination, oldMapLinkDestination } from './legacy-hash';

/**
 * Where four pages lived until December 2026, and where they are now. The
 * old addresses are in bookmarks, shared links and members' own copies of the
 * EDMC plugin, so they work for ever; nothing in the app links to them.
 */
export const OLD_ADDRESSES = {
  explore: '/find',
  inspect: '/system',
  plan: '/build/plan',
  haul: '/build/haul',
} as const;

/** The new address of an old page, with everything that stood behind the old
 * one; null for a name that is not an old page. The oldest links kept the page
 * itself behind the #, and /explore was the map's page too: those links go
 * straight to where they led. */
export function newAddress(
  page: string,
  search = '',
  hash = '',
): string | null {
  if (!Object.hasOwn(OLD_ADDRESSES, page)) return null;
  const older = hash
    ? legacyHashDestination(hash, search)
    : page === 'explore'
      ? oldMapLinkDestination(search)
      : null;
  if (older) return `${resolve(older.pathname)}${older.search}`;
  return `${resolve(OLD_ADDRESSES[page as keyof typeof OLD_ADDRESSES])}${search}${hash}`;
}
