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
    credits,
    fromArrival,
    lightYears,
    needsChanged,
    padText,
    rememberOptions,
    rememberSearch,
    rememberedOptions,
    rememberedSearch,
    tonnes,
    type SearchOptions,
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
    {/if}
    {#if answer.goods.length === 0}
      <p class="state-copy">Nothing is left to buy for this build.</p>
    {:else}
      <h4>Fewest stops</h4>
      {#if answer.stops.length === 0}
        <p class="state-copy" data-testid="haul-stops-none">
          No station in reach sells what is still to buy. Try 150 ly, a smaller
          pad, fewer limits, or showing old markets.
        </p>
      {:else}
        <ol class="haul-stops" data-testid="haul-stops">
          {#each answer.stops as stop (stop.station.market_id)}
            <li class:old={stop.station.old}>
              <strong>{stationTitle(stop.station)}</strong>
              <span>
                {place(stop.station)} · {padText(stop.station.largest_pad)} · {tonnes(
                  stop.tonnes,
                )}
              </span>
              <span>
                {stop.goods
                  .map(
                    (good) =>
                      `${good.name ?? good.symbol} ${tonnes(good.tonnes)}${good.short ? ' (all it has)' : ''}`,
                  )
                  .join(', ')}
              </span>
              <small>
                Market {ageText(stop.station.market_updated_at)}{stop.station
                  .old
                  ? ': may be out of date'
                  : ''}
              </small>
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

      <h4>By good</h4>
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
                      )}{#if seller.station.old}<small>may be out of date</small
                        >{/if}</td
                    >
                  </tr>
                {/each}
              {/if}
            {/each}
          </tbody>
        </table>
      </div>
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
  .haul-stops {
    display: grid;
    gap: 0.5rem;
    margin: 0;
    padding-left: 1.4rem;
  }
  .haul-stops li {
    display: grid;
    gap: 0.15rem;
  }
  .haul-stops span,
  .haul-stops small,
  .haul-sellers small {
    color: var(--text-muted);
  }
  .haul-sellers small {
    display: block;
    font-size: 0.8rem;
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
