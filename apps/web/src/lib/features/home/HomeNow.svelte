<script lang="ts">
  // The front page of a member: what is going on now, each thing leading to
  // its page, and the search. Made for a phone beside the game first. The large
  // card is about what they do now, or did last: the build in hand, or a flight
  // (doing.ts).
  //
  // Each part is a question of its own that the site answers already, so a
  // slow one, or one that fails, holds up nothing else. A part with nothing to
  // say is not there.
  import { createQuery } from '@tanstack/svelte-query';
  import { onMount, untrack } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { resolve } from '$app/paths';
  import {
    getExobiologyMySamples,
    getHaul,
    getHaulCarriers,
  } from '$lib/api/client';
  import { queryKeys } from '$lib/api/query';
  import { whileOpen } from '$lib/api/while-open';
  import { auth } from '$lib/auth/auth';
  import NotAnswered from '$lib/components/NotAnswered.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import PageHeader from '$lib/components/kit/PageHeader.svelte';
  import { claimMarks, claimsMarked } from '$lib/features/build/claim-marks';
  import { clocksOf } from '$lib/features/build/first-port';
  import { createNextColony } from '$lib/features/claims/next-colony.svelte';
  import { ABOARD } from '$lib/features/exobiology/aboard';
  import { overIn } from '$lib/features/exobiology/along-the-trip';
  import { pickedOne } from '$lib/features/exobiology/codex-mark';
  import {
    isOver,
    isOverHere,
    nextTarget,
    nextTargets,
    takeOutSampled,
    targetHere,
    useTargets,
  } from '$lib/features/exobiology/next-targets';
  import { createSystemLife } from '$lib/features/exobiology/system-life.svelte';
  import { SPECIES } from '$lib/features/exobiology/exobiology';
  import {
    planetMarks,
    markedPlanets,
  } from '$lib/features/exobiology/planet-marks';
  import { buildChoices, buildMarks } from '$lib/features/haul/build-marks';
  import { countedIds, isStale, pluginLine } from '$lib/features/haul/haul';
  import { createMyRoute } from '$lib/features/route/my-route.svelte';
  import TripWaits from '$lib/features/route/TripWaits.svelte';
  import { timeZone } from '$lib/features/map/flight-log.svelte';
  import { LAYERS_VIEW, mapHref } from '$lib/features/map/map-href';
  import { createTrips } from '$lib/features/map/trips.svelte';
  import { createLastSeen } from '$lib/features/last-seen/last-seen.svelte';
  import PlaceNotKnown from '$lib/features/last-seen/PlaceNotKnown.svelte';
  import { lastStop, tripToEnd } from '$lib/features/trips-ahead/flown';
  import { lookWhileOpen } from '$lib/marks/account-marks';
  import { newsPutAway } from '$lib/marks/news-marks';
  import BuildNow from './BuildNow.svelte';
  import BuildTile from './BuildTile.svelte';
  import CarriersNow from './CarriersNow.svelte';
  import { leadOf, type Lead } from './doing';
  import ClaimsNow from './ClaimsNow.svelte';
  import FirstSteps from './FirstSteps.svelte';
  import { createFlownDay } from './flown-day.svelte';
  import HomeFind from './HomeFind.svelte';
  import { carriedBy } from '$lib/features/exobiology/selling';
  import LeftOff from './LeftOff.svelte';
  import LostNow from './LostNow.svelte';
  import { earlierThan, freshlyTaken } from '$lib/features/exobiology/lost';
  import { listOf } from '$lib/features/route/at-it';
  import NextColony from './NextColony.svelte';
  import NextStop from './NextStop.svelte';
  import {
    buildInHand,
    hasJournals,
    holdingOf,
    leftOff,
    nextFrom,
    unsoldOf,
    type Whose,
  } from './now';
  import FlightNow from './FlightNow.svelte';
  import {
    createFromWhereTheyAre,
    lookFor,
  } from './from-where-they-are.svelte';
  import TargetNow from './TargetNow.svelte';
  import UnsoldNow from './UnsoldNow.svelte';
  import YearNow from './YearNow.svelte';
  import { asOf } from '$lib/features/exobiology/as-of';
  import { createSaying } from '$lib/features/exobiology/saying.svelte';
  import UpToDatePanel from '$lib/features/exobiology/UpToDatePanel.svelte';
  import { inARow } from '$lib/words/in-a-row';

  const WAIT_FOR_WHO_MS = 1_500;
  const account = $derived($auth.user?.account_id ?? '');
  const builds = createQuery(() => ({
    queryKey: queryKeys.haulNow(account),
    queryFn: ({ signal }: { signal: AbortSignal }) => getHaul(signal),
    enabled: account !== '',
    ...whileOpen({ haul: 0, pcs: 300 }),
    retry: false,
  }));
  const carriers = createQuery(() => ({
    queryKey: queryKeys.carriers(account),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getHaulCarriers(null, signal),
    enabled: account !== '',
    ...whileOpen({ carriers: 0 }),
    retry: false,
  }));
  const journals = createQuery(() => ({
    queryKey: queryKeys.mySamples(account),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getExobiologyMySamples(signal),
    enabled: account !== '',
    ...whileOpen(ABOARD),
    retry: false,
  }));

  // What was marked or ticked, here or on another device.
  lookWhileOpen(planetMarks, buildMarks, claimsMarked);
  const choices = $derived($buildChoices);
  let now = $state.raw(new Date());
  onMount(() => {
    const timer = setInterval(() => (now = new Date()), 20_000);
    return () => clearInterval(timer);
  });

  // The stops sent to EDMC. Once one has been shown here the list stays until
  // the page closes: the last "Done" can be taken back.
  const route = createMyRoute();
  const withStops = $derived(
    route.routes.filter((one) => one.done < one.stops.length),
  );
  // A trip whose stops are all done is there to be asked about, once: "End the
  // trip here?" Only then are the trips of the flight log read.
  const trips = createTrips(() => ({
    open: route.routes.some((one) => lastStop(one) !== null),
    commander: null,
    timeZone: timeZone(),
    trip: null,
  }));
  const hadStops = new SvelteSet<string>();
  $effect(() => {
    for (const { route_id } of withStops) hadStops.add(route_id);
    for (const one of route.routes)
      if (tripToEnd(one, trips.list, $newsPutAway)) hadStops.add(one.route_id);
  });
  /** With two commanders each has a list of their own. */
  const lists = $derived(
    route.routes.filter(
      (one) => withStops.includes(one) || hadStops.has(one.route_id),
    ),
  );

  const haul = $derived(builds.data);
  const build = $derived(buildInHand(haul?.builds ?? [], choices, now));
  const lastSeen = createLastSeen();
  /** Who plays is waited for a moment, so that the large card is not first
   * about one thing and then about another. */
  let waited = $state(false);
  onMount(() => {
    const timer = setTimeout(() => (waited = true), WAIT_FOR_WHO_MS);
    return () => clearTimeout(timer);
  });
  const deciding = $derived(builds.isPending || (!waited && !lastSeen.settled));
  const who = $derived(lastSeen.chosen);
  /** The one the page goes by plays, or EDMC said a system for them, and nobody
   * knows which system it is. Not for one who has never sent anything. */
  const playsNowhere = $derived(
    Boolean(lastSeen.noPlace?.plays?.now || lastSeen.noPlace?.told),
  );
  let was = $state<Lead | null>(null);
  const lead = $derived(
    deciding
      ? null
      : leadOf({
          build,
          who,
          each: lastSeen.each,
          haul,
          list: listOf(route, who),
          was,
          now,
        }),
  );
  $effect(() => {
    if (lead) was = lead;
  });
  const leading = $derived(lead === 'build' ? build : null);
  const left = $derived(leftOff(haul?.builds ?? [], choices, now));
  const others = $derived(
    build ? countedIds(haul?.builds ?? [], choices, now).length - 1 : 0,
  );
  const everyClock = $derived(
    clocksOf(haul?.first_ports ?? [], $claimMarks.value, now),
  );
  const clocks = $derived(
    // The build in hand has its own clock beside it.
    everyClock.filter(
      ({ claim }) => claim.system_id64 !== leading?.system_id64,
    ),
  );
  const nextColony = createNextColony(() =>
    haul
      ? {
          clocks: everyClock,
          commanders: haul.my_commanders ?? [],
          building: build !== null,
        }
      : undefined,
  );
  const placed = $derived(
    (carriers.data?.carriers ?? []).filter(
      (one) => one.system_id64 || one.jump,
    ),
  );
  const saying = createSaying(() => account);
  const justSaid = $derived(
    Boolean(saying.said) &&
      (journals.data?.holdings ?? []).some((one) => one.said_empty_at),
  );
  /** What is on board; or that nothing is, said here just now: that stays, to
   * take it back. */
  function carried(whose: Whose) {
    const answer = journals.data;
    const holding =
      unsoldOf(answer, whose) ?? (justSaid ? holdingOf(answer, whose) : null);
    return answer && holding
      ? {
          answer,
          holding,
          commander: carriedBy(answer, holding),
          asOf: asOf(answer, holding, now),
        }
      : null;
  }
  /** What a death took in the last day, of whichever commander. */
  const lost = $derived(freshlyTaken(journals.data?.holdings[0], now));
  const kept = $derived($nextTargets.value);
  const searcher = $derived(
    kept?.whose ? lastSeen.of(kept.whose) : lastSeen.chosen,
  );
  const target = $derived(
    nextFrom(kept, $markedPlanets, now, searcher?.place ?? null),
  );
  const anything = $derived(
    build !== null ||
      clocks.length > 0 ||
      placed.length > 0 ||
      unsoldOf(journals.data) !== null ||
      lost !== null ||
      justSaid ||
      target !== null ||
      left !== null ||
      withStops.length > 0,
  );
  /** Whose flight the large card is about. With nobody in the game and nothing
   * else to say, the first steps are of more use. */
  const flying = $derived(
    lead === 'flight' && who && (who.plays?.now || anything) ? who : null,
  );
  const flown = createFlownDay(() =>
    flying ? { account, whose: flying.fid } : null,
  );
  /** On the large card, of the one who flies; the other one's is a tile. */
  const onCard = $derived(flying && carried({ only: flying.fid }));
  const unsold = $derived(carried(flying ? { not: flying.fid } : 'all'));
  /** By their name, where the member has another one. */
  const nameOf = (fid: string | null) =>
    (journals.data?.holdings.length ?? 0) > 1
      ? (journals.data?.holdings.find((one) => one.journal_fid === fid)
          ?.commander ?? null)
      : null;
  /** What brings the member's journals up to date is open. */
  let bringing = $state<'card' | 'tile' | null>(null);
  const toBring = $derived(
    ((bringing === 'card' ? onCard : unsold) || unsold || onCard)?.asOf,
  );
  /** They explore: they are in the game, and have mapped or sampled in the last hours
   * (the site forgets it after twelve), or carry samples. */
  const exploring = $derived(
    flying?.plays?.now === true &&
      (flying.explored > 0 ||
        (holdingOf(journals.data, { only: flying.fid })?.samples_cr ?? 0) > 0)
      ? flying
      : null,
  );
  /** The trip of the one who plays: EDMC moves on only as they jump. */
  const trip = $derived.by(() => {
    const list = flying && route.before(route.theirs(flying.fid));
    return list?.kind === 'trip' && list.done < list.stops.length ? list : null;
  });
  /** What there is to do in the system they are in comes before any other. It is asked
   * while they explore, and at a target or a stop of their trip: what they have
   * sampled there is no target any more, with nothing pressed. */
  const lifeHere = createSystemLife(() => {
    const at = flying?.plays?.now ? flying.system.id64 : null;
    return exploring ||
      kept?.stops.some(({ id64 }) => id64 === at) ||
      trip?.stops.some(({ system_id64 }) => system_id64 === at)
      ? at
      : null;
  }, 60);
  $effect(() => {
    const { life } = lifeHere;
    if (life) untrack(() => takeOutSampled(life));
  });
  function inThisSystem(onlyGood: boolean) {
    const { life } = lifeHere;
    if (!flying || !life) return null;
    const { species, onlyNew } = lookFor();
    return targetHere(life, $markedPlanets, flying.place, {
      ...(species === SPECIES[0].id ? {} : { species }),
      ...(onlyNew ? { newFor: { whose: pickedOne(lastSeen) } } : {}),
      onlyGood,
    });
  }
  const here = $derived(inThisSystem(false));
  const worthIt = $derived(inThisSystem(true));
  /** How many of the trip's next stops are done with. */
  const over = $derived(
    trip
      ? overIn(
          trip,
          ({ system_id64: id64 }) =>
            isOver(kept, $markedPlanets, id64) ||
            (lifeHere.life?.system.id64 === id64 &&
              isOverHere(lifeHere.life, $markedPlanets)),
        )
      : 0,
  );
  const nextOnTrip = $derived(trip?.stops[trip.done + over] ?? null);
  const isTheirs = $derived(
    flying !== null &&
      (!kept?.whose || !flying.fid || kept.whose === flying.fid),
  );
  /** The search from where they are, by itself. A trip leads, and whether there is one
   * has to be known first. */
  const around = createFromWhereTheyAre(
    () => (trip || route.asking ? null : exploring),
    lastSeen,
  );
  /** Nothing is called the next target by an old search while a new one, and what is
   * here, are asked for the first time. */
  let known = $state(false);
  const looking = $derived(
    exploring !== null &&
      trip === null &&
      !known &&
      (route.asking || lifeHere.asking || around.asking) &&
      !around.isGood(kept, exploring, now),
  );
  $effect(() => {
    if (exploring && !looking) known = true;
  });
  /** On a trip it is what the next stop of that has, wherever that stands among the
   * targets. */
  const onCardTarget = $derived.by(() => {
    if (nextOnTrip) {
      const { system_id64: id64 } = nextOnTrip;
      if (here?.id64 === id64) return here;
      return isTheirs ? nextTarget(kept, $markedPlanets, now, id64) : null;
    }
    if (worthIt) return worthIt;
    return isTheirs && !looking ? target : null;
  });

  const waiting = $derived(
    builds.isPending || carriers.isPending || journals.isPending,
  );
  /** All of the page stands, or could not be read: what is new is asked for
   * only then, and holds up nothing. */
  let stands = $state(false);
  $effect(() => {
    if (!waiting && account !== '') stands = true;
  });
  /** Its code comes late too. Without it there is no box. */
  const sinceLast = () => import('./SinceLast.svelte').catch(() => null);
  const failed = $derived([
    ...(builds.isError && !builds.data
      ? [{ what: 'your builds', again: builds.refetch }]
      : []),
    ...(carriers.isError && !carriers.data
      ? [{ what: 'your carriers', again: carriers.refetch }]
      : []),
    ...(journals.isError && !journals.data
      ? [{ what: 'your journals', again: journals.refetch }]
      : []),
  ]);
  /** What was read is still shown, and is asked for in vain by now. */
  const unanswered = $derived(
    [builds, carriers].find((one) => one.isError && one.data),
  );
  /** Nothing to say at all, and that is known. */
  const empty = $derived(!anything && !waiting && failed.length === 0);
  const started = $derived(
    Boolean(haul?.plugin_seen_at) && hasJournals(journals.data),
  );
  const friends = $derived(
    (haul?.shared ?? []).filter((one) => !isStale(one.read_at, now)),
  );
  const tileTarget = $derived(isTheirs ? null : target);
  const beside = $derived(
    (flying !== null && build !== null) ||
      clocks.length > 0 ||
      nextColony.says !== null ||
      placed.length > 0 ||
      unsold !== null ||
      tileTarget !== null ||
      carriers.isPending ||
      journals.isPending,
  );
  const heard = $derived(
    haul?.plugin_seen_at ? pluginLine(haul.plugin_seen_at, now) : null,
  );
