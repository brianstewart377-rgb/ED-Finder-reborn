<script lang="ts">
  // "To LP 634-1: 4 jumps, about 380 t of tritium. In the tank: 290 t. Nearest
  // seller: a station, its system, 12 ly." One line, wherever a carrier is part
  // of the job; how it is known is behind its question mark. Where it goes is
  // there to copy, for the carrier's own map, and the seller is one press from
  // EDMC.
  import type { HaulCarrierPlace } from '$lib/api/client';
  import CopyText from '$lib/components/CopyText.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import { createMyRoute } from '$lib/features/route/my-route.svelte';
  import NextInEdmc from '$lib/features/route/NextInEdmc.svelte';
  import { carrierFuel } from './carrier-fuel';

  let {
    carrier,
    way,
    to = null,
    loadT = 0,
    now = Date.now(),
  }: {
    carrier: HaulCarrierPlace;
    /** What the line starts with: where to, and how many jumps. */
    way: string;
    /** The system it goes to. */
    to?: string | null;
    /** What is to go aboard before it leaves. */
    loadT?: number;
    now?: number;
  } = $props();

  const fuel = $derived(carrierFuel(carrier, now, loadT));
  /** The line up to where the system's name ends, and the rest of it: its copy
   * sign stands beside the name. */
  const cut = $derived(
    to && way.includes(to) ? way.indexOf(to) + to.length : way.length,
  );
  const route = createMyRoute();
  /** Whose carrier it is: they buy its tritium. */
  const whose = $derived(
    route.commanders.find(
      (one) => one.commander_name === carrier.commander_name,
    )?.journal_fid,
  );
</script>

<p class="fuel" data-testid="haul-carrier-fuel">
  {way.slice(0, cut)}{#if to}<CopyText text={to} />{/if}{way.slice(
    cut,
  )}{#if fuel}{#if fuel.cost},
      <strong>{fuel.cost}</strong>{/if}.
    {fuel.has ?? ''}
    {#if fuel.enough}That is enough.{/if}
    {#if fuel.seller}
      {@const { station, system, away } = fuel.seller}
      Nearest seller: {station}, {#if system}{system}<CopyText
          text={system}
        />{/if}{system ? ', ' : ''}{away}
      {#if system && carrier.tritium_near}<NextInEdmc
          small
          stop={{
            system_id64: carrier.tritium_near.system_id64,
            system,
            words: `Buy tritium at ${station}`,
          }}
          commander={whose}
        />{/if}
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
  /* What comes after the sign is a comma or a colon: close to it. */
  .fuel :global(.copy-text) {
    margin-right: -0.2rem;
  }
</style>
