import { resolve } from '$app/paths';
import { findHome, findOptions } from '$lib/features/explore/find-home';

/**
 * The Map tab, on one system where there is one, with its flight log open on
 * a day where there is one ("latest" is the newest), or on where to buy for
 * one of Haul's searches.
 */
export function mapHref(
  id64: string | null = null,
  log: string | null = null,
  buy: string | null = null,
): string {
  const params = new URLSearchParams();
  if (id64) params.set('system', id64);
  if (log) params.set('log', log);
  if (buy) params.set('buy', buy);
  return params.size ? `${resolve('/map')}?${params}` : resolve('/map');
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

/**
 * Haul, with Where to buy open on one of its searches: a build's market number,
 * "together" for the builds that are ticked, "here:" and the system for those
 * in one system, "load" for a carrier load, or for
 * planned builds "plan:" and the step's id, or "planned:" and the system's number.
 */
export function whereToBuyHref(search: string, id64?: string | null): string {
  const params = new URLSearchParams();
  if (id64) params.set('system', id64);
  params.set('buy', search);
  return `${resolve('/build/haul')}?${params}`;
}

/** Whether a link is to be left to the browser: a new tab, a new window. */
export const leftToBrowser = (event: MouseEvent): boolean =>
  event.button !== 0 ||
  event.metaKey ||
  event.ctrlKey ||
  event.shiftKey ||
  event.altKey;
