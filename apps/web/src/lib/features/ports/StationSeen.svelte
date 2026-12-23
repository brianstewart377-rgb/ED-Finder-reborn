<script lang="ts">
  // One station on the System page, as players last saw it: its economies with
  // the day, the services that matter to a builder, its stock and its pads.
  import type { SeenPort } from '$lib/api/client';
  import Term from '$lib/features/explore/Term.svelte';
  import {
    economyColour,
    economyWords,
  } from '$lib/features/plan/economy-presentation';
  import InStock from './InStock.svelte';
  import {
    dayWords,
    padWords,
    seenHelp,
    serviceWords,
    shareWords,
  } from './ports';

  let { port, of }: { port: SeenPort; of: number } = $props();

  const services = $derived(serviceWords(port));
  const pads = $derived(padWords(port));
</script>

<div class="station-seen" data-station-seen={port.market_id}>
  {#if port.building}
    <p>Being built</p>
  {:else}
    {#if port.finished_at}<p>
        <Term
          label={`Finished: seen ${dayWords(port.finished_at)}`}
          help="The day a player first docked at it as a finished port."
        />
      </p>{/if}
    {#if port.economies.length}
      <ul class="economies" aria-label={`Economies of ${port.name}`}>
        {#each port.economies as one (one.name)}
          <li style:--economy-colour={economyColour(one.name)}>
            <span class="square" aria-hidden="true"></span>
            {economyWords(one.name)}
            {#if typeof one.share === 'number'}
              <b>{shareWords(one.share)}</b>
            {:else if one.rank === 1}
              <small>main</small>
            {/if}
          </li>
        {/each}
      </ul>
      {#if port.economies_at}<p class="quiet">
          <Term
            label={`Seen ${dayWords(port.economies_at)}`}
            help={seenHelp(port)}
          />
        </p>{/if}
    {:else}
      <p class="quiet">Economy not known</p>
    {/if}
    {#if services}<p>{services}</p>{/if}
    <InStock {port} {of} />
    {#if pads}<p class="quiet">{pads}</p>{/if}
  {/if}
</div>

<style>
  .station-seen {
    display: grid;
    gap: 0.35rem;
    margin-top: 0.4rem;
  }
  p {
    margin: 0;
    font-size: 0.88rem;
  }
  .quiet {
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  /* Beats the plate each station has on the System page. */
  .station-seen ul.economies {
    display: flex;
    flex-wrap: wrap;
    gap: 0.2rem 0.8rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .station-seen ul.economies li {
    display: inline-flex;
    align-items: baseline;
    gap: 0.35rem;
    margin: 0;
    padding: 0;
    border: 0;
    background: none;
    box-shadow: none;
    font-size: 0.92rem;
  }
  .square {
    align-self: center;
    width: 0.6rem;
    height: 0.6rem;
    border-radius: 2px;
    background: var(--economy-colour);
  }
  b {
    font-variant-numeric: tabular-nums;
  }
  small {
    color: var(--text-muted);
  }
</style>
