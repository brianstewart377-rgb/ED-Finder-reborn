<script lang="ts">
  // In the Summary, while it is compared with a snapshot: the main ports
  // whose strongest economies have changed, "Refinery 745% (+80)".
  import {
    economyColour,
    economyPercent,
    economyWords,
  } from './economy-presentation';
  import SnapshotChange from './SnapshotChange.svelte';
  import type { PortShift } from './snapshots';

  let {
    changed,
    same,
    name,
    stepOf,
    onsite,
  }: {
    changed: PortShift[];
    /** How many main ports have not changed. */
    same: number;
    name: (id: string) => string;
    /** Its number in the build order, from 1; 0 for one no longer there. */
    stepOf: (id: string) => number;
    onsite: (id: string) => void;
  } = $props();
  const PORTS_SHOWN = 4;
  let all = $state(false);
  const shown = $derived(all ? changed : changed.slice(0, PORTS_SHOWN));
</script>

<div class="snapshot-ports" data-snapshot-ports>
  <h3 id="plan-snapshot-ports-title">Main ports since the snapshot</h3>
  {#if changed.length}
    <ul id="plan-snapshot-ports" aria-labelledby="plan-snapshot-ports-title">
      {#each shown as port (port.site_id)}
        {@const step = stepOf(port.site_id)}
        <li data-snapshot-port={port.site_id}>
          <div class="port-head">
            {#if step}<button type="button" onclick={() => onsite(port.site_id)}
                ><span class="plan-sr-only">Step</span>
                <span class="port-step">{step}</span><span class="plan-sr-only"
                  >:</span
                >
                {name(port.site_id)}</button
              >{:else}<span class="port-gone">{name(port.site_id)}</span>{/if}
            {#if port.state !== 'both'}<span class="port-state"
                >{port.state === 'new'
                  ? 'new main port'
                  : step
                    ? 'no longer a main port'
                    : 'removed from the plan'}</span
              >{/if}
          </div>
          {#each port.economies as economy (economy.name)}
            <span class="port-economy"
              ><span
                class="swatch"
                style:background={economyColour(economy.name)}
                aria-hidden="true"
              ></span>{economyWords(economy.name)}
              {economyPercent(economy.strength)}
              <SnapshotChange change={economy.change} /></span
            >
          {/each}
        </li>
      {/each}
    </ul>
  {/if}
  {#if changed.length > PORTS_SHOWN}<button
      type="button"
      aria-expanded={all}
      aria-controls="plan-snapshot-ports"
      onclick={() => (all = !all)}
      >{all ? 'Show fewer' : `Show all ${changed.length} that changed`}</button
    >{/if}
  {#if same || !changed.length}<p class="plan-muted">
      {#if !changed.length}No change in any main port's strongest economies.
      {:else}{same}
        {same === 1 ? 'main port has' : 'main ports have'} not changed.{/if}
    </p>{/if}
</div>

<style>
  .snapshot-ports {
    margin-bottom: 0.85rem;
    font-size: 0.8rem;
  }
  h3 {
    margin: 0.85rem 0 0.4rem;
  }
  ul {
    display: grid;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.15rem 0.7rem;
    line-height: 1.35;
  }
  button {
    width: auto;
    min-height: 1.6rem;
    padding: 0.1rem 0.5rem;
    font-size: 0.8rem;
    text-align: left;
  }
  .snapshot-ports > button {
    margin-top: 0.5rem;
  }
  .port-step,
  .port-state {
    color: var(--text-muted);
  }
  .port-gone {
    font-weight: 600;
  }
  /* The name on its line, its economies under it. */
  .port-head {
    display: flex;
    flex: 1 1 100%;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }
  .port-economy {
    white-space: nowrap;
  }
  .swatch {
    display: inline-block;
    width: 0.65rem;
    height: 0.65rem;
    margin-right: 0.3rem;
    border-radius: 0.15rem;
  }
  p {
    margin: 0.4rem 0 0;
  }
</style>
