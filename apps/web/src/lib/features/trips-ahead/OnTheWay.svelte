<script lang="ts">
  // What is worth a stop near the way of a planned trip, best paid first. The
  // site looks at one piece of the way at a time: the first when this opens,
  // and the next when the member asks. "Add" puts a system where it makes the
  // way longer by the least.
  import { onDestroy, onMount } from 'svelte';
  import {
    getExobiologyOnTheWay,
    TRIP_STOPS_MAX,
    type ExobiologyOnTheWay,
    type TripAheadStop,
  } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import StatBar from '$lib/components/kit/StatBar.svelte';
  import ChanceDial from '$lib/features/exobiology/ChanceDial.svelte';
  import {
    millions,
    whatIsThere,
    whyNoAnswer,
    worthTogether,
  } from '$lib/features/exobiology/exobiology';
  import type { Point } from '$lib/features/exobiology/good-order';
  import {
    markedPlanets,
    planetMarks,
  } from '$lib/features/exobiology/planet-marks';
  import PlanetLines from '$lib/features/exobiology/PlanetLines.svelte';
  import FoundList from '$lib/features/explore/FoundList.svelte';
  import SystemTile from '$lib/features/explore/SystemTile.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import { lookWhileOpen } from '$lib/marks/account-marks';
  import type { Places } from '$lib/galaxy-map/numbered-stops';
  import { figure } from '$lib/words/figures';
  import {
    allOf,
    foundInWords,
    leftOutOfIt,
    littleIsKnown,
    longerInWords,
    PIECE_LY,
    whereInTrip,
    type OnTheWay,
  } from './worth-a-stop';

  let {
    way,
    stops,
    done,
    places,
    startAt,
    rangeLy,
    endsThere,
    noted,
    onstops,
  }: {
    /** The systems of the way, by their numbers, as the trip is now. */
    way: readonly string[];
    stops: readonly TripAheadStop[];
    done: number;
    places: Places;
    startAt: Point | null;
    rangeLy: number | null;
    endsThere: boolean;
    noted: (stop: TripAheadStop) => TripAheadStop;
    onstops: (stops: TripAheadStop[], words: string) => void;
  } = $props();

  const FIRST_ROWS = 10;

  /** The way that is looked along: as it was when that began, so that what is
   *  added from here does not move it. */
  let along = $state.raw<readonly string[]>([]);
  let parts = $state.raw<readonly ExobiologyOnTheWay[]>([]);
  let added = $state.raw<ReadonlySet<string>>(new Set());
  let looking = $state(false);
  let problem = $state<string | null>(null);
  let now = $state.raw(new Date());
  let everyRow = $state(false);
  let asking: AbortController | null = null;

  lookWhileOpen(planetMarks);
  const marks = $derived($markedPlanets);
  const last = $derived(parts.at(-1) ?? null);
  const left = $derived(last ? last.way_ly - last.to_ly : 0);
  const finished = $derived(last !== null && left <= 0);
  const found = $derived(allOf(parts, marks));
  const own = $derived(
    found.filter(({ stop }) => along.includes(stop.system.id64)),
  );
  const others = $derived(found.filter((one) => !own.includes(one)));
  const rows = $derived(everyRow ? others : others.slice(0, FIRST_ROWS));
  const leftOut = $derived(leftOutOfIt(parts, marks));
  const little = $derived(littleIsKnown(parts));
  const passed = $derived(
    Object.assign({}, ...parts.map((one) => one.passed_at)) as Record<
      string,
      string
    >,
  );
  /** Where it begins is let go: the member is on their way along it. */
  const ahead = (systems: readonly string[]) => systems.slice(1).join();
  const moved = $derived(
    along.length > 0 &&
      ahead(way.filter((one) => !added.has(one))) !== ahead(along),
  );
  const full = $derived(stops.length >= TRIP_STOPS_MAX);
  /** Where each system is, also of one the trip does not have yet. */
  const allPlaces = $derived({
    ...Object.fromEntries(
      found.map(({ stop, place }) => [stop.system.id64, place]),
    ),
    ...places,
  });

  onMount(() => void look());
  onDestroy(() => asking?.abort());

  /** The next piece, or the first of the way as it is now. */
  async function look(afresh = parts.length === 0): Promise<void> {
    if (looking || way.length < 2) return;
    if (afresh) {
      along = way;
      parts = [];
      added = new Set();
      everyRow = false;
    }
    looking = true;
    problem = null;
    asking = new AbortController();
    const { signal } = asking;
    try {
      const part = await getExobiologyOnTheWay(
        along,
        parts.at(-1)?.to_ly ?? 0,
        signal,
      );
      parts = [...parts, part];
      now = new Date();
    } catch (cause) {
      if (!signal.aborted) problem = whyNoAnswer(cause);
    }
    looking = false;
  }

  const where = ({ place }: OnTheWay) =>
    whereInTrip(stops, place, {
      places: allPlaces,
      start: startAt,
      rangeLy,
      endsThere,
      from: done,
    });

  function add(one: OnTheWay): void {
    const place = where(one);
    if (!place || full) return;
    const { id64, name } = one.stop.system;
    added = new Set([...added, id64]);
    onstops(
      stops.toSpliced(
        place.at,
        0,
        noted({
          system_id64: id64,
          system: name,
          words: whatIsThere(one.stop, one.open),
        }),
      ),
      `${name} is stop ${place.at + 1}.`,
    );
  }

  const takeOff = ({ stop: { system } }: OnTheWay): void =>
    onstops(
      stops.filter((one) => one.system_id64 !== system.id64),
      `${system.name} is off the trip.`,
    );

  function names(systems: readonly OnTheWay[]): string {
    const first = systems.slice(0, 3).map(({ stop }) => stop.system.name);
    const more = systems.length - first.length;
    return `${first.join(', ')}${more ? ` and ${figure(more)} more` : ''}`;
  }
