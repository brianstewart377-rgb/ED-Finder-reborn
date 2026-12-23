<script lang="ts">
  // What the member carries unsold: gone if they die.
  import { resolve } from '$app/paths';
  import type { ExobiologyHolding } from '$lib/api/client';
  import { onDay } from '$lib/features/exobiology/exobiology';
  import { onBoard, whoseEnd, type AsOf } from '$lib/features/exobiology/as-of';
  import { counted, credits } from '$lib/features/exobiology/my-samples';
  import SoldSince from '$lib/features/exobiology/SoldSince.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import NowTile from './NowTile.svelte';
  import SellNow from './SellNow.svelte';
  import { unsoldParts } from './now';

  let {
    holding,
    commander,
    asOf,
    now,
    onbring,
  }: {
    holding: ExobiologyHolding;
    /** Whose it is, by their Frontier ID; none for more than one. */
    commander: string | null;
    asOf: AsOf;
    now: Date;
    /** Opens what brings it up to date. */
    onbring: () => void;
  } = $props();
  /** The moment it was so, when that is not now. */
  const old = $derived(onBoard(asOf, now));
  const older = $derived(
    (holding.older ?? []).reduce((sum, one) => sum + one.samples_total, 0),
  );
</script>

<NowTile
  title={old === null ? 'Not sold yet' : `On board${old}`}
  href={resolve('/exobiology?view=mine' as '/exobiology')}
  data-testid="now-unsold"
>
  <p class="sum">
    <strong class:old={old !== null}
      >{holding.scans && !holding.scans.complete ? 'at least ' : ''}{credits(
        holding.total_cr,
      )}</strong
    >
    {#if old === null}
      <Term
        label="at risk"
        help={`Lose your ship and all of it goes. The scans are a rough guess. From your journals${holding.read_to ? `, up to ${onDay(holding.read_to)}` : ''}.`}
      />
    {/if}
  </p>
  <p>{unsoldParts(holding)}</p>
  {#if older > 0}
    <p data-testid="now-older">
      {counted(older, 'older sample')} may be sold or lost: part of your journals
      is missing.
    </p>
  {/if}
  {#if old !== null}<SoldSince end={whoseEnd(asOf, now)} {onbring} />{/if}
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
  .old {
    color: var(--text-on-plate);
    text-shadow: none;
  }
</style>
