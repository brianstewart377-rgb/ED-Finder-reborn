// What each of the member's PCs sends, for a page that only needs to name one:
// one answer from the site for all that ask. Nothing is said while it is not
// there, or could not be read.
import { createQuery } from '@tanstack/svelte-query';
import { fromStore } from 'svelte/store';
import { getPluginKeys, type PluginKey } from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import { whileOpen } from '$lib/api/while-open';
import { auth } from '$lib/auth/auth';

/** `wanted`: a plugin of theirs has reached the site at all. */
export function createYourPcs(wanted: () => boolean): {
  readonly keys: readonly PluginKey[];
  /** The site has said which keys there are: none listed then means none. */
  readonly known: boolean;
  again: () => Promise<void>;
} {
  const session = fromStore(auth);
  const account = $derived(session.current.user?.account_id ?? '');
  const asks = $derived(account !== '' && wanted());
  const answer = createQuery(() => ({
    queryKey: [...queryKeys.auth(), account, 'plugin-keys'],
    queryFn: ({ signal }: { signal: AbortSignal }) => getPluginKeys(signal),
    enabled: asks,
    // They tick the box in EDMC, and look here.
    ...whileOpen({ pcs: 300, playing: 0 }),
    retry: false,
  }));
  return {
    get keys() {
      return (asks && answer.data) || [];
    },
    get known() {
      return asks && answer.data !== undefined;
    },
    again: async () => void (asks && (await answer.refetch())),
  };
}
