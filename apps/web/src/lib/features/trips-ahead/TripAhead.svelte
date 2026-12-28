<script lang="ts">
  // One planned trip: its systems in order, put in a good order or moved by
  // hand, and sent to EDMC, which then shows them one at a time.
  import { onMount, tick, untrack } from 'svelte';
  import { flip } from 'svelte/animate';
  import { createQuery } from '@tanstack/svelte-query';
  import { Flag, Pencil, Route, Trash2, Undo2, X } from '@lucide/svelte';
  import {
    getHaulCarriers,
    getWhereToSellFrom,
    type JournalTrip,
    type MyRoute,
    TRIP_NAME_MAX,
    TRIP_STOPS_MAX,
    type AutocompleteSystem,
    type TripAhead,
    type TripAheadPlan,
  } from '$lib/api/client';
  import { queryKeys } from '$lib/api/query';
  import { whileOpen } from '$lib/api/while-open';
  import CopyText from '$lib/components/CopyText.svelte';
  import Badge from '$lib/components/kit/Badge.svelte';
  import Field from '$lib/components/kit/Field.svelte';
  import Grip from '$lib/components/kit/Grip.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import { createRowsByHand } from '$lib/components/kit/rows-by-hand.svelte';
  import { rowsMove } from '$lib/components/kit/rows-move';
  import Select from '$lib/components/kit/Select.svelte';
  import SystemSearchBox from '$lib/features/explore/SystemSearchBox.svelte';
  import { jumpRange, onDay } from '$lib/features/exobiology/exobiology';
  import type { Point } from '$lib/features/exobiology/good-order';
  import { carrierJump, OWN_HELP } from '$lib/features/exobiology/selling';
  import RunByYours from '$lib/features/exobiology/RunByYours.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import { lightYears } from '$lib/features/haul/haul';
  import { lastHeard, type Seen } from '$lib/features/last-seen/last-seen';
  import { createLastSeen } from '$lib/features/last-seen/last-seen.svelte';
  import TripForm from '$lib/features/map/TripForm.svelte';
  import type { Trips } from '$lib/features/map/trips.svelte';
  import type { MyRouteState } from '$lib/features/route/my-route.svelte';
  import ToEdmc from '$lib/features/route/ToEdmc.svelte';
  import TripWaits from '$lib/features/route/TripWaits.svelte';
  import { PLANNED } from '$lib/galaxy-map/trip-ahead';
  import { exobiology } from '$lib/persistence/stores';
  import { figure } from '$lib/words/figures';
  import { thisMinute } from '$lib/words/this-minute';
  import {
    begun,
    doneOf,
    endingAt,
    inGoodOrder,
    isTrip,
    movedTo,
    orderInWords,
    sentAgain,
    toRoute,
    tripPart,
    WORDS_MAX,
    wordsForAStop,
  } from './trip-ahead';
  import EndTrip from './EndTrip.svelte';
  import { newsMarks, newsPutAway } from '$lib/marks/news-marks';
  import { lookWhileOpen } from '$lib/marks/account-marks';
  import { dayToday, isGoing, tripToEnd } from './flown';
  import InTheLog from './InTheLog.svelte';
  import { legsFrom, wholeWay } from './trip-order';
  import type { TripsAheadState } from './trips-ahead.svelte';
  import { endsFor, type End } from './where-it-ends';
  import WorthAStop from './WorthAStop.svelte';

  let {
    trip,
    planned,
    route,
    account,
    picked,
    commanders,
    flown,
    named,
    ongo,
    onpick,
    onwhole,
  }: {
    trip: TripAhead;
    planned: TripsAheadState;
    route: MyRouteState;
    account: string;
    picked: string | null;
    commanders: readonly { commander_id: string; commander_name: string }[];
    flown: Trips;
    /** False for one just made: its name is asked for first. */
    named: boolean;
    ongo: (log: string) => void;
    onpick: (id64: string) => void;
    onwhole?: () => void;
  } = $props();

  exobiology.hydrate();
  // Whether "End the trip here?" was answered on another device.
  lookWhileOpen(newsMarks);
  let typedRange = $state(exobiology.read().value.jumpRange);
  let from = $state<string | null>(null);
  let typed = $state('');
  /** What the last press did, in words. */
  let said = $state<string | null>(null);
  let undo = $state.raw<Partial<TripAheadPlan> | null>(null);
  let looking = $state(false);
  /** Places to end at, and the stop they were looked for from. */
  let choice = $state.raw<{ from: string; ends: readonly End[] } | null>(null);
  let deleting = $state(false);
  let logging = $state(false);
  /** The name, where from and the jump range: open for a new trip. */
  let setting = $state(untrack(() => !named));
  let nameBox = $state<HTMLInputElement>();
  /** The stop whose note is being written. */
  let writing = $state<string | null>(null);
  let noteBox = $state<HTMLTextAreaElement>();
  let keep = $state<HTMLElement>();
  let list = $state<HTMLOListElement>();

  const where = createLastSeen();
  const carriers = createQuery(() => ({
    queryKey: queryKeys.carriers(account),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getHaulCarriers(null, signal),
    ...whileOpen({ carriers: 30 }),
    retry: 0,
  }));

  const stops = $derived(trip.stops);
  const places = $derived(planned.places);
  /** The lists in EDMC that are this trip. */
  const sent = $derived(
    route.routes.filter((one) => isTrip(one, trip, planned.trips)),
  );
  const isIt = (one: MyRoute) =>
    sent.some(({ route_id }) => route_id === one.route_id);
  /** The lists that are in its place: it is back once those are done. */
  const inItsPlace = $derived(
    route.routes.filter(
      (one) => route.waitsBehind(one)?.trip_id === trip.trip_id,
    ),
  );
  /** Who is on it, and how far: in EDMC, or while it waits. */
  const under = $derived([
    ...sent.map((one) => ({
      commander: one.commander,
      done: doneOf(one, stops),
      waits: false,
    })),
    ...inItsPlace.map((one) => ({
      commander: one.commander,
      done: begun(stops, new Set(route.waitsBehind(one)!.behind)),
      waits: true,
    })),
  ]);
  /** The one it is shown for. With two commanders both can be on it: then the
   *  one whose place is gone by counts, or the one who is picked for the whole
   *  site, or whom it was sent to last. */
  const running = $derived(
    under.find((one) => one.commander && one.commander === where.chosen?.fid) ??
      under.find((one) => one.commander === route.chosen?.journal_fid) ??
      under[0] ??
      null,
  );
  const done = $derived(running?.done ?? 0);

  /** Sending it starts it in the flight log, unless they say no. */
  let starting = $state(true);
  /** This one in the flight log: each of those who are flying it, or as it was
   *  flown last. */
  const mine = $derived(
    flown.list.filter((one) => one.planned === trip.trip_id),
  );
  const inTheLog = $derived(
    mine.some((one) => isGoing(one))
      ? mine.filter((one) => isGoing(one) && !asked.includes(one.trip_id))
      : mine.slice(0, 1),
  );
  /** The flights of it that are being asked about: "End the trip here?" says
   *  that they are going. */
  const asked = $derived(
    sent.map((one) => tripToEnd(one, flown.list, $newsPutAway)?.trip_id),
  );
  /** The trip of the flight log that a commander is on. */
  const tripOf = (fid: string | null | undefined): JournalTrip | undefined =>
    flown.list.find((one) => isGoing(one) && one.journal_fid === fid);
  const nameOf = (id: string): string | null =>
    commanders.length > 1
      ? (commanders.find((one) => one.commander_id === id)?.commander_name ??
        null)
      : null;

  /** Who flies it: the one who has it in EDMC, or whose place is gone by. */
  const flying = $derived(
    (running?.commander ? where.of(running.commander) : null) ?? where.chosen,
  );
  type Start = {
    value: string;
    text: string;
    at: Point;
    id64: string;
    seen?: Seen;
  };
  const starts = $derived.by((): Start[] => [
    // Each of two commanders is somewhere else.
    ...where.each.flatMap((seen) =>
      seen.place
        ? [
            {
              value: `here${seen.fid ?? ''}`,
              text: `${seen.system.name} (${
                seen.commander
                  ? `${seen.commander}, ${lastHeard(seen, where.now)}`
                  : 'where you are'
              })`,
              at: seen.place,
              id64: seen.system.id64,
              seen,
            },
          ]
        : [],
    ),
    ...(carriers.data?.carriers ?? []).flatMap((one) =>
      one.place && one.system_id64
        ? [
            {
              value: one.carrier_id,
              text: `${one.system_name ?? one.system_id64} (carrier ${one.callsign})`,
              at: one.place,
              id64: one.system_id64,
            },
          ]
        : [],
    ),
  ]);
  const FIRST = 'first';
  const start = $derived(
    from === FIRST
      ? null
      : (starts.find((one) => one.value === from) ??
          starts.find((one) => one.seen && one.seen === flying) ??
          null),
  );
  /** Where the way that is left begins. */
  const startAt = $derived(
    start?.at ?? (done ? (places[stops[done - 1].system_id64] ?? null) : null),
  );

  const longest = $derived((start?.seen ?? flying)?.longest_jump?.ly ?? null);
  const range = $derived(jumpRange(typedRange) ?? longest);
  /** "from Sol (where you are), 30 ly a jump". */
  const settingInWords = $derived(
    `from ${start?.text ?? 'the first stop'}, ${
      range === null ? 'jump range not known' : `${lightYears(range)} a jump`
    }`,
  );
  const rows = createRowsByHand(() => ({
    list,
    ids: stops.map((one) => one.system_id64),
    onmove: move,
    onend: (id64, end) =>
      (said = `${stops.find((one) => one.system_id64 === id64)?.system} is the ${end} stop already.`),
  }));
  /** While one is dragged it stands where it would go, and so do the figures. */
  const shown = $derived(
    rows.order.flatMap(
      (id64) => stops.find((one) => one.system_id64 === id64) ?? [],
    ),
  );
  const ahead = $derived(
    shown.slice(done).filter((one) => places[one.system_id64]),
  );
  const points = $derived(ahead.map((one) => places[one.system_id64]));
  const way = $derived(wholeWay(startAt, points, range ?? Infinity));
  const legs = $derived(
    new Map(
      legsFrom(startAt, points, range ?? Infinity).map((one, at) => [
        ahead[at].system_id64,
        one,
      ]),
    ),
  );
  const lost = $derived(
    planned.keeping(trip.trip_id) ? 0 : stops.length - done - ahead.length,
  );

  onMount(() => {
    if (!named) nameBox?.select();
  });

  /** A change by hand: what an Undo would bring back is no longer it. */
  function change(plan: Partial<TripAheadPlan>, words: string | null): void {
    undo = null;
    choice = null;
    said = words;
    planned.change(trip.trip_id, plan);
  }
  function changeAndUndo(plan: Partial<TripAheadPlan>, words: string): void {
    const before = { stops, ends_there: trip.ends_there };
    change(plan, words);
    undo = before;
  }

  function rename(event: Event): void {
    const box = event.currentTarget as HTMLInputElement;
    const name = box.value.trim();
    if (name && name !== trip.name) change({ name }, null);
    else box.value = trip.name;
  }

  function keepRange(): void {
    const text = typedRange.trim();
    if (text && jumpRange(text) === null) return;
    exobiology.set({ ...exobiology.read().value, jumpRange: text });
  }

  function add(hit: AutocompleteSystem): void {
    typed = '';
    const stop = planned.noted({
      system_id64: String(hit.id64),
      system: hit.name,
    });
    if (stops.some((one) => one.system_id64 === stop.system_id64)) {
      said = `${hit.name} is in the trip already.`;
      return;
    }
    if (stops.length >= TRIP_STOPS_MAX) {
      said = `A trip has at most ${TRIP_STOPS_MAX} systems.`;
      return;
    }
    const at = trip.ends_there ? stops.length - 1 : stops.length;
    change(
      { stops: [...stops.slice(0, at), stop, ...stops.slice(at)] },
      `${hit.name} is stop ${at + 1}.`,
    );
  }

  function order(): void {
    const found = inGoodOrder(stops, {
      places,
      start: startAt,
      rangeLy: range,
      endsThere: trip.ends_there,
      from: done,
    });
    const words = orderInWords(found, range);
    if (found.better) changeAndUndo({ stops: found.stops }, words);
    else said = words;
  }

  function move(id64: string, to: number): boolean {
    const at = stops.findIndex((one) => one.system_id64 === id64);
    // Taken off on another device while it was held here.
    if (at < 0) return false;
    change(
      { stops: movedTo(stops, at, to) },
      `${stops[at].system} is now stop ${to + 1} of ${stops.length}.`,
    );
    return true;
  }

  async function remove(at: number): Promise<void> {
    changeAndUndo(
      {
        stops: stops.filter((_, one) => one !== at),
        // It was the end: the one before it is not.
        ...(at === stops.length - 1 ? { ends_there: false } : {}),
      },
      `${stops[at].system} is off the trip.`,
    );
    await tick();
    const rows = list?.querySelectorAll<HTMLButtonElement>('[data-take-off]');
    rows?.[Math.min(at, rows.length - 1)]?.focus({ preventScroll: true });
  }

  async function write(id64: string): Promise<void> {
    writing = id64;
    await tick();
    noteBox?.focus({ preventScroll: true });
  }

  /** Keep what is in the box, or not, and put the box away. */
  async function written(keepIt: boolean, stay = false): Promise<void> {
    const id64 = writing;
    if (id64 === null || !noteBox) return;
    const line = wordsForAStop(noteBox.value);
    // First: a box that goes away is left, and that keeps what is in it.
    writing = null;
    const was = stops.find((one) => one.system_id64 === id64);
    if (keepIt && was && line !== (was.words ?? ''))
      change(
        {
          stops: stops.map((one) => {
            if (one !== was) return one;
            const { system_id64, system } = one;
            return { system_id64, system, ...(line ? { words: line } : {}) };
          }),
        },
        null,
      );
    if (!stay) return;
    await tick();
    list
      ?.querySelector<HTMLButtonElement>(
        `[data-planned-stop="${id64}"] [data-write]`,
      )
      ?.focus({ preventScroll: true });
  }

  function noteKey(event: KeyboardEvent): void {
    if (event.isComposing || !['Enter', 'Escape'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    void written(event.key === 'Enter', true);
  }

  function takeBack(): void {
    if (undo) change(undo, 'As it was before.');
  }

  async function sellAtTheEnd(): Promise<void> {
    // From the last place there is something to look at.
    const last = ahead.at(-1);
    if (!last || looking) return;
    looking = true;
    said = null;
    choice = null;
    try {
      const { samples } = await getWhereToSellFrom(last.system_id64);
      const ends = endsFor(samples);
      if (!ends.length)
        said = `Nobody buys samples near ${last.system}, as far as is known.`;
      else if (ends.length > 1) choice = { from: last.system, ends };
      else endAt(ends[0], last.system);
    } catch {
      said = 'The site did not answer. Try again.';
    } finally {
      looking = false;
    }
  }

  function endAt(end: End, last: string): void {
    const ending = endingAt(stops, end.stop);
    if (ending.length > TRIP_STOPS_MAX) {
      choice = null;
      said = `A trip has at most ${TRIP_STOPS_MAX} systems.`;
      return;
    }
    changeAndUndo(
      { stops: ending, ends_there: true },
      `It ends at ${end.name} in ${end.system}, ${lightYears(end.ly)} from ${last}.`,
    );
  }

  async function askToDelete(): Promise<void> {
    deleting = true;
    await tick();
    // The safe answer is the one under the member's hand.
    keep?.querySelector('button')?.focus();
  }
</script>

<!-- Why it is not in the flight log of a commander who is on another trip. -->
{#snippet waits(fid: string | null | undefined)}
  {@const other = tripOf(fid)}
  {#if other && other.planned !== trip.trip_id}
    {@const whose = nameOf(other.commander_id)}
    <p data-planned-other>
      {whose ? `${whose}: ` : ''}“{other.name}” is still going in the flight
      log, so this one is not started there.
    </p>
  {/if}
{/snippet}

{#snippet itsName()}
  <Field label="Name">
    <input
      bind:this={nameBox}
      type="text"
      value={trip.name}
      maxlength={TRIP_NAME_MAX}
      autocomplete="off"
      onchange={rename}
      onkeydown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
      }}
      data-planned-name
    />
  </Field>
{/snippet}

<div class="trip-ahead" data-planned-open={trip.trip_id}>
  {#if stops.length}
    <!-- What is set once stands behind one line that says how it is set. -->
    <details bind:open={setting} data-planned-setting>
      <summary><strong>{trip.name}</strong>, {settingInWords}</summary>
      {@render itsName()}
      <div class="setting-out">
        <Select
          label="From"
          options={[
            ...starts.map(({ value, text }) => ({ value, text })),
            { value: FIRST, text: 'The first stop' },
          ]}
          value={start?.value ?? FIRST}
          onchange={(event) =>
            (from = (event.currentTarget as HTMLSelectElement).value)}
          data-planned-from
        />
        <Field label="Jump range, ly">
          <input
            type="text"
            inputmode="decimal"
            autocomplete="off"
            placeholder={longest === null ? '' : figure(longest, 2)}
            bind:value={typedRange}
            onchange={keepRange}
            aria-describedby={longest === null ? undefined : 'planned-range-is'}
            data-planned-range
          />
        </Field>
      </div>
      {#if longest !== null}
        <!-- The grey figure in the box is the site's own, and no setting of the ship's. -->
        <p id="planned-range-is" class="range-is" data-planned-range-is>
          {#if jumpRange(typedRange) === null}
            {figure(longest, 2)} ly is your longest jump lately. Type your ship's
            own if you fly another.
          {:else}
            Your longest jump lately was {figure(longest, 2)} ly.
          {/if}
        </p>
      {/if}
    </details>
  {:else}
    {@render itsName()}
  {/if}

  <div class="add">
    <SystemSearchBox
      bind:query={typed}
      label="Add a system"
      onchoose={add}
      onemptied={() => {}}
    />
  </div>

  {#if stops.length}
    <p class="whole" data-planned-whole>
      {#if done === stops.length}
        You have been everywhere on it.
      {:else}
        <strong>{lightYears(way.ly)}</strong>
        {#if range !== null}
          <span>about</span>
          <strong
            >{figure(way.jumps)} {way.jumps === 1 ? 'jump' : 'jumps'}</strong
          >
        {/if}
        {#if done}<span>still to go</span>{/if}
      {/if}
    </p>
    {#if lost}
      <p data-planned-lost>
        {lost === 1 ? '1 system' : `${lost} systems`} with no known place: not counted.
      </p>
    {/if}

    <div class="keys">
      <Key disabled={ahead.length < 2} onclick={order} data-planned-order
        >{#snippet icon()}<Route aria-hidden="true" size={15} />{/snippet}Put in
        a good order</Key
      >
      {#if undo}
        <Key onclick={takeBack} data-planned-undo>
          {#snippet icon()}<Undo2 aria-hidden="true" size={15} />{/snippet}
          Undo
        </Key>
      {/if}
      {#if onwhole}
        <Key onclick={onwhole} data-planned-show>Show whole trip</Key>
      {/if}
      <WorthAStop
        {stops}
        {done}
        {places}
        start={start?.id64 ?? null}
        {startAt}
        waiting={!where.settled || carriers.isLoading}
        rangeLy={range}
        endsThere={trip.ends_there}
        noted={planned.noted}
        onstops={(next, words) => changeAndUndo({ stops: next }, words)}
      />
    </div>
  {/if}
  <p class="said" role="status" data-planned-said>{said ?? ''}</p>
  {#if planned.problem}
    <p role="alert">
      {planned.problem}
      {#if planned.unsaved}<Key onclick={() => planned.again(trip.trip_id)}
          >Try again</Key
        >{/if}
    </p>
  {/if}

  {#if stops.length}
    {#if route.ready}
      <div class="edmc" data-planned-edmc>
        {#each inItsPlace as one (one.route_id)}
          <div>
            {#if route.whose(one)}<p>
                <strong>{route.whose(one)}</strong>
              </p>{/if}
            <TripWaits {route} of={one} />
          </div>
        {/each}
        <ToEdmc
          {route}
          stops={toRoute(stops)}
          kind="trip"
          without={inItsPlace.map((one) => one.commander ?? null)}
          part={(one) => (isIt(one) ? tripPart(one, stops) : one)}
          again={(one) => (isIt(one) ? sentAgain(one, stops) : null)}
          note="One system at a time, with a key to copy its name."
          more={() =>
            starting && flown.state === 'ready'
              ? {
                  starts: { planned: trip.trip_id, first_day: dayToday() },
                }
              : {}}
          onsent={() => void flown.look()}
        >
          {#snippet also(whom)}
            {#if flown.state === 'ready'}
              {#if !whom.length || whom.some((one) => !tripOf(one.journal_fid))}
                <label class="tick">
                  <input
                    type="checkbox"
                    bind:checked={starting}
                    data-planned-start
                  />
                  <span>Start it in the flight log too</span>
                </label>
              {/if}
              {#each whom as one (one.journal_fid)}
                {@render waits(one.journal_fid)}
              {/each}
            {/if}
          {/snippet}
        </ToEdmc>
        {#each sent as one (one.route_id)}
          {#if one.done < one.stops.length}{@render waits(one.commander)}{/if}
          <EndTrip of={one} trips={flown} />
        {/each}
      </div>
    {/if}
    {#each inTheLog as one (one.trip_id)}
      <InTheLog
        trip={one}
        whose={nameOf(one.commander_id)}
        {account}
        timeZone={flown.timeZone}
        onopen={() => ongo(one.trip_id)}
      />
    {/each}

    <ol bind:this={list} class="stops">
      {#each shown as stop, at (stop.system_id64)}
        {@const leg = legs.get(stop.system_id64)}
        {@const known = places[stop.system_id64] !== undefined}
        <li
          class:here={stop.system_id64 === picked}
          class:done={at < done}
          class:dragged={rows.dragged === stop.system_id64}
          data-row={stop.system_id64}
          data-planned-stop={stop.system_id64}
          animate:flip={rowsMove()}
        >
          <span class="number" aria-hidden="true">{at + 1}</span>
          <div class="what">
            <div class="name">
              {#if known}
                <button
                  type="button"
                  aria-current={stop.system_id64 === picked
                    ? 'true'
                    : undefined}
                  onclick={() => onpick(stop.system_id64)}
                  >{#each stop.system.split(' ') as part, i (i)}{i
                      ? ' '
                      : ''}<span>{part}</span>{/each}</button
                >
              {:else}<span>{stop.system}</span>{/if}<CopyText
                text={stop.system}
              /><button
                type="button"
                class="pencil"
                aria-label={`${stop.words ? 'Change the note' : 'Write a note'} for ${stop.system}`}
                title={stop.words ? 'Change the note' : 'Write a note'}
                data-write
                onclick={() => void write(stop.system_id64)}
                ><Pencil aria-hidden="true" size={15} /></button
              >
            </div>
            <p>
              {#if at < done}<Badge tone="good">Done</Badge>
              {:else}
                {#if at === done && running && !running.waits}<Badge>Next</Badge
                  >{/if}
                {#if !known}{planned.keeping(trip.trip_id)
                    ? ''
                    : 'No known place'}
                {:else if leg}
                  {lightYears(leg.ly)}{range === null
                    ? ''
                    : `, ${leg.jumps === 1 ? '1 jump' : `${leg.jumps} jumps`}`}
                {/if}
              {/if}
            </p>
          </div>
          <div class="hands">
            <Grip
              label={`Move ${stop.system}`}
              disabled={stops.length < 2}
              {...rows.grip(stop.system_id64)}
            />
            <button
              type="button"
              aria-label={`Take ${stop.system} off`}
              data-take-off
              onclick={() => void remove(at)}
              ><X aria-hidden="true" size={16} /></button
            >
          </div>
          {#if rows.isOpen(stop.system_id64)}
            <div class="keys moves">
              <Key
                aria-label={`Move ${stop.system} up`}
                {...rows.up(stop.system_id64)}>Move up</Key
              >
              <Key
                aria-label={`Move ${stop.system} down`}
                {...rows.down(stop.system_id64)}>Move down</Key
              >
            </div>
          {/if}
          {#if writing === stop.system_id64}
            <textarea
              bind:this={noteBox}
              rows="3"
              maxlength={WORDS_MAX}
              aria-label={`Note for ${stop.system}`}
              placeholder="What to do here. EDMC shows it at this stop."
              value={stop.words ?? ''}
              data-planned-note
              onkeydown={noteKey}
              onblur={() => void written(true)}></textarea>
          {:else if stop.words}<p class="words">{stop.words}</p>{/if}
        </li>
      {/each}
    </ol>
    <label class="tick">
      <input
        type="checkbox"
        checked={trip.ends_there}
        onchange={(event) =>
          change({ ends_there: event.currentTarget.checked }, null)}
        data-planned-ends
      />
      <span>The last one stays last</span>
    </label>
    <div class="keys">
      <Key
        disabled={looking || !ahead.length}
        onclick={() => void sellAtTheEnd()}
        data-planned-sell
        >{looking ? 'Looking…' : 'End where I can sell samples'}</Key
      >
    </div>
    {#if choice}
      {@const { from: last, ends } = choice}
      <div
        class="choice"
        role="group"
        aria-label="Where to end"
        data-planned-choice
      >
        {#each ends as end (end.whose)}
          <p>
            {#if end.whose === 'port'}<Term
                label="Your own port"
                help={OWN_HELP}
              />
            {:else if end.whose === 'carrier'}Your carrier
            {:else}The nearest{ends.some((one) => one.whose === 'carrier')
                ? ' station'
                : ''}{/if}
            <strong
              >{end.whose === 'carrier'
                ? end.carrier.callsign
                : end.name}</strong
            >
            {#if end.whose === 'carrier'}
              {@const jump = carrierJump(end.carrier, thisMinute().valueOf())}
              <span
                >{end.system}, {lightYears(end.ly)} from {last}. You last sold
                there on {onDay(end.carrier.sold_at)}.</span
              >
              {#if jump}<span class="jump">{jump}</span>{/if}
            {:else}
              <span
                >{end.system}, {lightYears(end.ly)} from {last}. Vista Genomics
                seen on {onDay(end.station.seen_at)}.</span
              >
              <RunByYours station={end.station} />
            {/if}
            <Key
              aria-label={`End here: ${end.name}`}
              onclick={() => endAt(end, last)}>End here</Key
            >
          </p>
        {/each}
      </div>
    {/if}
  {/if}

  {#if logging}
    <TripForm
      trip={{ name: trip.name, first_day: dayToday() }}
      action="Start trip"
      whose={commanders}
      onsave={async (next, whose) => {
        const made = await flown.add(whose, next, trip.trip_id);
        ongo(made.trip_id);
      }}
      oncancel={() => (logging = false)}
    />
  {:else if deleting}
    <div class="delete" bind:this={keep} data-planned-delete>
      <p>Delete “{trip.name}”?</p>
      <div class="keys">
        <Key onclick={() => (deleting = false)}>Keep it</Key>
        <Key
          kind="danger"
          onclick={() =>
            void planned.remove(trip.trip_id).then((gone) => {
              if (gone) ongo(PLANNED);
            })}>Delete trip</Key
        >
      </div>
    </div>
  {:else}
    <div class="keys">
      {#if (running || !route.ready) && done < stops.length && flown.state === 'ready' && !mine.some( (one) => isGoing(one) )}
        <Key onclick={() => (logging = true)} data-planned-log>
          {#snippet icon()}<Flag aria-hidden="true" size={15} />{/snippet}
          Start it in the flight log
        </Key>
      {/if}
      <Key onclick={() => void askToDelete()} data-planned-remove>
        {#snippet icon()}<Trash2 aria-hidden="true" size={15} />{/snippet}
        Delete
      </Key>
    </div>
  {/if}
</div>

<style>
  .trip-ahead {
    display: grid;
    gap: 0.8rem;
    min-width: 0;
  }
  p {
    margin: 0;
    font-size: 0.88rem;
    line-height: 1.5;
  }
  summary {
    width: fit-content;
    max-width: 100%;
    padding-block: 0.15rem;
    font-size: 0.88rem;
    line-height: 1.45;
    cursor: pointer;
  }
  .setting-out {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 6.5rem;
    gap: 0.6rem;
    margin-top: 0.6rem;
  }
  .range-is {
    margin: 0.4rem 0 0;
    color: var(--text-muted);
    font-size: 0.78rem;
    line-height: 1.4;
  }
  .whole {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.1rem 0.4rem;
    color: var(--text-muted);
  }
  .whole strong {
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1.35rem;
    font-variant-numeric: tabular-nums;
    line-height: 1.1;
  }
  .said:empty {
    position: absolute;
  }
  .keys {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .choice {
    display: grid;
    gap: 0.8rem;
    padding: 0.7rem 0.8rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }
  .choice p {
    display: grid;
    justify-items: start;
    gap: 0.2rem;
  }
  .choice strong {
    font-size: 1rem;
  }
  .choice span {
    color: var(--text-muted);
  }
  .choice .jump {
    color: var(--warn);
  }
  .stops {
    display: grid;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .stops li {
    position: relative;
    display: grid;
    grid-template-columns: 1.6rem minmax(0, 1fr) auto;
    gap: 0.5rem;
    padding: 0.45rem 0.2rem 0.55rem 0.2rem;
    border-radius: var(--radius-sm);
    transition: background-color 0.16s var(--ease);
  }
  /* The way itself, down through the numbers. */
  .stops li::before {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 1rem;
    width: 2px;
    margin-left: -1px;
    background: var(--line-strong);
    content: '';
  }
  .stops li:first-child::before {
    top: 1.2rem;
  }
  .stops li:last-child::before {
    bottom: calc(100% - 1.2rem);
  }
  .stops li:hover,
  .stops li.here {
    background: var(--neon-soft);
  }
  .stops li.dragged {
    z-index: 1;
    background: var(--panel-raised);
    outline: 1px solid var(--line-strong);
  }
  .moves {
    grid-column: 2 / -1;
  }
  .number {
    z-index: 1;
    display: grid;
    place-items: center;
    width: 1.6rem;
    height: 1.6rem;
    border: 1px solid var(--line-strong);
    border-radius: 50%;
    background: var(--panel);
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 0.95rem;
    font-variant-numeric: tabular-nums;
    font-weight: 700;
    line-height: 1;
  }
  .what {
    display: grid;
    align-content: start;
    gap: 0.15rem;
    min-width: 0;
  }
  .name {
    display: flex;
    align-items: flex-start;
    font-size: 0.92rem;
    font-weight: 650;
    line-height: 1.35;
  }
  .name > :first-child {
    min-width: 0;
    padding: 0.05rem 0;
    overflow-wrap: anywhere;
  }
  .name > button:first-child {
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
  .pencil {
    position: relative;
    display: inline-grid;
    flex: none;
    place-items: center;
    width: 1.5rem;
    height: 1.5rem;
    margin-left: 0.5rem;
    padding: 0;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text-muted);
    cursor: pointer;
  }
  /* As wide for a thumb as the key beside it. */
  .pencil::after {
    position: absolute;
    inset: -7px;
    content: '';
  }
  .pencil:hover {
    border-color: var(--accent);
    color: var(--accent);
  }
  /* Under the name and the keys beside it: they are longer than either. */
  .stops textarea,
  .stops .words {
    grid-column: 2 / -1;
    min-width: 0;
  }
  .stops textarea {
    width: 100%;
    padding: 0.45rem 0.6rem;
    font-size: 0.88rem;
    line-height: 1.45;
    resize: none;
  }
  .stops .words {
    margin-top: -0.3rem;
    padding-right: 0.6rem;
    font-size: 0.82rem;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }
  .done .name {
    font-weight: 500;
  }
  .what p {
    color: var(--text-muted);
    font-size: 0.8rem;
    line-height: 1.4;
  }
  .hands {
    display: flex;
    align-items: flex-start;
  }
  .hands button {
    display: grid;
    place-items: center;
    width: 2rem;
    height: 2rem;
    padding: 0;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text-muted);
    cursor: pointer;
  }
  .hands button:hover:not(:disabled) {
    border-color: var(--accent);
    color: var(--text);
  }
  .hands button:disabled {
    opacity: 0.3;
    cursor: not-allowed;
  }
  .tick {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    min-height: 2rem;
    font-size: 0.88rem;
    cursor: pointer;
  }
  .edmc {
    display: grid;
    gap: 0.6rem;
    padding: 0.8rem 0;
    border: solid var(--line);
    border-width: 1px 0;
  }
  .delete {
    display: grid;
    gap: 0.7rem;
    padding: 0.8rem;
    border: 1px solid var(--danger-line);
    border-radius: var(--radius);
  }
  button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  @media (prefers-reduced-motion: reduce) {
    .stops li {
      transition: none;
    }
  }
</style>
