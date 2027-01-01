<script lang="ts">
  // "Trips" in the Map page's flight log: the list of them, or one with its
  // sums. The open trip's route is on the map. Nothing here is kept but a
  // trip's name and days.
  import { figure } from '$lib/words/figures';
  import { tick } from 'svelte';
  import { ChevronLeft, ChevronRight, Pencil, Trash2 } from '@lucide/svelte';
  import type { JournalTrip } from '$lib/api/client';
  import Badge from '$lib/components/kit/Badge.svelte';
  import BigNumber from '$lib/components/kit/BigNumber.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import { credits } from '$lib/features/exobiology/my-samples';
  import { dayInWords } from '$lib/galaxy-map/flight-log';
  import { andOnACarrier, madeByACarrier } from '$lib/words/on-a-carrier';
  import {
    daysInWords,
    isBroken,
    isOnTrip,
    thinnedInWords,
  } from '$lib/galaxy-map/trip';
  import { cameOfInWords, isGoing } from '$lib/features/trips-ahead/flown';
  import { plannedHref } from '$lib/galaxy-map/trip-ahead';
  import type { FlightLog } from './flight-log.svelte';
  import TripForm from './TripForm.svelte';
  import type { Trips } from './trips.svelte';

  let {
    trips,
    log,
    open,
    ongo,
    onwhole,
  }: {
    trips: Trips;
    /** Whose each trip is, and the days they flew. */
    log: Pick<FlightLog, 'whose' | 'daysOf'>;
    /** The number of the trip that is open, or null for the list. */
    open: string | null;
    /** Go to a trip, a day, or "trips" for the list. */
    ongo: (log: string) => void;
    /** Show all of the route again; not given when there is no map. */
    onwhole?: () => void;
  } = $props();

  let editing = $state(false);
  let deleting = $state(false);
  let busy = $state(false);
  let failed = $state(false);
  let keep = $state<HTMLElement>();

  const flown = $derived(trips.flown);
  const trip = $derived(
    trips.list.find((one) => one.trip_id === open) ?? flown?.trip ?? null,
  );
  const itsDays = $derived(
    trip
      ? log.daysOf(trip.commander_id).filter((day) => isOnTrip(day, trip))
      : [],
  );
  /** What came of one that has ended. */
  const came = $derived(
    flown && trip && !isGoing(trip) ? cameOfInWords(flown) : null,
  );
  const rounded = (one: number) => figure(one, 0);
  const inFull = (day: string) =>
    dayInWords(day, { day: 'numeric', month: 'long', year: 'numeric' });

  /** Whose it is, where that does not go without saying, and its days. */
  const said = (one: JournalTrip) =>
    [log.whose(one.commander_id), daysInWords(one)]
      .filter((part) => part)
      .join(' · ');

  // Another trip starts with neither open.
  $effect(() => {
    void open;
    editing = deleting = failed = false;
  });

  async function askToDelete(): Promise<void> {
    editing = false;
    deleting = true;
    await tick();
    // The safe answer is the one under the member's hand.
    keep?.querySelector('button')?.focus();
  }

  async function doIt(what: () => Promise<void>): Promise<void> {
    busy = true;
    failed = false;
    try {
      await what();
    } catch {
      failed = true;
    } finally {
      busy = false;
    }
  }
</script>

