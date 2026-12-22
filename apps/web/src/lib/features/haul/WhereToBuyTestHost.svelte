<script lang="ts">
  // Where to buy as the app renders it: inside the app's query client, which
  // the system picker needs.
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
  import type { HaulCarrierPlace, HaulTable } from '$lib/api/client';
  import WhereToBuy from './WhereToBuy.svelte';

  let {
    marketId,
    needs,
    counted = [],
    carriers = [],
  }: {
    marketId: number | null;
    needs: HaulTable;
    counted?: readonly number[];
    carriers?: readonly HaulCarrierPlace[];
  } = $props();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
</script>

<QueryClientProvider {client}
  ><WhereToBuy {marketId} {needs} {counted} {carriers} /></QueryClientProvider
>
