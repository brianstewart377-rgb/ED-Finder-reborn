<script lang="ts">
  // "Flight log", in the Map page's panel: one day of the member's own
  // travels, its sums at the top and its stops in the order they were flown;
  // or their named trips (./TripsLog.svelte); or the trips they are planning
  // ($lib/features/trips-ahead). The route is on the map while this is open;
  // pressing a stop looks at it there.
  import { figure } from '$lib/words/figures';
  import { tick } from 'svelte';
  import { resolve } from '$app/paths';
  import {
    CalendarDays,
    ChevronLeft,
    ChevronRight,
    Flag,
    Route,
  } from '@lucide/svelte';
  import type { JournalFlightStop, JournalTrip } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';
  import CopyText from '$lib/components/CopyText.svelte';
  import Badge from '$lib/components/kit/Badge.svelte';
  import CommanderSwitch from '$lib/features/build/CommanderSwitch.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import Select from '$lib/components/kit/Select.svelte';
  import Switch from '$lib/components/kit/Switch.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import type { TripsAheadState } from '$lib/features/trips-ahead/trips-ahead.svelte';
  import TripsAhead from '$lib/features/trips-ahead/TripsAhead.svelte';
  import { credits } from '$lib/features/exobiology/my-samples';
  import {
    clock,
    dayInWords,
    daysOfMonth,
    deathNote,
    gapBefore,
    gapNote,
    FILL_THE_HOLE,
    holeNote,
    monthsOf,
    nameOfStop,
    placeOfStop,
    stopMarks,
    stopNote,
  } from '$lib/galaxy-map/flight-log';
  import { carrierInWords } from '$lib/words/on-a-carrier';
  import { PLANNED } from '$lib/galaxy-map/trip-ahead';
  import { stellarPresentation } from '$lib/spatial/stellar-presentation';
  import type { FlightLog } from './flight-log.svelte';
  import TripForm from './TripForm.svelte';
  import TripsLog from './TripsLog.svelte';
  import type { Trips } from './trips.svelte';

  /** How many stops the list opens with: a day can have hundreds. */
  const FIRST_STOPS = 60;

  let {
    log,
    trips,
    planned,
    view,
    trip,
    plan,
    picked,
    ongo,
    onpick,
    onwhole,
  }: {
    log: FlightLog;
    trips: Trips;
    planned: TripsAheadState;
    view: 'days' | 'trips' | 'planned';
    /** The number of the trip that is open. */
    trip: string | null;
    /** The number of the planned trip that is open. */
    plan: string | null;
    /** The system whose card is open. */
    picked: string | null;
    /** Go to a day, a trip, "trips" or "planned" for a list, or "latest" for
     *  the newest day. */
    ongo: (log: string) => void;
    onpick: (id64: string) => void;
    /** Show all of the day's route again; not given when there is no map. */
    onwhole?: () => void;
  } = $props();

  const uid = $props.id();
  let calendarOpen = $state(false);
  let dateButton = $state<HTMLButtonElement>();
  /** The month the calendar was turned to, or null for the open day's. */
  let turnedTo = $state<string | null>(null);
  /** The day a trip is being named from. */
  let startingOn = $state<string | null>(null);
  let startKey = $state<HTMLElement>();
  let endFailed = $state(false);
  /** The day all the stops were asked for. */
  let allOf = $state<string | null>(null);

  const place = $derived(log.open ? log.days.indexOf(log.open) : -1);
  const older = $derived(log.days[place + 1] ?? null);
  const newer = $derived(place > 0 ? log.days[place - 1] : null);
  const months = $derived(monthsOf(log.days));
  const month = $derived(
    turnedTo && months.includes(turnedTo)
      ? turnedTo
      : (log.open?.slice(0, 7) ?? ''),
  );
  const flownOn = $derived(new Set(log.days));
  const day = $derived(log.flown);
  const stops = $derived(
    day && allOf !== day.day ? day.stops.slice(0, FIRST_STOPS) : day?.stops,
  );

  const inFull = (one: string) =>
    dayInWords(one, { day: 'numeric', month: 'long', year: 'numeric' });
  const rgb = (channels: readonly number[]) =>
    `rgb(${channels.map((one) => Math.round(one * 255)).join(', ')})`;

  async function pickDay(one: string): Promise<void> {
    calendarOpen = false;
    turnedTo = null;
    ongo(one);
    await tick();
    dateButton?.focus({ preventScroll: true });
  }

  function commanderPicked(): void {
    turnedTo = startingOn = null;
    // The trip that is open can be the other commander's.
    if (trip) ongo('trips');
  }

  // A trip is on a day its own commander flew.
  const tripsHere = $derived(
    trips
      .on(log.open ?? '')
      .filter((one) => log.daysOf(one.commander_id).includes(log.open ?? '')),
  );
  /** Whose trip a new one can be: whoever flew that day. */
  const flyers = $derived(
    log.commanders.filter(
      (one) =>
        (log.commander === null || log.commander === one.commander_id) &&
        one.days.includes(log.open ?? ''),
    ),
  );

  async function stopNaming(): Promise<void> {
    startingOn = null;
    await tick();
    startKey
      ?.querySelector<HTMLElement>('[data-flight-start]')
      ?.focus({ preventScroll: true });
  }

  async function endHere(one: JournalTrip, day: string): Promise<void> {
    endFailed = false;
    try {
      await trips.change(one.trip_id, {
        name: one.name,
        first_day: one.first_day,
        last_day: day,
      });
    } catch {
      endFailed = true;
    }
  }

  /** Escape shuts the calendar before it shuts anything round it. */
  function keydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || !calendarOpen) return;
    event.preventDefault();
    calendarOpen = false;
    dateButton?.focus({ preventScroll: true });
  }
