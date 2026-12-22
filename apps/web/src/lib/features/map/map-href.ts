import { resolve } from '$app/paths';
import { findHome, findOptions } from '$lib/features/explore/find-home';

/** The Map tab, on one system where there is one. */
export function mapHref(id64: string | null = null): string {
  return id64 ? `${resolve('/map')}?system=${id64}` : resolve('/map');
}

/**
 * Find, near a system: the same search as the one given (its economy, its
 * distances and filters), or with none, Find as it opens.
 */
export function findNearHref(id64: string, search: string | null): string {
  const params = new URLSearchParams(search ?? '');
  for (const name of ['near', 'offset', 'selected', 'system'])
    params.delete(name);
  params.set('near', id64);
  params.set('selected', id64);
  const find = resolve(findHome()).split('?')[0];
  return `${find}?${search ? params : findOptions(params)}`;
}

/** Whether a link is to be left to the browser: a new tab, a new window. */
export const leftToBrowser = (event: MouseEvent): boolean =>
  event.button !== 0 ||
  event.metaKey ||
  event.ctrlKey ||
  event.shiftKey ||
  event.altKey;
