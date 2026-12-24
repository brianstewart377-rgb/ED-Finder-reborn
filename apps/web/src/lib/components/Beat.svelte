<script lang="ts" module>
  export const BEAT_MS = 15_000;
</script>

<script lang="ts">
  // The beat: once for the whole site, while it is in view, the page asks what has
  // changed of the member's, and what goes with that is asked again (pulse.ts). It
  // is one small question, which the API answers from memory. Nothing is drawn.
  import { createQuery, useQueryClient } from '@tanstack/svelte-query';
  import { getChanges } from '$lib/api/client';
  import { follows, hear, missed } from '$lib/api/pulse';
  import { queryKeys } from '$lib/api/query';
  import { signInEnded } from '$lib/api/while-open';
  import { auth } from '$lib/auth/auth';

  /** Once the sign-in has ended it only looks whether there is a new one. */
  const ENDED_MS = 60_000;

  const client = useQueryClient();
  const account = $derived(
    $auth.loading ? null : ($auth.user?.account_id ?? null),
  );
  createQuery(() => {
    const whose = account ?? '';
    return {
      queryKey: queryKeys.changes(whose),
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const asked = Date.now();
        try {
          // One that hangs, as after the computer slept, holds up no other.
          const said = await getChanges(
            AbortSignal.any?.([signal, AbortSignal.timeout(BEAT_MS)]) ?? signal,
          );
          hear(whose, said, asked);
          return said;
        } catch (error) {
          if (!signal.aborted) missed(error);
          throw error;
        }
      },
      enabled: account !== null,
      refetchInterval: ({ state }: { state: { error: unknown } }) =>
        signInEnded(state.error) ? ENDED_MS : BEAT_MS,
      staleTime: 0,
      retry: false,
    };
  });
  $effect(() =>
    follows(client, () =>
      client.refetchQueries(
        { queryKey: queryKeys.changes(account ?? ''), type: 'active' },
        { cancelRefetch: false },
      ),
    ),
  );
</script>
