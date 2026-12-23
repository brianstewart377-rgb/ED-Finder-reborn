<script lang="ts">
  // The pane as the app renders it: inside a query client.
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
  import type {
    PlanBodiesV1,
    PlanFacilityV1,
    PlanProposalV1,
    PlanRequestV1,
    PlanStatsV1,
    PlanTotalsV1,
  } from '$lib/api/client';
  import PlanPropose from './PlanPropose.svelte';
  import type { GoodsTable } from './goods';
  import type { PlannerLocation } from './locations';
  import type { PlannerModel } from './model';

  let {
    model,
    bodies,
    facilities,
    locations,
    systemName,
    request,
    stats = null,
    weighted = false,
    builtSoFar = null,
    goods = null,
    ontake,
    onfirst,
  }: {
    model: PlannerModel;
    bodies: PlanBodiesV1;
    facilities: PlanFacilityV1[];
    locations: PlannerLocation[];
    systemName: string;
    request: PlanRequestV1 | null;
    stats?: PlanStatsV1 | null;
    weighted?: boolean;
    builtSoFar?: PlanTotalsV1 | null;
    goods?: GoodsTable | null;
    ontake: (setAside: string[], stop: PlanProposalV1) => boolean;
    onfirst?: (facility: PlanFacilityV1, bodyRef: string) => boolean;
  } = $props();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
</script>

<QueryClientProvider {client}
  ><PlanPropose
    {model}
    {bodies}
    {facilities}
    {locations}
    {systemName}
    {request}
    {stats}
    {weighted}
    {builtSoFar}
    {goods}
    {ontake}
    {onfirst}
  /></QueryClientProvider
>
