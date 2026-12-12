<script lang="ts">
  // Where to buy what one build still needs ("Haul — design", part 7):
  // fixed stations near the build with the goods in stock, read each night
  // from Spansh's galaxy file. As in Raven Colonial's market search, nothing
  // is looked up until the member presses Find stations, and the last answer
  // for each build is kept on the browser. Nothing is asked of another site.
  import { untrack } from 'svelte';
  import { onDestroy } from 'svelte';
  import { ApiError } from '@ed-finder/api-client/core';
  import {
    getHaulSellers,
    type AutocompleteSystem,
    type HaulOffer,
    type HaulPad,
    type HaulSellersAnswer,
    type HaulTable,
  } from '$lib/api/client';
  import ReferenceSystemCombobox from '$lib/features/home/ReferenceSystemCombobox.svelte';
  import {
    ARRIVAL_CHOICES,
    ageText,
    arrivalText,
    asOf,
    coverText,
    credits,
    fromArrival,
    lightYears,
    matchesText,
    needsChanged,
    orderedStations,
    padText,
    rememberOptions,
    rememberSearch,
    rememberedOptions,
    rememberedSearch,
    tonnes,
    type SearchOptions,
    type StationOrder,
  } from './haul';

  let { marketId, needs }: { marketId: number; needs: HaulTable } = $props();

  const kept = untrack(() => rememberedSearch<HaulSellersAnswer>(marketId));
  let options = $state<SearchOptions>(rememberedOptions());
  let near = $state<AutocompleteSystem | null>(null);
  let answer = $state<HaulSellersAnswer | null>(kept?.answer ?? null);
  let searchedAt = $state<string | null>(kept?.searchedAt ?? null);
  let loading = $state(false);
  let notReady = $state(false);
  let problem = $state<string | null>(null);
  let generation = 0;

  const PADS: readonly HaulPad[] = ['S', 'M', 'L'];
  const stale = $derived(
    answer !== null &&
      answer.position_known &&
      needsChanged(answer.goods, needs.goods),
  );
  // A search kept on this browser from before stations were listed has none.
  const beforeStations = $derived(
    answer !== null && answer.position_known && !Array.isArray(answer.stations),
  );
  let order = $state<StationOrder>('goods');
  // The stations whose goods are open, by market number.
  let open = $state<Record<number, boolean>>({});
  const stations = $derived(
    answer !== null && Array.isArray(answer.stations)
      ? orderedStations(answer.stations, order)
      : [],
  );

  function showAll(shown: boolean): void {
    open = Object.fromEntries(
      stations.map((row) => [row.station.market_id, shown]),
    );
  }

  function explain(cause: unknown): string {
    if (cause instanceof ApiError) {
      const detail =
        cause.body && typeof cause.body === 'object' && 'detail' in cause.body
          ? (cause.body as { detail: unknown }).detail
          : null;
      if (typeof detail === 'string') return detail;
      return 'The site could not be reached. Try again in a minute.';
    }
    return cause instanceof Error ? cause.message : String(cause);
  }

  async function find(): Promise<void> {
    const mine = ++generation;
    const chosen = { ...options };
    rememberOptions(chosen);
    loading = true;
    problem = null;
    try {
      const next = await getHaulSellers(marketId, {
        ...chosen,
        nearId64: near ? String(near.id64) : null,
      });
      if (mine !== generation) return;
      answer = next;
      searchedAt = new Date().toISOString();
      notReady = false;
      rememberSearch(marketId, { answer: next, searchedAt });
    } catch (cause) {
      if (mine !== generation) return;
      if (cause instanceof ApiError && cause.status === 503) notReady = true;
      else problem = explain(cause);
    } finally {
      if (mine === generation) loading = false;
    }
  }

  onDestroy(() => {
    generation += 1;
  });

  function place(station: HaulOffer): string {
    return [
      lightYears(station.distance_ly),
      fromArrival(station.distance_to_arrival_ls),
    ]
      .filter(Boolean)
      .join(' · ');
  }

  function stationTitle(station: HaulOffer): string {
    return station.system_name
      ? `${station.station_name}, ${station.system_name}`
      : station.station_name;
  }

  /** What the answer was searched with, in words. */
  function searchedWith(found: HaulSellersAnswer): string {
    const parts = [
      `Stations within ${found.radius_ly} ly of ${found.near_name ?? 'the build'}`,
      `with a ${padText(found.pad)} or bigger`,
    ];
    if (found.max_arrival_ls) parts.push(arrivalText(found.max_arrival_ls));
    if (found.no_surface) parts.push('not on a surface');
    if (found.only_enough) parts.push('with enough for all of a good');
    if (found.hide_old) parts.push('reported in the last 30 days');
    return `${parts.join(', ')}${found.cheapest_first ? ', cheapest first' : ''}.`;
  }
