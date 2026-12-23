<script lang="ts">
  // "To LP 634-1: 4 jumps, about 380 t of tritium. In the tank: 290 t. Nearest
  // seller: a station, its system, 12 ly." One line, wherever a carrier is part
  // of the job; how it is known is behind its question mark.
  import type { HaulCarrierPlace } from '$lib/api/client';
  import CopyText from '$lib/components/CopyText.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import { carrierFuel } from './carrier-fuel';

  let {
    carrier,
    way,
    loadT = 0,
    now = Date.now(),
  }: {
    carrier: HaulCarrierPlace;
    /** What the line starts with: where to, and how many jumps. */
    way: string;
    /** What is to go aboard before it leaves. */
    loadT?: number;
    now?: number;
  } = $props();

  const fuel = $derived(carrierFuel(carrier, now, loadT));
</script>

<p class="fuel" data-testid="haul-carrier-fuel">
  {way}{#if fuel}{#if fuel.cost},
      <strong>{fuel.cost}</strong>{/if}.
    {fuel.has ?? ''}
    {#if fuel.enough}That is enough.{/if}
    {#if fuel.seller}
      {@const { station, system, away } = fuel.seller}
      Nearest seller: {station}, {system ? `${system}, ` : ''}{away}
      {#if system}<CopyText text={system} />{/if}
    {/if}
    <Term label="About the fuel" help={fuel.help} />
  {/if}
</p>

<style>
  .fuel {
    margin: 0;
    line-height: 1.6;
  }
  strong {
    font-weight: 650;
  }
</style>
