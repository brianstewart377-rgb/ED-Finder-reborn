<script lang="ts">
  // On Home's "Not sold yet": where to sell it, the nearest place and the
  // member's own port, each the next stop in EDMC in one press.
  import { createQuery } from '@tanstack/svelte-query';
  import {
    getExobiologyWhereToSell,
    type ExobiologyHolding,
    type ExobiologySellingStation,
  } from '$lib/api/client';
  import { queryKeys } from '$lib/api/query';
  import { auth } from '$lib/auth/auth';
  import { onDay } from '$lib/features/exobiology/exobiology';
  import {
    OWN_HELP,
    ownElsewhere,
    nearestIsOwn,
    sellingStop,
    toSell,
  } from '$lib/features/exobiology/selling';
  import RunByYours from '$lib/features/exobiology/RunByYours.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import { lightYears } from '$lib/features/haul/haul';
  import { createMyRoute } from '$lib/features/route/my-route.svelte';
  import NextInEdmc from '$lib/features/route/NextInEdmc.svelte';
  import { asNextStop } from '$lib/features/route/next-stop';

  let {
    holding,
    commander,
  }: {
    holding: ExobiologyHolding;
    /** Whose it is, by their Frontier ID; none for more than one. */
    commander: string | null;
  } = $props();

  const account = $derived($auth.user?.account_id ?? '');
  const where = createQuery(() => ({
    queryKey: queryKeys.whereToSell(account, commander),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getExobiologyWhereToSell(commander, signal),
    enabled: account !== '',
    staleTime: 5 * 60_000,
    retry: false,
  }));
  const route = createMyRoute();
  // Samples before scans: they are what a member goes to a station for.
  const part = $derived(where.data ? toSell(holding, where.data)[0] : null);
  const nearest = $derived(part?.places.nearest ?? null);
  const own = $derived(part ? ownElsewhere(part.places) : null);
  const replaces = $derived(
    part && (nearest ?? own)
      ? asNextStop(
          route.before(route.theirs(commander)),
          sellingStop((nearest ?? own)!, part.what),
        ).replaces
      : false,
  );
</script>

{#snippet place(one: ExobiologySellingStation, what: string)}
  <span class="place">
    <strong>{one.name}</strong>, {one.system.name}, {one.distance_ly < 0.05
      ? 'where you are'
      : lightYears(one.distance_ly)}. Services seen on {onDay(one.seen_at)}.
  </span>
  <RunByYours station={one} scans={part!.service.includes('Cartographics')} />
  <NextInEdmc {route} stop={sellingStop(one, what)} {commander} />
{/snippet}

{#if part && (nearest || own)}
  <div class="sell-now" data-testid="now-sell">
    {#if nearest}
      <p data-sell="nearest">
        {#if nearestIsOwn(part.places)}
          <Term label="Your own port is nearest" help={OWN_HELP} />
        {:else}
          <span class="quiet">Nearest to sell</span>
        {/if}
        {@render place(nearest, part.what)}
      </p>
    {/if}
    {#if own}
      <p data-sell="own">
        <Term label="Your own port" help={OWN_HELP} />
        {@render place(own, part.what)}
      </p>
    {/if}
    {#if replaces && route.ready}
      <small>In EDMC it takes the place of the stops you sent before.</small>
    {/if}
    {#if route.problem}<small role="alert">{route.problem}</small>{/if}
  </div>
{/if}

<style>
  .sell-now {
    display: grid;
    gap: 0.5rem;
    margin-top: 0.25rem;
  }
  p {
    display: grid;
    justify-items: start;
    gap: 0.2rem;
  }
  .quiet,
  small {
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  .place {
    overflow-wrap: anywhere;
  }
</style>
