<script lang="ts">
  // What the member carries unsold: gone if they die.
  import { resolve } from '$app/paths';
  import type { ExobiologyHolding } from '$lib/api/client';
  import { onDay } from '$lib/features/exobiology/exobiology';
  import { credits } from '$lib/features/exobiology/my-samples';
  import Term from '$lib/features/explore/Term.svelte';
  import NowTile from './NowTile.svelte';
  import SellNow from './SellNow.svelte';
  import { unsoldParts } from './now';

  let {
    holding,
    commander,
  }: {
    holding: ExobiologyHolding;
    /** Whose it is, by their Frontier ID; none for more than one. */
    commander: string | null;
  } = $props();
</script>

<NowTile
  title="Not sold yet"
  href={resolve('/exobiology?view=mine' as '/exobiology')}
  data-testid="now-unsold"
>
  <p class="sum">
    <strong
      >{holding.scans && !holding.scans.complete ? 'at least ' : ''}{credits(
        holding.total_cr,
      )}</strong
    >
    <Term
      label="at risk"
      help={`Lose your ship and all of it goes. The scans are a rough guess. From your journals${holding.read_to ? `, up to ${onDay(holding.read_to)}` : ''}.`}
    />
  </p>
  <p>{unsoldParts(holding)}</p>
  <SellNow {holding} {commander} />
</NowTile>

<style>
  .sum {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 0.6rem;
  }
  strong {
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 2.6rem;
    line-height: 1;
    text-shadow: var(--number-glow);
  }
</style>