</script>

{#snippet views()}
  <Switch
    label="Days or trips"
    options={[
      { value: 'days', text: 'Days' },
      { value: 'trips', text: 'Trips' },
      { value: 'planned', text: 'Planned' },
    ]}
    value={view}
    onchange={(next) =>
      ongo(next === 'days' ? 'latest' : next === 'trips' ? 'trips' : PLANNED)}
  />
{/snippet}

{#snippet retry(again: () => unknown)}
  <Key onclick={() => void again()}>Try again</Key>
{/snippet}

<section
  class="flight-log"
  aria-label="Flight log"
  data-flight-log={log.state}
  data-flight-day={log.open}
>
  {#if view === 'planned' && log.state !== 'auth-error'}
    <!-- Whatever the journals say: a trip can be planned without any. -->
    {#if !['signed-out', 'checking'].includes(log.state)}{@render views()}{/if}
    <TripsAhead
      {planned}
      open={plan}
      {picked}
      commanders={log.commanders}
      flown={trips}
      {ongo}
      {onpick}
      {onwhole}
    />
  {:else if log.state === 'signed-out'}
    <p>
      <a href={resolve('/account')}>Sign in</a> to see your flights, a day at a time.
    </p>
  {:else if log.state === 'checking'}
    <p role="status">Checking your sign-in…</p>
  {:else if log.state === 'auth-error'}
    <p role="alert">
      Your sign-in could not be checked.
      {@render retry(() => auth.bootstrap())}
    </p>
  {:else if log.state === 'error'}
    <p role="alert">
      Your flight log could not be read just now.
      {@render retry(log.retry)}
    </p>
  {:else if log.state === 'loading'}
    <p role="status">Reading your flight log…</p>
  {:else}
    <CommanderSwitch
      commanders={log.commanders}
      label="Whose flights to show"
      onpick={commanderPicked}
    />
    {@render views()}
    {#if log.state === 'empty' || !log.open}
      <p data-flight-empty>
        No flights yet. In the EDMC plugin’s settings, tick “Send my exploration
        to ED-Finder”, or upload your journals on the
        <a href={resolve('/account')}>Account page</a>.
      </p>
    {/if}
    {#if log.open && view === 'trips'}
      <TripsLog {trips} {log} open={trip} {ongo} {onwhole} />
    {:else if log.open}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="which-day" onkeydown={keydown}>
        <button
          type="button"
          class="secondary-button step"
          disabled={!older}
          aria-label={older ? `Older: ${inFull(older)}` : 'No older day'}
          data-flight-older
          onclick={() => older && ongo(older)}
          ><ChevronLeft aria-hidden="true" size={18} /></button
        >
        <h2>
          <button
            type="button"
            class="secondary-button date"
            bind:this={dateButton}
            aria-expanded={calendarOpen}
            aria-controls={`${uid}-calendar`}
            data-flight-date
            onclick={() => (calendarOpen = !calendarOpen)}
            ><CalendarDays aria-hidden="true" size={16} />
            {dayInWords(log.open)}</button
          >
        </h2>
        <button
          type="button"
          class="secondary-button step"
          disabled={!newer}
          aria-label={newer ? `Newer: ${inFull(newer)}` : 'No newer day'}
          data-flight-newer
          onclick={() => newer && ongo(newer)}
          ><ChevronRight aria-hidden="true" size={18} /></button
        >
        <div id={`${uid}-calendar`} class="calendar" hidden={!calendarOpen}>
          {#if calendarOpen}
            <Select
              label="Month"
              options={months.map((one) => ({
                value: one,
                text: dayInWords(`${one}-01`, {
                  month: 'long',
                  year: 'numeric',
                }),
              }))}
              value={month}
              onchange={(event) =>
                (turnedTo = (event.currentTarget as HTMLSelectElement).value)}
              data-flight-month
            />
            <div class="days" role="group" aria-label="Days with flights">
              {#each ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as letter, at (at)}
                <span class="letter" aria-hidden="true">{letter}</span>
              {/each}
              {#each daysOfMonth(month) as one, at (one ?? at)}
                {#if one && flownOn.has(one)}
                  <button
                    type="button"
                    aria-label={inFull(one)}
                    aria-current={one === log.open ? 'date' : undefined}
                    onclick={() => void pickDay(one)}
                    >{Number(one.slice(8))}</button
                  >
                {:else}
                  <span aria-hidden="true"
                    >{one ? Number(one.slice(8)) : ''}</span
                  >
                {/if}
              {/each}
            </div>
          {/if}
        </div>
      </div>

      {#if startingOn === log.open}
        <TripForm
          trip={{ first_day: log.open }}
          action="Start trip"
          whose={flyers}
          onsave={async (next, whose) => {
            const made = await trips.add(whose, next);
            startingOn = null;
            ongo(made.trip_id);
          }}
          oncancel={() => void stopNaming()}
        />
      {:else if trips.state === 'ready' && (tripsHere.length || endFailed)}
        <div class="on-trips" data-flight-trips>
          {#each tripsHere as one (one.trip_id)}
            <div class="on-trip">
              <Route aria-hidden="true" size={16} />
              <button
                type="button"
                class="its-name"
                data-flight-trip={one.trip_id}
                onclick={() => ongo(one.trip_id)}>{one.name}</button
              >
              {#if one.last_day === null}
                {@const day = log.open}
                <button
                  type="button"
                  class="quiet-button"
                  aria-label={`End here: ${one.name}`}
                  data-flight-end={one.trip_id}
                  onclick={() => void endHere(one, day)}>End here</button
                >
              {/if}
            </div>
          {/each}
          {#if endFailed}
            <p role="alert">That could not be done just now. Try again.</p>
          {/if}
        </div>
      {/if}

      {#if log.failed}
        <p role="alert">
          That day could not be read just now.
          {@render retry(log.retry)}
        </p>
      {:else if !day || !stops}
        <p role="status">Reading that day…</p>
      {:else}
        <div class="sums" data-flight-sums>
          <!-- Two lines: the route under them is what the day is about. -->
          <p><strong>{figure(day.jumps)}</strong> <span>Jumps</span></p>
          <p>
            <strong>{figure(Math.round(day.light_years))}</strong>
            <span>Light years flown</span>
          </p>
          {#if carrierInWords(day)}<p class="carried">
              {carrierInWords(day)}
            </p>{/if}
          <p>
            <strong>{figure(day.bodies_scanned)}</strong>
            <span>Bodies scanned</span>
          </p>
          <p><strong>{credits(day.earned_cr)}</strong> <span>Sold</span></p>
        </div>
        <div class="route-head">
          <h3>Route</h3>
          <div bind:this={startKey}>
            {#if onwhole}
              <Key onclick={onwhole} data-flight-whole>Show whole route</Key>
            {/if}
            {#if trips.state === 'ready' && startingOn !== log.open}
              <Key onclick={() => (startingOn = log.open)} data-flight-start>
                {#snippet icon()}<Flag aria-hidden="true" size={15} />{/snippet}
                Start a trip here
              </Key>
            {/if}
          </div>
        </div>
        <ol class="route">
          {#each stops as stop, at (at)}
            {#if stop.hole_before}
              <li class="gap" data-flight-hole>
                {holeNote(stop.hole_before, day.time_zone)}
                <small>{FILL_THE_HOLE}</small>
              </li>
            {:else if gapBefore(day, at)}
              <li class="gap">{gapNote(day, at)}</li>
            {/if}
            {@render line(stop, day.time_zone)}
            {#if stop.hole_after}
              <li class="gap" data-flight-hole>
                {holeNote(stop.hole_after, day.time_zone)}
                <small>{FILL_THE_HOLE}</small>
              </li>
            {/if}
          {/each}
        </ol>
        {#if stops.length < day.stops.length}
          <Key onclick={() => (allOf = day.day)}
            >Show all {day.stops.length}</Key
          >
        {/if}
        <p class="zone">
          <Term
            label={`Times: ${day.time_zone.replaceAll('_', ' ')}`}
            help="Your computer’s own time zone. A day runs from midnight to midnight there. The game’s journals are written in UTC."
          />
        </p>
      {/if}
    {/if}
  {/if}
</section>

{#snippet line(stop: JournalFlightStop, timeZone: string)}
  {@const star = stellarPresentation({ type: stop.star_class })}
  {@const id64 = placeOfStop(stop)?.id64}
  {@const marks = stopMarks(stop)}
  <li class="stop" class:here={id64 !== undefined && id64 === picked}>
    <span class="time">
      {#if stop.at}<time datetime={stop.at}>{clock(stop.at, timeZone)}</time
        >{/if}
    </span>
    <span
      class="stellar-glyph"
      data-stellar-glyph={star.glyph}
      style:--stellar-core={rgb(star.coreRgb)}
      style:--stellar-halo={rgb(star.haloRgb)}
      aria-hidden="true"
    ></span>
    <div class="what">
      <div class="name">
        {#if id64}
          <button
            type="button"
            aria-current={id64 === picked ? 'true' : undefined}
            data-flight-stop={id64}
            onclick={() => onpick(id64)}
            >{#each nameOfStop(stop).split(' ') as part, at (at)}{at
                ? ' '
                : ''}<span>{part}</span>{/each}</button
          >
        {:else if stop.system_id64}
          <!-- Nobody knows where it is, so the map cannot show it. -->
          <a href={resolve(`/system?system=${stop.system_id64}`)}
            >{nameOfStop(stop)}</a
          >
        {:else}<span>{nameOfStop(stop)}</span>{/if}
        {#if stop.system_name}<CopyText text={stop.system_name} />{/if}
      </div>
      {#if log.whose(stop.commander_id) || stopNote(stop)}
        <p>
          {#if log.whose(stop.commander_id)}<strong data-flight-whose
              >{log.whose(stop.commander_id)}</strong
            >{stopNote(stop) ? ' · ' : ''}{/if}{stopNote(stop)}
        </p>
      {/if}
      {#if marks.length}
        <ul>
          {#each marks as mark (mark.text)}
            <li>
              <Badge tone={mark.good ? 'good' : 'quiet'}>{mark.text}</Badge>
            </li>
          {/each}
        </ul>
      {/if}
      {#each stop.deaths as death (death.at)}
        <p data-flight-death>{deathNote(death, timeZone)}</p>
      {/each}
    </div>
  </li>
{/snippet}

<style>
  .flight-log {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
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
  ol,
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .which-day {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 0.4rem;
  }
  h2 {
    margin: 0;
    font-size: 1rem;
  }
  .which-day > button,
  .date {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    min-height: 2.6rem;
    margin: 0;
    padding: 0 0.6rem;
  }
  .date {
    width: 100%;
    font-family: var(--font-hud);
    font-size: 1.1rem;
    font-weight: 700;
    white-space: nowrap;
  }
  .step:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .flight-log > :global(.kit-switch-row) {
    justify-self: start;
  }
  .on-trips {
    display: grid;
    justify-items: start;
    gap: 0.5rem;
  }
  .on-trip {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    justify-self: stretch;
    gap: 0.5rem;
    min-height: 2.25rem;
  }
  .on-trip button {
    margin: 0;
    font-size: 0.82rem;
  }
  .on-trip .its-name {
    justify-self: start;
    min-height: 1.75rem;
    padding: 0;
    border: 0;
    background: none;
    color: var(--neon-hi);
    font-size: 0.95rem;
    font-weight: 650;
    text-align: left;
    text-decoration: underline;
    text-underline-offset: 0.2rem;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  .calendar {
    grid-column: 1 / -1;
    display: grid;
    gap: 0.6rem;
    padding: 0.7rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--well-face);
    box-shadow: var(--shadow-well);
  }
  .calendar[hidden] {
    display: none;
  }
  .days {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 0.2rem;
    font-variant-numeric: tabular-nums;
    text-align: center;
  }
  .days > * {
    display: grid;
    place-items: center;
    min-height: 2.1rem;
    padding: 0;
    font-size: 0.88rem;
  }
  .days > span {
    color: var(--text-dim);
  }
  .days > .letter {
    min-height: 1.4rem;
    font-size: 0.75rem;
  }
  .days > button {
    border: 1px solid var(--key-line);
    border-radius: var(--radius-sm);
    background: var(--row-face);
    color: var(--text);
    font-weight: 700;
    cursor: pointer;
    transition: border-color 0.16s var(--ease);
  }
  .days > button:hover {
    border-color: var(--key-line-lit);
    background: var(--menu-lit-face);
  }
  .days > button[aria-current] {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--accent-text);
  }
  .sums {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0.35rem 1.4rem;
  }
  .sums p {
    color: var(--text-muted);
    line-height: 1.1;
  }
  .sums .carried {
    grid-column: 1 / -1;
  }
  .sums strong {
    margin-right: 0.15rem;
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1.35rem;
    font-variant-numeric: tabular-nums;
  }
  .route-head,
  .route-head > div {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
  }
  h3 {
    margin: 0;
    font-size: 1.15rem;
  }
  .stop {
    position: relative;
    display: grid;
    grid-template-columns: 2.7rem 1.5rem minmax(0, 1fr);
    gap: 0.5rem;
    padding: 0.5rem 0.3rem 0.6rem 0;
    border-radius: var(--radius-sm);
    transition: background-color 0.16s var(--ease);
  }
  /* The route itself, down through the stars. */
  .stop::before {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 3.95rem;
    width: 2px;
    margin-left: -1px;
    background: var(--line-strong);
    content: '';
  }
  .route > .stop:first-child::before,
  .gap + .stop::before {
    top: 1.3rem;
  }
  .route > .stop:last-child::before,
  .stop:has(+ .gap)::before {
    bottom: calc(100% - 1.3rem);
  }
  .stop:hover,
  .stop.here {
    background: var(--neon-soft);
  }
  .stellar-glyph {
    z-index: 1;
    width: 1.5rem;
    height: 1.5rem;
    margin-top: 0.05rem;
    flex-basis: 1.5rem;
    background-color: var(--panel);
  }
  .time {
    padding-top: 0.1rem;
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1.05rem;
    font-variant-numeric: tabular-nums;
    font-weight: 700;
    text-align: right;
  }
  .what {
    display: grid;
    gap: 0.25rem;
    min-width: 0;
  }
  .name {
    display: flex;
    align-items: flex-start;
    gap: 0.2rem;
    font-size: 0.92rem;
    font-weight: 650;
    line-height: 1.35;
  }
  .name > :first-child {
    min-width: 0;
    padding: 0.05rem 0;
    overflow-wrap: anywhere;
  }
  @media (pointer: coarse) {
    .name > :first-child {
      margin-block: -0.35rem;
      padding-block: 0.4rem;
    }
  }
  .name > button:first-child {
    flex: 1;
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  /* Each part of a long name stays whole when it breaks over two lines. */
  .name > button span {
    white-space: nowrap;
  }
  .name > button:first-child:hover {
    color: var(--neon-hi);
  }
  button:focus-visible,
  a:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .what p {
    color: var(--text-muted);
    font-size: 0.78rem;
    line-height: 1.35;
  }
  .what ul {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem;
    margin-top: 0.15rem;
  }
  .what li {
    max-width: 100%;
  }
  .what li > :global(*) {
    max-width: 100%;
    white-space: normal;
  }
  .gap {
    padding: 0.3rem 0 0.3rem 1.5rem;
    border-left: 2px dashed var(--line-strong);
    margin-left: calc(3.95rem - 1px);
    color: var(--warn);
    font-size: 0.78rem;
  }
  .gap small {
    display: block;
    color: var(--text-muted);
    font-size: inherit;
  }
  .zone {
    color: var(--text-muted);
    font-size: 0.78rem;
  }
  /* The narrowest phones, or larger letters. */
  @media (max-width: 22rem) {
    .date {
      white-space: normal;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .stop,
    .days > button {
      transition: none;
    }
  }
</style>
