<script lang="ts">
  // The stops of Where to buy, and whose they are. With two commanders whose
  // holds are known they can be shared out (share-out.ts); what was picked last
  // is how it opens the next time.
  import type {
    HaulBuild,
    HaulSellersAnswer,
    RouteStop,
  } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import type { MyRouteState } from '$lib/features/route/my-route.svelte';
  import { rememberSharing, sharesItOut } from './haul';
  import type { InOrder } from './in-order';
  import type { InOrderState } from './in-order.svelte';
  import {
    isTheirs,
    shareOut,
    sharesSent,
    type Flyer,
    type Share,
    type ShareInOrder,
  } from './share-out';
  import StopsForBoth from './StopsForBoth.svelte';
  import StopsToSend from './StopsToSend.svelte';
  import TellOthers from './TellOthers.svelte';

  let {
    route,
    answer,
    whole,
    ways,
    atSite,
    onend,
    flyers,
    stale = false,
    tell = null,
    bringTo,
  }: {
    route: MyRouteState;
    /** As the site gave it: how it is shared out does not hang on where they are. */
    answer: HaulSellersAnswer;
    /** All of its stops, in the order for one who shops alone. */
    whole: InOrder;
    ways: InOrderState;
    /** Whether the list of this one, or with null the whole of it, was picked to end
     * at the building site. */
    atSite: (fid: string | null) => boolean;
    onend: (fid: string | null, atSite: boolean) => void;
    /** The two who can share it; null where it is one commander's. */
    flyers: readonly [Flyer, Flyer] | null;
    stale?: boolean;
    tell?: { build: HaulBuild; ontold: () => void | Promise<void> } | null;
    bringTo: (answer: HaulSellersAnswer) => readonly RouteStop[];
  } = $props();

  let shared = $state(sharesItOut());
  /** Each one's own stops in the order for them, from where they are. */
  const own = (share: Share): ShareInOrder => {
    const one = { ...answer, stops: share.stops };
    const flown = ways.of(one, bringTo(one), share.who.fid, {
      tripsSaid: true,
      atSite: atSite(share.who.fid),
    });
    return { ...share, stops: flown.answer.stops, flown };
  };
  const forEach = (
    both: readonly [Share, Share] | null,
  ): [ShareInOrder, ShareInOrder] | null =>
    both && [own(both[0]), own(both[1])];
  const inEdmc = $derived(
    forEach(flyers && sharesSent(answer.stops, route.routes, flyers)),
  );
  // Worked out once for an answer, and not again for each jump of theirs.
  const split = $derived(flyers && shareOut(answer.stops, flyers));
  const parts = $derived(forEach(split));
  /** One still flies their part, and the other's is not in EDMC any more: the
   * whole list would buy it twice. */
  const oneFlies = $derived(
    parts?.some((share) =>
      route.routes.some(
        (list) => list.done < list.stops.length && isTheirs(list, share),
      ),
    ),
  );
  // Picked for the whole site, one commander shops alone.
  const shares = $derived(inEdmc ?? (oneFlies || !route.chosen ? parts : null));
  const both = $derived(
    shares && (inEdmc || oneFlies || shared) ? shares : null,
  );
  function pick(next: boolean): void {
    shared = next;
    rememberSharing(next);
  }
</script>

{#if both}
  <StopsForBoth
    {route}
    shares={both}
    {onend}
    {stale}
    onwhole={() => pick(false)}
  />
  {#if tell && inEdmc && !stale}
    <TellOthers build={tell.build} stops={answer.stops} ontold={tell.ontold} />
  {/if}
{:else}
  <StopsToSend
    flown={whole}
    onend={(site) => onend(null, site)}
    endFor={(fid) => ways.endFor(answer, bringTo(answer), fid, atSite(null))}
    {stale}
    {tell}
    beside={shares && !stale ? shareIt : undefined}
  />
{/if}

{#snippet shareIt()}
  {#if shares}
    <div class="share-it">
      <Key onclick={() => pick(true)} data-testid="haul-share-it"
        >Share it between {shares[0].who.name} and {shares[1].who.name}</Key
      >
      <small>Each buys a part, and nothing is bought twice.</small>
    </div>
  {/if}
{/snippet}

<style>
  .share-it {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.9rem;
    margin-top: 0.6rem;
  }
  /* Two long names take a second line. */
  .share-it :global(.kit-key) {
    max-width: 100%;
    padding-block: 0.35rem;
    white-space: normal;
  }
  small {
    flex: 1 1 12rem;
    color: var(--text-muted);
    font-size: 0.82rem;
    line-height: 1.5;
  }
</style>
