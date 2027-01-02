<script lang="ts">
  // "Fly these tonight": the systems on a page become the evening's trip, and
  // EDMC shows the first of them. One line says what was made of it, with an
  // Undo that takes all of it back. What the page would rather leave out is left
  // out, and a line says how many and takes them too in one press.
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
    leaveOut = null,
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
    /** The systems of these that it does without unless they are wanted too, and
     *  what is the matter with them: "a chance under 1 in 6". */
    leaveOut?: Readonly<{ systems: ReadonlySet<string>; why: string }> | null;
  } & Evening = $props();

  const tonight = createFlyTonight();
  /** Those that they want all the same. Others of a later list are left out again. */
  let wanted = $state.raw<ReadonlySet<string>>(new Set());
  const doubtful = $derived(
    stops.filter((one) => leaveOut?.systems.has(one.system_id64)),
  );
  const leftOut = $derived(
    doubtful.filter((one) => !wanted.has(one.system_id64)),
  );
  const taken = $derived(stops.filter((one) => !leftOut.includes(one)));
  /** What the press gives them to fly. */
  const far = $derived(howFarTonight(taken, { places, start, rangeLy }));
  const words = $derived(
    `Fly ${taken.length === 1 ? 'this one' : `these ${taken.length}`} tonight${far ? `, ${far}` : ''}`,
  );
  const made = $derived(tonight.made);
  /** They are flying these: the key is back for a list with others in it. */
  const flying = $derived(
    made !== null &&
      taken.every(({ system_id64 }) =>
        made.trip.stops.some((one) => one.system_id64 === system_id64),
      ),
  );
  /** The same when they come back to the page: nobody makes it twice. */
  const under = $derived(
    made || tonight.busy ? null : tonight.under(taken, commander),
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
  /** The same line and the same key for both, so that it can be pressed back. */
  const without = $derived.by(() => {
    const many = (leftOut.length ? leftOut : doubtful).length;
    if (!many || flying || under) return null;
    const them = many === 1 ? 'it' : 'them';
    return leftOut.length
      ? {
          words: `Leaves out ${many} with ${leaveOut!.why}.`,
          key: `Take ${them} too`,
        }
      : {
          words: `With ${many} that ${many === 1 ? 'has' : 'have'} ${leaveOut!.why}.`,
          key: `Leave ${them} out`,
        };
  });
  const turn = () =>
    (wanted = new Set(leftOut.length ? leaveOut!.systems : []));
  let key = $state<HTMLElement>();
  let line = $state<HTMLElement>();

  // What was pressed has gone from under the keyboard.
  async function fly(): Promise<void> {
    await tonight.fly(taken, { commander, start, rangeLy }, called);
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
        disabled={tonight.busy || !taken.length}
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
  {#if without}
    <UnderKeys words={without.words} data-left-out>
      <button type="button" disabled={tonight.busy} onclick={turn}
        >{without.key}</button
      >
    </UnderKeys>
  {/if}
{/if}

<style>
  .key {
    display: contents;
  }
  /* Long words for a key: on two lines on a phone with larger text. */
  .key > :global(.kit-key) {
    max-width: 100%;
    padding-block: 0.3rem;
    white-space: normal;
  }
</style>
