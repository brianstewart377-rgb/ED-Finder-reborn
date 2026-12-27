<script lang="ts">
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import type { ComponentProps } from 'svelte';
  import { queryClient } from '$lib/api/query';
  import BeaconBy from './BeaconBy.svelte';

  let props: ComponentProps<typeof BeaconBy> = $props();
</script>

<QueryClientProvider client={queryClient}
  ><BeaconBy {...props} /></QueryClientProvider
>
