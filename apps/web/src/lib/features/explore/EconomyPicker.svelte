<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { EconomyName } from '$lib/api/client';
  import {
    DEFAULT_ECONOMY_ORDER,
    ECONOMY_NAMES,
    ECONOMY_ORDERS,
    isEconomyName,
    normalizeEconomies,
    type EconomyFindState,
    type EconomyOrder,
  } from './economy-state';
  import { economyLabel, ORDER_HELP } from './economy-words';

  // Find by economy: which economy to find systems for, a second one to pair
  // it with, and (for one economy) whether its strongest body or its purest
  // market comes first. Two native dropdowns side by side, like the colony
  // type picker this stands in for.
  let {
    chosen,
    near,
    onchange,
    rankingTools,
  }: {
    chosen: EconomyFindState;
    /** Whether a system is searched near: with no economy, that is the order. */
    near: boolean;
    onchange: (next: {
      economies: readonly EconomyName[];
      order: EconomyOrder;
    }) => void;
    rankingTools?: Snippet;
  } = $props();

  const id = $props.id();
  const NONE = '';
  // A pair has one fixed order in the address, whichever was chosen first.
  // The boxes keep the economy chosen in the first box there, so that
  // adding a second does not swap the two under the hand. A pair that came
  // with the address is shown in the address's order.
  let lead = $state<EconomyName | null>(null);
  const first = $derived<EconomyName | null>(
    lead !== null && chosen.economies.includes(lead)
      ? lead
      : (chosen.economies[0] ?? null),
  );
  const second = $derived<EconomyName | null>(
    chosen.economies.find((name) => name !== first) ?? null,
  );
  const help = $derived(
    second
      ? ORDER_HELP.pair
      : first
        ? ORDER_HELP[chosen.order]
        : near
          ? ORDER_HELP.nearest
          : ORDER_HELP.ground_slots,
  );
  const ORDER_LABELS: Readonly<Record<EconomyOrder, string>> = {
    strongest: 'Strongest',
    purest: 'Purest',
  };

  function choose(
    next: readonly (EconomyName | null)[],
    leading: EconomyName | null,
  ): void {
    lead = leading;
    const economies = normalizeEconomies(next);
    onchange({
      economies,
      // An order is for one economy; a pair and no economy have one each.
      order: economies.length === 1 ? chosen.order : DEFAULT_ECONOMY_ORDER,
    });
  }
</script>

<div class="economy-controls">
  <div class="economy-row">
    <label class="economy-field" for={`${id}-economy`}>
      Economy
      <select
        id={`${id}-economy`}
        value={first ?? NONE}
        aria-describedby={`${id}-help`}
        onchange={(event) => {
          const value = event.currentTarget.value;
          if (isEconomyName(value)) choose([value, second], value);
          else choose([], null);
        }}
      >
        <option value={NONE}>Any economy</option>
        {#each ECONOMY_NAMES as name (name)}
          <option value={name}>{economyLabel(name)}</option>
        {/each}
      </select>
    </label>
    {#if first}
      <label class="economy-field" for={`${id}-second`}>
        Together with
        <select
          id={`${id}-second`}
          value={second ?? NONE}
          aria-describedby={`${id}-help`}
          onchange={(event) => {
            const value = event.currentTarget.value;
            choose(isEconomyName(value) ? [first, value] : [first], first);
          }}
        >
          <option value={NONE}>No second economy</option>
          {#each ECONOMY_NAMES as name (name)}
            {#if name !== first}
              <option value={name}>{economyLabel(name)}</option>
            {/if}
          {/each}
        </select>
      </label>
    {/if}
  </div>
  {#if first && !second}
    <div class="economy-order" role="group" aria-label="Which systems first">
      {#each ECONOMY_ORDERS as order (order)}
        <button
          type="button"
          class="kit-pill"
          aria-pressed={chosen.order === order}
          onclick={() => {
            if (chosen.order !== order)
              onchange({ economies: chosen.economies, order });
          }}>{ORDER_LABELS[order]}</button
        >
      {/each}
    </div>
  {/if}
  <p id={`${id}-help`} class="economy-help">{help}</p>
  <div class="ranking-tools">{@render rankingTools?.()}</div>
</div>

<style>
  .economy-controls {
    display: grid;
    gap: 0.5rem;
    min-width: 0;
  }
  .economy-row {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 0.6rem 1rem;
  }
  .economy-field {
    display: grid;
    flex: 1 1 9rem;
    gap: 0.3rem;
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  .economy-field select {
    width: 100%;
  }
  select {
    padding: 0.5rem 0.75rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--panel-sunken);
    color: var(--text);
    font: inherit;
    cursor: pointer;
  }
  .economy-order {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
  .economy-order button {
    padding: 0.35rem 0.8rem;
    font-size: 0.85rem;
  }
  .economy-order button[aria-pressed='true'] {
    border-color: var(--accent);
    color: var(--accent);
  }
  .economy-help {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.8rem;
    line-height: 1.45;
  }
  .ranking-tools {
    min-width: 0;
  }
  .ranking-tools:empty {
    display: none;
  }
</style>
