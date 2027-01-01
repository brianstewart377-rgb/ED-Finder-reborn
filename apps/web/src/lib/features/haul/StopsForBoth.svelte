<script lang="ts">
  // The stops of Where to buy, shared out between the member's two commanders:
  // what each buys and where, to be seen before anything is sent, and one key
  // that gives each a list of their own in EDMC. Without it both get the whole
  // list, and everything is bought twice.
  import { Route as RouteIcon } from '@lucide/svelte';
  import type { HaulSellersAnswer, RouteStop } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import {
    placeOf,
    stopsOf,
    type MyRouteState,
  } from '$lib/features/route/my-route.svelte';
  import { tonnes } from './haul';
  import { isTheirs, type Share, type ShareInOrder } from './share-out';
  import StopsToSend from './StopsToSend.svelte';

  let {
    route,
    answer,
    shares,
    stale = false,
    bringTo,
    onwhole,
  }: {
    route: MyRouteState;
    answer: HaulSellersAnswer;
    shares: readonly [ShareInOrder, ShareInOrder];
    stale?: boolean;
    bringTo: (answer: HaulSellersAnswer) => readonly RouteStop[];
    /** Each the whole list, after all. */
    onwhole: () => void;
  } = $props();

  const own = (share: Share): HaulSellersAnswer => ({
    ...answer,
    stops: share.stops,
  });
  /** Who does not have theirs in EDMC. */
  const missing = $derived(
    shares.filter((share) => !route.routes.some((one) => isTheirs(one, share))),
  );
  /** What of theirs a new list takes the place of, by name. */
  const instead = $derived(
    missing.flatMap(({ who }) => {
      const before = route.before(who.fid);
      const waits = before?.kind === 'trip' && !!before.waits;
      const words = placeOf(
        before,
        waits,
        waits && before ? route.waitsBehind(before) : null,
      );
      return words ? [`${who.name}: ${words}`] : [];
    }),
  );
  /** One of them still flies for the stops from before: the site knows of what
   * they bought only once it has been brought. */
  const onBoard = $derived(
    missing.some(({ who }) => {
      const before = route.before(who.fid);
      return before?.kind === 'buying' && before.done < before.stops.length;
    }),
  );
  const tripsText = (count: number): string =>
    count === 1 ? '1 trip' : `${count} trips`;

  /** The first has theirs, and it did not go through for the second: what each
   * has now, so that nobody shops from a list that is not meant any more. */
  const halfSent = $derived.by((): string | null => {
    if (!route.problem || missing.length !== 1 || route.busy) return null;
    const [late] = missing;
    const has = shares.find((share) => share !== late)!;
    const before = route.before(late.who.fid);
    const old = before && before.done < before.stops.length;
    return `${has.who.name} has their part in EDMC. ${late.who.name} does not${old ? ', and still has the stops from before' : ''}.`;
  });

  /** One after the other: each is a list of its own. Only to who does not have
   * theirs, so it can be pressed again. */
  async function send(): Promise<void> {
    for (const share of missing) {
      await route.send(stopsOf(own(share), bringTo(own(share))), {
        kind: 'buying',
        done: 0,
        commander: share.who.fid,
      });
      if (route.problem) return;
    }
  }
</script>

<div class="both" data-testid="haul-share-out">
  {#if route.ready && missing.length > 0 && !stale}
    <div class="line">
      <Key
        kind="main"
        disabled={route.busy}
        onclick={() => void send()}
        data-testid="haul-share-send"
      >
        {#snippet icon()}<RouteIcon size={18} aria-hidden="true" />{/snippet}
        {missing.length === 2
          ? 'Send each their own'
          : `Send to ${missing[0].who.name}`}
      </Key>
      {#if missing.length === 2}<Key
          onclick={onwhole}
          data-testid="haul-share-whole">Each the whole list</Key
        >{/if}
    </div>
    <!-- On a phone the second one's card is a screen further down. -->
    {#if missing.length === 2}<p class="at-once" data-testid="haul-share-sums">
        {shares
          .map(({ who, tonnes: own }) => `${who.name} ${tonnes(own)}`)
          .join(', ')}
      </p>{/if}
    {#each instead as words (words)}<p class="quiet">{words}</p>{/each}
    {#if onBoard}<p class="quiet" data-testid="haul-share-on-board">
        What is on board now is in the new stops again.
      </p>{/if}
  {/if}
  {#if route.problem && missing.length > 0}<p role="alert">
      {halfSent ? `${halfSent} ` : ''}{route.problem}
    </p>{/if}
  <div class="cards">
    {#each shares as share (share.who.fid)}
      <section aria-label={share.who.name} data-testid="haul-share">
        <h4>{share.who.name}</h4>
        <p class="sum">
          <strong>{tonnes(share.tonnes)}</strong>, {tripsText(share.trips)} of
          {tonnes(share.who.hold_t)}
        </p>
        <StopsToSend
          answer={own(share)}
          commander={share.who.name}
          {stale}
          bringTo={bringTo(own(share))}
          quiet
          order={share.order}
        />
      </section>
    {/each}
  </div>
</div>

<style>
  .both {
    display: grid;
    gap: 0.7rem;
    min-width: 0;
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.75rem;
  }
  .quiet {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.82rem;
    line-height: 1.5;
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(17rem, 100%), 1fr));
    align-items: start;
    gap: 0.75rem;
  }
  section {
    min-width: 0;
    padding: 0.7rem 0.85rem 0.85rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--well-face);
  }
  h4 {
    margin: 0;
    color: var(--name);
    font-family: var(--font-hud);
    font-size: 1.15rem;
    font-weight: 650;
    overflow-wrap: anywhere;
  }
  .at-once {
    display: none;
    margin: 0;
    font-size: 0.9rem;
    line-height: 1.5;
  }
  @media (max-width: 40rem) {
    .at-once {
      display: block;
    }
  }
  .sum {
    margin: 0.15rem 0 0.6rem;
    font-size: 0.95rem;
    font-variant-numeric: tabular-nums;
  }
  .sum strong {
    color: var(--number);
  }
</style>
