<script lang="ts">
  // What to load for the next trip, in whose ship and from which carrier: a line
  // for each commander who has something of it on their carrier. The key sends
  // the way there, and on to the site, to EDMC. Said each round, so that nobody
  // works it out from the list of goods between two flights.
  import { createQuery } from '@tanstack/svelte-query';
  import { getHaulCarriers, type HaulBuild } from '$lib/api/client';
  import { queryKeys } from '$lib/api/query';
  import { whileOpen } from '$lib/api/while-open';
  import { auth } from '$lib/auth/auth';
  import LoadAndBring from '$lib/features/route/LoadAndBring.svelte';
  import { tonnes } from './haul';
  import type { Trip } from './next-trip';

  let {
    trips,
    site,
  }: {
    /** Those with something to load (loadsOf in next-trip.ts). */
    trips: readonly Trip[];
    site: HaulBuild;
  } = $props();

  /** So many goods are named; the rest is a number. */
  const NAMED = 4;
  const account = $derived($auth.user?.account_id ?? null);
  // Where the carriers are: Home's own question, so it is asked once for both.
  const places = createQuery(() => ({
    queryKey: queryKeys.carriers(account ?? ''),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getHaulCarriers(null, signal),
    enabled: account !== null,
    ...whileOpen({ carriers: 0 }),
    retry: false,
  }));

  function goodsText({ from }: Trip): string {
    const goods = from.flatMap((one) => one.goods);
    const more = goods.length - NAMED;
    // One more is named too: "and 1 more" is no shorter.
    const named = goods.slice(0, more > 1 ? NAMED : goods.length);
    return [
      ...named.map((good) => `${good.name} ${tonnes(good.tonnes)}`),
      ...(more > 1 ? [`${more} more`] : []),
    ].join(', ');
  }
</script>

<ul aria-label="To load for the next trip" data-testid="haul-next-loads">
  {#each trips as trip (trip.whose)}
    <li>
      <p>
        <strong>Load next{trip.whose ? `, ${trip.whose}` : ''}:</strong>
        {goodsText(trip)}
      </p>
      <LoadAndBring
        loads={trip.from}
        whose={trip.whose}
        {site}
        carriers={places.data?.carriers ?? []}
      />
    </li>
  {/each}
</ul>

<style>
  ul {
    display: grid;
    flex: 1 0 100%;
    grid-template-columns: repeat(auto-fit, minmax(min(20rem, 100%), 1fr));
    gap: 0.5rem 1.5rem;
    margin: 0;
    padding: 0.6rem 0 0;
    border-top: 1px solid var(--line);
    list-style: none;
  }
  li {
    min-width: 0;
  }
  p {
    margin: 0;
    font-size: 0.95rem;
    line-height: 1.5;
    overflow-wrap: anywhere;
  }
</style>