</script>

{#if last}
  <StatBar
    label="Looked at"
    value={last.to_ly}
    max={last.way_ly}
    text={`${figure(last.to_ly, 0)} of ${figure(last.way_ly, 0)} ly`}
  />
{/if}
<div class="ask">
  {#if moved}
    <p>The way has changed since.</p>
    <Key disabled={looking} onclick={() => void look(true)} data-way-again
      >{looking ? 'Looking…' : 'Look along it again'}</Key
    >
  {:else if last ? !finished : problem}
    <Key
      disabled={looking || way.length < 2}
      onclick={() => void look()}
      data-way-next
      >{looking
        ? 'Looking…'
        : problem
          ? 'Try again'
          : `Look at the ${left > PIECE_LY ? 'next' : 'last'} ${figure(Math.min(left, PIECE_LY), 0)} ly`}</Key
    >
  {/if}
  {#if problem}<p role="alert">{problem}</p>{/if}
</div>

<div role="status">
  {#if last}<h3 data-way-found>{foundInWords(others, finished)}</h3>
  {:else if looking}<p>Looking along the way…</p>{/if}
</div>
{#if last}
  {#if little}<p data-way-little>{little}</p>{/if}
  {#if own.length}<p data-way-own>
      Your own stops have some too: {names(own)}.
    </p>{/if}
  {#if leftOut}<p data-way-left-out>{leftOut}</p>{/if}
  {#if full}<p>A trip has at most {TRIP_STOPS_MAX} systems.</p>{/if}
{/if}

{#if rows.length}
  <p class="legend">
    Best paid first
    <Term
      label="How much longer"
      help="Worked out in straight lines from stop to stop. The game goes from star to star, so it can be a jump or two more."
    />
  </p>
  <FoundList aria-label="Worth a stop, best paid first" data-way-list>
    {#each rows as one (one.stop.system.id64)}
      {@const { stop, open } = one}
      {@const { id64, name } = stop.system}
      {@const at = stops.findIndex((other) => other.system_id64 === id64)}
      {@const place = at < 0 ? where(one) : null}
      <li data-way-stop={id64}>
        <SystemTile {name} star={open[0].star?.star_class} picked={at >= 0}>
          {#snippet under()}{#if at >= 0}Stop {at + 1} of your trip{:else if place}{longerInWords(
                place,
                rangeLy,
              )}{/if}{/snippet}
          {#snippet dial()}<ChanceDial planets={open} />{/snippet}
          <PlanetLines planets={open} system={name} {now} why {passed} />
          <p class="figure">
            <strong>{millions(worthTogether(stop, open), 0)}</strong>
            <span
              >{stop.evidence === 'known'
                ? 'on average'
                : 'if it is there'}</span
            >
          </p>
          {#snippet actions()}
            <Key
              disabled={at < 0 && (full || !place)}
              aria-label={`${at < 0 ? 'Add' : 'Take off'} ${name}`}
              onclick={() => (at < 0 ? add(one) : takeOff(one))}
              data-way-add>{at < 0 ? 'Add' : 'Take off'}</Key
            >
          {/snippet}
        </SystemTile>
      </li>
    {/each}
  </FoundList>
  {#if rows.length < others.length}
    <div class="ask">
      <Key onclick={() => (everyRow = true)} data-way-every
        >Show all {figure(others.length)} systems</Key
      >
    </div>
  {/if}
{/if}

<style>
  .ask {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.75rem;
    margin-block: 0.75rem;
  }
  .ask:empty {
    display: none;
  }
  h3 {
    margin: 0 0 0.35rem;
    font-size: 1.15rem;
    line-height: 1.25;
  }
  p {
    margin: 0 0 0.35rem;
    font-size: 0.88rem;
    line-height: 1.5;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 0.2rem 1rem;
    margin-block: 0.75rem 0.5rem;
    color: var(--text-muted);
    font-size: 0.82rem;
  }
  .figure {
    margin: 0;
    color: var(--text-on-plate);
    font-size: 0.85rem;
  }
  .figure strong {
    margin-right: 0.3rem;
    color: var(--heading-on-plate);
    font-family: var(--font-hud);
    font-size: 1.9rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    line-height: 1;
  }
</style>
