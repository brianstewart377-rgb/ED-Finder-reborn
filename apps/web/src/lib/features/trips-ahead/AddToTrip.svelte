<script lang="ts">
  // "Add to trip": systems from where the member is looking at them, for the
  // planned trip changed last (or a first one). Nothing is asked before it is
  // pressed; then it says which trip they are in.
  import type { TripAheadStop } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';
  import { mapHref } from '$lib/features/map/map-href';
  import { plannedHref } from '$lib/galaxy-map/trip-ahead';
  import {
    createTripsAhead,
    type Added,
    type TripsAheadState,
  } from './trips-ahead.svelte';

  let {
    stops,
    into = null,
    trips = createTripsAhead(() => false),
    words = 'Add to trip',
  }: {
    stops: readonly TripAheadStop[];
    /** The trip that is open on this page. */
    into?: string | null;
    /** The page's own, where it has them: two would not know of each other. */
    trips?: TripsAheadState;
    words?: string;
  } = $props();

  let busy = $state(false);
  let said = $state<Added | null>(null);

  // Of other systems nothing has been said yet.
  const which = $derived(stops.map((one) => one.system_id64).join());
  $effect(() => {
    void which;
    said = null;
  });

  async function add(): Promise<void> {
    if (busy) return;
    busy = true;
    said = null;
    const about = which;
    const answer = await trips.addSystems(stops, into);
    if (about === which) said = answer;
    busy = false;
  }

  const answer = $derived.by((): string => {
    if (!said) return '';
    if (!said.trip || (!said.added && said.why))
      return said.why ?? 'That could not be kept just now. Try again.';
    if (!said.added)
      return stops.length === 1 ? 'Already in' : 'All of them are already in';
    return `${said.why ? `${said.why} ` : ''}${stops.length === 1 ? 'Added to' : `${said.added} added to`}`;
  });
</script>

{#if $auth.authenticated}
  <button
    type="button"
    class="secondary-button"
    disabled={busy || !stops.length}
    data-add-to-trip
    onclick={() => void add()}>{words}</button
  >
  <span
    class="said"
    class:nothing={!said}
    role="status"
    data-added-to-trip={said ? '' : undefined}
    >{answer}
    {#if said?.trip && (said.added || !said.why)}
      <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- mapHref resolves the Map route -->
      <a href={mapHref(null, plannedHref(said.trip.trip_id))}
        >{said.trip.name}</a
      >{/if}</span
  >
{/if}

<style>
  .said {
    flex-basis: 100%;
    color: var(--text-muted);
    font-size: 0.8rem;
    line-height: 1.4;
  }
  .said.nothing {
    position: absolute;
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
