<script lang="ts">
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import { queryClient } from '$lib/api/query';
  import type { Id64 } from '$lib/domain/id64';
  import SystemEconomies from './SystemEconomies.svelte';

  import type { Taken } from '$lib/features/explore/where-to-build';

  let {
    id64,
    name = '',
    standing = [],
  }: { id64: Id64; name?: string; standing?: readonly Taken[] } = $props();
</script>

<QueryClientProvider client={queryClient}
  ><SystemEconomies
    {id64}
    {name}
    {standing}
    headingId="test"
  /></QueryClientProvider
>
