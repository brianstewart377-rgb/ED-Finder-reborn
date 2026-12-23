<script lang="ts">
  // "Planned", in the Map page's flight log: the trips the member is planning,
  // or the one that is open (./TripAhead.svelte).
  import { resolve } from '$app/paths';
  import { ChevronLeft, ChevronRight, Plus } from '@lucide/svelte';
  import { auth } from '$lib/auth/auth';
  import Badge from '$lib/components/kit/Badge.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import {
    createMyRoute,
    sameStops,
  } from '$lib/features/route/my-route.svelte';
  import type { Trips } from '$lib/features/map/trips.svelte';
  import { PLANNED, plannedHref } from '$lib/galaxy-map/trip-ahead';
  import { doneOf, toRoute } from './trip-ahead';
  import TripAhead from './TripAhead.svelte';
  import {
    FIRST_NAME,
    NOT_READY,
    type TripsAheadState,
  } from './trips-ahead.svelte';

  let {
    planned,
    open,
    picked,
    commanders,
    flown,
    ongo,
    onpick,
    onwhole,
  }: {
    planned: TripsAheadState;
    /** The number of the trip that is open, or null for the list. */
    open: string | null;
    /** The system whose card is open. */
    picked: string | null;
    /** Whose a trip in the flight log can be. */
    commanders: readonly { commander_id: string; commander_name: string }[];
    /** The trips in the flight log. */
    flown: Trips;
    ongo: (log: string) => void;
    onpick: (id64: string) => void;
    /** Show all of the trip again; not given when there is no map. */
    onwhole?: () => void;
  } = $props();

  const route = createMyRoute();
  let busy = $state(false);
  let naming = $state<string | null>(null);

  const trip = $derived(
    planned.trips.find((one) => one.trip_id === open) ?? null,
  );
  const count = (many: number) =>
    `${many} ${many === 1 ? 'system' : 'systems'}`;

  /** "My trip", "My trip 2". */
  const nextName = $derived.by(() => {
    const taken = new Set(planned.trips.map((one) => one.name));
    let name = FIRST_NAME;
    for (let n = 2; taken.has(name); n += 1) name = `${FIRST_NAME} ${n}`;
    return name;
  });

  async function start(): Promise<void> {
    if (busy) return;
    busy = true;
    const made = await planned.add(nextName);
    busy = false;
    if (!made) return;
    naming = made.trip_id;
    ongo(plannedHref(made.trip_id));
  }
</script>

<div class="planned" data-planned={planned.state}>
  {#if planned.state === 'signed-out'}
    <p><a href={resolve('/account')}>Sign in</a> to keep a trip.</p>
  {:else if planned.state === 'checking'}
    <p role="status">Checking your sign-in…</p>
  {:else if planned.state === 'not-ready'}
    <p>{NOT_READY}</p>
  {:else if planned.state === 'error'}
    <p role="alert">
      Your planned trips could not be read just now.
      <Key onclick={() => void planned.retry()}>Try again</Key>
    </p>
  {:else if planned.state === 'loading'}
    <p role="status">Reading your planned trips…</p>
  {:else if open === null}
    {#if planned.trips.length === 0}
      <p data-planned-empty>
        Systems to visit, in an order that wastes few jumps, and sent to EDMC
        one at a time.
      </p>
    {:else}
      <ul class="list">
        {#each planned.trips as one (one.trip_id)}
          {@const stops = one.stops}
          <li>
            <button
              type="button"
              data-planned-trip={one.trip_id}
              onclick={() => ongo(plannedHref(one.trip_id))}
            >
              <span class="words">
                <strong>{one.name}</strong>
                <span>{count(stops.length)}</span>
              </span>
              {#if stops.length && (doneOf(route.now, stops) || sameStops(route.now, toRoute(stops)))}<Badge
                  tone="good">In EDMC</Badge
                >{/if}
              <ChevronRight aria-hidden="true" size={18} />
            </button>
          </li>
        {/each}
      </ul>
    {/if}
    <div>
      <Key
        kind={planned.trips.length ? 'quiet' : 'main'}
        disabled={busy}
        onclick={() => void start()}
        data-planned-new
      >
        {#snippet icon()}<Plus aria-hidden="true" size={16} />{/snippet}
        New trip
      </Key>
    </div>
    {#if planned.problem}<p role="alert">{planned.problem}</p>{/if}
  {:else}
    <button
      type="button"
      class="quiet-button back"
      onclick={() => ongo(PLANNED)}
      ><ChevronLeft aria-hidden="true" size={16} /> All planned trips</button
    >
    {#if trip}
      {#key trip.trip_id}
        <TripAhead
          {trip}
          {planned}
          {route}
          {picked}
          {commanders}
          {flown}
          account={$auth.user?.account_id ?? ''}
          named={naming !== trip.trip_id}
          {ongo}
          {onpick}
          {onwhole}
        />
      {/key}
    {:else}
      <p role="alert">You have no such trip.</p>
      {#if planned.problem}<p role="alert">{planned.problem}</p>{/if}
    {/if}
  {/if}
</div>

<style>
  .planned {
    display: grid;
    gap: 0.9rem;
    min-width: 0;
  }
  p {
    margin: 0;
    font-size: 0.88rem;
    line-height: 1.5;
  }
  a {
    color: var(--neon-hi);
    text-decoration: underline;
    text-underline-offset: 0.2rem;
  }
  .list {
    display: grid;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .list button {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    width: 100%;
    padding: 0.7rem 0.8rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--row-face);
    color: var(--text);
    text-align: left;
    cursor: pointer;
    transition: border-color 0.16s var(--ease);
  }
  .list button:hover {
    border-color: var(--key-line-lit);
    background: var(--menu-lit-face);
  }
  .words {
    display: grid;
    flex: 1;
    gap: 0.1rem;
    min-width: 0;
  }
  .words strong {
    font-family: var(--font-hud);
    font-size: 1.15rem;
    line-height: 1.2;
    overflow-wrap: anywhere;
  }
  .words span {
    color: var(--text-muted);
    font-size: 0.82rem;
  }
  .back {
    display: inline-flex;
    align-items: center;
    justify-self: start;
    gap: 0.25rem;
    min-height: 2.1rem;
    margin: 0;
    padding: 0.2rem 0.75rem 0.2rem 0.5rem;
    font-size: 0.82rem;
  }
  button:focus-visible,
  a:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  @media (prefers-reduced-motion: reduce) {
    .list button {
      transition: none;
    }
  }
</style>
