<script lang="ts">
  // "Steel sold out 20 minutes ago", beside a stop that was sent to EDMC,
  // wherever the site names it: Haul, the front page, Where to buy, a load.
  import type { RouteSoldOut, RouteStop } from '$lib/api/client';
  import { soldOutText } from './sold-out';

  let {
    stop,
    soldOut,
    after,
  }: {
    stop: Pick<RouteStop, 'market_id' | 'goods'>;
    soldOut: readonly RouteSoldOut[];
    /** When the market was seen that the page goes by: a shelf that was empty
     *  before then has been filled again. */
    after?: string;
  } = $props();

  const text = $derived(
    soldOutText(
      stop,
      after === undefined
        ? soldOut
        : soldOut.filter((one) => Date.parse(one.seen_at) > Date.parse(after)),
    ),
  );
</script>

{#if text}<span class="gone" data-testid="route-sold-out">{text}</span>{/if}

<style>
  .gone {
    display: block;
    color: var(--warn);
    font-size: 0.95rem;
  }
</style>
