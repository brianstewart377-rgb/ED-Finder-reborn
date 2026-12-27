<script lang="ts">
  // "Fly these tonight": the systems on a page become the evening's trip, and
  // EDMC shows the first of them. One line says what was made of it, with an
  // Undo that takes all of it back.
  import { tick } from 'svelte';
  import type { TripAheadStop } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';
  import Key from '$lib/components/kit/Key.svelte';
  import { mapHref } from '$lib/features/map/map-href';
  import { PLANNED, plannedHref } from '$lib/galaxy-map/trip-ahead';
  import {
    createFlyTonight,
    howFarTonight,
    type Evening,
  } from './fly-tonight.svelte';
  import UnderKeys from './UnderKeys.svelte';

  let {
    stops,
    called,
    main = false,
    commander = null,
    places = null,
    start = null,
    rangeLy = null,
  }: {
    stops: readonly TripAheadStop[];
    /** What the trip is for, the beginning of its name: "Exobiology". */
    called?: string;
    /** The one key that the page is for. */
    main?: boolean;
  } & Evening = $props();

  const tonight = createFlyTonight();
  /** What the press gives them to fly. */
  const far = $derived(howFarTonight(stops, { places, start, rangeLy }));
  const words = $derived(
    `Fly ${stops.length === 1 ? 'this one' : `these ${stops.length}`} tonight${far ? `, ${far}` : ''}`,
  );
  const made = $derived(tonight.made);
  /** They are flying these: the key is back for a list with others in it. */
  const flying = $derived(
    made !== null &&
      stops.every(({ system_id64 }) =>
        made.trip.stops.some((one) => one.system_id64 === system_id64),
      ),
  );
  /** The same when they come back to the page: nobody makes it twice. */
  const under = $derived(
    made || tonight.busy ? null : tonight.under(stops, commander),
  );
  const instead = $derived(
    flying || under || tonight.busy ? null : tonight.instead(commander),
  );
  const answer = $derived(
    [
      made?.words ??
        (under &&
          `These are in EDMC already: stop ${under.at} of ${under.of} is next.`),
      tonight.said ?? instead,
    ]
      .filter(Boolean)
      .join(' '),
  );
  let key = $state<HTMLElement>();
  let line = $state<HTMLElement>();

  // What was pressed has gone from under the keyboard.
  async function fly(): Promise<void> {
    await tonight.fly(stops, { commander, start, rangeLy }, called);
    await tick();
    if (made) line?.querySelector('a')?.focus({ preventScroll: true });
  }
  async function undo(): Promise<void> {
    await tonight.undo();
    await tick();
    if (!made) key?.querySelector('button')?.focus({ preventScroll: true });
  }
</script>

{#if $auth.authenticated && tonight.ready}
  {#if !flying && !under}
    <span bind:this={key} class="key" data-fly-tonight>
      <Key
        kind={main ? 'main' : undefined}
        disabled={tonight.busy || !stops.length}
        onclick={() => void fly()}>{words}</Key
      >
    </span>
  {/if}
  <UnderKeys
    bind:line
    words={answer}
    data-flown-tonight={made ? '' : undefined}
  >
    {#if made}
      <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- mapHref resolves the Map route -->
      <a href={mapHref(null, plannedHref(made.trip.trip_id))}>Open the trip</a>
      <button type="button" disabled={tonight.busy} onclick={() => void undo()}
        >Undo</button
      >
    {:else if under}
      <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- mapHref resolves the Map route -->
      <a href={mapHref(null, PLANNED)}>Your trips</a>
    {/if}
  </UnderKeys>
{/if}

<style>
  .key {
    display: contents;
  }
</style>
