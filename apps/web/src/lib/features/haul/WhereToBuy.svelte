<script lang="ts">
  // Where to buy what one build, or the builds the member has ticked taken
  // together, still need ("Haul — design", part 7): fixed stations near the
  // build with the goods in stock, read each night from Spansh's galaxy file.
  // As in Raven Colonial's market search, nothing is looked up until the
  // member presses Find stations, and the last answer for each build (and for
  // the ticked builds) is kept on the browser. Nothing is asked of another
  // site.
  import { untrack } from 'svelte';
  import { onDestroy } from 'svelte';
  import { goto } from '$app/navigation';
  import { Map as MapIcon } from '@lucide/svelte';
  import { ApiError } from '@ed-finder/api-client/core';
  import {
    getHaulSellers,
    getHaulSellersTogether,
    type AutocompleteSystem,
    type HaulCarrierPlace,
    type HaulOffer,
    type HaulPad,
    type HaulSellersAnswer,
    type HaulTable,
  } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';
  import CopyText from '$lib/components/CopyText.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import ReferenceSystemCombobox from '$lib/features/home/ReferenceSystemCombobox.svelte';
  import { parseId64 } from '$lib/domain/id64';
  import { mapHref } from '$lib/features/map/map-href';
  import { whereToBuyFrom } from '$lib/galaxy-map/where-to-buy';
  import { carrierName, carrierSystem } from './carrier-where';
  import { keepStations } from './kept-stations';
  import {
    ARRIVAL_CHOICES,
    ageText,
    arrivalText,
    asOf,
    coverText,
    credits,
    fromArrival,
    lightSeconds,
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
    type SearchMemory,
    type SearchOptions,
    type StationOrder,
  } from './haul';

  // `marketId` is empty for the builds the member has ticked together, which
  // are then `counted`, by market number. `memory` names the search this
  // browser keeps: the build's own, the ticked builds', or a carrier load's.
  let {
    marketId,
    needs,
    counted = [],
    memory,
    carriers = [],
  }: {
    marketId: number | null;
    needs: HaulTable;
    counted?: readonly number[];
    memory?: SearchMemory;
    /** The member's own carriers, to search near one. */
    carriers?: readonly HaulCarrierPlace[];
  } = $props();

  const together = $derived(marketId === null);
  const kept = untrack(() =>
    rememberedSearch<HaulSellersAnswer>(memory ?? marketId ?? 'together'),
  );
  let options = $state<SearchOptions>(rememberedOptions());
  let near = $state<AutocompleteSystem | null>(null);
  // The box reads what is chosen when it is made, so choosing a carrier's
  // system for it makes it anew.
  let nearPicks = $state(0);
  // Only where the site knows the place can it search near it.
  const placed = $derived(carriers.filter((one) => one.place));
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
  // The stations whose goods are shut, by market number: every station's
  // goods are written out on its row until the member shuts them.
  let open = $state<Record<number, boolean>>({});
  // The criteria are open until a search has been made.
  let criteriaOpen = $state(untrack(() => kept === null));
  // What is still to buy, named, at the top of the panel.
  const buying = $derived(needs.goods.filter((good) => good.to_buy > 0));
  const buyingT = $derived(buying.reduce((sum, good) => sum + good.to_buy, 0));
  const stations = $derived(
    answer !== null && Array.isArray(answer.stations)
      ? orderedStations(answer.stations, order)
      : [],
  );

  const everyOpen = $derived(
    stations.every((row) => open[row.station.market_id] !== false),
  );

  function showAll(shown: boolean): void {
    open = Object.fromEntries(
      stations.map((row) => [row.station.market_id, shown]),
    );
  }

  // The answer as the map takes it; null when there is nothing to show there.
  const forMap = $derived(
    answer && searchedAt && Array.isArray(answer.stations)
      ? whereToBuyFrom(answer, searchedAt, stale)
      : null,
  );

  /** Hands the map the answer that is on screen, so that it asks for nothing. */
  function showOnMap(): void {
    const account = $auth.user?.account_id;
    if (!forMap || !account) return;
    const search = memory ?? marketId ?? 'together';
    keepStations(account, search, forMap);
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- mapHref resolves the Map route
    void goto(mapHref(null, null, String(search)));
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

  function nearCarrier({ system_id64, place }: HaulCarrierPlace, name: string) {
    if (!system_id64 || !place) return;
    near = { id64: parseId64(system_id64), name, ...place };
    nearPicks += 1;
  }

  async function find(): Promise<void> {
    const mine = ++generation;
    const chosen = { ...options };
    rememberOptions(chosen);
    loading = true;
    problem = null;
    try {
      const asked = { ...chosen, nearId64: near ? String(near.id64) : null };
      const next =
        marketId === null
          ? await getHaulSellersTogether(counted, asked)
          : await getHaulSellers(marketId, asked);
      if (mine !== generation) return;
      answer = next;
      searchedAt = new Date().toISOString();
      notReady = false;
      rememberSearch(memory ?? marketId ?? 'together', {
        answer: next,
        searchedAt,
      });
      criteriaOpen = false;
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

  // The furthest the site looks for a good that nothing in reach sells.
  const FURTHEST_LY = 500;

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
      `Stations within ${found.radius_ly} ly of ${found.near_name ?? (together ? (found.system_name ?? 'your builds') : 'the build')}`,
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
  aria-label="Where to buy"
  data-testid="haul-where"
>
  {#snippet chipList()}
    <ul class="chips">
      {#each buying as good (good.symbol)}
        <li class="chip">
          <span>{good.name ?? good.symbol}</span>
          <strong>{tonnes(good.to_buy)}</strong>
        </li>
      {/each}
    </ul>
  {/snippet}
  {#if buying.length > 0}
    {#if answer === null}
      <div class="buying" data-testid="haul-buying">
        <h3>Still to buy</h3>
        {@render chipList()}
      </div>
    {:else}
      <!-- Once there is an answer, each station says what to take from it:
           the list shrinks to one line so the stations are the first thing seen. -->
      <details class="buying" data-testid="haul-buying">
        <summary
          >Still to buy: {buying.length}
          {buying.length === 1 ? 'good' : 'goods'}, {tonnes(buyingT)}</summary
        >
        {@render chipList()}
      </details>
    {/if}
  {/if}
  <details
    class="where-criteria"
    bind:open={criteriaOpen}
    data-testid="haul-criteria"
  >
    <summary>{answer === null ? 'Criteria' : 'Change criteria'}</summary>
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
        {#key nearPicks}
          <ReferenceSystemCombobox
            bind:selected={near}
            inputId={`haul-near-${marketId ?? 'together'}`}
            label={together
              ? 'Search near (leave empty for the system of the newest build you are counting)'
              : "Search near (leave empty for the build's system)"}
          />
        {/key}
        {#if placed.length}
          <div class="near-carriers">
            {#each placed as carrier (carrier.carrier_id)}
              {@const system = carrierSystem(carrier)}
              {#if system}
                <button
                  type="button"
                  class="secondary-button"
                  aria-pressed={String(near?.id64) === carrier.system_id64}
                  onclick={() => nearCarrier(carrier, system)}
                  data-testid={`haul-near-carrier-${carrier.carrier_id}`}
                  >Near {placed.length > 1
                    ? carrierName(carrier)
                    : 'your carrier'}, in {system}</button
                >
              {/if}
            {/each}
          </div>
        {/if}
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
  </details>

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
        : together
          ? "your builds' system"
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
        {together
          ? 'The builds you are counting, or what they need, have changed since;'
          : "This build's needs have changed since;"} press Find stations again.
      </p>
    {:else if beforeStations}
      <p role="status" data-testid="haul-where-before-stations">
        This search was made before stations were listed; press Find stations
        again.
      </p>
    {/if}
    {#if forMap}
      <Key onclick={showOnMap} data-testid="haul-show-on-map">
        {#snippet icon()}<MapIcon size={17} aria-hidden="true" />{/snippet}
        Show on map
      </Key>
    {:else if answer.stations?.length && !answer.places}
      <!-- Kept on this browser from before an answer said where its stations are. -->
      <p class="state-copy" data-testid="haul-no-map-yet">
        Press Find stations again to see these on the map.
      </p>
    {/if}
    {#if answer.goods.length === 0}
      <p class="state-copy">
        {together
          ? 'Nothing is left to buy for the builds you are counting.'
          : 'Nothing is left to buy for this build.'}
      </p>
    {:else}
      {#if answer.stops.length === 0}
        <p class="state-copy" data-testid="haul-stops-none">
          No station in reach sells what is still to buy. Try 150 ly, a smaller
          pad, fewer limits, or showing old markets.
        </p>
      {:else}
        <h3 class="result-heading">Fewest stops</h3>
        <p class="state-copy">
          These stations, nearest first, cover the most of what is still to buy.
        </p>
        <ol class="haul-stops" data-testid="haul-stops">
          {#each answer.stops as stop (stop.station.market_id)}
            <li class:old={stop.station.old}>
              <div class="stop-head">
                <strong>{stop.station.station_name}</strong>
                <span
                  >{stop.station.system_name ??
                    ''}{#if stop.station.system_name}<CopyText
                      text={stop.station.system_name}
                    />{/if}</span
                >
                <span>{place(stop.station)}</span>
                {#if stop.station.old}<small>may be out of date</small>{/if}
              </div>
              <ul class="chips">
                {#each stop.goods as good (good.symbol)}
                  <li class="chip" class:short={good.short}>
                    <span>{good.name ?? good.symbol}</span>
                    <strong>{tonnes(good.tonnes)}</strong>
                  </li>
                {/each}
              </ul>
            </li>
          {/each}
        </ol>
        {#if answer.not_covered.length > 0 && !answer.elsewhere?.length}
          <!-- An answer kept on this browser from before each good said
               where the rest of it can be had. -->
          <p class="state-copy" data-testid="haul-not-covered">
            Not covered by these stops:
            {answer.not_covered
              .map(
                (good) => `${good.name ?? good.symbol} ${tonnes(good.tonnes)}`,
              )
              .join(', ')}. Press Find stations again to see where they can be
            had.
          </p>
        {/if}
      {/if}
      {#if answer.elsewhere?.length}
        <!-- No good is left with nothing said about it: each one the stops
             do not cover says where the rest of it can be had, in reach or
             further out, or that nowhere within 500 ly sells it. -->
        <h3 class="result-heading">
          {answer.stops.length === 0 ? 'Further out' : 'Not at these stops'}
        </h3>
        <ul class="haul-elsewhere" data-testid="haul-elsewhere">
          {#each answer.elsewhere as one (one.symbol)}
            <li data-testid={`haul-elsewhere-${one.symbol}`}>
              <div class="elsewhere-head">
                <strong>{one.name ?? one.symbol}</strong>
                <span>{tonnes(one.tonnes)}</span>
                {#if one.sellers.length === 0}
                  <span class="none"
                    >No station within {FURTHEST_LY} ly sells it, with the pad and
                    limits you chose.</span
                  >
                {:else if (one.within_ly ?? 0) > answer.radius_ly}
                  <span class="none"
                    >None within {answer.radius_ly} ly. The nearest:</span
                  >
                {/if}
              </div>
              {#if one.sellers.length > 0}
                <ul class="chips">
                  {#each one.sellers as seller (seller.station.market_id)}
                    <li class="chip" class:short={!seller.enough}>
                      <span
                        >{stationTitle(
                          seller.station,
                        )}{#if seller.station.system_name}<CopyText
                            text={seller.station.system_name}
                          />{/if} · {place(seller.station)}</span
                      >
                      <strong>{tonnes(seller.supply)} in stock</strong>
                      {#if seller.station.old}<small>may be out of date</small
                        >{/if}
                    </li>
                  {/each}
                </ul>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}

      {#if stations.length > 0}
        <div class="stations-head">
          <h3 class="result-heading">Stations</h3>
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
          <button
            type="button"
            class="secondary-button"
            onclick={() => showAll(!everyOpen)}
            data-testid="haul-toggle-all"
            >{everyOpen ? 'Collapse all' : 'Expand all'}</button
          >
        </div>
        <p class="state-copy">
          Each station lists what it has of what you still need, and how much.
          Goods it has enough of are bright; goods it only has some of are dim.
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
                <th scope="col">Pad</th>
                <th scope="col">Matches</th>
                <th scope="col">System</th>
                <th scope="col">Distance</th>
                <th scope="col">Arrival</th>
                <th scope="col">Market</th>
              </tr>
            </thead>
            <tbody>
              {#each stations as row (row.station.market_id)}
                {@const id = row.station.market_id}
                <tr
                  class="station-row"
                  class:old={row.station.old}
                  data-testid={`haul-station-${id}`}
                >
                  <th scope="row">
                    <button
                      type="button"
                      class="station-toggle"
                      aria-expanded={open[id] !== false}
                      onclick={() => (open[id] = open[id] === false)}
                    >
                      <span aria-hidden="true"
                        >{open[id] !== false ? '▾' : '▸'}</span
                      >
                      {row.station.station_name}
                    </button>
                  </th>
                  <td title={padText(row.station.largest_pad)}
                    ><span class="pad">{row.station.largest_pad ?? '?'}</span
                    ></td
                  >
                  <td
                    >{matchesText(
                      row.matches,
                      answer.goods.length,
                    )}{#if row.partial > 0}<small
                        >and {row.partial} with some</small
                      >{/if}</td
                  >
                  <td
                    >{row.station.system_name ??
                      ''}{#if row.station.system_name}<CopyText
                        text={row.station.system_name}
                      />{/if}</td
                  >
                  <td>{lightYears(row.station.distance_ly)}</td>
                  <td>{lightSeconds(row.station.distance_to_arrival_ls)}</td>
                  <td
                    >{ageText(
                      row.station.market_updated_at,
                    )}{#if row.station.old}<small>may be out of date</small
                      >{/if}</td
                  >
                </tr>
                {#if open[id] !== false}
                  <tr
                    class="station-goods"
                    class:old={row.station.old}
                    data-testid={`haul-station-goods-${id}`}
                  >
                    <td colspan="7">
                      <ul class="chips">
                        {#each row.goods as good (good.symbol)}
                          <li
                            class="chip"
                            class:short={!good.enough}
                            title={`${credits(good.price)} each. ${coverText(good)}.`}
                          >
                            <span>{good.name ?? good.symbol}</span>
                            <strong>{tonnes(good.supply)}</strong>
                            <small>{credits(good.price)}</small>
                          </li>
                        {/each}
                      </ul>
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
  .where-to-buy h3 {
    margin: 0 0 0.4rem;
    color: var(--heading);
    font-size: 1.15rem;
  }
  /* The answers (the fewest stops, the stations) are headings at the same
     level as "Still to buy", straight under the panel's own heading, so no
     level is skipped; they keep the size they had as level-four headings. */
  .where-to-buy .result-heading {
    margin-top: 1.4rem;
  }
  .buying {
    margin-bottom: 1rem;
  }
  .buying summary {
    cursor: pointer;
  }
  .buying[open] summary {
    margin-bottom: 0.4rem;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .chip {
    display: inline-flex;
    align-items: baseline;
    gap: 0.4rem;
    padding: 0.15rem 0.6rem;
    border: 1px solid var(--number-line);
    border-radius: var(--radius-pill);
    background: var(--number-face);
    font-size: 0.85rem;
    white-space: nowrap;
  }
  .chip strong {
    color: var(--neon);
    font-variant-numeric: tabular-nums;
  }
  .chip small {
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  .chip.short,
  .chip.short strong {
    border-color: var(--line);
    background: none;
    color: var(--text-muted);
  }
  .where-criteria {
    margin-bottom: 1rem;
  }
  .where-criteria summary {
    width: fit-content;
    cursor: pointer;
    color: var(--neon);
    margin-bottom: 0.6rem;
  }
  /* What to look for, sunk into the panel, with its one main key last. */
  .where-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem 1.4rem;
    margin-bottom: 0.75rem;
    padding: 0.85rem 1rem 1rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--well-face);
    font-size: 0.85rem;
  }
  .where-controls fieldset {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    border: none;
    margin: 0;
    padding: 0;
  }
  .where-controls label {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 2rem;
    cursor: pointer;
  }
  .where-controls input[type='checkbox'] {
    width: 1.1rem;
    height: 1.1rem;
  }
  .where-controls select {
    min-height: 2.6rem;
    padding: 0 0.7rem;
  }
  .where-near {
    flex: 1 1 18rem;
    max-width: 28rem;
  }
  .where-near :global(label) {
    display: block;
    min-height: 0;
    font-size: 0.78rem;
  }
  .near-carriers {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    margin-top: 0.5rem;
  }
  .near-carriers button {
    max-width: 100%;
    margin: 0;
    font-size: 0.8rem;
    text-align: left;
  }
  .where-controls legend {
    float: left;
    margin-right: 0.35rem;
    color: var(--text-muted);
  }
  .where-controls .primary-button {
    margin-left: auto;
  }
  .haul-stops {
    display: grid;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    counter-reset: stop;
    list-style: none;
  }
  /* Each stop on a plate of its own, with its number on it. */
  .haul-stops > li {
    position: relative;
    padding: 0.7rem 0.9rem 0.8rem 3.2rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--row-face);
    counter-increment: stop;
  }
  .haul-stops > li::before {
    content: counter(stop);
    position: absolute;
    top: 0.45rem;
    left: 1rem;
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1.8rem;
    font-weight: 700;
    line-height: 1.1;
  }
  .stop-head strong {
    font-family: var(--font-hud);
    font-size: 1.1rem;
  }
  .haul-elsewhere {
    display: grid;
    gap: 0.6rem;
    list-style: none;
    margin: 0 0 1rem;
    padding: 0;
  }
  .haul-elsewhere .none {
    color: var(--text-dim);
  }
  .stop-head,
  .elsewhere-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.1rem 0.75rem;
    margin-bottom: 0.3rem;
  }
  .stop-head span,
  .stop-head small,
  .elsewhere-head span,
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
  .stations-head .result-heading {
    margin: 0;
  }
  .stations-head [role='group'] {
    display: flex;
    gap: 0.35rem;
  }
  .haul-stations {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.85rem;
    font-variant-numeric: tabular-nums;
  }
  .haul-stations th,
  .haul-stations td {
    padding: 0.4rem 0.6rem;
    border-bottom: 1px solid var(--line);
    text-align: left;
    vertical-align: top;
  }
  .haul-stations thead th {
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  .haul-stations .station-row th,
  .haul-stations .station-row td {
    border-bottom: none;
    padding-bottom: 0.15rem;
  }
  .haul-stations .station-goods td {
    padding-top: 0.15rem;
    padding-left: 1.5rem;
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
  .pad {
    display: inline-block;
    min-width: 1.4rem;
    padding: 0 0.3rem;
    border: 1px solid var(--line);
    border-radius: 0.25rem;
    text-align: center;
    font-size: 0.85rem;
  }
  .haul-by-good {
    margin-top: 1.25rem;
  }
  .haul-by-good summary {
    cursor: pointer;
    font-weight: 600;
  }
  .old {
    opacity: 0.78;
  }
  .haul-sellers {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.85rem;
    font-variant-numeric: tabular-nums;
  }
  .haul-sellers th,
  .haul-sellers td {
    padding: 0.4rem 0.6rem;
    border-bottom: 1px solid var(--line);
    text-align: left;
    vertical-align: top;
  }
  .haul-sellers thead th {
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  .haul-sellers .none {
    color: var(--text-muted);
  }
</style>
