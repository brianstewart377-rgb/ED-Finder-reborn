<script lang="ts">
  // What the member carries unsold: gone if they die.
  import { resolve } from '$app/paths';
  import type { ExobiologyHolding, ExobiologyMySamples } from '$lib/api/client';
  import { onDay } from '$lib/features/exobiology/exobiology';
  import { knowing, onBoard, type AsOf } from '$lib/features/exobiology/as-of';
  import { counted, credits } from '$lib/features/exobiology/my-samples';
  import NothingKey from '$lib/features/exobiology/NothingKey.svelte';
  import SaidEmpty from '$lib/features/exobiology/SaidEmpty.svelte';
  import type { Saying } from '$lib/features/exobiology/saying.svelte';
  import SoldSince from '$lib/features/exobiology/SoldSince.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import { createYourPcs } from '$lib/features/pcs/your-pcs.svelte';
  import NowTile from './NowTile.svelte';
  import SellNow from './SellNow.svelte';
  import { unsoldParts } from './now';

  let {
    answer,
    holding,
    commander,
    asOf: guessed,
    now,
    saying,
    onbring,
  }: {
    answer: ExobiologyMySamples;
    holding: ExobiologyHolding;
    /** Whose it is, by their Frontier ID; none for more than one. */
    commander: string | null;
    asOf: AsOf;
    now: Date;
    saying: Saying;
    /** Opens what brings it up to date. */
    onbring: () => void;
  } = $props();
  const pcs = createYourPcs(() => Boolean(answer.plugin_heard_at));
  const asOf = $derived(knowing(guessed, pcs.keys, now));
  /** The moment it was so, when that is not now. */
  const old = $derived(onBoard(asOf, now));
  /** They have just said so here, and can take it back. */
  const nothing = $derived(holding.total_cr === 0);
  const older = $derived(
    (holding.older ?? []).reduce((sum, one) => sum + one.samples_total, 0),
  );
</script>

<NowTile
  title={nothing
    ? 'Nothing on board'
    : old === null
      ? 'Not sold yet'
      : `On board${old}`}
  href={resolve('/exobiology?view=mine' as '/exobiology')}
  data-testid="now-unsold"
>
  {#if !nothing}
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
  {/if}
  {#if older > 0}
    <p data-testid="now-older">
      {counted(older, 'older sample')} may be sold or lost: part of your journals
      is missing.
    </p>
  {/if}
  {#if saying.said}<SaidEmpty {answer} {holding} {saying} {now} />{/if}
  {#if old !== null}<SoldSince {asOf} {now} {nothing} short {onbring} />{/if}
  {#if !nothing}
    <SellNow {holding} {commander}>
      {#snippet more()}<NothingKey {answer} {holding} {saying} />{/snippet}
    </SellNow>
  {/if}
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
