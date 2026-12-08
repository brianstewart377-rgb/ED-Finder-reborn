<script lang="ts">
  // The pane as the app renders it: inside a query client.
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
  import type { PlanEvaluationV1, PlanFacilityV1 } from '$lib/api/client';
  import PlanCargo from './PlanCargo.svelte';
  import type { PlannerModel } from './model';

  let {
    model,
    facilities,
    evaluation,
    stale = false,
    onstep,
  }: {
    model: PlannerModel;
    facilities: PlanFacilityV1[];
    evaluation: PlanEvaluationV1 | null;
    stale?: boolean;
    onstep: (siteId: string) => void;
  } = $props();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
</script>

<QueryClientProvider {client}
  ><PlanCargo
    {model}
    {facilities}
    {evaluation}
    {stale}
    {onstep}
  /></QueryClientProvider
>
