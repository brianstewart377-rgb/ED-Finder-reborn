<script lang="ts">
  // A page with a key for each of its systems, and one for all of them.
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import type { TripAheadStop } from '$lib/api/client';
  import { queryClient } from '$lib/api/query';
  import AddToTripRows from './AddToTripTestRows.svelte';

  let { systems }: { systems: readonly TripAheadStop[] } = $props();
</script>

<QueryClientProvider client={queryClient}
  ><AddToTripRows {systems} /></QueryClientProvider
>
