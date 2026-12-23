<script lang="ts">
  import type { TripAheadStop } from '$lib/api/client';
  import AddToTrip from './AddToTrip.svelte';
  import { createTripsAhead } from './trips-ahead.svelte';

  let { systems }: { systems: readonly TripAheadStop[] } = $props();
  const trips = createTripsAhead(() => false);
</script>

<div data-testid="all">
  <AddToTrip stops={systems} words="Add all" {trips} />
</div>
{#each systems as one (one.system_id64)}
  <div data-testid={one.system}>
    <AddToTrip stops={[one]} about={one.system} {trips} />
  </div>
{/each}
