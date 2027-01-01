<script lang="ts">
  // The next stop of a list the member sent to EDMC, whatever it is: a
  // station to buy at, or a system of a trip. In one line at the top of the
  // front page, with its name to copy, and whose it is where they have two
  // commanders. The list has the name it has on Haul and on Exobiology.
  import { resolve } from '$app/paths';
  import type { MyRoute } from '$lib/api/client';
  import CopyText from '$lib/components/CopyText.svelte';
  import GoodsToBuy from '$lib/features/haul/GoodsToBuy.svelte';
  import LongFlight from '$lib/features/haul/LongFlight.svelte';
  import { fromArrival, isStale } from '$lib/features/haul/haul';
  import { onDay } from '$lib/words/on-day';
  import {
    bringHere,
    isBringTo,
    type MyRouteState,
  } from '$lib/features/route/my-route.svelte';
  import RouteKeys from '$lib/features/route/RouteKeys.svelte';
  import SoldOut from '$lib/features/route/SoldOut.svelte';
  import TripWaits from '$lib/features/route/TripWaits.svelte';
  import type { Trips } from '$lib/features/map/trips.svelte';
  import EndTrip from '$lib/features/trips-ahead/EndTrip.svelte';
  import { PLANNED } from '$lib/galaxy-map/trip-ahead';

  let {
    route,
    of,
    trips,
    now,
  }: {
    route: MyRouteState;
    of: MyRoute;
    /** The trips of the flight log, once every stop is done. */
    trips: Trips;
    now: Date;
  } = $props();

  const total = $derived(of.stops.length);
  const done = $derived(of.done);
  const stop = $derived(of.stops[done] ?? null);
  const trip = $derived(of.kind === 'trip');
  const whose = $derived(route.whose(of));
  /** Sent long ago, by a commander who may not fly any more, say: it says when,
   *  and can be taken off here too. */
  const old = $derived(isStale(of.sent_at, now));
  const id = $props.id();
</script>

<section
  class="kit-panel next-stop"
  aria-labelledby={id}
  data-testid="now-next-stop"
>
  <div class="where">
    <h2 {id}>
      <a href={trip ? resolve(`/map?log=${PLANNED}`) : resolve('/build/haul')}
        >{trip ? 'Your trip' : 'Your stops'}{whose ? `: ${whose}` : ''}</a
      >
      <small role="status"
        >{stop
          ? `Stop ${done + 1} of ${total}`
          : total === 1
            ? 'Done'
            : `All ${total} done`}{old
          ? `, sent on ${onDay(of.sent_at)}`
          : ''}</small
      >
    </h2>
    {#if stop}
      <p class="name">
        {stop.station ?? stop.system}<!--
        -->{#if !stop.station}<CopyText
            text={stop.system}
          />{/if}
      </p>
      {#if stop.station}
        <p class="about">
          {stop.system}<CopyText text={stop.system} />
          {#if stop.arrival_ls != null}<span
              >{fromArrival(stop.arrival_ls)}</span
            >{/if}
          <LongFlight ls={stop.arrival_ls} />
        </p>
      {/if}
      {#if stop.words}<p class="about">{stop.words}</p>{/if}
      {#if isBringTo(stop)}<p class="about">{bringHere(stop)}</p>{/if}
    {/if}
    {#if !stop && trip}
      <div class="end"><EndTrip {of} {trips} told /></div>
    {/if}
  </div>
  {#if stop?.goods?.length}
    <div class="goods">
      <SoldOut {stop} soldOut={route.soldOut} />
      <GoodsToBuy
        goods={stop.goods.map((good) => ({ ...good, short: false }))}
        label={`Buy at ${stop.station ?? stop.system}`}
        first={3}
      />
    </div>
  {/if}
  <div class="keys"><RouteKeys {route} {of} off={old} /></div>
  <TripWaits {route} {of} />
</section>

<style>
  .next-stop {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.7rem 1.6rem;
    padding: 0.7rem 1rem;
  }
  .where {
    flex: 1 1 13rem;
    min-width: 0;
  }
  .end {
    margin-top: 0.5rem;
  }
  .goods {
    flex: 1 1 13rem;
    min-width: 0;
  }
  h2 {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.2rem 0.6rem;
    margin: 0;
    font-size: 1rem;
  }
  h2 a {
    color: inherit;
  }
  small {
    color: var(--text-muted);
    font-family: var(--font-sans);
    font-size: 0.82rem;
    font-weight: 600;
  }
  p {
    margin: 0;
  }
  .name {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.1rem 0.4rem;
    font-size: 1.25rem;
    font-weight: 700;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }
  .about {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.1rem 0.5rem;
    color: var(--text-muted);
    font-size: 0.9rem;
  }
</style>
