<script lang="ts">
  // "Add to trip": systems from where the member is looking at them, for the
  // planned trip changed last that is not flown yet (or a new one). Nothing is
  // asked before it is pressed; then one line says which trip they are in, with
  // an Undo, and a key that puts them in a new one instead. Among the keys at the
  // top of a page that line would move all of the page: there it is `floating`,
  // in a box over it.
  import { tick } from 'svelte';
  import type { TripAheadStop } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';
  import FloatBox from '$lib/components/kit/FloatBox.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import { mapHref } from '$lib/features/map/map-href';
  import { plannedHref } from '$lib/galaxy-map/trip-ahead';
  import {
    createTripChanges,
    type Added,
    type TripChanges,
  } from './trips-ahead.svelte';
  import UnderKeys from './UnderKeys.svelte';

  let {
    stops,
    into = null,
    trips = createTripChanges(),
    words = 'Add to trip',
    about,
    button,
    called,
    floating = false,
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
    floating?: boolean;
  } = $props();

  let busy = $state(false);
  let said = $state.raw<Added | null>(null);
  let takenOff = $state(false);
  let line = $state<HTMLElement>();
  let all = $state<HTMLElement>();
  /** The box, where what is said is in one. */
  let open = $state(false);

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
    open = true;
    busy = false;
  }

  const theKey = (): HTMLElement | undefined =>
    all?.querySelector<HTMLElement>('[data-add-to-trip]') ?? undefined;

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
    const key = floating ? theKey() : line?.previousElementSibling;
    if (done && key instanceof HTMLElement) key.focus({ preventScroll: true });
  }

  /** Into a new trip, and only then out of the one they went into: whatever
   *  fails, they are in one of them. */
  async function anew(): Promise<void> {
    if (busy || !said) return;
    busy = true;
    const was = said;
    const for_ = which;
    let now = await trips.addSystems(stops, { fresh: true, called });
    if (!now.trip) now = { ...was, why: now.why };
    // What was in it before the press stays there.
    else if (was.systems.length) {
      if (await trips.takeBack(was))
        // Changed last again: the next ones go into it too.
        await trips.keep(now.trip.trip_id, {});
      else now = { ...now, why: trips.problem };
    }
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

{#snippet key()}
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
{/snippet}
{#snippet further()}
  {#if said?.trip}
    <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- mapHref resolves the Map route -->
    <a href={mapHref(null, plannedHref(said.trip.trip_id))}>Open the trip</a>
    {#if said.systems.length}
      <button type="button" onclick={() => void undo()}>Undo</button>
    {/if}
    {#if !said.made && into === null}
      <button type="button" onclick={() => void anew()}>Into a new trip</button>
    {/if}
  {/if}
{/snippet}

{#if !$auth.authenticated}
  <!-- Trips are for members. -->
{:else if floating}
  <span class="floating" bind:this={all}>
    {@render key()}
    <!-- It is there before there is anything to say: else a new one is not read. -->
    <span class="unseen" role="status">{answer}</span>
    {#if open && answer}
      <FloatBox
        by={theKey}
        inside={() => all}
        onclose={() => (open = false)}
        aria-label={`${words}: ${stops[0]?.system ?? ''}`}
        data-added-to-trip=""
      >
        <span class="says">{answer}</span>
        {@render further()}
      </FloatBox>
    {/if}
  </span>
{:else}
  {@render key()}
  <UnderKeys
    bind:line
    words={answer}
    data-added-to-trip={answer ? '' : undefined}>{@render further()}</UnderKeys
  >
{/if}

<style>
  /* The key stands in the row as if it stood there alone. */
  .floating {
    display: contents;
  }
  .unseen {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .says {
    flex: 1 0 100%;
  }
  .floating :global(:is(a, .box button)) {
    color: var(--neon-hi);
    text-decoration: underline;
    text-underline-offset: 0.2rem;
  }
  .floating :global(.box button) {
    margin: 0;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    cursor: pointer;
  }
  .floating :global(:is(a, .box button):focus-visible) {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
</style>
