import { parseId64, type Id64 } from '$lib/domain/id64';

export interface LegacyDestination {
  pathname: '/explore' | '/inspect' | '/map' | '/plan' | '/review';
  search: string;
}

function id(value: string | undefined): Id64 | null {
  if (!value) return null;
  try {
    return parseId64(value);
  } catch {
    return null;
  }
}

function withQuery(
  pathname: LegacyDestination['pathname'],
  currentSearch: string,
  entries: ReadonlyArray<readonly [string, string | null]>,
): LegacyDestination {
  const query = new URLSearchParams(currentSearch);
  for (const [key, value] of entries) {
    if (value !== null) query.set(key, value);
  }
  const encoded = query.toString();
  return { pathname, search: encoded ? `?${encoded}` : '' };
}

/** The Map tab, on the system an old address named, if it named one. */
function mapDestination(
  currentSearch: string,
  system: Id64 | null,
): LegacyDestination {
  const selected = new URLSearchParams(currentSearch).getAll('selected');
  return withQuery('/map', '', [
    ['system', system ?? (selected.length === 1 ? id(selected[0]) : null)],
  ]);
}

/**
 * Explore showed the map until it had a tab of its own. An Explore address
 * with a system selected and no search in it opened the map on that system,
 * so it goes to the Map tab. Any search option makes it Find's own.
 */
export function oldMapLinkDestination(
  pathname: string,
  search: string,
): LegacyDestination | null {
  if (pathname !== '/explore') return null;
  const params = new URLSearchParams(search);
  // What an address without a search could still carry.
  const beside = ['selected', 'by', 'reach', 'radius', 'view'];
  if ([...params.keys()].some((name) => !beside.includes(name))) return null;
  const destination = mapDestination(search, null);
  return destination.search ? destination : null;
}

/**
 * Map the retired React hash vocabulary into the four canonical V3 journey
 * routes and the Map tab. Unknown legacy surfaces return to Explore; they never establish a
 * second route model.
 */
export function legacyHashDestination(
  hash: string,
  currentSearch = '',
): LegacyDestination | null {
  if (!hash) return null;
  const parts = hash.replace(/^#\/?/u, '').split('/').filter(Boolean);
  const host = parts[0] ?? 'finder';

  // The old map, with or without a system open over it.
  if (host === 'map')
    return mapDestination(
      currentSearch,
      parts[1] === 'system' ? id(parts[2]) : null,
    );

  if (
    host === 'system' ||
    (parts[1] === 'system' && host !== 'colony-planner')
  ) {
    const system = id(host === 'system' ? parts[1] : parts[2]);
    return withQuery('/inspect', currentSearch, [['system', system]]);
  }

  if (host === 'colony-planner') {
    const system = parts[1] === 'system' ? id(parts[2]) : null;
    const entries: Array<readonly [string, string | null]> = [
      ['system', system],
    ];
    let cursor = system ? 3 : 1;
    if (parts[cursor] === 'project' && parts[cursor + 1]) {
      try {
        entries.push(['project', decodeURIComponent(parts[cursor + 1])]);
      } catch {
        return withQuery('/plan', currentSearch, []);
      }
      cursor += 2;
    }
    if (parts[cursor] === 'mode' && parts[cursor + 1]) {
      entries.push(['mode', parts[cursor + 1]]);
      cursor += 2;
    }
    if (parts[cursor] === 'detail') {
      entries.push(['detail', id(parts[cursor + 1])]);
    }
    return withQuery('/plan', currentSearch, entries);
  }

  if (host === 'finder' || host === 'search-tuning')
    return withQuery('/explore', currentSearch, []);
  if (host === 'fc')
    return withQuery('/plan', currentSearch, [['view', 'fleet-carrier']]);
  return withQuery('/review', currentSearch, [['legacy', host]]);
}

export function applyLegacyHash(
  location: Location,
  replace: (url: string) => void,
): boolean {
  const destination = legacyHashDestination(location.hash, location.search);
  if (!destination) return false;
  replace(`${destination.pathname}${destination.search}`);
  return true;
}
