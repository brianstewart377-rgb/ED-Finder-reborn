<script lang="ts">
  // The pane as the app renders it: inside a query client.
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
  import type {
    PlanBodiesV1,
    PlanFacilityV1,
    PlanProposalV1,
    PlanRequestV1,
    PlanTotalsV1,
  } from '$lib/api/client';
  import PlanPropose from './PlanPropose.svelte';
  import type { PlannerLocation } from './locations';
  import type { PlannerModel } from './model';

  let {
    model,
    bodies,
    facilities,
    locations,
    systemName,
    request,
    builtSoFar = null,
    ontake,
  }: {
    model: PlannerModel;
    bodies: PlanBodiesV1;
    facilities: PlanFacilityV1[];
    locations: PlannerLocation[];
    systemName: string;
    request: PlanRequestV1 | null;
    builtSoFar?: PlanTotalsV1 | null;
    ontake: (setAside: string[], stop: PlanProposalV1) => boolean;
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
    {builtSoFar}
    {ontake}
  /></QueryClientProvider
>
