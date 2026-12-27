<script lang="ts">
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import type { ComponentProps } from 'svelte';
  import { queryClient } from '$lib/api/query';
  import FlyTonight from './FlyTonight.svelte';

  let props: ComponentProps<typeof FlyTonight> = $props();
</script>

<QueryClientProvider client={queryClient}
  ><FlyTonight {...props} /></QueryClientProvider
>
