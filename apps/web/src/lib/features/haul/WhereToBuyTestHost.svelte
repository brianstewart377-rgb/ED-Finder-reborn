<script lang="ts">
  // Where to buy as the app renders it: inside the app's query client, which
  // the system picker needs.
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
  import type { HaulTable } from '$lib/api/client';
  import WhereToBuy from './WhereToBuy.svelte';

  let { marketId, needs }: { marketId: number; needs: HaulTable } = $props();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
</script>

<QueryClientProvider {client}
  ><WhereToBuy {marketId} {needs} /></QueryClientProvider
>
