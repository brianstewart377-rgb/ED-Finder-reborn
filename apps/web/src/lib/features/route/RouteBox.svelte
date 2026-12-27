<script lang="ts">
  // The stops sent to EDMC, at the top of Haul: the one that is next, large
  // enough for a phone beside the game, and the whole list behind its count.
  // As low as it can be, for the page is about the builds under it: with room
  // the stop, its goods and its keys stand beside each other. With two
  // commanders each one's, by name. Nothing stands here until some have been
  // sent.
  import Badge from '$lib/components/kit/Badge.svelte';
  import CopyText from '$lib/components/CopyText.svelte';
  import GoodsToBuy from '$lib/features/haul/GoodsToBuy.svelte';
  import LongFlight from '$lib/features/haul/LongFlight.svelte';
  import { onDay } from '$lib/words/on-day';
  import { fromArrival, isStale } from '$lib/features/haul/haul';
  import { thisMinute } from '$lib/words/this-minute';
  import RouteKeys from './RouteKeys.svelte';
  import { createMyRoute, isBringTo } from './my-route.svelte';
  import SoldOut from './SoldOut.svelte';
  import TripWaits from './TripWaits.svelte';

  const id = $props.id();
  const route = createMyRoute();
  // A trip has its own place, on the Map page; but not the shopping that waits
  // for the end of one.
  const lists = $derived(route.routes.filter((one) => one.kind === 'buying'));
  const before = $derived(
    route.routes.filter((one) => route.waitsBehind(one)?.kind === 'buying'),
  );
</script>

{#if lists.length || before.length}
  <div class="routes">
    {#each before as one (one.route_id)}
      {@const whose = route.whose(one)}
      {@const stop = one.stops[one.done]}
      <section
        class="kit-panel route"
        aria-label={whose ? `Your stops: ${whose}` : 'Your stops'}
        data-testid="route-waits"
      >
        {#if stop}
          <div class="next">
            <span class="place">First{whose ? `, for ${whose}` : ''}</span>
            <strong class="station">{stop.system}</strong>
            <span class="where">{stop.words}</span>
          </div>
        {/if}
        <TripWaits {route} of={one} />
      </section>
    {/each}
    {#each lists as list (list.route_id)}
      {@const { done, stops } = list}
      {@const total = stops.length}
      {@const stop = stops[done]}
      {@const whose = route.whose(list)}
      <section
        class="kit-panel route"
        aria-labelledby={`${id}-${list.route_id}`}
        data-testid="route-box"
      >
        <div class="next">
          <header>
            <h2 id={`${id}-${list.route_id}`}>
              {whose ? `Your stops: ${whose}` : 'Your stops'}
            </h2>
            <span class="place" role="status" data-testid="route-place"
              >{stop
                ? `Stop ${done + 1} of ${total}`
                : total === 1
                  ? 'Done'
                  : `All ${total} done`}{isStale(list.sent_at, thisMinute())
                ? `, sent on ${onDay(list.sent_at)}`
                : ''}</span
            >
          </header>
          {#if stop}
            <strong class="station">{stop.station ?? stop.system}</strong>
            <span class="where"
              >{stop.system}<CopyText text={stop.system} />
              {#if stop.arrival_ls != null}<span
                  >{fromArrival(stop.arrival_ls)}</span
                >{/if}
              <LongFlight ls={stop.arrival_ls} /></span
            >
          {/if}
        </div>
        {#if stop}
          <div class="goods">
            {#if isBringTo(stop)}
              Bring what you bought here
            {:else}
              <SoldOut {stop} soldOut={route.soldOut} />
              <GoodsToBuy
                goods={(stop.goods ?? []).map((good) => ({
                  ...good,
                  short: false,
                }))}
                label={`Buy at ${stop.station ?? stop.system}`}
                first={8}
              />
            {/if}
          </div>
        {/if}
        <div class="keys"><RouteKeys {route} of={list} /></div>
        <TripWaits {route} of={list} />
        {#if total > 1}
          <details>
            <summary>All {total} stops</summary>
            <ol>
              {#each stops as one, place (place)}
                <li class:behind={place < done}>
                  <span>{one.station}, {one.system}</span>
                  {#if place < done}<Badge tone="good">Done</Badge>
                  {:else if place === done}<Badge>Next</Badge>{/if}
                  {#if place > done}<SoldOut
                      stop={one}
                      soldOut={route.soldOut}
                    />{/if}
                </li>
              {/each}
            </ol>
          </details>
        {/if}
      </section>
    {/each}
  </div>
{/if}
<TripWaits {route} />

<style>
  /* Two side by side where there is room. */
  .routes {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 30rem), 1fr));
    align-items: start;
    gap: 1rem;
    margin-bottom: 1rem;
  }
  .route {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1.6rem;
    min-width: 0;
    padding: 0.7rem 1rem;
  }
  .next,
  .goods {
    flex: 1 1 15rem;
    min-width: 0;
  }
  .goods {
    flex-grow: 2;
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.1rem 0.6rem;
  }
  h2 {
    margin: 0;
    font-size: 1rem;
  }
  .place {
    color: var(--text-muted);
    font-size: 0.85rem;
    font-weight: 600;
  }
  .station {
    display: block;
    color: var(--text);
    font-size: 1.25rem;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }
  .where {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.1rem 0.6rem;
    color: var(--text-muted);
    font-size: 0.9rem;
  }
  /* The whole list is one line until it is asked for. */
  details[open] {
    flex: 1 0 100%;
  }
  summary {
    width: fit-content;
    padding-block: 0.2rem;
    cursor: pointer;
  }
  ol {
    margin: 0.4rem 0 0;
    padding-left: 1.6rem;
  }
  li {
    padding: 0.2rem 0;
  }
  li > span {
    margin-right: 0.4rem;
  }
  .behind > span:first-child {
    color: var(--text-muted);
  }
</style>
