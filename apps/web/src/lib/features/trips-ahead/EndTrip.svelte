<script lang="ts">
  // "End the trip here?", once, when every stop of a trip in EDMC is done and
  // the trip is still going in the flight log. It ends on the day they were at
  // the last stop, which the site knows from their journals.
  import type { JournalTrip, MyRoute } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import { mapHref } from '$lib/features/map/map-href';
  import type { Trips } from '$lib/features/map/trips.svelte';
  import { newsPutAway, putNewsAway } from '$lib/marks/news-marks';
  import { askedNews, lastStop, tripToEnd } from './flown';

  let {
    of,
    trips,
    told = false,
  }: {
    /** The list in EDMC. */
    of: MyRoute;
    trips: Trips;
    /** On a page of other things: no main key, and a line once it has ended. */
    told?: boolean;
  } = $props();

  let busy = $state(false);
  let failed = $state(false);
  let ended = $state.raw<JournalTrip | null>(null);
  const trip = $derived(tripToEnd(of, trips.list, $newsPutAway));

  async function end(id: string): Promise<void> {
    const stop = lastStop(of);
    if (busy || !stop) return;
    busy = true;
    failed = false;
    try {
      ended = await trips.end(id, stop.system_id64);
    } catch {
      failed = true;
    } finally {
      busy = false;
    }
  }
</script>

{#if trip}
  <div class="end-trip" data-end-trip={trip.trip_id}>
    <p>“{trip.name}” is still going in the flight log. End the trip here?</p>
    <div class="keys">
      <Key
        kind={told ? 'quiet' : 'main'}
        disabled={busy}
        onclick={() => void end(trip.trip_id)}>End it</Key
      >
      <Key
        disabled={busy}
        onclick={() => void putNewsAway([askedNews(trip.trip_id)])}>Not yet</Key
      >
    </div>
    {#if failed}
      <p role="alert">That could not be done just now. Try again.</p>
    {/if}
  </div>
{:else if told && ended}
  <p class="ended" role="status" data-trip-ended>
    “{ended.name}” has ended.
    <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- mapHref resolves the Map route -->
    <a href={mapHref(null, ended.trip_id)}>See what came of it</a>
  </p>
{/if}

<style>
  .end-trip {
    display: grid;
    gap: 0.6rem;
  }
  p {
    margin: 0;
    font-size: 0.9rem;
    line-height: 1.5;
    overflow-wrap: anywhere;
  }
  .keys {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  a {
    color: var(--neon-hi);
    text-decoration: underline;
    text-underline-offset: 0.2rem;
  }
  a:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
</style>
