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
  import { isTheirs, shareOut, sharesSent, type Flyer } from './share-out';
  import StopsForBoth from './StopsForBoth.svelte';
  import StopsToSend from './StopsToSend.svelte';
  import TellOthers from './TellOthers.svelte';

  let {
    route,
    answer,
    flyers,
    stale = false,
    tell = null,
    bringTo,
  }: {
    route: MyRouteState;
    answer: HaulSellersAnswer;
    /** The two who can share it; null where it is one commander's. */
    flyers: readonly [Flyer, Flyer] | null;
    stale?: boolean;
    tell?: { build: HaulBuild; ontold: () => void | Promise<void> } | null;
    bringTo: (answer: HaulSellersAnswer) => readonly RouteStop[];
  } = $props();

  let shared = $state(sharesItOut());
  const inEdmc = $derived(
    flyers && sharesSent(answer.stops, route.routes, flyers),
  );
  const parts = $derived(flyers && shareOut(answer.stops, flyers));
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
    {answer}
    shares={both}
    {stale}
    {bringTo}
    onwhole={() => pick(false)}
  />
  {#if tell && inEdmc && !stale}
    <TellOthers build={tell.build} stops={answer.stops} ontold={tell.ontold} />
  {/if}
{:else}
  <StopsToSend
    {answer}
    {stale}
    {tell}
    bringTo={bringTo(answer)}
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
