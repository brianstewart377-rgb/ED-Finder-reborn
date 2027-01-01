// What the Map's Exploring view asks of rare stars, and when (./rare-stars.ts says what
// it comes to): the site's list round the place the page goes by, after the way is read,
// and only while the view is open and the line of the key is on. And the names of the
// nebulae, from the map's own file, while theirs is.
import { createQuery } from '@tanstack/svelte-query';
import { untrack } from 'svelte';
import { fromStore } from 'svelte/store';
import { ApiError, getRareStars } from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import { auth } from '$lib/auth/auth';
import type { LastSeen } from '$lib/features/last-seen/last-seen.svelte';
import { nebulaNames } from '$lib/galaxy-map/nebula-names';
import { apart } from '$lib/spatial/apart';
import type { NearAsked } from './rare-stars';

/** The stars stay where they are; the list grows once a night. */
const KEPT_MS = 30 * 60_000;
/** Each look reads many rows: another one only this far on, and no sooner than this. */
const AGAIN_LY = 10;
const AGAIN_MS = 5 * 60_000;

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
  const here = $derived(where.chosen?.place ? where.chosen : null);
  const asking = $derived(
    account !== null && asks().rare && where.settled && here !== null,
  );
  // One answer for each commander, with where they were when it was asked for.
  const near = createQuery(() => ({
    queryKey: [...queryKeys.auth(), account ?? '', 'rare-stars', where.whose],
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const { system, place } = here!;
      return {
        system: system.name,
        place: place!,
        stars: await getRareStars(place!, signal),
      };
    },
    enabled: asking,
    staleTime: KEPT_MS,
    gcTime: KEPT_MS,
    retry: false,
  }));
  /** They have gone on: the last answer stands until the new one is there. */
  const due = $derived.by((): boolean => {
    if (!asking || near.isFetching) return false;
    const last = Math.max(near.dataUpdatedAt, near.errorUpdatedAt);
    if (last === 0 || where.now - last < AGAIN_MS) return false;
    return near.data
      ? apart(near.data.place, here!.place!) > AGAIN_LY
      : near.isError;
  });
  $effect(() => {
    if (due) untrack(() => void near.refetch());
  });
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
      return account !== null && !signedOut ? (near.data?.stars ?? null) : null;
    },
    /** The system it was asked for. */
    get where(): string | null {
      return near.data?.system ?? null;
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
