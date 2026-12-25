<script lang="ts">
  // Where to buy as the app renders it: inside the app's query client, which
  // the system picker needs.
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
  import type { HaulCarrierPlace, HaulTable, RouteStop } from '$lib/api/client';
  import WhereToBuy from './WhereToBuy.svelte';

  let {
    marketId,
    needs,
    counted = [],
    carriers = [],
    bringTo = [],
  }: {
    marketId: number | null;
    needs: HaulTable;
    counted?: readonly number[];
    carriers?: readonly HaulCarrierPlace[];
    bringTo?: readonly RouteStop[];
  } = $props();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
</script>

<QueryClientProvider {client}
  ><WhereToBuy
    {marketId}
    {needs}
    {counted}
    {carriers}
    bringTo={() => bringTo}
  /></QueryClientProvider
>
