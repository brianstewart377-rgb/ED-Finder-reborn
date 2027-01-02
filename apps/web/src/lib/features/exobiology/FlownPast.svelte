<script lang="ts">
  // "Flown past": planets in the member's own journals with life they never
  // sampled, the nearest or the best paid first, each with a way back to it.
  // Read when the view is first opened, from the place the page goes by. Once
  // they are elsewhere it says so, and looks from there when it is asked to:
  // many lines are read for it, and the list may be in use.
  import { onDestroy, untrack } from 'svelte';
  import { resolve } from '$app/paths';
  import {
    getExobiologyFlownPast,
    type ExobiologyFlownPast,
  } from '$lib/api/client';
  import { signInEnded } from '$lib/api/while-open';
  import Key from '$lib/components/kit/Key.svelte';
  import Nothing from '$lib/components/kit/Nothing.svelte';
  import Switch from '$lib/components/kit/Switch.svelte';
  import FoundList from '$lib/features/explore/FoundList.svelte';
  import SystemTile from '$lib/features/explore/SystemTile.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import { mapHref } from '$lib/features/map/map-href';
  import {
    anotherOne,
    whereNow,
    type Seen,
  } from '$lib/features/last-seen/last-seen';
  import type { LastSeen } from '$lib/features/last-seen/last-seen.svelte';
  import { createMyRoute } from '$lib/features/route/my-route.svelte';
  import NextInEdmc from '$lib/features/route/NextInEdmc.svelte';
  import AddToTrip from '$lib/features/trips-ahead/AddToTrip.svelte';
  import { createTripChanges } from '$lib/features/trips-ahead/trips-ahead.svelte';
  import { lookWhileOpen } from '$lib/marks/account-marks';
  import BringButton from './BringButton.svelte';
  import ChanceDial from './ChanceDial.svelte';
  import { FIRST_ROWS, millions, onDay, whyNotRead } from './exobiology';
  import {
    bySystem,
    inOrder,
    leftOut,
    nearLine,
    passedStop,
    payMeans,
    placeKnown,
    totalPassed,
    type PassedOrder,
  } from './flown-past';
  import { pickedOne } from './codex-mark';
  import PlanetLines from './PlanetLines.svelte';
  import { markedPlanets, planetMarks } from './planet-marks';

  let {
    where,
    upTo = null,
    onbring = null,
  }: {
    /** Where they are, and whose place the page goes by. */
    where: LastSeen;
    /** Until when it is known what they sampled, and of whom, where that is not
     * now, or not of all of them. */
    upTo?: string | null;
    /** Opens what brings their journals up to date; null when they are. */
    onbring?: (() => void) | null;
  } = $props();

  let answer = $state.raw<ExobiologyFlownPast | null>(null);
  let trouble = $state.raw<unknown>(null);
  let everyRow = $state(false);
  let now = $state.raw(new Date());
  const asking = new AbortController();
  const route = createMyRoute();
  const trips = createTripChanges();

  lookWhileOpen(planetMarks);
  const marks = $derived($markedPlanets);
  let chosen = $state<PassedOrder>('near');
  const order = $derived(answer && placeKnown(answer) ? chosen : 'best');
  const planets = $derived(answer ? inOrder(answer, order) : []);
  const systems = $derived(bySystem(planets, marks));
  const rows = $derived(everyRow ? systems : systems.slice(0, FIRST_ROWS));
  const marked = $derived(
    planets.filter((one) => marks[one.target.body_id]).length,
  );
  const note = $derived(answer && leftOut(answer, order, marked));

  /** Whose place the distances are from. */
  let whose = $state.raw<Seen | null>(null);
  /** Where that one is, when the distances are from somewhere else. */
  const own = $derived(whose && where.of(whose.fid));
  const moved = $derived(
    own && answer && own.system.id64 !== answer.last_seen.system?.id64
      ? own
      : null,
  );
  /** The other one of theirs: seen since, or picked by name. */
  const other = $derived(
    answer &&
      (where.picked && where.picked !== own?.fid
        ? where.of(where.picked)
        : anotherOne(where.each, own, now.valueOf(), where.now)),
  );
  let looking = $state(false);
  let begun = false;
  // Once it is known whose place that is.
  $effect(() => {
    if (!where.settled || begun) return;
    begun = true;
    untrack(() => void ask(where.chosen));
  });
  onDestroy(() => asking.abort());

  async function ask(from: Seen | null): Promise<void> {
    trouble = null;
    looking = true;
    try {
      answer = await getExobiologyFlownPast(from?.fid ?? null, asking.signal);
      whose = from;
      now = new Date();
    } catch (cause) {
      if (!asking.signal.aborted) trouble = cause;
    }
    looking = false;
  }
</script>

