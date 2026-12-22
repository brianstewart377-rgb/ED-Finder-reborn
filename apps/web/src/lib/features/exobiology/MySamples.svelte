<script lang="ts">
  // "My samples": what the member would lose by dying now, sample by sample,
  // and what they have been paid each month. All of it from the journals they
  // uploaded, so how far those go is said first.
  import { onDestroy, onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import {
    getExobiologyMySamples,
    type ExobiologyMySamples,
    type ExobiologySample,
  } from '$lib/api/client';
  import CopyText from '$lib/components/CopyText.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import { onDay } from './exobiology';
  import IncomeChart from './IncomeChart.svelte';
  import {
    counted,
    credits,
    FIRST_SAMPLES,
    freshLine,
    placeOf,
    worthOf,
  } from './my-samples';

  let answer = $state.raw<ExobiologyMySamples | null>(null);
  let failed = $state(false);
  let chosen = $state(0);
  let everySample = $state(false);
  const asking = new AbortController();

  const holding = $derived(answer?.holdings[chosen] ?? null);
  const samples = $derived(
    holding ? [...holding.samples, ...holding.unfinished] : [],
  );
  const rows = $derived(
    everySample ? samples : samples.slice(0, FIRST_SAMPLES),
  );
  const scans = $derived(holding?.scans ?? null);

  onMount(() => void ask());
  onDestroy(() => asking.abort());

  async function ask(): Promise<void> {
    failed = false;
    try {
      answer = await getExobiologyMySamples(asking.signal);
    } catch {
      if (!asking.signal.aborted) failed = true;
    }
  }

  function choose(event: Event & { currentTarget: HTMLSelectElement }): void {
    chosen = Number(event.currentTarget.value);
    everySample = false;
  }
</script>

{#if failed}
  <p role="alert" data-testid="exo-mine-problem">
    Your journals could not be read right now.
    <button type="button" class="secondary-button" onclick={() => void ask()}
      >Try again</button
    >
  </p>
{:else if answer === null}
  <p role="status">Reading your journals…</p>
{:else if holding === null || answer.holdings.every((one) => !one.read_to)}
  <section class="identity-panel" data-testid="exo-mine-empty">
    <h2>No journals yet</h2>
    <p class="state-copy">
      Upload your journals on the <a href={resolve('/account')}>Account page</a> and
      this shows the samples you have not sold, what they are worth, and what you
      earned each month. The plugin does not send them.
    </p>
  </section>
{:else}
  <div class="top">
    <p class="state-copy" data-testid="exo-fresh">
      {freshLine(holding)}
      <a href={resolve('/account')}>Upload newer ones</a>
    </p>
    {#if answer.holdings.length > 1}
      <label>
        Commander
        <select value={chosen} onchange={choose} data-testid="exo-commander">
          {#each answer.holdings as one, place (place)}
            <option value={place}>{one.commander ?? 'All of them'}</option>
          {/each}
        </select>
      </label>
    {/if}
  </div>

  <section class="lose" aria-labelledby="exo-lose" data-testid="exo-lose">
    <h2 id="exo-lose">
      {#if holding.total_cr > 0}
        If you die now you lose about <strong
          >{credits(holding.total_cr)}</strong
        >
      {:else}
        You are carrying nothing to lose
      {/if}
    </h2>
    <dl>
      <div>
        <dt>
          <Term
            label="Samples"
            help="Finished samples you have not sold. The first-time bonus is in the sum only where the game said nobody had logged the species there. It goes to the first to sell, so it can be gone before you do."
          />
        </dt>
        <dd>
          {credits(holding.samples_cr)}
          <small
            >{counted(
              holding.samples_total,
              'sample',
            )}{#if holding.samples_with_bonus > 0}, {holding.samples_with_bonus} with
              the bonus{/if}</small
          >
        </dd>
      </div>
      <div>
        <dt>
          <Term
            label="Scans, a rough guess"
            help="Stars and planets you scanned or mapped and have not sold. Players worked out how the game pays for them; Frontier has not said. Bonuses for finding or mapping a whole system are not in it, and a planet that can be terraformed is counted at its best."
          />
        </dt>
        <dd>
          {#if scans}
            {scans.complete ? '' : 'at least '}{credits(scans.worth_cr)}
            <small
              >{counted(scans.bodies, 'body', 'bodies')} in {counted(
                scans.systems,
                'system',
              )}{#if scans.mapped > 0}, {scans.mapped} mapped{/if}</small
            >
          {:else}
            Not added up <small>There are too many to read just now.</small>
          {/if}
        </dd>
      </div>
    </dl>
    <p class="state-copy">
      Lose your ship and all of it goes. Die on foot, players report, and only
      the samples do.
      {#if holding.last_death}
        You last died on {onDay(holding.last_death.at)}{holding.last_death
          .ship_lost
          ? ' and lost everything then.'
          : ', on foot, and kept your scans.'}
      {/if}
    </p>
  </section>

  <section aria-labelledby="exo-carrying">
    <h2 id="exo-carrying">Samples on board</h2>
    {#if samples.length === 0}
      <p class="state-copy">None, by these journals.</p>
    {:else}
      <table class="samples" data-testid="exo-samples">
        <thead>
          <tr>
            <th scope="col">Species</th>
            <th scope="col">Where</th>
            <th scope="col">Scanned</th>
            <th scope="col">Worth</th>
          </tr>
        </thead>
        <tbody>
          {#each rows as sample, place (place)}
            {@render line(sample)}
          {/each}
        </tbody>
      </table>
      <div class="more">
        {#if rows.length < samples.length}
          <button
            type="button"
            class="secondary-button"
            onclick={() => (everySample = true)}
            >Show all {samples.length}</button
          >
        {:else if holding.samples_total > holding.samples.length}
          <p class="state-copy">
            The best paid {holding.samples.length} of {holding.samples_total}.
            The sum counts them all.
          </p>
        {/if}
        {#if holding.samples_without_price > 0}
          <p class="state-copy">
            ED-Finder has no price for {holding.samples_without_price} of them, so
            they are not in the sum.
          </p>
        {/if}
      </div>
    {/if}
  </section>

  <IncomeChart {holding} />
{/if}

{#snippet line(sample: ExobiologySample)}
  {@const place = placeOf(sample)}
  {@const worth = worthOf(sample)}
  <tr data-testid="exo-sample">
    <th scope="row">
      {sample.name}
      <small>{onDay(sample.scanned_at)}</small>
    </th>
    <td>
      <span class="system"
        >{place.system}{#if sample.system_name}<CopyText
            text={sample.system_name}
          />{/if}</span
      >
      <small>{place.planet}</small>
    </td>
    <td class="scans">
      {sample.scans === 3 ? 'All 3' : `${sample.scans} of 3`}
    </td>
    <td class="worth">
      {worth.amount}
      <small>{worth.why}</small>
    </td>
  </tr>
{/snippet}

<style>
  .top {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    justify-content: space-between;
    gap: 0.75rem 2rem;
    margin-bottom: 1rem;
  }
  .top p {
    margin: 0;
  }
  .top label {
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  select {
    min-height: 2.75rem;
    margin-left: 0.5rem;
    padding: 0.5rem 0.75rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--panel-sunken);
    color: var(--text);
    font: inherit;
  }
  select:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  a {
    color: var(--neon-hi);
    text-decoration: underline;
    text-underline-offset: 0.2rem;
  }
  section {
    margin-bottom: 2.25rem;
  }
  h2 {
    margin: 0 0 0.5rem;
    font-size: 1.2rem;
  }
  .lose h2 {
    font-size: 1.5rem;
    font-weight: 400;
  }
  .lose h2 strong {
    font-weight: 700;
    white-space: nowrap;
  }
  .lose p {
    margin: 0;
  }
  dl {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem 3rem;
    margin: 0.75rem 0;
  }
  dt {
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  dd {
    margin: 0;
    font-size: 1.15rem;
  }
  small {
    display: block;
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  .samples {
    width: 100%;
    border-collapse: collapse;
  }
  .samples th,
  .samples td {
    padding: 0.6rem 0.75rem;
    border-bottom: 1px solid var(--line);
    font-weight: 400;
    text-align: left;
    vertical-align: top;
  }
  .samples thead th {
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  .system {
    overflow-wrap: anywhere;
  }
  .scans {
    white-space: nowrap;
  }
  .worth {
    font-variant-numeric: tabular-nums;
  }
  .more {
    margin-top: 1rem;
  }
  .more p {
    margin: 0.5rem 0 0;
  }
  @media (max-width: 700px) {
    .samples th,
    .samples td {
      padding-inline: 0.35rem;
      font-size: 0.9rem;
    }
  }
</style>
