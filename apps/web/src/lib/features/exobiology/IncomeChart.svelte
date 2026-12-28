<script lang="ts">
  // What a member sold samples and scans for each month: a column for
  // each of the last twelve months, and every month's figures in a table.
  import { figure } from '$lib/words/figures';
  import type { ExobiologyHolding } from '$lib/api/client';
  import Panel from '$lib/components/kit/Panel.svelte';
  import {
    axis,
    chartTop,
    credits,
    everyMonth,
    lastMonths,
    monthLine,
  } from './my-samples';

  let {
    holding,
    upTo = null,
  }: {
    holding: ExobiologyHolding;
    /** The day the journals end, when that is not now. */
    upTo?: string | null;
  } = $props();

  const months = $derived(lastMonths(holding));
  const top = $derived(chartTop(months));
  const every = $derived(everyMonth(holding.income));
  const total = $derived(
    months.reduce((sum, one) => sum + one.samples + one.scans, 0),
  );
  let columns = $state<HTMLButtonElement[]>([]);
  // The column the keyboard is on: one stop for Tab, arrows between them.
  let at = $state<number | null>(null);
  let shown = $state<number | null>(null);
  const stopAt = $derived(at ?? months.length - 1);

  function move(event: KeyboardEvent): void {
    const last = months.length - 1;
    const next = {
      ArrowLeft: Math.max(0, stopAt - 1),
      ArrowRight: Math.min(last, stopAt + 1),
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    columns[next]?.focus();
  }
  const share = (amount: number) => `${(amount / top) * 100}%`;
</script>

<Panel title="Sold each month" data-testid="exo-income">
  {#if every.length === 0}
    <p class="state-copy">Your journals have no sale of samples or scans.</p>
  {:else}
    <p class="readout" data-testid="exo-income-said">
      {shown !== null && months[shown]
        ? monthLine(months[shown])
        : `${credits(total)} in these ${months.length} months${upTo ? `, up to ${upTo}` : ''}`}
    </p>
    <ul class="legend">
      <li><span class="key samples"></span>Samples</li>
      <li><span class="key scans"></span>Scans of stars and planets</li>
    </ul>
    <div
      class="chart"
      role="group"
      aria-label="Income in the last {months.length} months. The arrow keys go from month to month; the table below has every figure."
    >
      <div class="scale" aria-hidden="true">
        <span>{axis(top)}</span><span>{axis(top / 2)}</span><span>0</span>
      </div>
      <div class="plot">
        {#each months as one, place (one.key)}
          <button
            type="button"
            class="column"
            bind:this={columns[place]}
            tabindex={place === stopAt ? 0 : -1}
            aria-label={monthLine(one, `${one.short} ${one.key.slice(0, 4)}`)}
            onkeydown={move}
            onfocus={() => (at = shown = place)}
            onblur={() => (shown = null)}
            onclick={() => (shown = place)}
            onpointerenter={() => (shown = place)}
            onpointerleave={() => (shown = null)}
            data-testid="exo-month"
          >
            <span class="stack">
              {#if one.scans > 0}<span
                  class="bar scans"
                  style:height={share(one.scans)}
                ></span>{/if}
              {#if one.samples > 0}<span
                  class="bar samples"
                  style:height={share(one.samples)}
                ></span>{/if}
            </span>
            <span class="name">{one.short}</span>
          </button>
        {/each}
      </div>
    </div>
    <details>
      <summary>Every month in figures</summary>
      <!-- With larger letters it scrolls sideways, so the keyboard must reach it. -->
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div
        class="figures"
        role="region"
        aria-label="Every month in figures"
        tabindex="0"
      >
        <table data-testid="exo-income-table">
          <caption
            >What it was sold for, by the month of the sale. A hired pilot’s
            share is not taken off</caption
          >
          <thead>
            <tr>
              <th scope="col">Month</th>
              <th scope="col">Samples</th>
              <th scope="col">Scans</th>
              <th scope="col">Together</th>
            </tr>
          </thead>
          <tbody>
            {#each every as one (one.key)}
              <tr>
                <th scope="row">{one.long}</th>
                <td>{figure(one.samples)}</td>
                <td>{figure(one.scans)}</td>
                <td>{figure(one.samples + one.scans)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </details>
  {/if}
</Panel>

<style>
  .readout {
    min-height: 2rem;
    margin: 0;
    font-family: var(--font-hud);
    font-size: 1.35rem;
    font-weight: 700;
    line-height: 1.3;
  }
  .legend {
    display: flex;
    gap: 1.25rem;
    margin: 0.5rem 0 1rem;
    padding: 0;
    list-style: none;
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  .legend li {
    display: flex;
    align-items: center;
    gap: 0.45rem;
  }
  .key {
    width: 0.75rem;
    height: 0.75rem;
    border-radius: 2px;
  }
  .samples {
    background: var(--cool);
  }
  .scans {
    background: var(--accent);
  }
  .chart {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0.6rem;
  }
  .scale {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    /* Each figure stands on its line of the plot, 11rem high. */
    height: 12.2rem;
    margin-block: -0.6rem;
    color: var(--text-muted);
    font-size: 0.75rem;
    line-height: 1.2rem;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .plot {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(0, 1fr);
    background-image:
      linear-gradient(var(--line), var(--line)),
      linear-gradient(var(--line), var(--line)),
      linear-gradient(var(--line), var(--line));
    background-repeat: no-repeat;
    background-size: 100% 1px;
    background-position:
      0 0,
      0 5.5rem,
      0 11rem;
  }
  .column {
    display: block;
    min-width: 0;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text-muted);
    font: inherit;
    cursor: default;
  }
  .column:hover,
  .column:focus-visible {
    background: var(--neon-soft);
    color: var(--text);
  }
  .column:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 0;
  }
  .stack {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-end;
    gap: 2px;
    height: 11rem;
  }
  .bar {
    width: min(60%, 1.5rem);
    /* A small sale beside a big one still shows. */
    min-height: 2px;
  }
  .bar:first-child {
    border-radius: 4px 4px 0 0;
  }
  .name {
    display: block;
    padding-block: 0.35rem;
    font-size: 0.75rem;
  }
  details {
    margin-top: 0.75rem;
  }
  summary {
    color: var(--neon-hi);
    cursor: pointer;
  }
  .figures {
    overflow-x: auto;
  }
  table {
    width: 100%;
    max-width: 40rem;
    margin-top: 0.75rem;
    border-collapse: collapse;
    font-variant-numeric: tabular-nums;
  }
  caption {
    margin-bottom: 0.5rem;
    color: var(--text-muted);
    font-size: 0.85rem;
    text-align: left;
  }
  th,
  td {
    padding: 0.45rem 0.5rem;
    border-bottom: 1px solid var(--line);
    font-weight: 400;
    text-align: right;
  }
  th:first-child {
    text-align: left;
  }
  thead th {
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  @media (max-width: 30rem) {
    /* Every other month: all twelve would run into each other. */
    .column:nth-child(odd) .name {
      visibility: hidden;
    }
    th,
    td {
      padding-inline: 0.2rem;
      font-size: 0.8rem;
    }
  }
</style>
