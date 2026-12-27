<script lang="ts">
  // "Add to trip": systems from where the member is looking at them, for the
  // planned trip changed last that is not flown yet (or a new one). Nothing is
  // asked before it is pressed; then one line says which trip they are in, with
  // an Undo, and a key that puts them in a new one instead.
  import { tick } from 'svelte';
  import type { TripAheadStop } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';
  import Key from '$lib/components/kit/Key.svelte';
  import { mapHref } from '$lib/features/map/map-href';
  import { plannedHref } from '$lib/galaxy-map/trip-ahead';
  import {
    createTripChanges,
    type Added,
    type TripChanges,
  } from './trips-ahead.svelte';

  let {
    stops,
    into = null,
    trips = createTripChanges(),
    words = 'Add to trip',
    about,
    button,
    called,
  }: {
    stops: readonly TripAheadStop[];
    /** The trip that is open on this page. */
    into?: string | null;
    /** The page's own, where it has several of these or shows the trips: two
     *  would not know of each other. */
    trips?: TripChanges;
    words?: string;
    /** The system's name, where the page has a key for each of several. */
    about?: string;
    /** The class of a plain button, where the keys beside it are such. */
    button?: string;
    /** What a new trip from here is for, the beginning of its name:
     *  "Exobiology". */
    called?: string;
  } = $props();

  let busy = $state(false);
  let said = $state.raw<Added | null>(null);
  let takenOff = $state(false);
  let line = $state<HTMLElement>();

  // Of other systems nothing has been said yet.
  const which = $derived(stops.map((one) => one.system_id64).join());
  $effect(() => {
    void which;
    said = null;
    takenOff = false;
  });

  async function add(): Promise<void> {
    if (busy) return;
    busy = true;
    takenOff = false;
    said = null;
    const for_ = which;
    const answer = await trips.addSystems(stops, { trip: into, called });
    if (for_ === which) said = answer;
    busy = false;
  }

  async function undo(): Promise<void> {
    if (busy || !said) return;
    busy = true;
    const was = said;
    const done = await trips.takeBack(was);
    if (said === was) {
      said = done ? null : { ...was, why: trips.problem };
      takenOff = done;
    }
    busy = false;
    await tick();
    // Undo has gone from under the keyboard.
    const key = line?.previousElementSibling;
    if (done && key instanceof HTMLElement) key.focus({ preventScroll: true });
  }

  /** Out of the trip they went into, and into a new one. */
  async function anew(): Promise<void> {
    if (busy || !said) return;
    busy = true;
    const was = said;
    const for_ = which;
    // What was in it before the press stays there.
    const out = !was.systems.length || (await trips.takeBack(was));
    const now = out
      ? await trips.addSystems(stops, { fresh: true, called })
      : { ...was, why: trips.problem };
    if (for_ === which) said = now;
    busy = false;
  }

  const answer = $derived.by((): string => {
    if (takenOff) return 'Taken off again.';
    if (!said) return '';
    const { trip, systems, why } = said;
    if (!trip) return why ?? 'That could not be kept just now. Try again.';
    const into = `${trip.name}.`;
    const what = !systems.length
      ? why
        ? ''
        : stops.length === 1
          ? `Already in ${into}`
          : `All of them are in ${into}`
      : stops.length === 1
        ? `Added to ${into}`
        : `${systems.length} added to ${into}`;
    return [what, why].filter(Boolean).join(' ');
  });
  const label = $derived(about ? `${words}: ${about}` : undefined);
</script>

{#if $auth.authenticated}
  {#if button}
    <button
      type="button"
      class={button}
      aria-label={label}
      disabled={busy || !stops.length}
      data-add-to-trip
      onclick={() => void add()}>{words}</button
    >
  {:else}
    <Key
      aria-label={label}
      disabled={busy || !stops.length}
      data-add-to-trip
      onclick={() => void add()}>{words}</Key
    >
  {/if}
  <span
    bind:this={line}
    class="said"
    class:nothing={!answer}
    data-added-to-trip={answer ? '' : undefined}
  >
    <span role="status">{answer}</span>
    {#if said?.trip}
      <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- mapHref resolves the Map route -->
      <a href={mapHref(null, plannedHref(said.trip.trip_id))}>Open the trip</a>
      {#if said.systems.length}
        <button type="button" onclick={() => void undo()}>Undo</button>
      {/if}
      {#if !said.made && into === null}
        <button type="button" onclick={() => void anew()}
          >Into a new trip</button
        >
      {/if}
    {/if}
  </span>
{/if}

<style>
  /* The key stands among the page's own keys, and the line under all of them,
     whatever the page has every key be. */
  .said {
    display: flex;
    flex: 1 0 100% !important;
    flex-wrap: wrap;
    grid-column: 1 / -1;
    order: 1;
    gap: 0.1rem 0.7rem;
    padding: 0 !important;
    color: var(--text-muted);
    font-size: 0.8rem;
    line-height: 1.5;
    text-align: left;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .said.nothing {
    position: absolute;
  }
  a,
  .said button {
    color: var(--neon-hi);
    text-decoration: underline;
    text-underline-offset: 0.2rem;
  }
  .said button {
    margin: 0;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    cursor: pointer;
  }
  a:focus-visible,
  .said button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
</style>