</script>

{#snippet plugin()}
  <!-- Amber once it has been quiet a while, as on Haul. -->
  <p class="heard" class:quiet={heard?.quiet}>Plugin: {heard?.text}</p>
{/snippet}
<PageHeader title="Now" facts={heard ? plugin : undefined} />
<NotAnswered
  trouble={unanswered?.error ?? null}
  at={unanswered?.errorUpdatedAt ?? 0}
  since={unanswered?.dataUpdatedAt ?? 0}
/>
{#if lists.length > 0}
  <div class="stops">
    {#each lists as of (of.route_id)}<NextStop
        {route}
        {of}
        {trips}
        {now}
      />{/each}
  </div>
{/if}
<TripWaits {route} />
<!-- The one who plays has no known system: no card here is about the other one's
     place in their stead. -->
{#if !deciding && playsNowhere}
  <div class="kit-panel nowhere" data-testid="now-place-not-known">
    <PlaceNotKnown where={lastSeen} />
  </div>
{/if}
{#if left}<LeftOff {left} more={build !== null} {now} />{/if}
{#if lost}<LostNow
    taken={lost}
    earlier={earlierThan(lost, journals.data?.holdings[0])}
    {now}
  />{/if}
<!-- There is no year behind who has sent no journal yet. -->
{#if hasJournals(journals.data)}<YearNow {now} />{/if}
<div
  class="now"
  class:with-build={leading !== null || flying !== null || deciding}
  class:beside
>
  <div class="first">
    {#if leading && haul}
      <BuildNow build={leading} answer={haul} {others} places={placed} {now} />
    {:else if flying}
      <FlightNow
        who={flying}
        target={onCardTarget}
        {kept}
        onTrip={nextOnTrip}
        {over}
        {looking}
        nothing={isTheirs && kept?.start === flying.system.name}
        oncopied={useTargets}
        {route}
        day={flown.day}
        onBoard={onCard ? onBoard : undefined}
        {now}
      />
    {:else if deciding}
      <p class="kit-panel wait" role="status">Reading your builds…</p>
    {/if}
    <!-- It is asked for last: under the build, it pushes nothing down as it
         comes. -->
    {#if stands && account !== ''}
      {#await sinceLast() then late}
        {#if late}<late.default {account} answer={haul} />{/if}
      {/await}
    {/if}
  </div>
  {#if beside}
    <div class="side">
      {#if flying && build && haul}
        <BuildTile {build} answer={haul} {others} {now} />
      {/if}
      {#if clocks.length > 0}<ClaimsNow {clocks} {now} />{/if}
      {#if placed.length > 0}
        <CarriersNow
          carriers={placed}
          href={haul?.builds.length
            ? resolve('/build/haul?open=carrier' as '/build/haul')
            : mapHref(null, null, null, LAYERS_VIEW)}
          {now}
        />
      {:else if carriers.isPending}
        <p class="kit-tile wait" role="status">Looking for your carriers…</p>
      {/if}
      {#if unsold}<UnsoldNow
          {...unsold}
          name={nameOf(unsold.commander)}
          {now}
          {saying}
          onbring={() => (bringing = 'tile')}
        />
      {:else if journals.isPending}
        <p class="kit-tile wait" role="status">Reading your journals…</p>
      {/if}
      {#if tileTarget && kept}
        <TargetNow
          stop={tileTarget}
          start={kept.start}
          foundAt={kept.found_at}
          rangeLy={kept.range_ly ?? null}
          whose={kept.whose ?? null}
          {now}
        />
      {/if}
      <!-- Last: it is there after two answers, and moves nothing down. -->
      {#if nextColony.says}<NextColony says={nextColony.says} />{/if}
    </div>
  {/if}
  {#if empty && (!flying || !started || friends.length > 0)}
    <div class="first">
      <FirstSteps
        plugin={Boolean(haul?.plugin_seen_at)}
        journals={hasJournals(journals.data)}
        shared={friends}
      />
    </div>
  {/if}
  <div class="find">
    {#if failed.length > 0}
      <p class="failed" role="alert" data-testid="now-failed">
        Could not be read just now: {inARow(failed.map((one) => one.what))}.
        <Key onclick={() => failed.forEach((one) => void one.again())}
          >Try again</Key
        >
      </p>
    {/if}
    <HomeFind main={!leading && !flying} />
  </div>
</div>
{#if toBring}
  <UpToDatePanel
    open={bringing !== null}
    asOf={toBring}
    {now}
    onagain={async () => void (await journals.refetch())}
    onclose={() => (bringing = null)}
  />
{/if}

{#snippet onBoard()}
  {#if onCard}<UnsoldNow
      {...onCard}
      name={null}
      onCard
      {now}
      {saying}
      onbring={() => (bringing = 'card')}
    />{/if}
{/snippet}

<style>
  .nowhere {
    margin-bottom: 0.9rem;
    padding: 0.6rem 0.9rem;
  }
  .nowhere :global(.place-not-known) {
    margin: 0;
    font-size: 0.95rem;
  }
  .now {
    display: grid;
    gap: 0.9rem;
  }
  .side {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 19rem), 1fr));
    gap: 0.8rem;
    align-content: start;
    min-width: 0;
  }
  .first,
  .find {
    min-width: 0;
  }
  /* What stands in it goes by its width, not the window's. */
  .first {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.9rem;
    container: first / inline-size;
  }
  .first:not(:has(*)) {
    display: none;
  }
  /* Two commanders' stops beside each other, where there is room. */
  .stops {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 26rem), 1fr));
    gap: 0.9rem;
    margin-bottom: 0.9rem;
  }
  .wait {
    display: grid;
    min-height: 7rem;
    margin: 0;
    padding: 1rem;
    place-items: center;
    color: var(--text-muted);
    font-size: 0.9rem;
  }
  .first > .wait {
    min-height: 24rem;
  }
  .heard {
    margin: 0;
  }
  .heard.quiet {
    color: var(--warn);
  }
  .failed {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 0.9rem;
    margin: 0 0.35rem 0.8rem;
    font-size: 0.9rem;
  }
  /* With room, the build has most of the page and the rest stands beside it. */
  @media (min-width: 67.5rem) {
    .now.with-build.beside {
      grid-template:
        'first side' auto
        'find side' 1fr
        / minmax(0, 1fr) minmax(21rem, 27rem);
    }
    .with-build.beside > .first {
      grid-area: first;
    }
    .with-build.beside > .side {
      grid-area: side;
      grid-template-columns: minmax(0, 1fr);
    }
    .with-build.beside > .find {
      grid-area: find;
    }
  }
</style>
