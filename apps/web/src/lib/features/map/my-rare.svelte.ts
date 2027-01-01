// What the Map's Exploring view asks of rare stars, and when (./rare-stars.ts says what
// it comes to): the site's list round the place the page goes by, after the way is read,
// and only while the view is open and the line of the key is on. And the names of the
// nebulae, from the map's own file, while theirs is.
import { createQuery } from '@tanstack/svelte-query';
import { fromStore } from 'svelte/store';
import { ApiError, getRareStars } from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import { auth } from '$lib/auth/auth';
import type { LastSeen } from '$lib/features/last-seen/last-seen.svelte';
import { nebulaNames } from '$lib/galaxy-map/nebula-names';
import type { NearAsked } from './rare-stars';

/** The stars stay where they are; the list grows once a night. */
const KEPT_MS = 30 * 60_000;

export function createMyRare(
  asks: () => Readonly<{
    /** The line of the rare stars is on, and the way is read. */
    rare: boolean;
    /** The names of the nebulae are on, and the map has started. */
    nebulae: boolean;
  }>,
  where: LastSeen,
) {
  const session = fromStore(auth);
  const account = $derived(
    session.current.loading || !session.current.authenticated
      ? null
      : (session.current.user?.account_id ?? null),
  );
  const place = $derived(where.chosen?.place ?? null);
  const near = createQuery(() => ({
    queryKey: [
      ...queryKeys.auth(),
      account ?? '',
      'rare-stars',
      place?.x,
      place?.y,
      place?.z,
    ],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getRareStars(place!, signal),
    enabled: account !== null && asks().rare && where.settled && place !== null,
    staleTime: KEPT_MS,
    retry: false,
  }));
  const names = createQuery(() => ({
    queryKey: ['nebula-names'],
    queryFn: nebulaNames,
    enabled: asks().nebulae,
    staleTime: Infinity,
    retry: false,
  }));
  const signedOut = $derived(
    near.error instanceof ApiError && near.error.status === 401,
  );

  return {
    get near() {
      return account !== null && !signedOut ? (near.data ?? null) : null;
    },
    get asked(): NearAsked {
      return near.data ? 'there' : near.isError ? 'failed' : 'waiting';
    },
    /** Null until they are there. */
    get nebulae() {
      return names.data ?? null;
    },
    get nebulaeFailed(): boolean {
      return names.isError;
    },
  };
}
