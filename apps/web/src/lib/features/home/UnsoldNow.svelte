<script lang="ts">
  // What the member carries unsold: gone if they die. A tile of its own, or a
  // part of the large card where that is about the one who carries it.
  import { resolve } from '$app/paths';
  import type { ExobiologyHolding, ExobiologyMySamples } from '$lib/api/client';
  import { onDay } from '$lib/words/on-day';
  import { knowing, onBoard, type AsOf } from '$lib/features/exobiology/as-of';
  import {
    olderInShort,
    inFull,
    moreThanTheSum,
    notSold,
  } from '$lib/features/exobiology/my-samples';
  import { NOT_CHECKED_SHORT } from '$lib/features/exobiology/lost';
  import NothingKey from '$lib/features/exobiology/NothingKey.svelte';
  import PlayedElsewhere from '$lib/features/exobiology/PlayedElsewhere.svelte';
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
    name = null,
    onCard = false,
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
    /** Whose it is, where that does not go without saying. */
    name?: string | null;
    onCard?: boolean;
  } = $props();
  const pcs = createYourPcs(() => Boolean(answer.plugin_heard_at));
  const asOf = $derived(knowing(guessed, pcs.keys, now));
  /** The moment it was so, when that is not now. */
  const old = $derived(onBoard(asOf, now));
  /** They have just said so here, and can take it back. */
  const nothing = $derived(holding.total_cr === 0);
  const older = $derived(
    (holding.older ?? []).filter((one) => one.samples_total > 0),
  );
  const title = $derived(
    `${
      nothing
        ? 'Nothing on board'
        : notSold(old).replace(/^./u, (first) => first.toUpperCase())
    }${name ? `: ${name}` : ''}`,
  );
  const sum = $derived(inFull(holding.total_cr));
  const mine = resolve('/exobiology?view=mine' as '/exobiology');
</script>

{#snippet words()}
  {#if !nothing}
    <p class="sum">
      <strong class:old={old !== null}
        >{moreThanTheSum(holding) ? 'at least ' : ''}{sum.figure}
        <span class="unit">{sum.unit}</span></strong
      >
      {#if old === null}
        <Term
          label="lost if you die"
          help={`Lose your ship and all of it goes. The scans are a rough guess. From your journals${holding.read_to ? `, up to ${onDay(holding.read_to)}` : ''}.`}
        />
      {/if}
    </p>
    <p>{unsoldParts(holding)}</p>
  {/if}
  {#if older.length > 0}
    <p data-testid="now-older">
      {olderInShort(older)}
    </p>
  {/if}
  {#if holding.not_checked}
    <p data-testid="now-not-checked">{NOT_CHECKED_SHORT}</p>
  {/if}
  {#if saying.said}<SaidEmpty {answer} {holding} {saying} {now} />{/if}
  {#if old !== null}<SoldSince {asOf} {now} {nothing} short {onbring} />{/if}
  <PlayedElsewhere {asOf} {now} {onbring} />
  {#if !nothing}
    <SellNow {holding} {commander} {now}>
      {#snippet more()}<NothingKey {answer} {holding} {saying} />{/snippet}
    </SellNow>
  {/if}
{/snippet}

{#if onCard}
  <section class="on-card" aria-label={title} data-testid="now-unsold">
    <h3><a href={mine}>{title}</a></h3>
    {@render words()}
  </section>
{:else}
  <NowTile {title} href={mine} data-testid="now-unsold"
    >{@render words()}</NowTile
  >
{/if}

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
  .unit {
    font-size: 1.15rem;
  }
  .old {
    color: var(--text-on-plate);
    text-shadow: none;
  }
  /* As the large figures beside it are. */
  .on-card {
    display: grid;
    /* On a phone two of these boxes stand side by side: this one has keys and
       names of stations in it, and takes the whole width. */
    grid-column: 1 / -1;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.3rem;
    min-width: 0;
    padding: 0.55rem 0.75rem 0.65rem;
    border: 1px solid var(--number-line);
    border-radius: var(--radius);
    background: var(--number-face);
    box-shadow: var(--shadow-well);
    font-size: 0.88rem;
    line-height: 1.45;
  }
  .on-card :global(p) {
    margin: 0;
  }
  .on-card .old {
    color: var(--text);
  }
  h3 {
    margin: 0;
    font-size: 1rem;
  }
  h3 a {
    color: var(--heading);
  }
</style>
