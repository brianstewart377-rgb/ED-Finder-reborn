// "My carriers" on the Map page: the signed-in account's own fleet carriers and
// the system each was last seen in. Keyed by the account, so a sign-out or a
// switch of account never shows another's.
import { createQuery } from '@tanstack/svelte-query';
import { fromStore } from 'svelte/store';
import { getHaulCarriers } from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import { signInEnded, whileOpen } from '$lib/api/while-open';
import { auth } from '$lib/auth/auth';
import {
  carrierName,
  carrierSystem,
  jumpLine,
  seenWhen,
} from '$lib/features/haul/carrier-where';
import { chosenFromFind } from '$lib/galaxy-map/map-content';
import type { Carrier } from '$lib/galaxy-map/my-systems';
import { thisMinute } from '$lib/words/this-minute';

export function createMyCarriers(
  shown: () => boolean,
  now: () => number = () => thisMinute().valueOf(),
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
    ...whileOpen({ carriers: 30 }),
    retry: 0,
  }));
  const data = $derived(
    accountId === null || signInEnded(answer.error) ? undefined : answer.data,
  );
  const carriers = $derived.by((): Carrier[] | null => {
    if (!data) return null;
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
        // Said anew each time: the map is not drawn again for them.
        get seen() {
          return seenWhen(one, now());
        },
        get jump() {
          return jumpLine(one, now());
        },
      };
    });
  });

  return {
    get state(): 'loading' | 'error' | 'not-ready' | 'ready' {
      if (!data) return answer.isError ? 'error' : 'loading';
      return data.ready ? 'ready' : 'not-ready';
    },
    /** To draw, or null when none may be drawn. */
    get carriers() {
      return shown() ? carriers : null;
    },
    retry: () => answer.refetch(),
  };
}
