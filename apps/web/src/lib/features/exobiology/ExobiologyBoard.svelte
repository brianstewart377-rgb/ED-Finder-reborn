<script lang="ts">
  // The Exobiology page: the systems near one where a valuable species is
  // likely, best credits an hour first, each with its planets. The list says
  // only what is needed to choose; the rest is one press away, in the panel
  // (TargetPanel).
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { ApiError } from '@ed-finder/api-client/core';
  import {
    getExobiologyLastSeen,
    getExobiologyTargets,
    type AutocompleteSystem,
    type ExobiologyLastSeen,
    type ExobiologyStop,
    type ExobiologyTarget,
    type ExobiologyTargets,
  } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';
  import Badge from '$lib/components/kit/Badge.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import Panel from '$lib/components/kit/Panel.svelte';
  import { parseId64 } from '$lib/domain/id64';
  import AmongThese from '$lib/features/explore/AmongThese.svelte';
  import FoundList from '$lib/features/explore/FoundList.svelte';
  import { searchedFor } from '$lib/features/explore/searched-for';
  import SearchStage from '$lib/features/explore/SearchStage.svelte';
  import SystemTile from '$lib/features/explore/SystemTile.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import AddToTrip from '$lib/features/trips-ahead/AddToTrip.svelte';
  import { createTripChanges } from '$lib/features/trips-ahead/trips-ahead.svelte';
  import { createMyNotes } from '$lib/features/notes/my-notes.svelte';
  import NoteMark from '$lib/features/notes/NoteMark.svelte';
  import ReferenceSystemCombobox from '$lib/features/home/ReferenceSystemCombobox.svelte';
  import { exobiology } from '$lib/persistence/stores';
  import { mapHref } from '$lib/features/map/map-href';
  import { lookWhileOpen } from '$lib/marks/account-marks';
  import MarksUnreachable from '$lib/marks/MarksUnreachable.svelte';
  import ChanceDial from './ChanceDial.svelte';
  import {
    bonusChip,
    chanceText,
    countedNames,
    DISTANCES,
    FIRST_ROWS,
    isFresh,
    JUMP_RANGE_MAX,
    JUMP_RANGE_MIN,
    jumpRange,
    jumpsText,
    lastSeenLine,
    leadingStops,
    lifeText,
    millions,
    offTheList,
    onDay,
    openPlanets,
    payRange,
    perHour,
    searchedLine,
    shortBody,
    showLeftOut,
    SPECIES,
    totalLine,
    unsampled,
    whatIsThere,
    worthTogether,
  } from './exobiology';
  import {
    IN_ORDER,
    inGoodOrder,
    LEAST_IN_ORDER,
    legsOf,
    type GoodOrder,
  } from './good-order';
  import { keepTargets, TARGETS_ON_MAP } from './kept-targets';
  import {
    firstAsk,
    forgetSearch,
    lastSearch,
    rememberSearch,
  } from './last-search';
  import { keepNextTargets } from './next-targets';
  import NextStop from './NextStop.svelte';
  import { markedPlanets, markPlanets, planetMarks } from './planet-marks';
  import TargetPanel from './TargetPanel.svelte';

  let {
    shown = true,
    sampledUpTo = null,
    sampledBy = null,
  }: {
    /** The view is open: nothing is asked for a member who looks elsewhere. */
    shown?: boolean;
    /** Until when it is known what they have sampled, when that is not now. */
    sampledUpTo?: string | null;
    /** Of whom, where it is known longer of their other commanders. */
    sampledBy?: string | null;
  } = $props();

  const myNotes = createMyNotes();
  // For a key on each row; nothing is asked before one is pressed.
  const trips = createTripChanges();

  // The search, as the member has it.
  let start = $state<AutocompleteSystem | null>(null);
  let startNote = $state('');
  // The system that is said of: another one chosen since has no such line.
  let startNoteOf = $state<string | null>(null);
  let ready = $state(false);
  /** Where they are and how far they jump is known, so there is nothing to wait
   * for. */
  let canAsk = $state(false);
  let typedRange = $state('');
  /** How far the member jumped lately, by their own journals. */
  let longestJump = $state.raw<ExobiologyLastSeen['longest_jump']>(null);
  let distance = $state<number>(50);
  let species = $state<string>(SPECIES[0].id);
  let problems = $state<{ start?: string; range?: string }>({});

  let answer = $state<ExobiologyTargets | null>(null);
  // When it came: how long ago things were seen is said from then.
  let now = $state.raw(new Date());
  let loading = $state(false);
  let failed = $state<string | null>(null);
  let opened = $state.raw<{
    stop: ExobiologyStop;
    target: ExobiologyTarget;
  } | null>(null);
  // On a phone: the search is one line once it has found something.
  let searchFolded = $state(false);
  let everyRow = $state(false);
  let order = $state.raw<GoodOrder | null>(null);
  let showMarked = $state(false);

  let generation = 0;
  let asking: AbortController | null = null;
  let welcomed = false;

  lookWhileOpen(planetMarks);
  const marks = $derived($markedPlanets);
  /** Its place in the good order, or after all of that. */
  const placeInOrder = (stop: ExobiologyStop): number => {
    const at = order?.systems.indexOf(stop.system.id64) ?? -1;
    return at < 0 ? IN_ORDER : at;
  };
  // Each system with its planets that are neither marked nor sampled.
  const stops = $derived(
    (answer?.stops ?? [])
      .map((stop) => ({ stop, open: openPlanets(stop, marks) }))
      .toSorted(
        (one, other) => placeInOrder(one.stop) - placeInOrder(other.stop),
      ),
  );
  /** In a good order, the way to each from the one before. What was skipped is
   * not on the way. */
  const legs = $derived(
    answer && order
      ? legsOf(
          answer,
          order.systems.filter(
            (id64) =>
              !stops
                .find(({ stop }) => stop.system.id64 === id64)
                ?.stop.targets.every((one) => marks[one.body_id] === 'skip'),
          ),
        )
      : null,
  );
  const waiting = $derived(stops.filter(({ open }) => open.length > 0));
  /** The number of each on the list, and on the map: the next stop is 1. */
  const places = $derived(
    new Map(waiting.map(({ stop }, at) => [stop.system.id64, at + 1])),
  );
  const planetsHere = $derived(stops.flatMap(({ stop }) => stop.targets));
  const sampledHere = $derived(
    planetsHere.filter((target) => target.sampled_at).length,
  );
  const markedHere = $derived(
    planetsHere.length -
      sampledHere -
      stops.reduce((sum, { open }) => sum + open.length, 0),
  );
  const listed = $derived(showMarked ? stops : waiting);
  const rows = $derived(everyRow ? listed : listed.slice(0, FIRST_ROWS));
  /** A target as a stop of a planned trip: the planets to land on are its words. */
  const asStop = ({ stop, open }: (typeof stops)[number]) => ({
    system_id64: stop.system.id64,
    system: stop.system.name,
    words: whatIsThere(stop, open),
  });
  /** Those of the good order, or else those on the screen. */
  const these = $derived(
    rows.filter(
      ({ stop, open }) =>
        open.length > 0 && (!order || order.systems.includes(stop.system.id64)),
    ),
  );
  const oneSpecies = $derived(answer?.looking_for.species.length === 1);
  const pays = $derived(answer ? payRange(answer) : null);
  const lead = $derived(leadingStops(waiting));
  let list = $state<HTMLUListElement>();
  const account = $derived($auth.user?.account_id);
  // Everything here is for the member and not for one commander, what they have
  // sampled too.
  const skipMeans = $derived(
    ($auth.user?.commander_names?.length ?? 0) > 1
      ? 'Off the list for all your commanders, until you put it back'
      : 'Off the list until you put it back',
  );
  const suggested = $derived(longestJump ? String(longestJump.ly) : null);
  const canOrder = $derived(
    waiting.length >= LEAST_IN_ORDER &&
      Object.keys(answer?.places ?? {}).length > 0,
  );

  /** How far it is: from the stop before in a good order, else from the start. */
  function wayTo(stop: ExobiologyStop): string {
    const leg = legs?.get(stop.system.id64);
    if (!leg)
      return `${jumpsText(stop.jumps)} · ${stop.distance_ly} ly${order ? ` from ${answer!.start.name}` : ''}`;
    const first = legs!.keys().next().value === stop.system.id64;
    return `${jumpsText(leg.jumps)} · ${leg.ly.toFixed(1)} ly from ${first ? answer!.start.name : 'the stop before'}`;
  }

  function putInOrder(): void {
    if (!answer) return;
    order = order
      ? null
      : inGoodOrder(
          answer,
          waiting.map(({ stop }) => stop.system.id64),
        );
    remember();
  }

  /** So that it is all there again after a look at the map. */
  function remember(): void {
    rememberSearch(
      account && answer
        ? { account, answer, now, start, startNote, species, order }
        : null,
    );
  }

  /** Hands the map the targets as they are listed. */
  function handToMap(): void {
    if (!answer || !account) return;
    keepTargets({
      account,
      shown: {
        lookingFor: answer.looking_for.name,
        start: answer.start,
        ordered: order !== null,
        targets: waiting.map(({ stop, open }) => ({
          id64: stop.system.id64,
          name: stop.system.name,
          way: wayTo(stop),
          what: whatIsThere(stop, open),
        })),
        places: answer.places,
      },
    });
  }

  onMount(() => {
    exobiology.hydrate();
    const kept = exobiology.read().value;
    typedRange = kept.jumpRange;
    if (DISTANCES.some((one) => one === kept.distance))
      distance = kept.distance!;
  });

  // Once it is known who is asking: where they were last seen, to start from.
  $effect(() => {
    if ($auth.loading) return;
    if (!$auth.authenticated) {
      welcomed = false;
      generation += 1;
      asking?.abort();
      answer = null;
      opened = null;
      start = null;
      startNote = '';
      ready = false;
      loading = false;
      failed = null;
      longestJump = null;
      order = null;
      canAsk = false;
      forgetSearch();
      return;
    }
    if (welcomed) return;
    welcomed = true;
    const before = lastSearch($auth.user?.account_id);
    if (before) {
      ({ answer, now, start, startNote, species, order } = before);
      ready = true;
    }
    void findStart();
  });

  // Once for each visit, the first time the targets are looked at.
  $effect(() => {
    if (!shown || !ready || !canAsk) return;
    canAsk = false;
    untrack(() => {
      if (!firstAsk(account)) return;
      // On a phone it gives its search as one line from the start, so that
      // nothing moves, and the focus least of all, when the answer comes.
      searchFolded = true;
      void findTargets();
    });
  });

  onDestroy(() => {
    generation += 1;
    asking?.abort();
  });

  async function findStart(): Promise<void> {
    const mine = generation;
    try {
      const seen = await getExobiologyLastSeen();
      if (mine !== generation) return;
      longestJump = seen.longest_jump ?? null;
      if (suggested && !typedRange.trim()) typedRange = suggested;
      if (seen.system && !answer) {
        start = {
          id64: parseId64(seen.system.id64),
          name: seen.system.name,
        };
        startNote = lastSeenLine(seen, new Date());
        startNoteOf = start.id64;
        canAsk =
          isFresh(seen.seen_at, new Date()) && jumpRange(typedRange) !== null;
      }
    } catch {
      // Not worth a word: the member types where they are instead.
    }
    if (mine === generation) ready = true;
  }

  function explain(cause: unknown): string {
    if (cause instanceof ApiError) {
      if (cause.status === 429)
        return 'That is a lot of searches in one minute. Wait a moment, then try again.';
      const detail =
        cause.body && typeof cause.body === 'object' && 'detail' in cause.body
          ? (cause.body as { detail: unknown }).detail
          : null;
      if (typeof detail === 'string') return detail;
    }
    return 'The site could not be reached. Try again in a minute.';
  }

  async function findTargets(): Promise<void> {
    const range = jumpRange(typedRange);
    problems = {
      ...(start ? {} : { start: 'Choose a system from the list.' }),
      ...(range === null
        ? {
            range: `Type a number from ${JUMP_RANGE_MIN} to ${JUMP_RANGE_MAX}.`,
          }
        : {}),
    };
    if (!start || range === null) return;
    exobiology.set({
      ...exobiology.read().value,
      // What was filled in is not kept as typed: next time it is the range of
      // the ship they fly then.
      jumpRange: typedRange.trim() === suggested ? '' : typedRange.trim(),
      distance,
    });
    const mine = ++generation;
    asking?.abort();
    asking = new AbortController();
    loading = true;
    failed = null;
    try {
      const found = await getExobiologyTargets(
        {
          system: start.id64,
          radiusLy: distance,
          jumpRangeLy: range,
          species,
        },
        asking.signal,
      );
      if (mine !== generation) return;
      answer = found;
      searchFolded = found.stops.length > 0;
      now = new Date();
      keepNextTargets(found, now);
      everyRow = false;
      opened = null;
      order = null;
      remember();
    } catch (cause) {
      if (mine !== generation) return;
      answer = null;
      searchFolded = false;
      opened = null;
      failed = explain(cause);
    }
    loading = false;
  }

  /** One of those to look at first: its card, and the panel about it. */
  function lookAt(id64: string): void {
    const one = waiting.find(({ stop }) => stop.system.id64 === id64);
    if (!one) return;
    opened = { stop: one.stop, target: one.open[0] };
    if (!rows.includes(one)) everyRow = true;
    void tick().then(() =>
      list
        ?.querySelector(`[data-stop="${id64}"]`)
        ?.scrollIntoView?.({ block: 'nearest' }),
    );
  }

  const TONES = { good: 'good', fair: 'plain', poor: 'quiet' } as const;
