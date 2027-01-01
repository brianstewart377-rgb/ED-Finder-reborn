<script lang="ts">
  // Load by load: sites that are bigger than what a carrier has room for, or
  // the goods shared out between the member's carriers. How many loads there
  // are, and the one for each carrier now, with where to buy it. Worked out
  // anew from every reading of the game's own list (loads.ts).
  import { createQuery } from '@tanstack/svelte-query';
  import {
    getHaulSellersOfGoods,
    type HaulBuild,
    type HaulCarrier,
    type HaulCarrierPlace,
    type HaulCommanderHold,
    type HaulSellersAnswer,
    type HaulSellersOptions,
  } from '$lib/api/client';
  import { aboardAll } from './carrier-fit';
  import {
    carrierLabel,
    padOrLarger,
    rememberedOptions,
    togetherTable,
    tonnes,
  } from './haul';
  import LoadCard from './LoadCard.svelte';
  import { loadByLoad, toFill } from './loads';
  import { goodsKey, type LoadToBuy } from './load-to-buy';

  let {
    builds,
    carriers,
    mine,
    systemName,
    places,
    holds,
    shown,
    onwhere,
  }: {
    /** The sites it is for, all in one system. */
    builds: readonly HaulBuild[];
    /** The carriers to fill: one, or all of them. */
    carriers: readonly HaulCarrier[];
    /** All of the member's, in the page's order, for their names. */
    mine: readonly HaulCarrier[];
    systemName: string;
    places: readonly HaulCarrierPlace[];
    /** What each commander's ship holds. */
    holds: readonly HaulCommanderHold[];
    /** Whether the panel is open: nothing is looked up while it is shut. */
    shown: boolean;
    /** Opens Where to buy for one load. */
    onwhere?: (load: LoadToBuy) => void;
  } = $props();

  const table = $derived(togetherTable(builds));
  const system = $derived(
    builds.find((build) => build.system_id64)?.system_id64 ?? null,
  );
  // As the member last looked for stations: read again each time it opens.
  const options = $derived.by((): HaulSellersOptions => {
    void shown;
    return { ...rememberedOptions(), nearId64: null };
  });
  const goods = $derived(goodsKey(table.goods));
  const search = createQuery(() => ({
    notifyOnChangeProps: 'all' as const,
    queryKey: ['ed-finder', 'haul-loads', system, goods, options],
    queryFn: ({ signal }) =>
      getHaulSellersOfGoods(table.goods, system, options, signal),
    enabled: shown && goods !== '',
    // After a docking the loads stay on the screen until the new answer.
    placeholderData: (before: HaulSellersAnswer | undefined) => before,
    staleTime: 3_600_000,
    retry: false,
  }));
  const found = $derived(goods === '' ? null : (search.data ?? null));
  const settled = $derived(goods === '' || !search.isPending);
  const loads = $derived(
    settled
      ? loadByLoad(
          table.goods,
          found?.stops ?? [],
          carriers.flatMap((one) => toFill(one, aboardAll(one)) ?? []),
        )
      : null,
  );
  const names = $derived(
    new Map(table.goods.map((good) => [good.symbol, good.name ?? good.symbol])),
  );
  const several = $derived(carriers.length > 1);
  const byId = $derived(new Map(mine.map((one) => [one.carrier_id, one])));
  const label = (id: string): string => {
    const one = byId.get(id);
    return one ? carrierLabel(one, mine.indexOf(one)) : '';
  };
  const what = $derived(
    builds.length === 1 ? 'the site' : `all ${builds.length} sites`,
  );
</script>

<div class="loads" data-testid="haul-loads">
  <p class="count" role="status" data-testid="haul-loads-count">
    {#if loads === null}
      Working out the loads…
    {:else if loads.count === null}
      {several ? 'Your carriers are' : `${label(carriers[0].carrier_id)} is`} full
      of goods that {builds.length === 1 ? 'this site does' : 'these sites do'} not
      need, so nothing fits.
    {:else if loads.count === 0}
      Nothing is left to bring.
    {:else}
      <strong>{loads.count} {loads.count === 1 ? 'load' : 'loads'}</strong>
      to finish {what}{table.to_buy_t > 0
        ? `, with ${tonnes(table.to_buy_t)} to buy`
        : ''}.
    {/if}
  </p>
  {#if search.isError}
    <p class="problem" role="alert" data-testid="haul-loads-problem">
      The stations could not be looked up, so this is by tonnes alone.
      <button type="button" onclick={() => void search.refetch()}
        >Try again</button
      >
    </p>
  {:else if found && !found.position_known}
    <p class="problem" data-testid="haul-loads-unplaced">
      Haul does not know where {systemName} is yet, so it cannot find stations near
      it.
    </p>
  {/if}
  {#if loads && loads.now.length > 0}
    <div class="cards" class:several>
      {#each loads.now as load, index (load.id)}
        <LoadCard
          number={index + 1}
          {load}
          label={label(load.id)}
          carrier={byId.get(load.id)!}
          {names}
          {system}
          {systemName}
          what={builds.length === 1 ? 'the site' : 'the sites'}
          {options}
          place={places.find((one) => one.carrier_id === load.id) ?? null}
          {holds}
          lookUp={shown &&
            !search.isPlaceholderData &&
            found?.position_known === true}
          {onwhere}
        />
      {/each}
    </div>
  {/if}
  {#if found?.position_known}
    <p class="note" data-testid="haul-loads-searched">
      Stations within {found.radius_ly} ly of {systemName}, with {padOrLarger(
        found.pad,
      )}. What you choose in Where to buy counts here too.
    </p>
  {/if}
  <details class="how" data-testid="haul-loads-how">
    <summary>How this is worked out</summary>
    <p>
      A load is filled at the fewest stops, with the goods those sell most of.
      {#if several}Each good goes to one carrier where that is possible, so that
        nobody buys the same thing twice.{/if}
      What is aboard already is taken off. It starts again from the game's own list
      each time you dock at the site or the plugin sees your carrier's goods change,
      so Load 1 is always the next one.
    </p>
  </details>
</div>

<style>
  .loads {
    display: grid;
    gap: 0.9rem;
  }
  .loads p {
    margin: 0;
  }
  .count {
    padding: 0.85rem 1.1rem;
    border: 1px solid var(--number-line);
    border-radius: var(--radius);
    background: var(--number-face);
    box-shadow: var(--shadow-well);
    font-size: 1.05rem;
  }
  .count strong {
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1.7rem;
    line-height: 1;
    text-shadow: var(--number-glow);
  }
  .cards {
    display: grid;
    gap: 0.9rem;
  }
  /* Beside each other where the panel is wide enough for two. */
  .several {
    grid-template-columns: repeat(auto-fit, minmax(min(22rem, 100%), 1fr));
    align-items: start;
  }
  .problem {
    color: var(--warn);
  }
  .problem button {
    padding: 0;
    border: 0;
    background: none;
    color: var(--neon);
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }
  .note {
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  .how summary {
    width: fit-content;
    color: var(--neon);
    cursor: pointer;
  }
  .how p {
    margin-top: 0.5rem;
    color: var(--text-muted);
  }
</style>
