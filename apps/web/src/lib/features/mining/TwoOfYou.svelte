<script lang="ts">
  // For a member with two commanders: what each of them gets, and whether the port
  // takes two holds.
  import Panel from '$lib/components/kit/Panel.svelte';
  import type { Trip } from './order';
  import { twoHolds } from './words';

  let { trip }: { trip: Trip | null } = $props();
</script>

<Panel title="Two commanders" data-testid="two-of-you">
  <ul>
    <li>
      <b>Each mines and sells their own.</b> Merits go to whoever sells what they
      mined.
    </li>
    {#if trip}<li><b>Mining together:</b> {twoHolds(trip)}</li>{/if}
    <li>
      <b>Not onto a carrier.</b> Players say that goods which were on one give no
      merits. It is good for fuel and repairs near the ring.
    </li>
  </ul>
</Panel>

<style>
  ul {
    display: grid;
    gap: 0.55rem;
    margin: 0;
    padding: 0;
    font-size: 0.84rem;
    line-height: 1.45;
    list-style: none;
  }
</style>
