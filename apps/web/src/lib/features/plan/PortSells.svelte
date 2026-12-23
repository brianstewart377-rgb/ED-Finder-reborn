<script lang="ts">
  // "What it sells" on a port's card: the goods construction sites ask for,
  // under the economy each comes with. What it may sell, and what it will
  // not, fold. For the view the page is in, as the economies under it are.
  import type {
    EconomyV1,
    PlanFacilityV1,
    PlanPortGoodsV1,
  } from '$lib/api/client';
  import Term from '$lib/features/explore/Term.svelte';
  import { economyColour, economyWords } from './economy-presentation';
  import {
    closeWords,
    DECIDES,
    decidesHelp,
    LITTLE_AT_FIRST,
    notSold,
    opensWords,
    perhapsLines,
    soldGroups,
    type GoodsTable,
    type Place,
  } from './goods';

  let {
    port,
    table,
    place,
    economies,
    facilities,
  }: {
    port: PlanPortGoodsV1;
    table: GoodsTable;
    place: Place;
    /** The port's, in the same view. */
    economies: readonly EconomyV1[];
    facilities: readonly PlanFacilityV1[];
  } = $props();

  const groups = $derived(soldGroups(port, table, place, economies));
  const perhaps = $derived(perhapsLines(port, table, place, economies));
  const none = $derived(notSold(port, table, place, economies));
  const close = $derived(closeWords(port, economies));
  const level = $derived(
    table.goods.filter((good) => port.too_close.includes(good.symbol)),
  );
  const noneCount = $derived(
    none.reduce((sum, line) => sum + line.goods.length, 0),
  );
</script>

{#snippet sells()}
  <p class="count">
    <strong>{port.sells.length}</strong> of {table.goods.length} building goods
  </p>
  {#each groups as group (group.economy)}
    <div class="group" style:--economy-colour={economyColour(group.economy)}>
      <h4><span aria-hidden="true"></span>{economyWords(group.economy)}</h4>
      <ul aria-label={`Sold, from ${economyWords(group.economy)}`}>
        {#each group.goods as good (good.symbol)}<li>{good.name}</li>{/each}
      </ul>
    </div>
  {/each}
  {#if level.length}
    <div class="group" data-port-level>
      <h4>Too close to call</h4>
      <ul aria-label="Too close to call">
        {#each level as good (good.symbol)}<li class="unsure">
            {good.name}
          </li>{/each}
      </ul>
    </div>
  {/if}
  {#if close}<p
      class="close"
      class:level={port.level.length > 0}
      data-port-close
    >
      {close}
    </p>{/if}
  {#if perhaps.length}
    <details>
      <summary>Perhaps {perhaps.length}</summary>
      <ul class="lines" aria-label="Perhaps sold">
        {#each perhaps as line (line.good.symbol)}
          <li>
            <span>{line.good.name}</span>
            {#if line.chance}<strong>{line.chance}</strong>{/if}
            <small>{line.why}</small>
          </li>
        {/each}
      </ul>
    </details>
  {/if}
  {#if none.length}
    <details>
      <summary>Will not {noneCount}</summary>
      {#each none as line (line.why)}
        <p class="why">
          <small>{line.why}</small>
          {line.goods.map((good) => good.name).join(', ')}
        </p>
      {/each}
    </details>
  {/if}
{/snippet}

<div class="port-sells" data-port-sells={port.site_id}>
  {#if !port.market}
    <p class="closed" data-port-closed>
      <strong>No market yet.</strong>
      {table.openers ? opensWords(table.openers, facilities) : ''}
    </p>
    <details>
      <summary>What it would sell</summary>
      {@render sells()}
    </details>
  {:else}
    {@render sells()}
  {/if}
  <p class="foot">
    <Term label={DECIDES} help={decidesHelp(table.read)} />. {LITTLE_AT_FIRST}
  </p>
</div>

<style>
  .port-sells,
  details {
    display: grid;
    gap: 0.55rem;
  }
  p,
  h4,
  ul {
    margin: 0;
  }
  .count {
    color: var(--text-muted);
  }
  .count strong {
    margin-right: 0.15rem;
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1.9rem;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    text-shadow: var(--number-glow);
  }
  .group {
    display: grid;
    gap: 0.3rem;
  }
  h4 {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.8rem;
    font-weight: 650;
  }
  h4 span {
    width: 0.65rem;
    height: 0.65rem;
    border-radius: 0.15rem;
    background: var(--economy-colour);
  }
  .group ul {
    display: flex;
    flex-wrap: wrap;
    gap: 0.2rem;
    padding: 0;
    list-style: none;
  }
  .group li {
    padding: 0.05rem 0.45rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--panel-raised);
    font-size: 0.77rem;
    line-height: 1.5;
  }
  .group li.unsure {
    border-style: dashed;
    color: var(--text-muted);
  }
  /* Level is a real doubt; a weak link ahead is only worth knowing. */
  .close {
    color: var(--text-muted);
  }
  .close.level {
    color: var(--warn);
    font-weight: 600;
  }
  summary {
    cursor: pointer;
    font-weight: 650;
  }
  .lines {
    display: grid;
    gap: 0.3rem;
    padding: 0;
    list-style: none;
  }
  .lines li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0 0.5rem;
    padding-bottom: 0.25rem;
    border-bottom: 1px solid var(--line);
  }
  .lines strong {
    font-variant-numeric: tabular-nums;
  }
  small {
    color: var(--text-muted);
    font-size: 0.75rem;
  }
  .lines small {
    grid-column: 1 / -1;
  }
  .why small {
    display: block;
  }
  .foot {
    color: var(--text-muted);
    font-size: 0.8rem;
  }
</style>
