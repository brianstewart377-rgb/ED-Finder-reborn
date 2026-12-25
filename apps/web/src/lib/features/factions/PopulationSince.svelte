<script lang="ts">
  // One line of a system's Overview, for a member who has the system: how many
  // people live there, and how that has changed since it was first counted for
  // them. For anybody else, and until it is known, there is no such line.
  import { createQuery } from '@tanstack/svelte-query';
  import { getPopulationSince } from '$lib/api/client';
  import { queryKeys } from '$lib/api/query';
  import { whileOpen } from '$lib/api/while-open';
  import { auth } from '$lib/auth/auth';
  import type { Id64 } from '$lib/domain/id64';
  import Term from '$lib/features/explore/Term.svelte';
  import { thisMinute } from '$lib/words/this-minute';
  import { PEOPLE_HELP, peopleSince } from './people';

  let { id64, active }: { id64: Id64; active: boolean } = $props();

  const accountId = $derived(
    $auth.authenticated ? ($auth.user?.account_id ?? null) : null,
  );
  const asked = createQuery(() => ({
    queryKey: queryKeys.populationSince(accountId ?? '', id64),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getPopulationSince(id64, signal),
    enabled: active && accountId !== null,
    ...whileOpen({}),
    retry: false,
  }));
  const said = $derived(
    accountId ? peopleSince(asked.data, thisMinute()) : null,
  );
</script>

{#if said}
  <div data-population-since>
    <dt><Term label="Population" help={PEOPLE_HELP} /></dt>
    <dd>{said.people}, <span>{said.since}</span></dd>
  </div>
{/if}

<style>
  /* On a line of its own where both do not fit on one. */
  span {
    display: inline-block;
  }
</style>
