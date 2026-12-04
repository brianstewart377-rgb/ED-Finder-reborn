import type { AutocompleteSystem } from '$lib/api/client';
import { parseId64 } from '$lib/domain/id64';
import {
  isEconomyName,
  serializeEconomySearchParams,
} from '$lib/features/explore/economy-state';
import { serializeExploreSearchParams } from '$lib/features/explore/search-state';

/**
 * Build a shareable Find address only from a chosen catalogue suggestion.
 * Find opens on Find by economy: the economy chosen ('' for any), near the
 * system, with it selected. Where Find by economy is off, near it only.
 */
export function buildHomeSearchUrl(
  selected: Pick<AutocompleteSystem, 'id64'> | null | undefined,
  economy: string = '',
  finderEnabled: boolean = false,
): `/explore?${string}` | null {
  const id64 = selected?.id64;
  if (typeof id64 !== 'string' || id64.length > 20) return null;
  if (finderEnabled && economy !== '' && !isEconomyName(economy)) return null;

  let near;
  try {
    near = parseId64(id64);
  } catch {
    return null;
  }
  const search = serializeExploreSearchParams({ near });
  if (!finderEnabled) return `/explore?${search.toString()}`;
  // As choosing a system in Explore does: the system searched near is
  // selected too, so the map shows it.
  search.set('selected', near);
  const params = serializeEconomySearchParams(
    { on: true, economies: isEconomyName(economy) ? [economy] : [] },
    search,
  );
  return `/explore?${params.toString()}`;
}
