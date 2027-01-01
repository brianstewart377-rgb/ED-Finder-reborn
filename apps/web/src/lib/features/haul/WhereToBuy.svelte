<script lang="ts">
  // Where to buy what one build, or the builds the member has ticked taken
  // together, still need ("Haul — design", part 7): fixed stations near the
  // build with the goods in stock, read each night from Spansh's galaxy file.
  // It looks by itself when its panel is opened, with the options picked last,
  // unless what it found a few minutes ago still holds, or its stops are under
  // way. The last answer for each build (and for the ticked builds) is kept on
  // the browser. Nothing is asked of another site.
  import { figure } from '$lib/words/figures';
  import { onDestroy, tick, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { Map as MapIcon } from '@lucide/svelte';
  import { ApiError } from '@ed-finder/api-client/core';
  import {
    getHaulSellers,
    getHaulSellersOfGoods,
    getHaulSellersTogether,
    type AutocompleteSystem,
    type HaulBuild,
    type HaulCarrier,
    type HaulCarrierPlace,
    type HaulCommanderHold,
    type HaulOffer,
    type HaulPad,
    type HaulSellersAnswer,
    type HaulTable,
    type RouteStop,
  } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';
  import CopyText from '$lib/components/CopyText.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import ReferenceSystemCombobox from '$lib/features/home/ReferenceSystemCombobox.svelte';
  import { parseId64 } from '$lib/domain/id64';
  import { mapHref } from '$lib/features/map/map-href';
  import { whereToBuyFrom } from '$lib/galaxy-map/where-to-buy';
  import { carrierName, carrierSystem } from './carrier-where';
  import {
    createMyRoute,
    isBringTo,
    sameStops,
    stopsOf,
  } from '$lib/features/route/my-route.svelte';
  import { withGoods } from '$lib/features/route/load-and-bring';
  import NextInEdmc from '$lib/features/route/NextInEdmc.svelte';
  import { fromTheSearch } from './in-order';
  import { createInOrder } from './in-order.svelte';
  import { keepStations, keptStations, renewStations } from './kept-stations';
  import LongFlight from './LongFlight.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import OwnPort from './OwnPort.svelte';
  import { endsAtSite, pickEnd } from './picked-ends';
  import { stationAge, stationPlace } from './station-words';
  import { flyersOf, isFlown } from './share-out';
  import StopsForWhom from './StopsForWhom.svelte';
  import {
    ARRIVAL_CHOICES,
    arrivalText,
    asOf,
    coverText,
    credits,
    furtherOutText,
    fewerStopsText,
    lightSeconds,
    lightYears,
    marketText,
    matchesText,
    needsChanged,
    orderedStations,
    padOrLarger,
    padText,
    rememberOptions,
    rememberSearch,
    rememberedOptions,
    rememberedSearch,
    shorterFlightsText,
    tonnes,
    type SearchMemory,
    type SearchOptions,
    type StationOrder,
  } from './haul';
  import { siteSaid } from './site-said';

  // `marketId` is empty for the builds the member has ticked together, which
  // are then `counted`, by market number. `memory` names the search this
  // browser keeps: the build's own, the ticked builds', or a carrier load's.
  let {
    marketId,
    needs,
    counted = [],
    memory,
    listed = null,
    carriers = [],
    tell = null,
    bringTo = () => [],
    holds = null,
    rooms = [],
    alone = false,
    shown = false,
  }: {
    marketId: number | null;
    needs: HaulTable;
    counted?: readonly number[];
    memory?: SearchMemory;
    /** Set when some of it is only planned: the site has no list of its own
     * to look up, so it is given the goods in `needs`, for this system. */
    listed?: { system: string | null } | null;
    /** The member's own carriers, to search near one. */
    carriers?: readonly HaulCarrierPlace[];
    /** The one shared build this is about: see StopsToSend. */
    tell?: { build: HaulBuild; ontold: () => void | Promise<void> } | null;
    /** Where what is bought at the stops of an answer goes. */
    bringTo?: (answer: HaulSellersAnswer) => readonly RouteStop[];
    /** What each commander's ship holds. */
    holds?: readonly HaulCommanderHold[] | null;
    /** What is on the member's carriers, and what those can hold. */
    rooms?: readonly HaulCarrier[] | null;
    /** It is a load for one carrier: two commanders do not share it out. */
    alone?: boolean;
    /** Whether its panel is open: nothing is looked up while it is shut. */
    shown?: boolean;
  } = $props();

  const together = $derived(
    marketId === null && !String(memory).startsWith('plan'),
  );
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
  const mayLookAgain = $derived(!loading && (stale || beforeStations));
  let order = $state<StationOrder>('goods');
  // The stations whose goods are shut, by market number: every station's
  // goods are written out on its row until the member shuts them.
  let open = $state<Record<number, boolean>>({});
  // The options are open when there is no answer and none on its way.
  let optionsOpen = $state(untrack(() => kept === null && !shown));
  // What is still to buy, named, at the top of the panel.
  const buying = $derived(needs.goods.filter((good) => good.to_buy > 0));
  const buyingT = $derived(buying.reduce((sum, good) => sum + good.to_buy, 0));
  const stations = $derived(
    answer !== null && Array.isArray(answer.stations)
      ? orderedStations(answer.stations, order)
      : [],
  );

  // Whether a player has looked at any of them since the night's markets came in.
  const live = $derived(
    [
      ...(answer?.stops ?? []),
      ...(answer?.stations ?? []),
      ...(answer?.goods ?? []).flatMap((good) => good.sellers),
    ].some(({ station }) => station.live),
  );
  const everyOpen = $derived(
    stations.every((row) => open[row.station.market_id] !== false),
  );

  function showAll(shown: boolean): void {
    open = Object.fromEntries(
      stations.map((row) => [row.station.market_id, shown]),
    );
  }

  // What other stops would do about a very long flight in; not once the needs
  // it was worked out for have changed.
  const shorter = $derived(
    answer?.shorter_flights && !stale ? shorterFlightsText(answer) : null,
  );
  // Fewer stops that the site found and did not give; as long as that holds.
  const fewer = $derived(answer && !stale ? fewerStopsText(answer) : null);
  let stopsHeading = $state<HTMLElement>();

  /** Hands the map the answer that is on screen, so that it asks for nothing. */
  function showOnMap(): void {
    const account = $auth.user?.account_id;
    if (!forMap || !account) return;
    const search = memory ?? marketId ?? 'together';
    keepStations(account, search, forMap);
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- mapHref resolves the Map route
    void goto(mapHref(null, null, String(search)));
  }

  function nearCarrier({ system_id64, place }: HaulCarrierPlace, name: string) {
    if (!system_id64 || !place) return;
    near = { id64: parseId64(system_id64), name, ...place };
    nearPicks += 1;
  }

  /** Looks again as the answer on screen was looked for, but with no station
   *  further than `limit` from its star. It is for this one search: the
   *  options kept for the next are the member's own. */
  async function findWithin(limit: number): Promise<void> {
    if (!answer) return;
    options = {
      pad: answer.pad as HaulPad,
      reach: answer.radius_ly === 150 ? 150 : 50,
      cheapestFirst: answer.cheapest_first,
      hideOld: answer.hide_old,
      onlyEnough: answer.only_enough,
      noSurface: answer.no_surface,
      maxArrivalLs: limit,
    };
    nearAsFound();
    await find(false);
    await tick();
    // The button that was pressed is gone with the flight it was about.
    if (!shorter) stopsHeading?.focus();
  }

  async function find(remember = true): Promise<void> {
    const mine = ++generation;
    const chosen = { ...options };
    if (remember) rememberOptions(chosen);
    loading = true;
    problem = null;
    try {
      const asked = { ...chosen, nearId64: near ? String(near.id64) : null };
      const next = listed
        ? await getHaulSellersOfGoods(needs.goods, listed.system, asked)
        : marketId === null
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
      optionsOpen = false;
    } catch (cause) {
      if (mine !== generation) return;
      if (cause instanceof ApiError && cause.status === 503) notReady = true;
      else problem = siteSaid(cause);
      if (answer === null) optionsOpen = true;
    } finally {
      if (mine === generation) loading = false;
    }
  }

  onDestroy(() => {
    generation += 1;
  });

  // The furthest the site looks for a good that nothing in reach sells.
  const FURTHEST_LY = 500;

  /** How long what was found holds, for a panel that is opened again. The
   * markets are read once a night, and what players see at them comes in
   * between. */
  const HOLDS_MS = 10 * 60_000;
  /** And how long it is looked near the same place again, where that is not the
   * build's own. */
  const NEAR_HOLDS_MS = 24 * 60 * 60_000;

  /** The search on screen, made again: from the system it was measured from,
   * which may be one that the box no longer names. */
  function nearAsFound(): void {
    if (!answer) return;
    const { near_id64: id, near_name: name, places } = answer;
    if (String(near?.id64 ?? '') === (id ?? '')) return;
    const at = id ? places?.[id] : undefined;
    near = id && name && at ? { id64: parseId64(id), name, ...at } : null;
    nearPicks += 1;
  }

  // The shops of the answer on screen, in EDMC and not all behind the member:
  // others must not take their place while they are being flown. Where the
  // goods go is left out: a carrier may have jumped since.
  const route = createMyRoute();
  // The stops in the order of the shortest way, for one who shops alone. This is
  // what is shown, sent and handed to the map.
  const ways = createInOrder({
    route,
    get carriers() {
      return carriers;
    },
    get holds() {
      return holds;
    },
    get rooms() {
      return rooms;
    },
    get needs() {
      return needs;
    },
    get load() {
      return alone;
    },
    get open() {
      return shown;
    },
  });
  const atSite = (fid: string | null) => endsAtSite(searchedAt, fid);
  const whole = $derived(
    answer?.stops
      ? ways.of(answer, bringTo(answer), null, { atSite: atSite(null) })
      : null,
  );
  // The answer as the map takes it; null when there is nothing to show there.
  const forMap = $derived.by(() => {
    if (!whole || !searchedAt || !Array.isArray(whole.answer.stations))
      return null;
    const buying = whereToBuyFrom(whole.answer, searchedAt, stale, whole.legs);
    return (
      buying && {
        ...buying,
        // Where the list ends, as it is shown and sent: that need not be a site.
        then: whole.bringTo.map(
          ({ system_id64, system, market_id, station }) => ({
            id64: system_id64,
            name: system,
            market: market_id ?? null,
            station: station ?? null,
          }),
        ),
        shopper: whole.shops,
      }
    );
  });
  /** For this search alone: the next one starts from the rule again. */
  function pickTheEnd(fid: string | null, site: boolean): void {
    pickEnd(searchedAt, fid, site);
    // Where the map has this search already, it is not to go another way.
    const kept = keptStations();
    if (forMap && kept?.buying.searchedAt === searchedAt)
      renewStations({ ...kept, buying: forMap });
  }

  /** One station of the many, for whoever would rather buy there. */
  const buyAt = (
    station: HaulOffer,
    goods: readonly { symbol: string; name?: string | null; tonnes: number }[],
  ): RouteStop => ({
    system_id64: station.system_id64,
    system: station.system_name ?? `System ${station.system_id64}`,
    words: withGoods(
      `Buy at ${station.station_name}`,
      goods
        .filter((good) => good.tonnes > 0)
        .map((good) => ({ ...good, name: good.name ?? good.symbol })),
    ),
  });
  const flyers = $derived(alone ? null : flyersOf(route.commanders, holds));
  const underWay = $derived.by(() => {
    const found = whole?.answer;
    if (!found) return false;
    if (flyers && isFlown(found.stops, route.routes, flyers)) return true;
    const shops = stopsOf(found);
    return route.routes.some(
      (one) =>
        one.done < one.stops.length &&
        sameStops(
          { stops: one.stops.filter((stop) => !isBringTo(stop)) },
          shops,
        ),
    );
  });

  // Once for each time the panel is opened, and not before it is known what is
  // in EDMC: on a page that is loaded afresh that is still being asked.
  let looked = false;
  $effect(() => {
    if (!shown) {
      looked = false;
      return;
    }
    if (looked || route.asking) return;
    looked = true;
    untrack(() => {
      const age = Date.now() - Date.parse(searchedAt ?? '');
      const holds =
        answer?.position_known && !stale && !beforeStations && age < HOLDS_MS;
      if (loading || holds || underWay || buying.length === 0) return;
      // After a day the place the last search was measured from says nothing
      // any more: a carrier has moved on.
      if (age < NEAR_HOLDS_MS) nearAsFound();
      void find(false);
    });
  });

  /** "14:02 today", where "as of" would not read. */
  const when = (stamp: string): string => asOf(stamp).replace(/^as of /u, '');

  /** What the answer was searched with, in words. */
  function searchedWith(found: HaulSellersAnswer): string {
    const parts = [
      `Stations within ${found.radius_ly} ly of ${found.near_name ?? (together ? (found.system_name ?? 'your builds') : 'the build')}`,
      `with ${padOrLarger(found.pad)}`,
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
    bind:open={optionsOpen}
    data-testid="haul-criteria"
  >
    <summary>{answer === null ? 'Options' : 'Change options'}</summary>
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
                : `Up to ${figure(choice)} ls`}</option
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
              ? 'Search near (leave empty for the system of the newest ticked build)'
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
    {#if loading || (shown && route.asking)}
      <p role="status" data-testid="haul-where-looking">
        Looking for stations…
      </p>
    {:else if !notReady && !problem && !shown}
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
    <p class="summary" aria-live="polite" data-testid="haul-where-summary">
      {searchedWith(answer)}
      <small
        >Markets from
        <a href="https://spansh.co.uk" target="_blank" rel="noopener noreferrer"
          >Spansh</a
        >{#if answer.markets_as_of}, read {when(answer.markets_as_of)}{/if}{live
          ? ', and from players since'
          : ''}.{searchedAt ? ` You searched ${when(searchedAt)}.` : ''}</small
      >
    </p>
    {#if loading}
      <p role="status" data-testid="haul-where-again">Looking again…</p>
    {:else if stale}
      <p role="status" data-testid="haul-where-stale">
        {together
          ? 'The ticked builds, or what they need, have changed since.'
          : "This build's needs have changed since."}
        {#if underWay}The stops in EDMC are as you sent them. Look again for new
          ones once what is on board has been brought: until then it counts as
          still to buy.{/if}
      </p>
    {:else if beforeStations}
      <p role="status" data-testid="haul-where-before-stations">
        This search was made before stations were listed.
      </p>
    {/if}
    {#if forMap || mayLookAgain}
      <div class="of-the-search">
        {#if mayLookAgain}
          <Key
            onclick={() => {
              nearAsFound();
              void find(false);
            }}
            data-testid="haul-look-again">Look again</Key
          >
        {/if}
        {#if forMap}
          <Key onclick={showOnMap} data-testid="haul-show-on-map">
            {#snippet icon()}<MapIcon size={17} aria-hidden="true" />{/snippet}
            Show on map
          </Key>
        {/if}
      </div>
    {/if}
    {#if !forMap && answer.stations?.length && !answer.places}
      <!-- Kept on this browser from before an answer said where its stations are. -->
      <p class="state-copy" data-testid="haul-no-map-yet">
        Press Find stations again to see these on the map.
      </p>
    {/if}
    {#if answer.goods.length === 0}
      <p class="state-copy">
        {together
          ? 'Nothing is left to buy for the ticked builds.'
          : 'Nothing is left to buy for this build.'}
      </p>
    {:else}
      {#if answer.stops.length === 0}
        <p class="state-copy" data-testid="haul-stops-none">
          No station within {answer.radius_ly} ly sells what is still to buy. Try
          150 ly, a smaller pad, fewer limits, or showing old markets.
        </p>
      {:else}
        <h3 class="result-heading" tabindex="-1" bind:this={stopsHeading}>
          Fewest stops
        </h3>
        <p class="about">
          These stations cover the most of what is still to buy.
          {#if fewer}
            <strong data-testid="haul-fewer-stops">{fewer}</strong>
          {/if}
        </p>
        {#if shorter && answer.shorter_flights}
          {@const limit = answer.shorter_flights.max_arrival_ls}
          <div class="shorter" data-testid="haul-shorter-flights">
            <p>{shorter}</p>
            <Key
              disabled={loading}
              onclick={() => void findWithin(limit)}
              data-testid="haul-shorter-find"
              >{loading
                ? 'Looking…'
                : `Show stops up to ${lightSeconds(limit)}`}</Key
            >
          </div>
        {/if}
        {#if whole}<StopsForWhom
            {route}
            {answer}
            {whole}
            {ways}
            {atSite}
            onend={pickTheEnd}
            {flyers}
            {stale}
            {tell}
            {bringTo}
          />{/if}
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
                    >{furtherOutText(
                      one,
                      answer.radius_ly,
                      answer.cheapest_first,
                    )}</span
                  >
                {/if}
              </div>
              {#if one.sellers.length > 0}
                <ul class="sellers">
                  {#each one.sellers as seller (seller.station.market_id)}
                    <li class="seller" class:short={!seller.enough}>
                      <strong>{seller.station.station_name}</strong>
                      <OwnPort {answer} station={seller.station} />
                      {#if seller.station.system_name}<span
                          >{seller.station.system_name}<CopyText
                            text={seller.station.system_name}
                          /></span
                        >{/if}
                      <span
                        >{stationPlace(
                          seller.station,
                          fromTheSearch(answer, seller.station),
                        )}</span
                      >
                      <LongFlight ls={seller.station.distance_to_arrival_ls} />
                      <b
                        >{tonnes(seller.supply)} in stock{seller.enough
                          ? ''
                          : ' (not enough)'}</b
                      >
                      <small class:careful={seller.station.old}
                        >{stationAge(seller.station)}</small
                      >
                      <NextInEdmc
                        {route}
                        small
                        stop={buyAt(seller.station, [
                          {
                            ...one,
                            tonnes: Math.min(one.tonnes, seller.supply),
                          },
                        ])}
                      />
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
          <div class="keys" role="group" aria-label="Order the stations">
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
        <p class="about">
          What each has of what you still need. Bright: enough for all of it.
          Dim: only some. The distance is from {answer.near_name ??
            answer.system_name ??
            'the build'}.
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
                <th scope="col"><Term of="pads" label="Pad" /></th>
                <th scope="col"><Term of="enough-of" label="Enough of" /></th>
                <th scope="col">System</th>
                <th scope="col">Distance</th>
                <th scope="col"><Term of="ls" label="From the star" /></th>
                <th scope="col">Market</th>
              </tr>
            </thead>
            <tbody>
              {#each stations as row (row.station.market_id)}
                {@const id = row.station.market_id}
                <tr class="station-row" data-testid={`haul-station-${id}`}>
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
                    <OwnPort {answer} station={row.station} />
                  </th>
                  <td data-head="Pad" title={padText(row.station.largest_pad)}
                    ><span class="pad">{row.station.largest_pad ?? '?'}</span
                    ></td
                  >
                  <td data-head="Enough of"
                    >{matchesText(
                      row.matches,
                      answer.goods.length,
                    )}{#if row.partial > 0}<small
                        >and {row.partial} with some</small
                      >{/if}</td
                  >
                  <td data-head="System"
                    >{row.station.system_name ??
                      ''}{#if row.station.system_name}<CopyText
                        text={row.station.system_name}
                      />{/if}</td
                  >
                  <td data-head="Distance"
                    >{lightYears(row.station.distance_ly)}</td
                  >
                  <td data-head="From the star"
                    >{lightSeconds(row.station.distance_to_arrival_ls)}
                    <LongFlight ls={row.station.distance_to_arrival_ls} /></td
                  >
                  <td data-head="Market"
                    ><span class="age">{marketText(row.station)}</span
                    >{#if row.station.old}<small class="careful"
                        >may be out of date</small
                      >{/if}</td
                  >
                </tr>
                {#if open[id] !== false}
                  <tr
                    class="station-goods"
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
                      <NextInEdmc
                        {route}
                        small
                        stop={buyAt(row.station, row.goods)}
                      />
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
                    <td colspan="5" class="none"
                      >None within {answer.radius_ly} ly</td
                    >
                  </tr>
                {:else}
                  {#each good.sellers as seller, index (seller.station.market_id)}
                    <tr>
                      {#if index === 0}
                        <th scope="row" rowspan={good.sellers.length}
                          >{good.name ?? good.symbol}<small
                            >{tonnes(good.to_buy)} to buy</small
                          ></th
                        >
                      {/if}
                      <td data-head="Station"
                        >{seller.station
                          .station_name}{#if seller.station.system_name},
                          {seller.station.system_name}{/if}<small
                          >{padText(seller.station.largest_pad)}</small
                        ><OwnPort {answer} station={seller.station} /></td
                      >
                      <td data-head="Distance"
                        >{stationPlace(
                          seller.station,
                          fromTheSearch(answer, seller.station),
                        )}
                        <LongFlight
                          ls={seller.station.distance_to_arrival_ls}
                        /></td
                      >
                      <td data-head="Price">{credits(seller.price)}</td>
                      <td data-head="In stock"
                        >{tonnes(seller.supply)}{seller.enough
                          ? ''
                          : ' (not enough)'}</td
                      >
                      <td data-head="Market"
                        ><span class="age">{marketText(seller.station)}</span
                        >{#if seller.station.old}<small class="careful"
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
  .of-the-search {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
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
  .result-heading:focus-visible {
    outline: 3px solid var(--focus);
    outline-offset: 2px;
  }
  .summary {
    margin: 0 0 0.75rem;
    line-height: 1.5;
  }
  .summary small {
    display: block;
    color: var(--text-muted);
    font-size: 0.82rem;
  }
  .about {
    margin: 0 0 0.6rem;
    color: var(--text-muted);
    font-size: 0.9rem;
    line-height: 1.45;
  }
  .careful {
    color: var(--warn);
  }
  /* Other stops, when one is a very long flight in: said once, with the key
     that looks for them. */
  .shorter {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
    margin-bottom: 0.6rem;
    padding: 0.6rem 0.8rem;
    border: 1px solid var(--warn);
    border-radius: var(--radius);
    background: var(--well-face);
  }
  .shorter p {
    flex: 1 1 16rem;
    margin: 0;
    font-size: 0.9rem;
    line-height: 1.45;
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
  /* Each stop on a plate of its own, with its number on it. */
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
  .elsewhere-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.1rem 0.75rem;
    margin-bottom: 0.3rem;
  }
  .elsewhere-head span,
  .haul-sellers small,
  .haul-stations small {
    color: var(--text-muted);
  }
  .haul-sellers small.careful,
  .haul-stations small.careful {
    color: var(--warn);
  }
  /* Somewhere else to buy one good: a station to a line, or over a few on a
     phone, never wider than the panel. */
  .sellers {
    display: grid;
    gap: 0.35rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .seller {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.1rem 0.75rem;
    padding: 0.45rem 0.7rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--row-face);
    font-size: 0.88rem;
  }
  .seller > span:not([data-long-flight]),
  .seller small {
    color: var(--text-muted);
  }
  .seller small {
    font-size: 0.8rem;
  }
  .seller small.careful {
    color: var(--warn);
  }
  .seller b {
    color: var(--number);
    font-variant-numeric: tabular-nums;
  }
  .seller.short b {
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
  .stations-head .keys {
    display: flex;
    gap: 0.35rem;
  }
  .stations-head button {
    min-height: 2.25rem;
    margin: 0;
    padding: 0.3rem 0.8rem;
    font-size: 0.82rem;
  }
  .stations-head + .about {
    margin-top: 0.5rem;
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
  .age,
  .haul-sellers td[data-head='Price'] {
    white-space: nowrap;
  }
  /* Under its distance, so that the column is no wider than the mark. */
  :is(.haul-stations, .haul-sellers) td :global([data-long-flight]) {
    display: block;
    width: fit-content;
    margin-top: 0.1rem;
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
  /* Where seven columns do not fit, each station is a card: its name, then its
     figures in twos, each under the heading of its column. */
  @media (max-width: 47.5rem) {
    .haul-stations,
    .haul-stations tbody,
    .haul-sellers,
    .haul-sellers tbody {
      display: block;
    }
    .haul-stations thead,
    .haul-sellers thead {
      display: none;
    }
    .haul-stations .station-row,
    .haul-sellers tbody tr {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0.35rem 0.6rem;
      padding: 0.6rem 0 0.35rem;
    }
    .haul-stations tbody :is(th, td),
    .haul-sellers tbody :is(th, td),
    .haul-stations .station-goods td {
      min-width: 0;
      padding: 0;
      border-bottom: none;
      overflow-wrap: anywhere;
    }
    .haul-stations .station-row :is(th, td) {
      padding: 0;
    }
    :is(.haul-stations, .haul-sellers) th[scope='row'] {
      grid-column: 1 / -1;
      font-size: 0.95rem;
    }
    :is(.haul-stations, .haul-sellers) td[data-head]::before {
      content: attr(data-head);
      display: block;
      color: var(--text-muted);
      font-size: 0.75rem;
    }
    .haul-stations .station-goods {
      display: block;
      padding-bottom: 0.6rem;
      border-bottom: 1px solid var(--line);
    }
    .haul-stations .station-goods td,
    .haul-sellers .none {
      display: block;
    }
    .haul-sellers .none {
      grid-column: 1 / -1;
    }
    .haul-sellers tbody tr {
      padding-bottom: 0.6rem;
      border-bottom: 1px solid var(--line);
    }
    .haul-sellers td[data-head='Station'] {
      grid-column: 1 / -1;
    }
  }
</style>
