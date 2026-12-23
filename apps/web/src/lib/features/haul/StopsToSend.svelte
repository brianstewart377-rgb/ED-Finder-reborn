<script lang="ts">
  // The stops of an answer: what to buy at each, and the button that sends
  // them to EDMC. In Where to buy, and for each load of a carrier.
  import { Route as RouteIcon } from '@lucide/svelte';
  import type { HaulSellersAnswer } from '$lib/api/client';
  import CopyText from '$lib/components/CopyText.svelte';
  import Badge from '$lib/components/kit/Badge.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import RouteKeys from '$lib/features/route/RouteKeys.svelte';
  import {
    createMyRoute,
    placeOf,
    sameStops,
    stopsOf,
  } from '$lib/features/route/my-route.svelte';
  import GoodsToBuy from './GoodsToBuy.svelte';
  import LongFlight from './LongFlight.svelte';
  import OwnPort from './OwnPort.svelte';
  import { stationAge, stationPlace } from './station-words';

  let {
    answer,
    stale = false,
  }: {
    answer: HaulSellersAnswer;
    /** What is needed has changed since: they are not to be sent. */
    stale?: boolean;
  } = $props();

  // The stops as they would be sent to EDMC, and whether they are the ones
  // that were.
  const route = createMyRoute();
  const toSend = $derived(stopsOf(answer));
  const sent = $derived(sameStops(route.now, toSend) ? route.now : null);
</script>

{#if sent}
  <div class="to-edmc" data-testid="haul-sent">
    <p role="status">
      {sent.done < sent.stops.length
        ? `Sent. Stop ${sent.done + 1} of ${sent.stops.length} is next.`
        : sent.stops.length === 1
          ? 'The stop is done.'
          : `All ${sent.stops.length} stops are done.`}
    </p>
    <RouteKeys {route} />
  </div>
{:else if route.ready && !stale}
  <div class="to-edmc">
    <Key
      kind="main"
      disabled={route.busy}
      onclick={() => void route.send(toSend)}
      data-testid="haul-send"
    >
      {#snippet icon()}<RouteIcon size={18} aria-hidden="true" />{/snippet}
      Send to EDMC
    </Key>
    <small
      >{placeOf(route.now) ??
        'One stop at a time, in EDMC and at the top of this page.'}</small
    >
    {#if route.problem}<p role="alert">{route.problem}</p>{/if}
  </div>
{/if}
<ol class="haul-stops" data-testid="haul-stops">
  {#each answer.stops as stop, index (stop.station.market_id)}
    <li>
      <div class="stop-head">
        <strong>{stop.station.station_name}</strong>
        {#if sent && index < sent.done}<Badge tone="good">Done</Badge>
        {:else if sent && index === sent.done}<Badge>Next</Badge>{/if}
        <OwnPort {answer} station={stop.station} />
        <span
          >{stop.station.system_name ??
            ''}{#if stop.station.system_name}<CopyText
              text={stop.station.system_name}
            />{/if}</span
        >
        <span>{stationPlace(stop.station)}</span>
        <LongFlight ls={stop.station.distance_to_arrival_ls} />
        <small class:careful={stop.station.old}
          >{stationAge(stop.station)}</small
        >
      </div>
      <GoodsToBuy
        goods={stop.goods.map((good) => ({
          name: good.name ?? good.symbol,
          tonnes: good.tonnes,
          short: good.short,
        }))}
        label={`Buy at ${stop.station.station_name}`}
      />
    </li>
  {/each}
</ol>

<style>
  .to-edmc {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.9rem;
    margin: 0.6rem 0 0.8rem;
  }
  .to-edmc p {
    margin: 0;
  }
  .to-edmc small {
    color: var(--text-muted);
  }
  .haul-stops {
    display: grid;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    counter-reset: stop;
    list-style: none;
  }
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
  .stop-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.1rem 0.75rem;
    margin-bottom: 0.3rem;
  }
  .stop-head strong {
    font-family: var(--font-hud);
    font-size: 1.1rem;
  }
  .stop-head > span:not([data-long-flight]) {
    color: var(--text-muted);
    font-size: 0.92rem;
  }
  .stop-head small {
    color: var(--text-muted);
    font-size: 0.82rem;
  }
  .stop-head small.careful {
    color: var(--warn);
  }
</style>
