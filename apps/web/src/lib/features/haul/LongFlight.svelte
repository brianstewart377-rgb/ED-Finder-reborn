<script lang="ts">
  // The amber mark beside a station that is a long flight from its star. It
  // gives no time: the times players publish do not agree (LONG_FLIGHT_LS in
  // edfinder_api/haul/sellers.py has them). The distance is always beside it.
  import { isLongFlight } from './haul';

  let { ls }: { ls: number | null | undefined } = $props();
</script>

{#if isLongFlight(ls)}<span class="long-flight" data-long-flight
    >A long flight in</span
  >{/if}

<style>
  .long-flight {
    display: inline-block;
    padding: 0 0.5rem;
    border: 1px solid var(--warn);
    border-radius: var(--radius-pill);
    color: var(--warn);
    font-size: 0.75rem;
    font-weight: 600;
    line-height: 1.5;
    white-space: nowrap;
  }
</style>