{#snippet retry()}
  <Key onclick={() => void trips.retry()}>Try again</Key>
{/snippet}

{#if open === null}
  <div class="trips" data-trips={trips.state}>
    {#if trips.state === 'not-ready'}
      <p>Trips are not ready on this site yet.</p>
    {:else if trips.state === 'error'}
      <p role="alert">
        Your trips could not be read just now. {@render retry()}
      </p>
    {:else if trips.state === 'loading'}
      <p role="status">Reading your trips…</p>
    {:else if trips.list.length === 0}
      <p data-trips-empty>
        No trips yet. Under Days, go to the day one began and press Start a trip
        here.
      </p>
    {:else}
      <ul class="list">
        {#each trips.list as one (one.trip_id)}
          <li>
            <button
              type="button"
              data-trip={one.trip_id}
              onclick={() => ongo(one.trip_id)}
            >
              <span class="words">
                <strong>{one.name}</strong>
                <span>{said(one)}</span>
              </span>
              {#if one.last_day === null}<Badge tone="good">Still going</Badge
                >{/if}
              <ChevronRight aria-hidden="true" size={18} />
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
{:else}
  <div class="trips" data-trip-open={open}>
    <button
      type="button"
      class="quiet-button back"
      onclick={() => ongo('trips')}
      ><ChevronLeft aria-hidden="true" size={16} /> All trips</button
    >
    {#if trips.problem === 'gone'}
      <p role="alert">You have no such trip.</p>
    {:else if !trip}
      {#if trips.problem}
        <p role="alert">
          That trip could not be read just now. {@render retry()}
        </p>
      {:else}
        <p role="status">Reading your trip…</p>
      {/if}
    {:else}
      <div class="head">
        <h2>{trip.name}</h2>
        <p>
          {said(trip)}
          {#if trip.last_day === null}<Badge tone="good">Still going</Badge
            >{/if}
        </p>
        {#if came}<p class="came" data-trip-came>{came}</p>{/if}
        {#if trip.planned}
          {@const plan = plannedHref(trip.planned)}
          <button type="button" class="plan" onclick={() => ongo(plan)}
            >The stops you planned</button
          >
        {/if}
      </div>
      {#if trips.problem === 'too-long'}
        <p role="alert">
          This trip has too many jumps to add up. Give it a later first day.
        </p>
      {:else if trips.problem}
        <p role="alert">
          That trip could not be added up just now. {@render retry()}
        </p>
      {:else if !flown}
        <p role="status">Adding up your trip…</p>
      {:else}
        <div class="sums" data-trip-sums>
          <BigNumber
            label="Jumps"
            value={flown.jumps}
            format={rounded}
            note={madeByACarrier(flown)?.replace(/^o/u, 'O')}
          />
          <BigNumber
            label="Light years flown"
            value={flown.light_years}
            format={rounded}
            note={andOnACarrier(flown.carried_ly)}
          />
          <BigNumber
            label="Bodies scanned"
            value={flown.bodies_scanned}
            format={rounded}
          />
          <BigNumber
            label="First discoveries"
            value={flown.first_discoveries}
            format={rounded}
          />
          <BigNumber label="Samples" value={flown.samples} format={rounded} />
          <BigNumber
            label="Sold for"
            value={flown.earned_cr}
            format={credits}
          />
        </div>
        {#if flown.jumps === 0}
          <p>No jumps in your journals for these days.</p>
        {/if}
        {#if thinnedInWords(flown)}<p data-trip-thinned>
            {thinnedInWords(flown)}
          </p>{/if}
        {#if isBroken(flown.route)}<p class="gap">
            Some of the way is not in your journals.
          </p>{/if}
        {#if onwhole && flown.route.length}
          <Key onclick={onwhole} data-trip-whole>Show whole route</Key>
        {/if}
      {/if}
      {#if itsDays.length}
        <details data-trip-days>
          <summary
            >{itsDays.length === 1
              ? 'Its 1 day with flights'
              : `Its ${itsDays.length} days with flights`}</summary
          >
          <ul class="days">
            {#each itsDays as day (day)}
              <li>
                <button
                  type="button"
                  class="secondary-button"
                  onclick={() => ongo(day)}>{inFull(day)}</button
                >
              </li>
            {/each}
          </ul>
        </details>
      {/if}
      {#if editing}
        {#key trip}
          <TripForm
            {trip}
            action="Save"
            onsave={async (next) => {
              await trips.change(trip.trip_id, next);
              editing = false;
            }}
            oncancel={() => (editing = false)}
          />
        {/key}
      {:else if deleting}
        <div class="delete" bind:this={keep} data-trip-delete>
          <p>
            Delete “{trip.name}”? Only its name and days go: your journals stay.
          </p>
          <div class="keys">
            <Key onclick={() => (deleting = false)}>Keep it</Key>
            <Key
              kind="danger"
              disabled={busy}
              onclick={() =>
                void doIt(async () => {
                  await trips.remove(trip.trip_id);
                  ongo('trips');
                })}>Delete trip</Key
            >
          </div>
        </div>
      {:else}
        <div class="keys">
          {#if trip.last_day === null && itsDays.length}
            <Key
              disabled={busy}
              data-trip-end
              onclick={() =>
                void doIt(() =>
                  trips.change(trip.trip_id, {
                    name: trip.name,
                    first_day: trip.first_day,
                    last_day: itsDays[0],
                  }),
                )}
              >End on {dayInWords(itsDays[0], {
                day: 'numeric',
                month: 'short',
              })}</Key
            >
          {/if}
          <Key onclick={() => (editing = true)} data-trip-edit>
            {#snippet icon()}<Pencil aria-hidden="true" size={15} />{/snippet}
            Change
          </Key>
          <Key onclick={() => void askToDelete()} data-trip-remove>
            {#snippet icon()}<Trash2 aria-hidden="true" size={15} />{/snippet}
            Delete
          </Key>
        </div>
      {/if}
      {#if failed}
        <p role="alert">That could not be done just now. Try again.</p>
      {/if}
    {/if}
  </div>
{/if}

<style>
  .trips {
    display: grid;
    gap: 0.9rem;
    min-width: 0;
  }
  p {
    margin: 0;
    font-size: 0.88rem;
    line-height: 1.5;
  }
  ul {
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
  .list button:active {
    background: var(--neon-soft);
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
  .head {
    display: grid;
    gap: 0.25rem;
  }
  .head p {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    color: var(--text-muted);
  }
  .head .came {
    color: var(--text);
    font-family: var(--font-hud);
    font-size: 1.15rem;
    line-height: 1.25;
  }
  .plan {
    justify-self: start;
    padding: 0;
    border: 0;
    background: none;
    color: var(--neon-hi);
    font: inherit;
    font-size: 0.88rem;
    text-decoration: underline;
    text-underline-offset: 0.2rem;
    cursor: pointer;
  }
  h2 {
    margin: 0;
    font-size: 1.5rem;
    line-height: 1.15;
    overflow-wrap: anywhere;
  }
  .sums {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.5rem;
    --big-number-size: 2.1rem;
  }
  .gap {
    color: var(--warn);
  }
  details {
    font-size: 0.88rem;
  }
  summary {
    width: fit-content;
    color: var(--neon-hi);
    cursor: pointer;
  }
  .days {
    grid-template-columns: 1fr 1fr;
    max-height: 14rem;
    margin-top: 0.5rem;
    overflow: auto;
    scrollbar-width: thin;
  }
  .days button {
    width: 100%;
    min-height: 2.2rem;
    margin: 0;
    padding: 0 0.4rem;
    font-size: 0.82rem;
  }
  .keys {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .delete {
    display: grid;
    gap: 0.7rem;
    padding: 0.8rem;
    border: 1px solid var(--danger-line);
    border-radius: var(--radius);
  }
  button:focus-visible,
  summary:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  @media (prefers-reduced-motion: reduce) {
    .list button {
      transition: none;
    }
  }
</style>
