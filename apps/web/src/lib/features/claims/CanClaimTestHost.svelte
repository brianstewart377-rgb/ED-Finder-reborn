<script lang="ts">
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import type { ComponentProps } from 'svelte';
  import { queryClient } from '$lib/api/query';
  import CanClaim from './CanClaim.svelte';

  let props: ComponentProps<typeof CanClaim> = $props();
</script>

<QueryClientProvider client={queryClient}
  ><CanClaim {...props} /></QueryClientProvider
>