</script>

<section
  class="where-to-buy"
  aria-labelledby="where-to-buy-heading"
  data-testid="haul-where"
>
  <h3 id="where-to-buy-heading">Where to buy</h3>
  <form
    class="where-controls"
    onsubmit={(event) => {
      event.preventDefault();
      void find();
    }}
  >
    <fieldset>
      <legend>Your ship's pad</legend>
      {#each PADS as size (size)}
        <button
          type="button"
          class="secondary-button"
          aria-pressed={options.pad === size}
          onclick={() => (options.pad = size)}
          data-testid={`haul-pad-${size}`}>{size}</button
        >
      {/each}
    </fieldset>
    <fieldset>
      <legend>How far</legend>
      {#each [50, 150] as const as ly (ly)}
        <button
          type="button"
          class="secondary-button"
          aria-pressed={options.reach === ly}
          onclick={() => (options.reach = ly)}
          data-testid={`haul-reach-${ly}`}>{ly} ly</button
        >
      {/each}
    </fieldset>
    <label>
      From the star
      <select bind:value={options.maxArrivalLs} data-testid="haul-arrival">
        {#each ARRIVAL_CHOICES as choice (choice)}
          <option value={choice}
            >{choice === null
              ? 'Any distance'
              : `Up to ${choice.toLocaleString()} ls`}</option
          >
        {/each}
      </select>
    </label>
    <div class="where-near">
      <ReferenceSystemCombobox
        bind:selected={near}
        inputId={`haul-near-${marketId}`}
        label="Search near (leave empty for the build's system)"
      />
    </div>
    <label>
      <input
        type="checkbox"
        bind:checked={options.onlyEnough}
        data-testid="haul-only-enough"
      />
      Only stations with enough
    </label>
    <label>
      <input
        type="checkbox"
        bind:checked={options.noSurface}
        data-testid="haul-no-surface"
      />
      No surface ports or settlements
    </label>
    <label>
      <input
        type="checkbox"
        bind:checked={options.cheapestFirst}
        data-testid="haul-cheapest"
      />
      Cheapest first
    </label>
    <label>
      <input
        type="checkbox"
        bind:checked={options.hideOld}
        data-testid="haul-hide-old"
      />
      Hide markets over 30 days old
    </label>
    <button
      type="submit"
      class="primary-button"
      disabled={loading}
      data-testid="haul-find">{loading ? 'Looking…' : 'Find stations'}</button
    >
  </form>

  {#if notReady}
    <p role="status" data-testid="haul-where-not-ready">
      Where to buy is not ready on this site yet: the markets are read the night
      after it is switched on.
    </p>
  {:else if problem}
    <p role="alert" data-testid="haul-where-problem">{problem}</p>
  {/if}
  {#if answer === null}
    {#if !notReady && !problem && !loading}
      <p class="state-copy" data-testid="haul-where-start">
        Pick your options and press Find stations.
      </p>
    {/if}
  {:else if !answer.position_known}
    <p class="state-copy" data-testid="haul-where-unplaced">
      Haul does not know where {answer.near_id64
        ? 'that system'
        : "this build's system"} is yet, so it cannot find stations near it.
    </p>
  {:else}
    <p class="state-copy" aria-live="polite" data-testid="haul-where-summary">
      {searchedWith(answer)} Markets from
      <a href="https://spansh.co.uk" target="_blank" rel="noopener noreferrer"
        >Spansh</a
      >{#if answer.markets_as_of}, read {asOf(answer.markets_as_of)}{/if}; each
      one's age is shown.
      {#if searchedAt}You searched {asOf(searchedAt)}.{/if}
    </p>
    {#if stale}
      <p role="status" data-testid="haul-where-stale">
        This build's needs have changed since; press Find stations again.
      </p>
    {:else if beforeStations}
      <p role="status" data-testid="haul-where-before-stations">
        This search was made before stations were listed; press Find stations
        again.
      </p>
    {/if}
    {#if answer.goods.length === 0}
      <p class="state-copy">Nothing is left to buy for this build.</p>
    {:else}
      {#if answer.stops.length === 0}
        <p class="state-copy" data-testid="haul-stops-none">
          No station in reach sells what is still to buy. Try 150 ly, a smaller
          pad, fewer limits, or showing old markets.
        </p>
      {:else}
        <p class="stops-label">
          <strong>Fewest stops</strong>, nearest first, to cover the most of
          what is still to buy:
        </p>
        <ol class="haul-stops" data-testid="haul-stops">
          {#each answer.stops as stop (stop.station.market_id)}
            <li class:old={stop.station.old}>
              <strong>{stationTitle(stop.station)}</strong>
              <span>{tonnes(stop.tonnes)}</span>
              {#if stop.station.old}<small>may be out of date</small>{/if}
            </li>
          {/each}
        </ol>
        {#if answer.not_covered.length > 0}
          <p class="state-copy" data-testid="haul-not-covered">
            Not covered by these stops:
            {answer.not_covered
              .map(
                (good) => `${good.name ?? good.symbol} ${tonnes(good.tonnes)}`,
              )
              .join(', ')}.
          </p>
        {/if}
      {/if}

      {#if stations.length > 0}
        <div class="stations-head">
          <h4>Stations</h4>
          <div role="group" aria-label="Order the stations">
            <button
              type="button"
              class="secondary-button"
              aria-pressed={order === 'goods'}
              onclick={() => (order = 'goods')}
              data-testid="haul-order-goods">Most goods first</button
            >
            <button
              type="button"
              class="secondary-button"
              aria-pressed={order === 'near'}
              onclick={() => (order = 'near')}
              data-testid="haul-order-near">Nearest first</button
            >
          </div>
          <div role="group" aria-label="Show the goods">
            <button
              type="button"
              class="secondary-button"
              onclick={() => showAll(true)}
              data-testid="haul-open-all">Show every station's goods</button
            >
            <button
              type="button"
              class="secondary-button"
              onclick={() => showAll(false)}
              data-testid="haul-close-all">Hide them</button
            >
          </div>
        </div>
        <p class="state-copy">
          The stations that have the most of what is still to buy come first.
          Press a station to see its goods, prices and stock.
        </p>
        <div class="haul-table-scroll">
          <table
            class="haul-stations"
            data-testid="haul-stations"
            aria-label="Stations with what is still to buy"
          >
            <thead>
              <tr>
                <th scope="col">Station</th>
                <th scope="col">Goods it has enough of</th>
                <th scope="col">Tonnes it can supply</th>
                <th scope="col">Distance</th>
                <th scope="col">Market</th>
              </tr>
            </thead>
            <tbody>
              {#each stations as row (row.station.market_id)}
                {@const id = row.station.market_id}
                <tr
                  class:old={row.station.old}
                  data-testid={`haul-station-${id}`}
                >
                  <th scope="row">
                    <button
                      type="button"
                      class="station-toggle"
                      aria-expanded={open[id] === true}
                      onclick={() => (open[id] = !open[id])}
                    >
                      <span aria-hidden="true">{open[id] ? '▾' : '▸'}</span>
                      {row.station.station_name}
                    </button>
                    <small
                      >{row.station.system_name ?? ''}{row.station.system_name
                        ? ' · '
                        : ''}{padText(row.station.largest_pad)}</small
                    >
                  </th>
                  <td
                    >{matchesText(
                      row.matches,
                      answer.goods.length,
                    )}{#if row.partial > 0}<small
                        >and {row.partial} with some</small
                      >{/if}</td
                  >
                  <td>{tonnes(row.covered_t)}</td>
                  <td>{place(row.station)}</td>
                  <td
                    >{ageText(
                      row.station.market_updated_at,
                    )}{#if row.station.old}<small>may be out of date</small
                      >{/if}</td
                  >
                </tr>
                {#if open[id]}
                  <tr
                    class="station-goods"
                    class:old={row.station.old}
                    data-testid={`haul-station-goods-${id}`}
                  >
                    <td colspan="5">
                      <table class="haul-station-goods">
                        <thead>
                          <tr>
                            <th scope="col">Good</th>
                            <th scope="col">Price</th>
                            <th scope="col">In stock</th>
                            <th scope="col">It can supply</th>
                          </tr>
                        </thead>
                        <tbody>
                          {#each row.goods as good (good.symbol)}
                            <tr>
                              <th scope="row">{good.name ?? good.symbol}</th>
                              <td>{credits(good.price)}</td>
                              <td>{tonnes(good.supply)}</td>
                              <td class:short={!good.enough}
                                >{coverText(good)}</td
                              >
                            </tr>
                          {/each}
                        </tbody>
                      </table>
                    </td>
                  </tr>
                {/if}
              {/each}
            </tbody>
          </table>
        </div>
      {/if}

      <details class="haul-by-good" data-testid="haul-by-good">
        <summary>By good: the best five stations for each good</summary>
        <div class="haul-table-scroll">
          <table class="haul-sellers" data-testid="haul-sellers">
            <thead>
              <tr>
                <th scope="col">Good</th>
                <th scope="col">Station</th>
                <th scope="col">Distance</th>
                <th scope="col">Price</th>
                <th scope="col">In stock</th>
                <th scope="col">Market</th>
              </tr>
            </thead>
            <tbody>
              {#each answer.goods as good (good.symbol)}
                {#if good.sellers.length === 0}
                  <tr>
                    <th scope="row"
                      >{good.name ?? good.symbol}<small
                        >{tonnes(good.to_buy)} to buy</small
                      ></th
                    >
                    <td colspan="5" class="none">None in reach</td>
                  </tr>
                {:else}
                  {#each good.sellers as seller, index (seller.station.market_id)}
                    <tr class:old={seller.station.old}>
                      {#if index === 0}
                        <th scope="row" rowspan={good.sellers.length}
                          >{good.name ?? good.symbol}<small
                            >{tonnes(good.to_buy)} to buy</small
                          ></th
                        >
                      {/if}
                      <td
                        >{stationTitle(seller.station)}<small
                          >{padText(seller.station.largest_pad)}</small
                        ></td
                      >
                      <td>{place(seller.station)}</td>
                      <td>{credits(seller.price)}</td>
                      <td
                        >{tonnes(seller.supply)}{seller.enough
                          ? ''
                          : ' (not enough)'}</td
                      >
                      <td
                        >{ageText(
                          seller.station.market_updated_at,
                        )}{#if seller.station.old}<small
                            >may be out of date</small
                          >{/if}</td
                      >
                    </tr>
                  {/each}
                {/if}
              {/each}
            </tbody>
          </table>
        </div>
      </details>
    {/if}
  {/if}
</section>

<style>
  .where-to-buy {
    margin-top: 1.5rem;
  }
  .where-to-buy h3 {
    margin: 0 0 0.5rem;
  }
  .where-to-buy h4 {
    margin: 1rem 0 0.4rem;
  }
  .where-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem 1.25rem;
    margin-bottom: 0.75rem;
  }
  .where-controls fieldset {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    border: none;
    margin: 0;
    padding: 0;
  }
  .where-near {
    flex: 1 1 18rem;
    max-width: 28rem;
  }
  .where-controls legend {
    float: left;
    margin-right: 0.35rem;
    color: var(--text-muted);
  }
  .where-controls button[aria-pressed='true'] {
    border-color: var(--accent);
    color: var(--accent);
  }
  .stops-label {
    margin: 1rem 0 0.3rem;
  }
  .haul-stops {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem 1.5rem;
    margin: 0;
    padding-left: 1.4rem;
  }
  .haul-stops li {
    display: flex;
    flex-wrap: wrap;
    gap: 0.1rem 0.5rem;
  }
  .haul-stops span,
  .haul-stops small,
  .haul-sellers small,
  .haul-stations small {
    color: var(--text-muted);
  }
  .haul-sellers small,
  .haul-stations small {
    display: block;
    font-size: 0.8rem;
  }
  .stations-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1.25rem;
    margin-top: 1rem;
  }
  .stations-head h4 {
    margin: 0;
  }
  .stations-head [role='group'] {
    display: flex;
    gap: 0.35rem;
  }
  .stations-head button[aria-pressed='true'] {
    border-color: var(--accent);
    color: var(--accent);
  }
  .haul-stations,
  .haul-station-goods {
    width: 100%;
    border-collapse: collapse;
  }
  .haul-stations th,
  .haul-stations td,
  .haul-station-goods th,
  .haul-station-goods td {
    padding: 0.4rem 0.6rem;
    border-bottom: 1px solid var(--line);
    text-align: left;
    vertical-align: top;
  }
  .haul-stations thead th,
  .haul-station-goods thead th {
    color: var(--text-dim);
    font-size: 0.8rem;
    text-transform: uppercase;
  }
  .station-toggle {
    padding: 0;
    border: none;
    background: none;
    color: inherit;
    font: inherit;
    font-weight: 600;
    text-align: left;
    cursor: pointer;
  }
  .station-goods > td {
    padding-left: 1.5rem;
  }
  .haul-station-goods th {
    font-weight: normal;
  }
  .short {
    color: var(--text-muted);
  }
  .haul-by-good {
    margin-top: 1.25rem;
  }
  .haul-by-good summary {
    cursor: pointer;
    font-weight: 600;
  }
  .old {
    opacity: 0.55;
  }
  .haul-sellers {
    width: 100%;
    border-collapse: collapse;
  }
  .haul-sellers th,
  .haul-sellers td {
    padding: 0.4rem 0.6rem;
    border-bottom: 1px solid var(--line);
    text-align: left;
    vertical-align: top;
  }
  .haul-sellers thead th {
    color: var(--text-dim);
    font-size: 0.8rem;
    text-transform: uppercase;
  }
  .haul-sellers .none {
    color: var(--text-muted);
  }
</style>
