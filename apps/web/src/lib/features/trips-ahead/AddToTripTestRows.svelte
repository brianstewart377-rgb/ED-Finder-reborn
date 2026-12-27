<script lang="ts">
  import type { TripAheadStop } from '$lib/api/client';
  import AddToTrip from './AddToTrip.svelte';
  import { createTripChanges } from './trips-ahead.svelte';

  let { systems }: { systems: readonly TripAheadStop[] } = $props();
  const trips = createTripChanges();
</script>

<div data-testid="all">
  <AddToTrip stops={systems} words="Add all" {trips} />
</div>
{#each systems as one (one.system_id64)}
  <div data-testid={one.system}>
    <AddToTrip stops={[one]} about={one.system} {trips} />
  </div>
{/each}
<div data-testid="on top">
  <AddToTrip stops={systems.slice(0, 1)} {trips} floating />
</div>
