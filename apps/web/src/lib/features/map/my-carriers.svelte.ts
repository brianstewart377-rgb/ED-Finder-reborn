// "My carriers" on the Map page: the signed-in account's own fleet carriers and
// the system each was last seen in. Keyed by the account, so a sign-out or a
// switch of account never shows another's.
import { createQuery } from '@tanstack/svelte-query';
import { fromStore } from 'svelte/store';
import { getHaulCarriers } from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import { auth } from '$lib/auth/auth';
import {
  carrierName,
  carrierSystem,
  jumpLine,
  seenWhen,
} from '$lib/features/haul/carrier-where';
import { chosenFromFind } from '$lib/galaxy-map/map-content';
import type { Carrier } from '$lib/galaxy-map/my-systems';

export function createMyCarriers(
  shown: () => boolean,
  now: () => number = Date.now,
) {
  const session = fromStore(auth);
  const accountId = $derived(
    session.current.loading ? null : (session.current.user?.account_id ?? null),
  );
  const answer = createQuery(() => ({
    queryKey: queryKeys.carriers(accountId ?? ''),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getHaulCarriers(null, signal),
    enabled: shown() && accountId !== null,
    staleTime: 60_000,
    retry: 0,
  }));
  // Never what was read before, once the query is failing: the sign-in may
  // have ended.
  const data = $derived(
    accountId === null || answer.isError ? undefined : answer.data,
  );
  const carriers = $derived.by((): Carrier[] | null => {
    if (!data) return null;
    const at = now();
    return data.carriers.map((one) => {
      const system = carrierSystem(one);
      return {
        id: one.carrier_id,
        name: carrierName(one),
        system,
        place: one.system_id64
          ? chosenFromFind({
              id64: one.system_id64,
              name: system,
              coords: one.place,
            })
          : null,
        seen: seenWhen(one, at),
        jump: jumpLine(one, at),
      };
    });
  });

  return {
    get state(): 'loading' | 'error' | 'not-ready' | 'ready' {
      if (answer.isError) return 'error';
      if (!data) return 'loading';
      return data.ready ? 'ready' : 'not-ready';
    },
    /** To draw, or null when none may be drawn. */
    get carriers() {
      return shown() ? carriers : null;
    },
    retry: () => answer.refetch(),
  };
}
