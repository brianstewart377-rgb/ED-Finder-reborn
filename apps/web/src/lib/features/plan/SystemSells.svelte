<script lang="ts">
  // The whole system as one shop: which building goods some port here sells,
  // and which none does. The second view of the Port economies panel.
  import type { PlanPortGoodsV1 } from '$lib/api/client';
  import Term from '$lib/features/explore/Term.svelte';
  import {
    DECIDES,
    decidesHelp,
    LITTLE_AT_FIRST,
    systemShop,
    type GoodsTable,
  } from './goods';

  /** A line names one port and says how many more there are, or both of two. */
  const NAMED = 1;

  let {
    ports,
    table,
    portName,
  }: {
    ports: readonly PlanPortGoodsV1[];
    table: GoodsTable;
    portName: (siteId: string) => string;
  } = $props();

  const shop = $derived(systemShop(ports, table));
  const closed = $derived(ports.filter((port) => !port.market).length);
  let whole = $state<string | null>(null);
</script>

{#snippet portsOf(symbol: string, ids: string[])}
  {@const all = whole === symbol || ids.length <= NAMED + 1}
  <span class="ports"
    >{ids
      .slice(0, all ? undefined : NAMED)
      .map(portName)
      .join(', ')}
    {#if ids.length > NAMED + 1}<button
        type="button"
        class="more"
        aria-expanded={all}
        onclick={() => (whole = all ? null : symbol)}
        >{all ? 'fewer' : `and ${ids.length - NAMED} more`}</button
      >{/if}</span
  >
{/snippet}

<div class="system-sells" data-system-sells>
  <p class="count">
    <strong>{shop.sold.length}</strong> of {table.goods.length} building goods are
    sold at a port here
  </p>
  {#if shop.none.length}
    <section>
      <h3>No port here sells</h3>
      <ul class="chips" aria-label="Goods no port here sells">
        {#each shop.none as line (line.good.symbol)}<li>
            {line.good.name}
          </li>{/each}
      </ul>
    </section>
  {/if}
  {#if shop.sold.length}
    <section>
      <h3>Sold here</h3>
      <ul class="lines" aria-label="Goods sold here">
        {#each shop.sold as line (line.good.symbol)}<li>
            <span>{line.good.name}</span>
            {@render portsOf(line.good.symbol, line.sells)}
          </li>{/each}
      </ul>
    </section>
  {/if}
  {#if shop.perhaps.length}
    <details>
      <summary>Perhaps {shop.perhaps.length}</summary>
      <ul class="lines" aria-label="Goods a port here may sell">
        {#each shop.perhaps as line (line.good.symbol)}<li>
            <span>{line.good.name}</span>
            {@render portsOf(line.good.symbol, line.perhaps)}
          </li>{/each}
      </ul>
    </details>
  {/if}
  <p class="foot">
    {#if closed}{closed}
      {closed === 1 ? 'port has' : 'ports have'} no market yet.
    {/if}<Term label={DECIDES} help={decidesHelp(table.read)} />.
    {LITTLE_AT_FIRST}
  </p>
</div>

<style>
  .system-sells,
  section {
    display: grid;
    gap: 0.6rem;
  }
  .system-sells {
    gap: 1rem;
    margin-top: 0.8rem;
  }
  p,
  h3,
  ul {
    margin: 0;
  }
  h3 {
    font-family: var(--font-hud);
    font-size: 1rem;
    font-weight: 700;
  }
  .count {
    color: var(--text-muted);
  }
  .count strong {
    margin-right: 0.2rem;
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 2.6rem;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    text-shadow: var(--number-glow);
  }
  ul {
    padding: 0;
    list-style: none;
  }
  summary {
    cursor: pointer;
    font-weight: 650;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem;
  }
  .chips li {
    padding: 0.15rem 0.5rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--panel-raised);
    font-size: 0.8rem;
  }
  .lines li {
    display: grid;
    grid-template-columns: minmax(8rem, 2fr) minmax(0, 3fr);
    gap: 0.2rem 0.75rem;
    padding: 0.35rem 0;
    border-bottom: 1px solid var(--line);
    font-size: 0.85rem;
  }
  .ports {
    color: var(--text-muted);
  }
  .more {
    min-height: 24px;
    padding: 0 0.4rem;
    font-size: inherit;
  }
  .foot {
    color: var(--text-muted);
    font-size: 0.8rem;
  }
</style>
