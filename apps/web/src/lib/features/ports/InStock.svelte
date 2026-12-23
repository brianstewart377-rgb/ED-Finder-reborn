<script lang="ts">
  // The goods construction sites ask for that a port had in stock: how many,
  // and one press away each with its tonnes, and when that was seen.
  import type { SeenPort } from '$lib/api/client';
  import { ago } from '$lib/features/haul/carrier-link';
  import { tonnes } from '$lib/features/haul/haul';
  import { thisMinute } from '$lib/words/this-minute';
  import { dayWords } from './ports';

  let {
    port,
    of,
  }: {
    port: SeenPort;
    /** How many such goods there are; 0 when not known. */
    of: number;
  } = $props();
</script>

{#if port.goods.length}
  <details class="in-stock">
    <summary
      >Sells <strong>{port.goods.length}</strong>{of ? ` of ${of}` : ''} building
      goods</summary
    >
    <ul aria-label={`In stock at ${port.name}`}>
      {#each port.goods as good (good.symbol)}
        <li><span>{good.name}</span> <b>{tonnes(good.stock_t)}</b></li>
      {/each}
    </ul>
    <p>
      {port.market_live && port.market_at
        ? `Seen in stock ${ago(port.market_at, thisMinute().valueOf())}`
        : `In stock on ${dayWords(port.market_at)}`}
    </p>
  </details>
{:else if of}
  <p>None of the {of} building goods seen in stock</p>
{/if}

<style>
  summary {
    cursor: pointer;
    font-size: 0.9rem;
  }
  summary:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  /* Beats the plate each station has on the System page. */
  .in-stock ul {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.15rem;
    margin: 0.4rem 0;
    padding: 0;
    list-style: none;
  }
  .in-stock ul li {
    display: flex;
    justify-content: space-between;
    gap: 0.75rem;
    margin: 0;
    padding: 0;
    border: 0;
    background: none;
    box-shadow: none;
    font-size: 0.85rem;
  }
  b {
    font-variant-numeric: tabular-nums;
    font-weight: 650;
    white-space: nowrap;
  }
  p {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.8rem;
  }
</style>
