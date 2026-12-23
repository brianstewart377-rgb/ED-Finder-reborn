<script lang="ts">
  // Under a place to sell: that the member's own faction runs it.
  import type { ExobiologySellingStation } from '$lib/api/client';
  import {
    followedFactions,
    followMarks,
  } from '$lib/features/factions/followed';
  import { lookWhileOpen } from '$lib/marks/account-marks';
  import { runByYours } from './selling';

  let {
    station,
    scans = false,
  }: {
    station: ExobiologySellingStation;
    /** The member has scans to sell there. */
    scans?: boolean;
  } = $props();

  lookWhileOpen(followMarks);
  const words = $derived(
    runByYours(station, $followedFactions, { scans, now: Date.now() }),
  );
</script>

{#if words}<span class="run-by-yours" data-run-by-yours>{words}</span>{/if}

<style>
  .run-by-yours {
    display: block;
    color: var(--ok);
    font-size: 0.82rem;
    line-height: 1.45;
  }
</style>
