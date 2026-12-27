<script lang="ts">
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import type { ComponentProps } from 'svelte';
  import { queryClient } from '$lib/api/query';
  import SystemStands from '$lib/features/claims/SystemStands.svelte';

  let props: ComponentProps<typeof SystemStands> = $props();
</script>

<QueryClientProvider client={queryClient}
  ><SystemStands {...props} /></QueryClientProvider
>
