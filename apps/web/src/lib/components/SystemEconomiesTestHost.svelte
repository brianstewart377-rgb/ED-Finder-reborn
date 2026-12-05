<script lang="ts">
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import { queryClient } from '$lib/api/query';
  import type { Id64 } from '$lib/domain/id64';
  import SystemEconomies from './SystemEconomies.svelte';

  let { id64 }: { id64: Id64 } = $props();
</script>

<QueryClientProvider client={queryClient}
  ><SystemEconomies {id64} headingId="test" /></QueryClientProvider
>
