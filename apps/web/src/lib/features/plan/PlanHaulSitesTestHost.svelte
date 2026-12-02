<script lang="ts">
  // The panel as the app renders it: inside a query client.
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
  import type { Id64 } from '$lib/domain/id64';
  import PlanHaulSites from './PlanHaulSites.svelte';
  import type { PlannerModel, PlannerSite } from './model';

  let {
    systemId,
    model,
    onstatus,
    onstep,
  }: {
    systemId: Id64;
    model: PlannerModel;
    onstatus: (siteId: string, status: PlannerSite['status']) => void;
    onstep: (siteId: string) => void;
  } = $props();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
</script>

<QueryClientProvider {client}
  ><PlanHaulSites {systemId} {model} {onstatus} {onstep} /></QueryClientProvider
>
