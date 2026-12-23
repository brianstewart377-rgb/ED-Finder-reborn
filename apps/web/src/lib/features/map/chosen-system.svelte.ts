// The system the Map page is showing (its address names it), and the real
// stars around it. Where the system is may already be known, from Find's
// results or from the map itself; otherwise it is looked up by its id.
//
// The page creates this once and reads what it needs through it. The page's
// own values are passed in as functions so that they stay live.
import { getCatalogueViewportSystems, getSystemPlace } from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import type { Id64 } from '$lib/domain/id64';
import {
  boxAround,
  chosenFromFind,
  type MapSystem,
  type Showing,
  starClassInBox,
  starsInRange,
} from '$lib/galaxy-map/map-content';
import { createQuery } from '@tanstack/svelte-query';

export function createChosenSystem(source: {
  /** The id in the address, or null. */
  id: () => Id64 | null;
  /** The system, where the page already knows where it is. */
  known: (id64: Id64) => MapSystem | null;
  /** Whether the stars around it are wanted. */
  wantStars: () => boolean;
}) {
  const id = $derived(source.id());
  const known = $derived(id ? source.known(id) : null);
  const detail = createQuery(() => ({
    queryKey: [...queryKeys.all, 'explore', 'selected-point', id],
    queryFn: ({ signal }: { signal: AbortSignal }) => {
      if (!id) throw new Error('No system is chosen');
      return getSystemPlace(id, signal);
    },
    enabled: id !== null && known === null,
    retry: 0,
  }));
  const chosen = $derived.by((): MapSystem | null => {
    if (known) return known;
    const found = detail.data;
    // An answer about another system never moves the map.
    if (!found || found.id64 !== id) return null;
    return chosenFromFind({
      id64: found.id64,
      name: found.name,
      coords: { x: found.x, y: found.y, z: found.z },
    });
  });
  const lookingUp = $derived(
    id !== null && known === null && detail.isPending && !detail.isError,
  );
  const stars = createQuery(() => {
    const box = chosen ? boxAround(chosen) : null;
    return {
      queryKey: [
        ...queryKeys.all,
        'map',
        'stars-in-range',
        chosen?.id64 ?? null,
        JSON.stringify(box),
      ],
      queryFn: ({ signal }: { signal: AbortSignal }) => {
        if (!box) throw new Error('No system is chosen');
        return getCatalogueViewportSystems(box, signal);
      },
      enabled: box !== null && source.wantStars(),
      staleTime: 5 * 60_000,
      retry: 1,
    };
  });
  const showing = $derived.by((): Showing | null => {
    if (!chosen) return null;
    const answer = stars.data;
    if (!answer)
      return {
        chosen,
        stars: [],
        starsState: stars.isError ? 'failed' : 'loading',
        starsCutShort: false,
      };
    return {
      chosen: {
        ...chosen,
        star: starClassInBox(answer.systems, chosen.id64) ?? chosen.star,
      },
      stars: starsInRange(answer.systems, chosen),
      starsState: 'ready',
      starsCutShort: answer.truncated,
    };
  });

  return {
    /** The system, when its place is known. */
    get chosen() {
      return chosen;
    },
    /** What the address names, by name where that is known. */
    get name() {
      if (!id) return null;
      return chosen?.name ?? detail.data?.name ?? `System ${id}`;
    },
    /** Where it is, is still being asked for. */
    get lookingUp() {
      return lookingUp;
    },
    /** It was looked up, and where it is, is not known. */
    get nowhere() {
      return id !== null && !chosen && !lookingUp;
    },
    /** The system and the real stars around it, as the map draws them. */
    get showing() {
      return showing;
    },
    /** Ask for the stars again. */
    retryStars: () => stars.refetch(),
  };
}