</script>

{#if $auth.loading}
  <p role="status">Loading your account…</p>
{:else if !$auth.authenticated}
  <section class="identity-panel" data-testid="exo-signed-out">
    <h2>Sign in to find targets</h2>
    <p class="state-copy">
      Exobiology is for members. Use the sign-in button above to continue with
      Frontier.
    </p>
  </section>
{:else if !ready}
  <p role="status">Looking for where you were last seen…</p>
{:else}
  <SearchStage
    asked={answer &&
      searchedFor({
        near: { name: answer.start.name, radius: answer.radius_ly },
        what: answer.looking_for.name,
      })}
    bind:folded={searchFolded}
    beside={opened !== null}
  >
    {#snippet search()}
      <Panel title="Search">
        <form
          novalidate
          onsubmit={(event) => {
            event.preventDefault();
            void findTargets();
          }}
        >
          <div class="wide">
            <ReferenceSystemCombobox
              bind:selected={start}
              inputId="exo-start"
              label="Where you are"
              invalid={problems.start !== undefined}
              describedBy="exo-start-note"
            />
            <p id="exo-start-note" class="note" class:wrong={problems.start}>
              {problems.start ?? (start?.id64 === startNoteOf ? startNote : '')}
            </p>
          </div>
          <div>
            <label for="exo-range">Jump range, ly</label>
            <input
              id="exo-range"
              inputmode="decimal"
              autocomplete="off"
              placeholder="65"
              bind:value={typedRange}
              aria-invalid={problems.range !== undefined || undefined}
              aria-describedby="exo-range-note"
            />
          </div>
          <div>
            <label for="exo-distance">Within</label>
            <select id="exo-distance" bind:value={distance}>
              {#each DISTANCES as one (one)}
                <option value={one}>{one} ly</option>
              {/each}
            </select>
          </div>
          <p
            id="exo-range-note"
            class="note wide"
            class:wrong={problems.range}
            hidden={!problems.range && !longestJump}
          >
            {#if problems.range}{problems.range}{:else if longestJump}
              {#if typedRange.trim() === suggested}
                Your longest jump lately, on {onDay(longestJump.at)}
              {:else}
                Your longest jump lately was {suggested} ly.
                <button
                  type="button"
                  class="exo-open"
                  onclick={() => (typedRange = suggested!)}>Use it</button
                >
              {/if}
            {/if}
          </p>
          <div class="wide">
            <label for="exo-species">Looking for</label>
            <select id="exo-species" bind:value={species}>
              {#each SPECIES as one (one.id)}
                <option value={one.id}>{one.name}</option>
              {/each}
            </select>
          </div>
          <!-- Once there are targets, the next one is the main thing. -->
          <Key
            type="submit"
            kind={answer ? 'quiet' : 'main'}
            class="wide"
            disabled={loading}>{loading ? 'Searching…' : 'Find targets'}</Key
          >
        </form>
      </Panel>
      {#if answer && !loading}
        <AmongThese count={waiting.length} picks={lead} onpick={lookAt} />
      {/if}
    {/snippet}

    {#if loading}
      <Panel class="exo-says">
        <p role="status" data-testid="exo-loading">
          Looking at every system within {distance} ly…
        </p>
      </Panel>
    {:else if failed}
      <Panel class="exo-says">
        <p role="alert" data-testid="exo-problem">{failed}</p>
      </Panel>
    {:else if answer === null}
      <Panel class="exo-says" title="Where next?">
        <p data-testid="exo-before">
          Say where you are and how far you jump, and ED-Finder lists the
          planets nearby where {species === SPECIES[0].id
            ? `${SPECIES[0].name} is likely`
            : 'one of the best-paid species is likely or can grow'}.
        </p>
      </Panel>
    {:else if answer.total === 0 && sampledHere === 0}
      <Panel
        class="exo-says"
        title="No likely planets here"
        data-testid="exo-empty"
      >
        <p>
          ED-Finder knows of none within {answer.radius_ly} ly of {answer.start
            .name}. Try a longer distance, or search again once you have moved
          on.
        </p>
      </Panel>
    {:else}
      <MarksUnreachable marks={planetMarks} what="Done and Skip" />
      <div class="summary">
        <h2 data-testid="exo-total">
          {answer.total === 0
            ? `You have sampled every likely planet within ${answer.radius_ly} ly of ${answer.start.name}`
            : totalLine(answer)}
        </h2>
        <p>
          {oneSpecies
            ? `${answer.looking_for.name} pays`
            : `These ${answer.looking_for.species.length} species pay`}
          {pays?.alone}, or {pays?.bonus} with the
          <Term
            label="first-time bonus"
            help="Paid to the first commander to sell a species from that planet. It is gone in systems people live in, so those are left out."
          />.
        </p>
        {#if sampledUpTo && answer.total > 0}
          <p data-testid="exo-sampled-up-to">
            What {sampledBy ?? 'you'} sampled after {sampledUpTo} is still on this
            list.
          </p>
        {/if}
        {#if searchedLine(answer)}
          <p data-testid="exo-cut">{searchedLine(answer)}</p>
        {/if}
      </div>

      {#key answer}
        {#if answer.total > 0}<NextStop
            stop={waiting[0]?.stop ?? null}
            way={waiting[0] ? wayTo(waiting[0].stop) : ''}
            planets={waiting[0]?.open ?? []}
            after={waiting[1]?.stop ?? null}
            note={waiting[0] && myNotes.of(waiting[0].stop.system.id64)}
            onmark={markPlanets}
            onundo={(planets) => markPlanets(planets, null)}
            {skipMeans}
            onwhy={(target) => (opened = { stop: waiting[0].stop, target })}
          />{/if}
      {/key}

      {#if rows.length > 0}
        <div class="legend">
          <h2>{order ? 'In a good order' : 'Best first'}</h2>
          <Term
            label="Chance"
            help={oneSpecies
              ? 'How often planets like this one have the species.'
              : 'A percentage is how often planets like this one have the species. That is measured for Stratum Tectonicas, and for Stratum Cucumisis where a map shows a Stratum. "Can grow" means players have found the species on planets of this kind, and no more.'}
          />
          <Term
            label="Worth about"
            help={`The pay to expect, with the odds of the species and of the bonus counted. Planets of one system are one trip, and the list goes by the trip's pay for each hour. That is a rough guide and on the high side. ${
              oneSpecies
                ? 'A long shot can rank high: you scan first, and land only if there is life.'
                : 'First come systems where a species is known to be there or its chance is measured; then those where one can grow and there is life; then those where nobody has counted the life. Of several species that can grow on a planet only the best paid counts, unless they are known to be there.'
            }`}
          />
          <Term
            label="Bonus"
            help={answer.walks_recorded
              ? 'Whether the first-time bonus is probably still there. "Walked on" and "Seen free" come from what players reported. The others are odds: nobody has said who has walked there.'
              : 'Whether the first-time bonus is probably still there. These are odds: ED-Finder has no record yet of who has walked where.'}
          />
        </div>
        {#if waiting.length > 0 && (canOrder || account)}
          <div class="route">
            {#if canOrder}
              <Key onclick={putInOrder} data-testid="exo-order"
                >{order
                  ? 'Best first again'
                  : `First ${Math.min(IN_ORDER, waiting.length)} in a good order`}</Key
              >
            {/if}
            {#if account}
              <Key
                href={mapHref(null, null, TARGETS_ON_MAP)}
                onclick={handToMap}
                data-testid="exo-on-map">Show on map</Key
              >
            {/if}
            {#if these.length > 1}
              <AddToTrip
                stops={these.map(asStop)}
                words={`Add these ${these.length} to trip`}
                {trips}
              />
            {/if}
            <span role="status" data-testid="exo-order-said"
              >{#if order}{order.systems.length} stops, {order.after} jumps{order.after <
                order.before
                  ? `. Best first it is ${order.before}`
                  : ', as many as best first'}.{/if}</span
            >
          </div>
        {/if}
        <FoundList
          bind:element={list}
          aria-label={`${totalLine(answer)}, ${order ? 'in a good order' : 'best first'}`}
          data-testid="exo-table"
        >
          {#each rows as { stop, open } (stop.system.id64)}
            {@const planets = showMarked ? stop.targets : open}
            {@const alone = stop.targets.length === 1 ? stop.targets[0] : null}
            {@const left = open.length ? open : stop.targets}
            <li data-testid="exo-stop" data-stop={stop.system.id64}>
              <SystemTile
                name={stop.system.name}
                star={stop.targets[0].star?.star_class}
                number={places.get(stop.system.id64)}
                picked={opened?.stop.system.id64 === stop.system.id64}
                faded={open.length === 0}
                data-testid="exo-row"
              >
                {#snippet under()}<span data-testid="exo-trip"
                    >{wayTo(stop)}</span
                  >
                  <NoteMark note={myNotes.of(stop.system.id64)} />{/snippet}
                {#snippet dial()}<ChanceDial planets={open} />{/snippet}
                <div class="planets">
                  {#if alone}
                    <div class="planet">
                      {@render planetName(stop, alone)}
                      {@render bonus(alone)}
                    </div>
                  {:else}
                    <p class="trip">
                      {planets.length === 1
                        ? '1 planet left'
                        : `${planets.length} planets on one trip`}
                    </p>
                    {#each planets as target (target.body_id)}
                      <div
                        class="planet"
                        class:marked={marks[target.body_id] !== undefined ||
                          target.sampled_at}
                        data-testid="exo-planet"
                      >
                        {@render planetName(stop, target)}
                        {@render chance(target)}
                        <span class="pay"
                          >{millions(target.pay_cr, 0)}{stop.evidence ===
                            'known' && target.evidence !== 'known'
                            ? ' if it is there'
                            : ''}</span
                        >
                        {@render bonus(target)}
                      </div>
                    {/each}
                  {/if}
                </div>
                <p class="worth">
                  <strong>{millions(worthTogether(stop, left), 0)}</strong>
                  <span
                    >{stop.evidence !== 'known'
                      ? 'if it is there'
                      : perHour(stop, open)
                        ? `${millions(stop.cr_per_hour, 0)} an hour`
                        : ''}</span
                  >
                </p>
                {#snippet actions()}
                  {#if open.length === 0}
                    <Badge tone="quiet">{offTheList(stop, marks)}</Badge>
                    {#if unsampled(stop).length > 0}
                      <Key
                        aria-label={`Put ${stop.system.name} back on the list`}
                        onclick={() => markPlanets(stop.targets, null)}
                        >Put back</Key
                      >
                    {/if}
                  {:else}
                    <Key
                      aria-label={`Done with ${stop.system.name}`}
                      onclick={() => markPlanets(open, 'done')}>Done</Key
                    >
                    <Key
                      aria-label={`Skip ${stop.system.name}`}
                      title={skipMeans}
                      onclick={() => markPlanets(open, 'skip')}>Skip</Key
                    >
                    <AddToTrip
                      stops={[asStop({ stop, open })]}
                      about={stop.system.name}
                      {trips}
                    />
                  {/if}
                {/snippet}
              </SystemTile>
            </li>
          {/each}
        </FoundList>
      {/if}
      <div class="more">
        {#if rows.length < listed.length}
          <Key onclick={() => (everyRow = true)} data-testid="exo-every-row"
            >Show all {listed.length}</Key
          >
        {/if}
        {#if markedHere + sampledHere > 0}
          <label>
            <input type="checkbox" bind:checked={showMarked} />
            {showLeftOut(markedHere, sampledHere)}
          </label>
        {/if}
      </div>
    {/if}
  </SearchStage>
{/if}

{#if opened && answer}
  {@const { stop, target } = opened}
  {#key target.body_id}
    <TargetPanel
      {target}
      {stop}
      {now}
      start={answer.start.name}
      mark={marks[target.body_id] ?? null}
      {skipMeans}
      onmark={(as) => {
        markPlanets([target], as);
        opened = null;
      }}
      onclose={() => (opened = null)}
    />
  {/key}
{/if}

{#snippet planetName(stop: ExobiologyStop, target: ExobiologyTarget)}
  <span class="which">
    <button
      type="button"
      class="exo-open"
      aria-expanded={opened?.target.body_id === target.body_id}
      aria-label={`Planet ${shortBody(target, stop.system.name)}, ${stop.system.name}: why this one`}
      onclick={() => (opened = { stop, target })}
      data-testid="exo-open"
      >Planet {shortBody(target, stop.system.name)}</button
    >
    {#if target.sampled_at}
      <span class="quiet" data-testid="exo-sampled"
        >you sampled it on {onDay(target.sampled_at)}</span
      >
    {:else if target.landing === 'old_record'}
      <span class="check">check you can land</span>
    {/if}
    {#if !oneSpecies}
      <small>{countedNames(target)}</small>
    {/if}
  </span>
{/snippet}

{#snippet chance(target: ExobiologyTarget)}
  {#if !target.sampled_at}
    <span class="chance"
      >{chanceText(target.finds[0])}
      {#if lifeText(target)}<small>· {lifeText(target)}</small>{/if}</span
    >
  {/if}
{/snippet}

{#snippet bonus(target: ExobiologyTarget)}
  {#if !target.sampled_at}
    {@const badge = bonusChip(target, now)}
    <span class="bonus"
      ><Badge tone={TONES[badge.tone]}>{badge.text}</Badge></span
    >
  {/if}
{/snippet}

<style>
  form {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.7rem 0.6rem;
  }
  form > :global(.wide) {
    grid-column: 1 / -1;
  }
  form :global(label) {
    display: block;
    margin-bottom: 0.3rem;
    color: var(--text-muted);
    font-size: 0.78rem;
  }
  form :global(:is(input, select)) {
    width: 100%;
    min-height: 2.6rem;
    padding: 0 0.7rem;
    font-size: 0.9rem;
  }
  form :global([aria-invalid='true']) {
    border-color: var(--danger);
  }
  .note {
    margin: 0.3rem 0 0;
    color: var(--text-muted);
    font-size: 0.78rem;
    line-height: 1.4;
  }
  .note:empty {
    display: none;
  }
  .note.wide {
    margin-top: -0.4rem;
  }
  .note.wrong {
    color: var(--danger);
  }
  :global(.exo-says) {
    padding: 2.5rem 2rem;
  }
  :global(.exo-says) p {
    max-width: 42rem;
    margin: 0;
    font-size: 1.05rem;
    line-height: 1.6;
  }
  .summary {
    padding-inline: 0.35rem;
  }
  .summary h2 {
    margin: 0 0 0.2rem;
    font-size: 1.25rem;
    line-height: 1.2;
  }
  .summary p {
    margin: 0;
    color: var(--text);
    font-size: 0.88rem;
    line-height: 1.6;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.3rem 1.2rem;
    padding-inline: 0.35rem;
    color: var(--text-muted);
    font-size: 0.82rem;
  }
  .legend h2 {
    margin: 0 auto 0 0;
    font-size: 1.25rem;
  }
  .route {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.75rem;
    padding-inline: 0.35rem;
    font-size: 0.88rem;
  }
  .planets {
    display: grid;
    align-content: start;
    gap: 0.45rem;
    padding: 0.55rem 0.7rem 0.6rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--well-face);
    box-shadow: var(--shadow-well);
    font-size: 0.85rem;
  }
  .planet {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.15rem 0.7rem;
  }
  .planet + .planet {
    padding-top: 0.45rem;
    border-top: 1px solid var(--line);
  }
  .which {
    flex: 1 1 8rem;
    min-width: 0;
  }
  .which small {
    display: block;
  }
  .trip,
  .quiet,
  small {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.78rem;
  }
  .check {
    color: var(--warn);
    font-size: 0.78rem;
  }
  .chance,
  .pay {
    font-variant-numeric: tabular-nums;
    font-weight: 650;
  }
  .exo-open {
    padding: 0;
    border: 0;
    background: none;
    color: var(--neon-hi);
    font: inherit;
    font-weight: 700;
    text-align: left;
    text-decoration: underline;
    text-underline-offset: 0.2rem;
    cursor: pointer;
  }
  .exo-open:hover {
    color: var(--text);
  }
  .exo-open:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .marked .exo-open {
    color: var(--text-muted);
    text-decoration: line-through;
  }
  .worth {
    margin: 0;
    color: var(--text-on-plate);
    font-size: 0.85rem;
  }
  .worth strong {
    margin-right: 0.3rem;
    color: var(--heading-on-plate);
    font-family: var(--font-hud);
    font-size: 1.9rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    line-height: 1;
  }
  .more {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 1rem;
    padding-inline: 0.35rem;
  }
  .more label {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
  }
</style>
