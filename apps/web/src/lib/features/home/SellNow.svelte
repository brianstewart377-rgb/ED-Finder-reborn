<script lang="ts">
  // On Home's "On board": the nearest place to sell it, and behind that
  // line the member's own carrier and port too, each the next stop in EDMC in
  // one press.
  import type { Snippet } from 'svelte';
  import { createQuery } from '@tanstack/svelte-query';
  import {
    getExobiologyWhereToSell,
    type ExobiologyHolding,
    type ExobiologySellingStation,
  } from '$lib/api/client';
  import { queryKeys } from '$lib/api/query';
  import { auth } from '$lib/auth/auth';
  import { onDay } from '$lib/words/on-day';
  import {
    OWN_HELP,
    carrierFirst,
    carrierJump,
    carrierName,
    carrierStop,
    ownElsewhere,
    nearestIsOwn,
    sellingStop,
    toSell,
    type SellingCarrier,
  } from '$lib/features/exobiology/selling';
  import RunByYours from '$lib/features/exobiology/RunByYours.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import { lightYears } from '$lib/features/haul/haul';
  import { createLastSeen } from '$lib/features/last-seen/last-seen.svelte';
  import { createMyRoute } from '$lib/features/route/my-route.svelte';
  import NextInEdmc from '$lib/features/route/NextInEdmc.svelte';
  import { asNextStop } from '$lib/features/route/next-stop';

  let {
    holding,
    commander,
    now,
    more,
  }: {
    holding: ExobiologyHolding;
    /** Whose it is, by their Frontier ID; none for more than one. */
    commander: string | null;
    now: Date;
    /** What else can be done with it: behind the same line, or by itself where
     * there is no such line. */
    more: Snippet;
  } = $props();

  const account = $derived($auth.user?.account_id ?? '');
  const lastSeen = createLastSeen();
  /** Of the one who carries it. Where more than one does it is one of them: the
   * one the page goes by, and where that one has no known system the other one,
   * by name, and never a distance with no name on it. */
  const from = $derived(
    commander === null
      ? (lastSeen.chosen ?? (lastSeen.noPlace ? lastSeen.of(null) : null))
      : lastSeen.of(commander),
  );
  const where = createQuery(() => {
    // Read here, not in `queryFn`: what that reads, the subscription goes with,
    // and it would drop the question it has just asked and ask it again.
    const asked = commander ?? from?.fid ?? null;
    return {
      queryKey: queryKeys.whereToSell(
        account,
        asked,
        from?.system.id64 ?? null,
      ),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        getExobiologyWhereToSell(asked, signal),
      enabled: account !== '' && lastSeen.settled,
      // While it is asked again from the next system, this member's stays there.
      placeholderData: (before, of) =>
        of?.queryKey.includes(account) ? before : undefined,
      staleTime: 5 * 60_000,
      retry: false,
    };
  });
  const route = createMyRoute();
  // Samples before scans: they are what a member goes to a station for.
  const part = $derived(where.data ? toSell(holding, where.data)[0] : null);
  const nearest = $derived(part?.places.nearest ?? null);
  const own = $derived(part ? ownElsewhere(part.places) : null);
  const carrier = $derived(part?.places.carrier ?? null);
  /** Their carrier is the nearest of all, or the only one. */
  const atCarrier = $derived(
    part && carrier && (carrierFirst(part.places) || !(nearest ?? own))
      ? carrier
      : null,
  );
  const station = $derived(nearest ?? own);
  const replaces = $derived(
    part && (carrier || station)
      ? asNextStop(
          route.before(route.theirs(commander)),
          atCarrier
            ? carrierStop(atCarrier, part.what)
            : sellingStop(station!, part.what),
        ).replaces
      : false,
  );
  /** With two commanders it says from whom. */
  function away(one: Pick<ExobiologySellingStation, 'distance_ly'>): string {
    const here = one.distance_ly < 0.05;
    const who = from?.commander;
    if (here) return who ? `where ${who} is` : 'where you are';
    return `${lightYears(one.distance_ly)}${who ? ` from ${who}` : ''}`;
  }
</script>

{#snippet place(one: ExobiologySellingStation, what: string)}
  <RunByYours station={one} scans={part!.service.includes('Cartographics')} />
  <NextInEdmc {route} stop={sellingStop(one, what)} {commander} />
{/snippet}

{#snippet mine(one: SellingCarrier, what: string)}
  {@const jump = carrierJump(one, now.valueOf())}
  <div data-sell="carrier">
    <span
      >{#if !atCarrier}Your carrier <strong>{one.callsign}</strong>, {one.system
          .name}, {away(one)}.{:else}In {one.system.name}.{/if} You last sold there
      on {onDay(one.sold_at)}.</span
    >
    {#if jump}<span class="jump">{jump}</span>{/if}
    <NextInEdmc {route} stop={carrierStop(one, what)} {commander} />
  </div>
{/snippet}

{#if part && (station || carrier)}
  <details class="sell-now" data-testid="now-sell">
    <summary
      >{#if atCarrier}Nearest place to sell:
        <strong>{carrierName(atCarrier)}</strong>, {away(
          atCarrier,
        )}{:else}{!nearest
          ? 'Your own port'
          : nearestIsOwn(part.places)
            ? 'Your own port is nearest'
            : 'Nearest place to sell'}: <strong>{station!.name}</strong>, {away(
          station!,
        )}{/if}</summary
    >
    {#if atCarrier}{@render mine(atCarrier, part.what)}{/if}
    {#if nearest}
      {@const seen = `Services seen on ${onDay(nearest.seen_at)}.`}
      <div data-sell="nearest">
        {#if atCarrier}
          <span
            >{#if nearestIsOwn(part.places)}<Term
                label="Your own port"
                help={OWN_HELP}
              />{:else}Or at a station{/if}: <strong>{nearest.name}</strong>, {nearest
              .system.name}, {away(nearest)}. {seen}</span
          >
        {:else}
          <span
            >{#if nearestIsOwn(part.places)}<Term
                label="Your own port"
                help={OWN_HELP}
              /> in{:else}In{/if}
            {nearest.system.name}. {seen}</span
          >
        {/if}
        {@render place(nearest, part.what)}
      </div>
    {/if}
    {#if own}
      <div data-sell="own">
        <span
          ><Term label="Your own port" help={OWN_HELP} />:
          <strong>{own.name}</strong>, {own.system.name}, {away(own)}. Services
          seen on {onDay(own.seen_at)}.</span
        >
        {@render place(own, part.what)}
      </div>
    {/if}
    {#if carrier && !atCarrier}{@render mine(carrier, part.what)}{/if}
    {#if replaces && route.ready}
      <small>In EDMC it takes the place of the stops you sent before.</small>
    {/if}
    {#if route.problem}<small role="alert">{route.problem}</small>{/if}
    <div>{@render more()}</div>
  </details>
{:else if !where.isPending}
  {@render more()}
{/if}

<style>
  .sell-now {
    margin-top: 0.15rem;
  }
  /* The place is in view; how to go there is behind it. */
  summary {
    width: fit-content;
    padding-block: 0.25rem;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  div {
    display: grid;
    justify-items: start;
    gap: 0.35rem;
    margin-top: 0.4rem;
    overflow-wrap: anywhere;
  }
  div + div {
    margin-top: 0.7rem;
  }
  .jump {
    color: var(--warn);
    font-weight: 600;
  }
  small {
    display: block;
    margin-top: 0.5rem;
    color: var(--text-muted);
    font-size: 0.8rem;
  }
</style>
