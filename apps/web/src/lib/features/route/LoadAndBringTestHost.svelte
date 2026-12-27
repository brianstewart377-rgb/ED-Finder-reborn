<script lang="ts">
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import type { ComponentProps } from 'svelte';
  import { queryClient } from '$lib/api/query';
  import LoadAndBring from './LoadAndBring.svelte';

  let props: ComponentProps<typeof LoadAndBring> = $props();
</script>

<QueryClientProvider client={queryClient}
  ><LoadAndBring {...props} /></QueryClientProvider
>
