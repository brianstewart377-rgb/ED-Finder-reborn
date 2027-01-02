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
  import { economyLabel, PICKER_HELP } from './economy-words';
  import Switch from '$lib/components/kit/Switch.svelte';
  import Term from './Term.svelte';

  // Find by economy: which economy to find systems for, a second one to pair
  // it with, and (for one economy) whether the highest number or the
  // cleanest market comes first. Two native dropdowns side by side, like the colony
  // type picker this stands in for.
  let {
    chosen,
    near,
    startOrder = DEFAULT_ECONOMY_ORDER,
    onchange,
    onorder,
    rankingTools,
  }: {
    chosen: EconomyFindState;
    /** Whether a system is searched near: with no economy, that is the order. */
    near: boolean;
    /** Of an economy that is chosen where there was none, or a pair. */
    startOrder?: EconomyOrder;
    onchange: (next: {
      economies: readonly EconomyName[];
      order: EconomyOrder;
    }) => void;
    /** They pressed another order themselves. */
    onorder?: (order: EconomyOrder) => void;
    rankingTools?: Snippet;
  } = $props();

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
  const ORDER_LABELS: Readonly<Record<EconomyOrder, string>> = {
    strongest: 'Highest number',
    purest: 'Cleanest market',
  };
  const ORDERS = ECONOMY_ORDERS.map((order) => ({
    value: order,
    text: ORDER_LABELS[order],
  }));

  function choose(
    next: readonly (EconomyName | null)[],
    leading: EconomyName | null,
  ): void {
    lead = leading;
    const economies = normalizeEconomies(next);
    onchange({
      economies,
      // An order is for one economy; a pair and no economy have one each.
      order:
        economies.length !== 1
          ? DEFAULT_ECONOMY_ORDER
          : chosen.economies.length === 1
            ? chosen.order
            : startOrder,
    });
  }
</script>

<div class="economy-controls">
  <div class="economy-row">
    <div class="economy-field">
      <Term
        label="Economy"
        help={near ? PICKER_HELP.nearest : PICKER_HELP.ground_slots}
      />
      <select
        aria-label="Economy"
        value={first ?? NONE}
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
    </div>
    {#if first}
      <div class="economy-field">
        <Term label="Together with" help={PICKER_HELP.pair} />
        <select
          aria-label="Together with"
          value={second ?? NONE}
          onchange={(event) => {
            const value = event.currentTarget.value;
            choose(isEconomyName(value) ? [first, value] : [first], first);
          }}
        >
          <option value={NONE}>None</option>
          {#each ECONOMY_NAMES as name (name)}
            {#if name !== first}
              <option value={name}>{economyLabel(name)}</option>
            {/if}
          {/each}
        </select>
      </div>
    {/if}
  </div>
  {#if first && !second}
    <div class="economy-order">
      <Term of="show-first" label="Show first" />
      <Switch
        label="Which systems first"
        options={ORDERS}
        value={chosen.order}
        onchange={(order) => {
          onorder?.(order);
          onchange({ economies: chosen.economies, order });
        }}
      />
    </div>
  {/if}
  <div class="ranking-tools">{@render rankingTools?.()}</div>
</div>

<style>
  .economy-controls {
    display: grid;
    gap: 0.8rem;
    min-width: 0;
  }
  .economy-row {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(7rem, 1fr));
    gap: 0.6rem;
  }
  .economy-field,
  .economy-order {
    display: grid;
    justify-items: start;
    gap: 0.3rem;
    min-width: 0;
    color: var(--text-muted);
    font-size: 0.78rem;
  }
  select {
    width: 100%;
    min-width: 0;
    min-height: 2.6rem;
    padding: 0 0.6rem;
    font-size: 0.9rem;
    cursor: pointer;
  }
  .economy-order :global(.kit-switch-row) {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: 1fr;
    width: 100%;
    font-size: 0.92rem;
  }
  /* Two words on each, in the widest letters of the two looks. */
  .economy-order :global(.kit-switch-row > button) {
    min-width: 0;
    padding-inline: 0.2em;
    font-size: 0.85rem;
  }
  .ranking-tools {
    min-width: 0;
  }
  .ranking-tools:empty {
    display: none;
  }
</style>
