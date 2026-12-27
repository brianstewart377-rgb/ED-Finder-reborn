<script lang="ts">
  // Under "On board": where to sell the samples and the scans, with all it takes
  // to go there. Their own fleet carrier, where it buys them; the nearest
  // station; and the nearest in a system of theirs. Where the carrier is the
  // nearest of all, the stations are one line that opens.
  import type {
    ExobiologyHolding,
    ExobiologySellingStation,
    ExobiologyWhereToSell,
    RouteStop,
  } from '$lib/api/client';
  import CopyText from '$lib/components/CopyText.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import LongFlight from '$lib/features/haul/LongFlight.svelte';
  import { createLastSeen } from '$lib/features/last-seen/last-seen.svelte';
  import { mapHref } from '$lib/features/map/map-href';
  import { createMyRoute } from '$lib/features/route/my-route.svelte';
  import NextInEdmc from '$lib/features/route/NextInEdmc.svelte';
  import { asNextStop } from '$lib/features/route/next-stop';
  import { onDay } from './exobiology';
  import RunByYours from './RunByYours.svelte';
  import {
    carrierFirst,
    carrierJump,
    carrierStop,
    measuredFrom,
    nearestIsOwn,
    nothingKnown,
    OWN_HELP,
    ownElsewhere,
    sellingStop,
    stationFacts,
    toSell,
    wayInWords,
    type SellingCarrier,
    type ToSell,
  } from './selling';

  let {
    holding,
    commander,
    where,
    now,
  }: {
    holding: ExobiologyHolding;
    /** Whose it is, by their Frontier ID; none for more than one. */
    commander: string | null;
    where: ExobiologyWhereToSell;
    /** The time, for a jump of their carrier's. */
    now: Date;
  } = $props();

  const parts = $derived(toSell(holding, where));
  const from = $derived(measuredFrom(where, now));
  const route = createMyRoute();
  const lastSeen = createLastSeen();
  /** How far the one who carries it jumps, for the number of jumps. */
  const range = $derived(
    (commander ? lastSeen.of(commander) : lastSeen.chosen)?.longest_jump?.ly ??
      null,
  );
  const first = $derived(
    parts
      .map(({ places, what }) => {
        const { carrier } = places;
        const station = places.nearest ?? places.own;
        if (station) return sellingStop(station, what);
        return carrier ? carrierStop(carrier, what) : null;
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
    >{stationFacts(one, range)}
    <LongFlight ls={one.distance_to_arrival_ls} /></small
  >
  <small>{service} seen on {onDay(one.seen_at)}</small>
  <RunByYours station={one} scans={service.includes('Cartographics')} />
{/snippet}

{#snippet keys(stop: RouteStop, system: ExobiologySellingStation['system'])}
  <span class="keys">
    <NextInEdmc {route} {stop} {commander} />
    <Key href={mapHref(system.id64)} aria-label={`Show on map: ${system.name}`}
      >Show on map</Key
    >
  </span>
{/snippet}

{#snippet theirCarrier(one: SellingCarrier, what: string)}
  {@const jump = carrierJump(one, now.valueOf())}
  <div class="station" data-testid="exo-sell-carrier">
    <strong>Your carrier {one.callsign}</strong>
    <span class="system"
      >{one.system.name}<CopyText text={one.system.name} /></span
    >
    <small>{wayInWords(one.distance_ly, range)}</small>
    <small
      ><Term
        label={`You last sold there on ${onDay(one.sold_at)}`}
        help="That is how ED-Finder knows that your carrier buys them. Samples pay the same there as at a station."
      /></small
    >
    {#if jump}<small class="jump">{jump}</small>{/if}
  </div>
  {@render keys(carrierStop(one, what), one.system)}
{/snippet}

{#snippet stations({ places, what, service }: ToSell)}
  {#if places.nearest}
    {@const nearest = places.nearest}
    <div class="station">
      {@render station(nearest, service)}
      {#if nearestIsOwn(places)}
        <small><Term label="It is your own port" help={OWN_HELP} /></small>
      {/if}
    </div>
    {@render keys(sellingStop(nearest, what), nearest.system)}
    {#if places.large_pad}
      <div class="station" data-testid="exo-sell-large">
        <small>With a large pad for certain</small>
        {@render station(places.large_pad, service)}
      </div>
    {/if}
  {:else}
    <p class="none">{nothingKnown(where)}</p>
  {/if}
  {#if ownElsewhere(places)}
    {@const own = ownElsewhere(places)!}
    <div class="station" data-testid="exo-sell-own">
      <small><Term label="Your own port" help={OWN_HELP} /></small>
      {@render station(own, service)}
    </div>
    {@render keys(sellingStop(own, what), own.system)}
  {/if}
{/snippet}

{#if parts.length > 0}
  <section aria-labelledby="exo-sell" data-testid="exo-sell">
    <h3 id="exo-sell">
      <Term
        label="Nearest place to sell"
        help="In a straight line, from the stations players last reported. Other people's fleet carriers and megaships are left out, because they move. Check in the game before a long way."
      />
    </h3>
    {#each parts as part (part.what)}
      {@const { carrier, nearest, own } = part.places}
      <div class="part" data-testid="exo-sell-part">
        <p class="what">{part.what}</p>
        {#if carrier && carrierFirst(part.places)}
          {@render theirCarrier(carrier, part.what)}
          {#if nearest ?? own}
            {@const other = (nearest ?? own)!}
            <details data-testid="exo-sell-stations">
              <summary
                >Or at a station: {other.name}, {wayInWords(
                  other.distance_ly,
                  range,
                )}</summary
              >
              <div class="part">{@render stations(part)}</div>
            </details>
          {/if}
        {:else}
          {@render stations(part)}
          {#if carrier}{@render theirCarrier(carrier, part.what)}{/if}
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
  /* The next place begins after the keys of the one before it. */
  .keys + .station {
    margin-top: 0.7rem;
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
  .jump {
    color: var(--warn);
  }
  details {
    flex-basis: 100%;
    min-width: 0;
  }
  summary {
    width: fit-content;
    max-width: 100%;
    padding-block: 0.25rem;
    color: var(--neon-hi);
    font-size: 0.88rem;
    cursor: pointer;
    overflow-wrap: anywhere;
  }
  summary:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  details .part {
    padding-top: 0.5rem;
  }
  .none {
    font-size: 0.88rem;
  }
</style>
