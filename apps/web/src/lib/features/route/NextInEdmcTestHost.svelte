<script lang="ts">
  // A card with the key on it, as a page has it.
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
  import type { RouteStop } from '$lib/api/client';
  import NextInEdmc from './NextInEdmc.svelte';

  let {
    stop,
    main,
    small,
    brief,
    commander,
  }: {
    stop: RouteStop;
    main?: boolean;
    small?: boolean;
    brief?: boolean;
    commander?: string;
  } = $props();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
</script>

<QueryClientProvider {client}
  ><NextInEdmc {stop} {main} {small} {brief} {commander} /></QueryClientProvider
>
