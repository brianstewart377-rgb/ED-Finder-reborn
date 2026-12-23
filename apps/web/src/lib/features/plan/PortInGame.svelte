<script lang="ts">
  // Asks what the ports of the plan's system really are, once for every card,
  // and shows what this one became. Only a finished port's card has it.
  import { createQuery } from '@tanstack/svelte-query';
  import {
    getSystemPorts,
    type EconomyV1,
    type HaulSite,
  } from '$lib/api/client';
  import { queryKeys } from '$lib/api/query';
  import { parseId64 } from '$lib/domain/id64';
  import type { PlannerSite } from './model';
  import PortBecame from './PortBecame.svelte';

  let {
    systemId,
    step,
    real,
    plan,
    stale,
  }: {
    systemId: string;
    step: Pick<PlannerSite, 'name'>;
    real: Pick<HaulSite, 'market_id' | 'site_name'> | null;
    plan: readonly EconomyV1[] | null;
    stale: boolean;
  } = $props();

  const id64 = $derived(parseId64(systemId));
  const ports = createQuery(() => ({
    queryKey: queryKeys.systemPorts(id64),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getSystemPorts(id64, signal),
    // A member who has just docked there comes back to the page to look.
    refetchOnWindowFocus: true,
    retry: false,
  }));
</script>

{#if !ports.isPending}
  <PortBecame {step} {real} system={ports.data ?? null} {plan} {stale} />
{/if}
