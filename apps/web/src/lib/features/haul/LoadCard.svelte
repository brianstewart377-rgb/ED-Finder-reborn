<script lang="ts">
  // One carrier's load: how much, at how many stops, and what to buy at each.
  import { createQuery } from '@tanstack/svelte-query';
  import {
    getHaulSellersOfGoods,
    type HaulCarrier,
    type HaulCarrierPlace,
    type HaulCommanderHold,
    type HaulSellersOptions,
  } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import { createMyRoute } from '$lib/features/route/my-route.svelte';
  import { carrierToBringTo } from './bring-to';
  import { aboardAll, carrierRoom } from './carrier-fit';
  import { jumpsTo } from './carrier-fuel';
  import CarrierFuelLine from './CarrierFuelLine.svelte';
  import GoodsToBuy from './GoodsToBuy.svelte';
  import { asOf, tonnes } from './haul';
  import { createInOrder } from './in-order.svelte';
  import { goodsKey, loadTable, type LoadToBuy } from './load-to-buy';
  import { carrierIsOld, type CarrierLoad } from './loads';
  import StopsToSend from './StopsToSend.svelte';

  let {
    number,
    load,
    label,
    carrier,
    names,
    system,
    systemName,
    what,
    options,
    place,
    holds,
    lookUp,
    onwhere,
  }: {
    number: number;
    load: CarrierLoad;
    /** The carrier's name on this page. */
    label: string;
    carrier: HaulCarrier;
    names: ReadonlyMap<string, string>;
    system: string | null;
    systemName: string;
    /** "the site", or "the sites". */
    what: string;
    options: HaulSellersOptions;
    place: HaulCarrierPlace | null;
    /** What each commander's ship holds. */
    holds: readonly HaulCommanderHold[];
    /** Whether to look for the stations. */
    lookUp: boolean;
    onwhere?: (load: LoadToBuy) => void;
  } = $props();

  const needs = $derived(loadTable(load.goods, names));
  const goods = $derived(goodsKey(needs.goods));
  // The load's own search: for no more than it takes, so that a nearer
  // station with enough for one load is found.
  const search = createQuery(() => ({
    notifyOnChangeProps: 'all' as const,
    queryKey: ['ed-finder', 'haul-loads', system, goods, options],
    queryFn: ({ signal }) =>
      getHaulSellersOfGoods(needs.goods, system, options, signal),
    enabled: lookUp && goods !== '',
    staleTime: 3_600_000,
    retry: false,
  }));
  const answer = $derived(goods === '' ? null : (search.data ?? null));
  const stops = $derived(answer?.stops.length ?? 0);
  const far = $derived(answer?.not_covered ?? []);
  const old = $derived(carrierIsOld(carrier.read_at));
  const notKnown = $derived(aboardAll(carrier) - carrier.counted_t);
  const jumps = $derived(jumpsTo(place?.distance_ly));
  const bringTo = $derived(carrierToBringTo(place));
  const route = createMyRoute();
  const ways = createInOrder({
    route,
    get carriers() {
      return place ? [place] : [];
    },
    get holds() {
      return holds;
    },
    get open() {
      return lookUp;
    },
  });
  const owner = $derived(
    route.commanders.find(
      (one) => one.commander_name === carrier.commander_name,
    )?.journal_fid,
  );
  const inOrder = $derived(answer && ways.of(answer, bringTo, owner));
</script>

<section
  class="load"
  aria-label={`Load ${number}, ${label}`}
  data-testid={`haul-load-${load.id}`}
>
  <h3>Load {number}: {label}</h3>
  <p class="sum" data-testid="haul-load-sum">
    {#if load.tonnes === 0}
      Nothing to buy: <strong>{tonnes(load.aboardT)}</strong> for {what} is aboard.
      Take it there.
    {:else}
      <strong>{tonnes(load.tonnes)}</strong> to buy{stops > 0
        ? ', '
        : ''}{#if stops > 0}<strong
          >{stops} {stops === 1 ? 'stop' : 'stops'}</strong
        >{/if}
    {/if}
  </p>
  <p class="room" class:old data-testid="haul-load-room">
    {tonnes(carrierRoom(carrier) ?? 0)} free{load.tonnes > 0 && load.aboardT > 0
      ? `, with ${tonnes(load.aboardT)} for ${what} aboard`
      : ''}{#if carrier.read_at}, {asOf(carrier.read_at)}{/if}.
    {#if notKnown > 0}Haul does not know what {tonnes(notKnown)} of its cargo is.{/if}
    {#if old}Open Carrier Management in the game to bring this up to date.{/if}
  </p>
  {#if load.tonnes > 0}
    {#if inOrder && stops > 0}
      <StopsToSend
        answer={inOrder.answer}
        order={inOrder.words}
        commander={carrier.commander_name}
        {bringTo}
      />
    {:else}
      {#if lookUp && search.isPending}
        <p role="status">Looking for the stops…</p>
      {/if}
      <GoodsToBuy
        goods={load.goods.map((good) => ({
          name: names.get(good.symbol) ?? good.symbol,
          tonnes: good.tonnes,
          short: false,
        }))}
        label={`What to buy for load ${number}`}
      />
    {/if}
    {#if answer && far.length > 0}
      <p class="far" data-testid="haul-load-far">
        Not within {answer.radius_ly} ly: {far
          .map(
            (good) =>
              `${names.get(good.symbol) ?? good.symbol} ${tonnes(good.tonnes)}`,
          )
          .join(', ')}. Where to buy says where the nearest is.
      </p>
    {/if}
    {#if onwhere}
      <div>
        <Key
          onclick={() =>
            onwhere({
              about: `Load ${number} for ${label}`,
              needs,
              system,
              bringTo,
              found: answer && {
                answer,
                searchedAt: new Date(search.dataUpdatedAt).toISOString(),
              },
            })}
          data-testid="haul-load-where">Where to buy</Key
        >
      </div>
    {/if}
  {/if}
  {#if place && jumps}
    <CarrierFuelLine
      carrier={place}
      way={`To ${systemName}: ${jumps}`}
      to={systemName}
      loadT={load.tonnes}
    />
  {/if}
</section>

<style>
  .load {
    display: grid;
    gap: 0.6rem;
    align-content: start;
    min-width: 0;
    padding: 0.8rem 1rem 1rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }
  h3 {
    margin: 0;
    color: var(--heading);
    font-size: 1.15rem;
  }
  p {
    margin: 0;
  }
  .sum strong {
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1.35rem;
    line-height: 1;
  }
  .room {
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  .old,
  .far {
    color: var(--warn);
  }
</style>