{#if trouble && !answer}
  {#snippet again()}<Key kind="main" onclick={() => void ask(where.chosen)}
      >Try again</Key
    >{/snippet}
  <Nothing
    trouble
    title="Your journals could not be read"
    keys={signInEnded(trouble) ? undefined : again}
    data-testid="exo-flown-problem"
  >
    {signInEnded(trouble) ? whyNotRead(trouble) : 'Try again in a minute.'}
  </Nothing>
{:else if answer === null}
  <p role="status">Reading your journals…</p>
{:else if !answer.read_to}
  <Nothing title="No journals yet" data-testid="exo-flown-empty">
    Upload your journals on the <a href={resolve('/account')}>Account page</a> and
    this lists the planets where you counted life and never took a sample.
  </Nothing>
{:else}
  <div class="summary" data-testid="exo-flown-total">
    <h2>{totalPassed(answer)}</h2>
    {#if nearLine(answer, whose?.commander ?? null)}
      <p data-testid="exo-flown-near">
        {nearLine(answer, whose?.commander ?? null)}
      </p>
    {/if}
    {#each [moved, other] as one, at (at)}
      {#if one}
        {@const [who, place, when] = whereNow(one, where.now)}
        <p
          class="moved"
          data-testid={one === moved ? 'exo-flown-moved' : 'exo-flown-other'}
        >
          <span role="status">{who} <strong>{place}</strong>{when}.</span>
          <Key
            disabled={looking}
            aria-label={one === other && !looking
              ? `Look from there, for ${one.commander}`
              : undefined}
            onclick={() => void ask(one)}
            >{looking ? 'Looking…' : 'Look from there'}</Key
          >
        </p>
      {/if}
    {/each}
    {#if trouble}<p role="alert">{whyNotRead(trouble)}</p>{/if}
    <p>
      <Term
        label="Not in the journals ED-Finder has"
        help="A sample you took is known here only from your journals. One you lost by dying before you sold it counts as not taken. Systems where people live or build are left out: the first-time bonus is gone there, or may be."
      />, up to {upTo ?? onDay(answer.read_to)}.
      {#if onbring}<BringButton
          words="Send the missing flights"
          onpress={onbring}
        />{:else}<a href={resolve('/account')}>Upload newer ones</a>{/if}
    </p>
    {#if note}<p data-testid="exo-flown-note">{note}</p>{/if}
  </div>

  {#if placeKnown(answer) && answer.planets.length > 1}
    <div class="order">
      <Switch
        label="What comes first"
        options={[
          { value: 'near', text: 'Nearest' },
          { value: 'best', text: 'Best paid' },
        ]}
        value={order}
        onchange={(next) => (chosen = next)}
      />
    </div>
  {/if}
  {#if systems.length > 0}
    <FoundList
      aria-label={`Life you flew past, ${order === 'near' ? 'nearest' : 'best paid'} first`}
      data-testid="exo-flown"
    >
      {#each rows as system, at (system.id64)}
        <li>
          <SystemTile
            name={system.name}
            star={system.planets[0].star?.star_class}
            number={at + 1}
            data-testid="exo-flown-row"
          >
            {#snippet under()}{order === 'best' && system.away
                ? `${system.away} away, passed`
                : 'Passed'} on {system.passedOn}{/snippet}
            {#snippet dial()}<ChanceDial planets={system.planets} />{/snippet}
            <PlanetLines
              planets={system.planets}
              system={system.name}
              {now}
              whose={pickedOne(where)}
            />
            <p class="figure">
              {#if order === 'near'}
                <strong>{system.away}</strong>
                <span>{millions(system.worthCr, 0)} {payMeans(system)}</span>
              {:else}
                <strong>{millions(system.worthCr, 0)}</strong>
                <span>{payMeans(system)}</span>
              {/if}
            </p>
            {#snippet actions()}
              {@const stop = passedStop(system)}
              <NextInEdmc {route} {stop} commander={whose?.fid} />
              <AddToTrip
                stops={[stop]}
                about={system.name}
                {trips}
                called="Exobiology"
              />
              <Key
                href={mapHref(system.id64)}
                aria-label={`Show on map: ${system.name}`}>Show on map</Key
              >
              <Key
                href={resolve(`/system?system=${system.id64}`)}
                aria-label={`System page: ${system.name}`}>System page</Key
              >
            {/snippet}
          </SystemTile>
        </li>
      {/each}
    </FoundList>
    {#if rows.length < systems.length}
      <div class="more">
        <Key onclick={() => (everyRow = true)}
          >Show all {systems.length} systems</Key
        >
      </div>
    {/if}
    {#if route.problem}<p role="alert" class="problem">{route.problem}</p>{/if}
  {/if}
{/if}

<style>
  .summary {
    margin-bottom: 0.9rem;
    padding-inline: 0.35rem;
  }
  h2 {
    margin: 0 0 0.2rem;
    font-size: 1.25rem;
    line-height: 1.2;
  }
  .summary p {
    margin: 0;
    font-size: 0.88rem;
    line-height: 1.6;
  }
  .summary .moved {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem 0.8rem;
    margin-block: 0.35rem;
  }
  .moved strong {
    color: var(--name);
  }
  a {
    color: var(--neon-hi);
    text-decoration: underline;
    text-underline-offset: 0.2rem;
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
  .order {
    display: flex;
    margin: 0 0.35rem 0.9rem;
  }
  /* Four keys: two and two, under each other. */
  li > :global(.system-tile .acts) {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  /* In sight wherever in the list the key was pressed, and above a phone's
     menu. */
  .problem {
    position: sticky;
    bottom: calc(var(--phone-foot) + 0.75rem);
    width: fit-content;
    margin: 0.9rem 0.35rem 0;
    padding: 0.5rem 0.8rem;
    border: 1.5px solid var(--float-line);
    border-radius: var(--radius);
    background: var(--float-face);
    color: var(--text);
  }
  .more {
    margin-top: 0.9rem;
    padding-inline: 0.35rem;
  }
</style>
