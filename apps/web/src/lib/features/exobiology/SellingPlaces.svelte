<script lang="ts">
  // Under "At risk": the nearest station that buys the samples and the scans,
  // and the nearest of the member's own, with all it takes to go there.
  import type {
    ExobiologyHolding,
    ExobiologySellingStation,
    ExobiologyWhereToSell,
  } from '$lib/api/client';
  import CopyText from '$lib/components/CopyText.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import LongFlight from '$lib/features/haul/LongFlight.svelte';
  import { mapHref } from '$lib/features/map/map-href';
  import { createMyRoute } from '$lib/features/route/my-route.svelte';
  import NextInEdmc from '$lib/features/route/NextInEdmc.svelte';
  import { asNextStop } from '$lib/features/route/next-stop';
  import { onDay } from './exobiology';
  import RunByYours from './RunByYours.svelte';
  import {
    measuredFrom,
    nearestIsOwn,
    nothingKnown,
    OWN_HELP,
    ownElsewhere,
    sellingStop,
    stationFacts,
    toSell,
  } from './selling';

  let {
    holding,
    commander,
    where,
  }: {
    holding: ExobiologyHolding;
    /** Whose it is, by their Frontier ID; none for more than one. */
    commander: string | null;
    where: ExobiologyWhereToSell;
  } = $props();

  const parts = $derived(toSell(holding, where));
  const from = $derived(measuredFrom(where));
  const route = createMyRoute();
  const first = $derived(
    parts
      .map(({ places, what }) => {
        const station = places.nearest ?? places.own;
        return station ? sellingStop(station, what) : null;
      })
      .find((one) => one !== null),
  );
  /** Said before it is sent. */
  const replaces = $derived(
    route.ready && first
      ? asNextStop(route.before(route.theirs(commander)), first).replaces
      : false,
  );
</script>

{#snippet station(one: ExobiologySellingStation, service: string)}
  <strong>{one.name}</strong>
  <span class="system"
    >{one.system.name}<CopyText text={one.system.name} /></span
  >
  <small
    >{stationFacts(one)}
    <LongFlight ls={one.distance_to_arrival_ls} /></small
  >
  <small>{service} seen on {onDay(one.seen_at)}</small>
  <RunByYours station={one} scans={service.includes('Cartographics')} />
{/snippet}

{#snippet keys(one: ExobiologySellingStation, what: string)}
  <span class="keys">
    <NextInEdmc {route} stop={sellingStop(one, what)} {commander} />
    <Key
      href={mapHref(one.system.id64)}
      aria-label={`Show ${one.system.name} on the map`}>Show on map</Key
    >
  </span>
{/snippet}

{#if parts.length > 0}
  <section aria-labelledby="exo-sell" data-testid="exo-sell">
    <h3 id="exo-sell">
      <Term
        label="Nearest place to sell"
        help="In a straight line, from the stations players last reported. Fleet carriers and megaships are left out, because they move. Check in the game before a long way."
      />
    </h3>
    {#each parts as part (part.what)}
      <div class="part" data-testid="exo-sell-part">
        <p class="what">{part.what}</p>
        {#if part.places.nearest}
          {@const nearest = part.places.nearest}
          <div class="station">
            {@render station(nearest, part.service)}
            {#if nearestIsOwn(part.places)}
              <small><Term label="It is your own port" help={OWN_HELP} /></small
              >
            {/if}
          </div>
          {@render keys(nearest, part.what)}
          {#if part.places.large_pad}
            <div class="station" data-testid="exo-sell-large">
              <small>With a large pad for certain</small>
              {@render station(part.places.large_pad, part.service)}
            </div>
          {/if}
        {:else}
          <p class="none">{nothingKnown(where)}</p>
        {/if}
        {#if ownElsewhere(part.places)}
          {@const own = ownElsewhere(part.places)!}
          <div class="station" data-testid="exo-sell-own">
            <small><Term label="Your own port" help={OWN_HELP} /></small>
            {@render station(own, part.service)}
          </div>
          {@render keys(own, part.what)}
        {/if}
      </div>
    {/each}
    {#if replaces}
      <small>In EDMC it takes the place of the stops you sent before.</small>
    {/if}
    {#if route.problem}<p role="alert" class="none">{route.problem}</p>{/if}
    {#if from}<small>{from}</small>{/if}
  </section>
{/if}

<style>
  section {
    display: grid;
    gap: 0.6rem;
    padding: 0.75rem 0.85rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--well-face);
    box-shadow: var(--shadow-well);
  }
  h3,
  p {
    margin: 0;
  }
  h3 {
    font-size: 0.95rem;
  }
  .part {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem 1rem;
  }
  .part + .part {
    padding-top: 0.6rem;
    border-top: 1px solid var(--line);
  }
  .what {
    flex-basis: 100%;
    color: var(--text-muted);
    font-size: 0.82rem;
  }
  .keys {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  .station {
    flex: 1 1 14rem;
    min-width: 0;
  }
  .station strong {
    color: var(--text);
    font-family: var(--font-hud);
    font-size: 1.25rem;
    line-height: 1.15;
  }
  .system {
    display: flex;
    align-items: center;
    overflow-wrap: anywhere;
    font-size: 0.88rem;
  }
  small {
    display: block;
    color: var(--text-muted);
    font-size: 0.78rem;
    line-height: 1.45;
  }
  .none {
    font-size: 0.88rem;
  }
</style>
