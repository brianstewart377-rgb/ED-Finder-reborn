<script lang="ts">
  // The stops sent to EDMC, at the top of Haul: the one that is next, large
  // enough for a phone beside the game, and the whole list under it. With two
  // commanders each one's, by name. Nothing stands here until some have been
  // sent.
  import Badge from '$lib/components/kit/Badge.svelte';
  import Panel from '$lib/components/kit/Panel.svelte';
  import CopyText from '$lib/components/CopyText.svelte';
  import GoodsToBuy from '$lib/features/haul/GoodsToBuy.svelte';
  import LongFlight from '$lib/features/haul/LongFlight.svelte';
  import { onDay } from '$lib/features/exobiology/exobiology';
  import { fromArrival, isStale } from '$lib/features/haul/haul';
  import { thisMinute } from '$lib/words/this-minute';
  import RouteKeys from './RouteKeys.svelte';
  import { createMyRoute } from './my-route.svelte';
  import SoldOut from './SoldOut.svelte';

  const route = createMyRoute();
  // A trip has its own place, on the Map page.
  const lists = $derived(route.routes.filter((one) => one.kind === 'buying'));
</script>

{#if lists.length}
  <div class="routes">
    {#each lists as list, at (list.route_id)}
      {@const { done, stops } = list}
      {@const total = stops.length}
      {@const stop = stops[done]}
      {@const whose = route.whose(list)}
      <Panel
        title={whose ? `Your stops: ${whose}` : 'Your stops'}
        data-testid="route-box"
      >
        {#snippet actions()}
          <span class="place" role="status" data-testid="route-place"
            >{stop
              ? `Stop ${done + 1} of ${total}`
              : total === 1
                ? 'Done'
                : `All ${total} done`}{isStale(list.sent_at, thisMinute())
              ? `, sent on ${onDay(list.sent_at)}`
              : ''}</span
          >
        {/snippet}
        {#if stop}
          <div class="next">
            <strong class="station">{stop.station ?? stop.system}</strong>
            <span class="where"
              >{stop.system}<CopyText text={stop.system} />
              {#if stop.arrival_ls != null}<span
                  >{fromArrival(stop.arrival_ls)}</span
                >{/if}
              <LongFlight ls={stop.arrival_ls} /></span
            >
            <SoldOut {stop} soldOut={route.soldOut} />
            <GoodsToBuy
              goods={(stop.goods ?? []).map((good) => ({
                ...good,
                short: false,
              }))}
              label={`Buy at ${stop.station ?? stop.system}`}
              first={8}
            />
          </div>
        {/if}
        <RouteKeys {route} of={list} main={stop !== undefined && at === 0} />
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
      </Panel>
    {/each}
  </div>
{/if}

<style>
  /* Two side by side where there is room. */
  .routes {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 24rem), 1fr));
    align-items: start;
    gap: 1rem;
    margin-bottom: 1rem;
  }
  .place {
    color: var(--text-muted);
    font-weight: 600;
  }
  .next {
    margin-bottom: 0.8rem;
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
    margin-bottom: 0.4rem;
    color: var(--text-muted);
  }
  details {
    margin-top: 0.8rem;
  }
  summary {
    width: fit-content;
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
