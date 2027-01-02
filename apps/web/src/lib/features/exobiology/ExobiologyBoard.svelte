<script lang="ts">
  // The Exobiology page: the systems near one where a valuable species is
  // likely, best credits an hour first, each with its planets. The list says
  // only what is needed to choose; the rest is one press away, in the panel
  // (TargetPanel).
  //
  // It starts from where the member was last seen, and goes along with them.
  // Until something on the list has been pressed the page looks again by itself
  // from where they are now. From then on they are flying along it: the list
  // and its order stay, only the distances go along, and a line with a key
  // offers to look from there. A start that they typed never changes by itself.
  //
  // With two commanders a list belongs to the one it was found for, whoever
  // else is seen meanwhile. When it goes over to the other one is one rule, in
  // last-seen.ts (`goneBy`).
  import { aboutHowLong } from './selling';
  import { GLOSSARY } from '$lib/words/glossary';
  import { onDestroy, onMount, tick, untrack, type Snippet } from 'svelte';
  import {
    getExobiologyTargets,
    type AutocompleteSystem,
    type ExobiologySample,
    type ExobiologyStop,
    type ExobiologyTarget,
    type ExobiologyTargets,
  } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';
  import SignInKey from '$lib/components/SignInKey.svelte';
  import { createOnPhone } from '$lib/components/kit/on-phone.svelte';
  import SiteAway from '$lib/components/SiteAway.svelte';
  import Badge from '$lib/components/kit/Badge.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import Nothing from '$lib/components/kit/Nothing.svelte';
  import Panel from '$lib/components/kit/Panel.svelte';
  import Switch from '$lib/components/kit/Switch.svelte';
  import { parseId64 } from '$lib/domain/id64';
  import AmongThese from '$lib/features/explore/AmongThese.svelte';
  import FoundList from '$lib/features/explore/FoundList.svelte';
  import { searchedFor } from '$lib/features/explore/searched-for';
  import SearchStage from '$lib/features/explore/SearchStage.svelte';
  import SystemTile from '$lib/features/explore/SystemTile.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import AddToTrip from '$lib/features/trips-ahead/AddToTrip.svelte';
  import FlyTonight from '$lib/features/trips-ahead/FlyTonight.svelte';
  import { createMyRoute } from '$lib/features/route/my-route.svelte';
  import { createTripChanges } from '$lib/features/trips-ahead/trips-ahead.svelte';
  import {
    anotherOne,
    isLately,
    placeIsOld,
    whereNow,
    whyOld,
    type Seen,
  } from '$lib/features/last-seen/last-seen';
  import {
    LATELY_MS,
    createLastSeen,
  } from '$lib/features/last-seen/last-seen.svelte';
  import PlaceNotKnown from '$lib/features/last-seen/PlaceNotKnown.svelte';
  import WhosePlace from '$lib/features/last-seen/WhosePlace.svelte';
  import { createMyNotes } from '$lib/features/notes/my-notes.svelte';
  import NoteMark from '$lib/features/notes/NoteMark.svelte';
  import ReferenceSystemCombobox from '$lib/features/home/ReferenceSystemCombobox.svelte';
  import { exobiology } from '$lib/persistence/stores';
  import { mapHref } from '$lib/features/map/map-href';
  import { lookWhileOpen } from '$lib/marks/account-marks';
  import MarksUnreachable from '$lib/marks/MarksUnreachable.svelte';
  import { alongTheTrip, placeInTrip } from './along-the-trip';
  import ChanceDial from './ChanceDial.svelte';
  import CodexMark from './CodexMark.svelte';
  import { pickedOne, type Whose } from './codex-mark';
  import {
    betterFurtherOut,
    canLookFurther,
    bonusBadge,
    chanceText,
    eachWithItsChance,
    DISTANCES,
    farOut,
    FIRST_ROWS,
    JUMP_RANGE_MAX,
    JUMP_RANGE_MIN,
    jumpRange,
    wayWords,
    lastSeenLine,
    leading,
    leadingStops,
    lifeText,
    lookedTo,
    noneLine,
    offTheList,
    onDay,
    openPlanets,
    bonusReason,
    payRange,
    perHour,
    sameForAll,
    stopPays,
    searchedLine,
    shortBody,
    showLeftOut,
    SPECIES,
    totalLine,
    unsampled,
    whatIsThere,
    whyNoAnswer,
    WIDEST,
  } from './exobiology';
  import { fromHere } from './from-here';
  import {
    IN_ORDER,
    inGoodOrder,
    LEAST_IN_ORDER,
    legsOf,
    type GoodOrder,
  } from './good-order';
  import { keepTargets, TARGETS_ON_MAP } from './kept-targets';
  import {
    forgetSearch,
    lastSearch,
    lookedFrom,
    looksByItself,
    rememberSearch,
    type Begun,
    type LastSearch,
  } from './last-search';
  import { asKept, keepBestFirst, useTargets } from './next-targets';
  import NextStop from './NextStop.svelte';
  import { lessSampled, renewed } from './renewed';
  import { markedPlanets, markPlanets, planetMarks } from './planet-marks';
  import { isWorthALanding, POOR_IN_WORDS, poorOnes } from './poor-ones';
  import { createSystemLife } from './system-life.svelte';
  import TargetPanel from './TargetPanel.svelte';
  import { bestFirst, withOnly } from './what-is-left';

  let {
    shown = true,
    sampledUpTo = null,
    sampledBy = null,
    samples = [],
    onunreported,
    under,
  }: {
    /** The view is open: nothing is asked for a member who looks elsewhere. */
    shown?: boolean;
    /** Until when it is known what they have sampled, when that is not now. */
    sampledUpTo?: string | null;
    /** Of whom, where it is known longer of their other commanders. */
    sampledBy?: string | null;
    /** What they have on board, read since the list came too. */
    samples?: readonly ExobiologySample[];
    /** Opens the systems that nobody has reported: where there is no target, one may
     * still be the first somewhere. */
    onunreported?: () => void;
    /** What stands under the next target on a phone: beside the game its large key
     * comes first. */
    under?: Snippet;
  } = $props();

  const myNotes = createMyNotes();
  // For a key on each row; nothing is asked before one is pressed.
  const trips = createTripChanges();
  /** What EDMC has to fly: while that goes through this list, so does the page. */
  const route = createMyRoute();
  /** Where they are is known, or that it is not. */
  let ready = $state(false);
  const where = createLastSeen(() => shown || !ready);
  /** The commander the list was found for, or before there is one whose place the
   * page goes by; and whether something on the list has been pressed, or they
   * have flown to one of it. */
  let begun = $state.raw<Begun | null>(null);
  const used = $derived(begun?.pressed ?? false);
  /** Where the one was last seen whose place is gone by now. */
  const here = $derived(where.goneBy(begun));
  /** Whose codex the list was asked with, null for all of theirs together. Its
   * figure and its marks are of that one, whoever is picked since. */
  let listCodex = $state.raw<Whose | null>(null);
  /** The one whose codex they came from; undefined where the pick says it. */
  let codexChosen = $state.raw<Whose | null | undefined>(undefined);
  /** Whose codex the next list goes by. */
  const codexNow = (): Whose | null =>
    codexChosen === undefined ? pickedOne(where) : codexChosen;

  // The search, as the member has it.
  let start = $state<AutocompleteSystem | null>(null);
  /** The system that the page has put there itself. */
  let filled = $state<string | null>(null);
  /** How often the page has taken that out again: the box is made anew, empty, as
   * its name would stay in it otherwise (WhereToBuy does the same). */
  let emptied = $state(0);
  const typedStart = $derived((start?.id64 ?? null) !== filled);
  let typedRange = $state('');
  /** How far that commander jumped lately, by their own journals. */
  let longestJump = $state.raw<Seen['longest_jump']>(null);
  let distance = $state<number>(50);
  let species = $state<string>(SPECIES[0].id);
  /** Only what would be new in their codex. */
  let onlyNew = $state(false);
  let problems = $state<{ start?: string; range?: string }>({});

  let answer = $state.raw<ExobiologyTargets | null>(null);
  /** It was looked for from where they were, and not from a start they typed. */
  let follows = $state(false);
  /** The list of another one of theirs, which they were flying along when the
   * page went over to this one. */
  let aside = $state.raw<LastSearch | null>(null);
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
  /** The page looks by itself from the moment it opens: nobody has seen the whole
   * search yet, and it is that line from the start. */
  let atOnce = $state(false);
  let everyRow = $state(false);
  let order = $state.raw<GoodOrder | null>(null);
  let showMarked = $state(false);

  const NOBODYS: Begun = { fid: null, during: '', pressed: false };
  let generation = 0;
  let asking: AbortController | null = null;
  /** A search is on its way, also one that shows nothing of it. */
  let asks = false;
  /** They have left before it came. */
  let neverMind = () => {};
  let welcomed = false;

  lookWhileOpen(planetMarks);
  const marks = $derived($markedPlanets);
  /** Where the one is whose list it is. */
  const own = $derived(answer && begun ? where.of(begun.fid) : here);
  /** What they are called, also where no system of theirs is known. */
  const listOf = $derived(answer && begun ? where.named(begun.fid) : null);
  /** Somewhere else than the list was looked for from. */
  const moved = $derived(
    own && answer && follows && own.system.id64 !== answer.start.id64
      ? own
      : null,
  );
  /** At one of the targets, what is known there by now: what they have sampled is
   * off the list with nothing pressed. */
  const lifeHere = createSystemLife(
    () =>
      shown &&
      follows &&
      own &&
      isLately(own, where.now) &&
      answer?.stops.some(({ system }) => system.id64 === own.system.id64)
        ? own.system.id64
        : null,
    60,
  );
  $effect(() => {
    const { life, at } = lifeHere;
    const aboard = samples;
    untrack(() => {
      if (!answer) return;
      const before = answer;
      let known = lessSampled(before, aboard);
      // One that is older than the list says nothing new of it.
      if (life && at > now.valueOf()) known = renewed(known, life);
      if (known === before) return;
      answer = known;
      remember();
      const done = own && own.system.id64;
      const leftIn = (list: ExobiologyTargets) =>
        list.stops
          .filter(({ system }) => system.id64 === done)
          .flatMap((stop) => openPlanets(stop, marks)).length;
      if (own && leftIn(before) > 0 && leftIn(known) === 0)
        nextStop?.nothingLeft(own.system.name);
    });
  });
  /** Another one of theirs who has been seen since it was found, and lately. */
  const other = $derived(
    answer && follows
      ? anotherOne(where.each, own, now.valueOf(), where.now)
      : null,
  );
  /** The list, with the distances from where they are. */
  const measured = $derived(answer && moved ? fromHere(answer, moved) : answer);
  /** Whose list it is, by their Frontier ID. */
  const whoseList = $derived(begun?.fid ?? here?.fid ?? null);
  /** The trip they fly through it. What they have marked is not on the way. */
  const systems = $derived(
    new Set((answer?.stops ?? []).map(({ system }) => system.id64)),
  );
  const leftToDo = $derived(
    new Set(
      (answer?.stops ?? [])
        .filter((stop) => openPlanets(stop, marks).length > 0)
        .map(({ system }) => system.id64),
    ),
  );
  /** One of the list where nothing is left to do: marked, or sampled. */
  const isOver = (id64: string) => systems.has(id64) && !leftToDo.has(id64);
  const trip = $derived(
    alongTheTrip(route.before(route.theirs(whoseList)), systems, leftToDo),
  );
  /** Some of it is still to come on that trip. */
  const onTrip = $derived(trip !== null && trip.ahead.length > 0);
  /** Where EDMC goes before the next target here: a place that is no target, or one
   * that they skipped. From one that is done with it goes on as they jump. */
  const onTheWay = $derived.by(() => {
    const skipped = answer?.stops
      .find(({ system }) => system.id64 === trip?.over?.system_id64)
      ?.targets.some(({ body_id }) => marks[body_id] === 'skip');
    return skipped && trip?.over?.system_id64 !== own?.system.id64
      ? trip!.over
      : (trip?.elsewhere ?? null);
  });
  /** Its place in the trip or the good order, or after all of that. */
  const placeInOrder = (stop: ExobiologyStop): number => {
    if (trip && (onTrip || !order)) return placeInTrip(trip, stop.system.id64);
    const at = order?.systems.indexOf(stop.system.id64) ?? -1;
    return at < 0 ? IN_ORDER : at;
  };
  /** The system they are in now. */
  const isAt = $derived(
    own && isLately(own, where.now) ? own.system.id64 : null,
  );
  /** The systems, best first for what is not marked, and from where they are now:
   * the figure on a card is for the way from there, and the list goes by it. So the
   * order is another only once they are in another system. */
  const byPay = $derived(
    bestFirst(
      (measured?.stops ?? []).map((stop) => ({
        stop,
        open: openPlanets(stop, marks),
      })),
      marks,
      isAt,
    ),
  );
  /** The one they copied the name of stays in front while they fly there. Another
   * one on the way may be better by then, and their route is plotted. */
  const headed = $derived(
    moved &&
      begun?.headed &&
      leftToDo.has(begun.headed) &&
      byPay[0] !== begun.headed
      ? begun.headed
      : null,
  );
  const ranking = $derived(
    headed ? [headed, ...byPay.filter((id64) => id64 !== headed)] : byPay,
  );
  // Each system with its planets that are neither marked nor sampled, as a trip
  // for those alone.
  const stops = $derived.by(() => {
    const at = new Map(ranking.map((id64, place) => [id64, place]));
    return (measured?.stops ?? [])
      .filter(({ targets }) => targets.length > 0)
      .toSorted(
        (one, other) => at.get(one.system.id64)! - at.get(other.system.id64)!,
      )
      .map((stop) => {
        const open = openPlanets(stop, marks);
        return { stop: withOnly(stop, open), open };
      })
      .toSorted(
        (one, other) => placeInOrder(one.stop) - placeInOrder(other.stop),
      );
  });
  /** On a trip and in a good order, the way to each from the one before. What was
   * skipped is not on the way; nor, from where they are now, what is done. */
  const legs = $derived.by(() => {
    if (measured && onTrip) return legsOf(measured, trip!.ahead);
    return measured && order
      ? legsOf(
          measured,
          order.systems.filter((id64) => {
            const one = stops.find(({ stop }) => stop.system.id64 === id64);
            return moved
              ? one?.open.length
              : !one?.stop.targets.every(
                  ({ body_id }) => marks[body_id] === 'skip',
                );
          }),
        )
      : null;
  });
  /** The list and its order, as the front page has them. */
  let forFrontPage = '';
  const thisList = (): string =>
    [
      answer?.start.id64,
      ...ranking,
      ...(answer?.stops ?? []).flatMap((stop) =>
        unsampled(stop).map(({ body_id }) => body_id),
      ),
    ].join(' ');
  // The front page names the same next target, also once planets are marked.
  $effect(() => {
    void ranking;
    untrack(() => {
      if (!answer || forFrontPage === thisList()) return;
      forFrontPage = thisList();
      keepBestFirst(answer, marks, now, begun?.fid ?? null, ranking);
    });
  });
  const waiting = $derived(stops.filter(({ open }) => open.length > 0));
  /** What the large card is about. Who is at a later one of the list does what is
   * worth a landing there first, as the front page has it. A trip leads before that,
   * and the order of the list stays. */
  const leads = $derived(
    (onTrip
      ? undefined
      : waiting.find(
          ({ stop, open }) =>
            stop.system.id64 === isAt &&
            (answer?.only_new || open.some(isWorthALanding)),
        )) ?? waiting[0],
  );
  const afterIt = $derived(waiting.find((one) => one !== leads));
  /** The large card says "You are here", with the system's name. */
  const isHere = $derived(
    leads !== undefined && leads.stop.system.id64 === isAt,
  );
  const phone = createOnPhone();
  /** On a phone that is said once: who plays where comes after the card then, so that
   * its large key is on the first screen. */
  const placeBelow = $derived(phone.current && isHere);
  /** They are flying along the list: it is not taken from under them. */
  const inUse = $derived(used && waiting.length > 0);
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
  /** Of those, what an evening does without. Where they want what is new for the
   * codex, the chance of it is what they fly for. */
  const poor = $derived(answer?.only_new ? new Set<string>() : poorOnes(these));
  /** All of those are in the trip: there is nothing to add to it. */
  const allInTrip = $derived(
    onTrip &&
      these.every(
        ({ stop: { system } }) =>
          trip!.ahead.includes(system.id64) || trip!.behind.has(system.id64),
      ),
  );
  const oneSpecies = $derived(answer?.looking_for.species.length === 1);
  const pays = $derived(answer ? payRange(answer) : null);
  /** The bonus's odds, where they are the same for all of them. */
  const same = $derived(
    sameForAll(
      waiting.flatMap(({ open }) => open),
      now,
    ),
  );
  /** There is a pay for each hour, and the list goes by it. */
  const hourly = $derived(
    waiting.some(({ stop, open }) => perHour(stop, open)),
  );
  /** The one they are in leads, though another is a little better an hour. */
  const hereFirst = $derived(
    waiting[0]?.stop.system.id64 === isAt &&
      waiting[0].stop.evidence === waiting[1]?.stop.evidence &&
      (waiting[1]?.stop.cr_per_hour ?? 0) > waiting[0].stop.cr_per_hour,
  );
  const lead = $derived(leadingStops(waiting));
  /** There is a list on the page, and not in its place what else there is to say. */
  const lists = $derived(
    answer !== null &&
      !loading &&
      !failed &&
      (answer.total > 0 || (!answer.only_new && sampledHere > 0)),
  );
  let list = $state<HTMLUListElement>();
  let nextStop = $state<NextStop>();
  const account = $derived($auth.user?.account_id);
  // Everything here is for the member and not for one commander, what they have
  // sampled too.
  const forAll = $derived(($auth.user?.commander_names?.length ?? 0) > 1);
  const skipMeans = $derived(
    forAll
      ? GLOSSARY.skip.says
      : 'Takes it off the list until you put it back.',
  );
  const suggested = $derived(longestJump ? String(longestJump.ly) : null);
  const whoseJump = $derived(here?.commander ? `${here.commander}'s` : 'Your');
  const canOrder = $derived(
    waiting.length >= LEAST_IN_ORDER &&
      Object.keys(answer?.places ?? {}).length > 0,
  );

  /** How far it is: from the stop before on a trip and in a good order, else from
   * the start. */
  function wayTo(stop: ExobiologyStop): string {
    const { id64 } = stop.system;
    const leg = legs?.get(id64);
    const atIt = own?.system.id64 === id64;
    const start = measured!.start.name;
    const first = legs?.keys().next().value === id64;
    // The first of a trip is flown from where they are: that goes without saying.
    if (!leg || (onTrip && first))
      return wayWords({ jumps: stop.jumps, ly: stop.distance_ly }, atIt, {
        from: legs && !first ? start : '',
      });
    return wayWords(leg, atIt, { from: first ? start : 'the stop before' });
  }

  function putInOrder(): void {
    if (!measured) return;
    order = order
      ? null
      : inGoodOrder(
          measured,
          waiting.map(({ stop }) => stop.system.id64),
        );
    remember();
  }

  /** The list as it is on the page. */
  const theList = (): LastSearch | null =>
    account && answer
      ? {
          account,
          answer,
          now,
          start,
          filled,
          follows,
          begun: begun ?? NOBODYS,
          species,
          onlyNew,
          codexOf: listCodex,
          order,
        }
      : null;
  /** So that it is all there again after a look at the map. */
  function remember(): void {
    const list = theList();
    rememberSearch(list && { ...list, aside });
  }

  /** A list that is there again: with whose codex it was asked. */
  function goByCodexOf(list: LastSearch): void {
    onlyNew = list.onlyNew ?? false;
    listCodex = list.codexOf ?? null;
    codexChosen = onlyNew ? listCodex : undefined;
  }

  /** The list that was laid aside, as it was. The one it takes the place of is
   * laid aside for it, where they were flying along that. */
  function takeBack(list: LastSearch): void {
    generation += 1;
    asking?.abort();
    asks = loading = false;
    failed = null;
    aside = inUse ? theList() : null;
    ({ answer, now, start, filled, follows, species, order } = list);
    goByCodexOf(list);
    const whose = list.begun.fid;
    begun = {
      ...where.choose(whose),
      pressed: true,
      headed: list.begun.headed,
    };
    if (where.picked && where.picked !== whose) where.pick(whose);
    everyRow = false;
    opened = null;
    forFrontPage = '';
    // It is this place that the page has looked from now.
    lookedFrom(account, list.answer.start.id64);
    remember();
  }

  /** Hands the map the targets as they are listed. */
  function handToMap(): void {
    if (!answer || !measured || !account) return;
    keepTargets({
      account,
      shown: {
        lookingFor: answer.looking_for.name,
        start: measured.start,
        ordered: legs !== null,
        whose: begun?.fid ?? null,
        targets: waiting.map(({ stop, open }) => ({
          id64: stop.system.id64,
          name: stop.system.name,
          way: wayTo(stop),
          what: whatIsThere(stop, open),
          stop: {
            ...asKept(stop, open, !oneSpecies, answer!.only_new),
            place: measured!.places[stop.system.id64] ?? null,
          },
        })),
        places: measured.places,
      },
    });
  }

  onMount(() => {
    exobiology.hydrate();
    const kept = exobiology.read().value;
    typedRange = kept.jumpRange;
    if (DISTANCES.some((one) => one === kept.distance))
      distance = kept.distance!;
    species = SPECIES.find(({ id }) => id === kept.lookFor)?.id ?? species;
    onlyNew = kept.onlyNew ?? false;
  });

  // Once it is known who is asking: what was found before.
  $effect(() => {
    if ($auth.loading) return;
    if (!$auth.authenticated) {
      welcomed = false;
      generation += 1;
      asking?.abort();
      answer = null;
      opened = null;
      start = null;
      filled = null;
      ready = false;
      loading = false;
      failed = null;
      longestJump = null;
      order = null;
      begun = null;
      aside = null;
      lastFill = '';
      asks = follows = onlyNew = false;
      listCodex = null;
      codexChosen = undefined;
      forgetSearch();
      return;
    }
    if (welcomed) return;
    welcomed = true;
    onlyNew = exobiology.read().value.onlyNew ?? false;
    const before = lastSearch($auth.user?.account_id);
    if (before) {
      ({ answer, now, start, filled, follows, begun, species, order, aside } =
        before);
      searchFolded = answer !== null && saysSomething(answer);
      goByCodexOf(before);
      ready = true;
      forFrontPage = thisList();
    }
  });

  // The other pages stay with the same one.
  $effect(() => {
    if (begun) untrack(() => where.stay(begun!));
  });

  // Where they were last seen, each time that has been looked up: the box goes
  // along, and the page looks again by itself while the list is not in use.
  $effect(() => {
    if (!where.settled) return;
    void where.lookedAt;
    const [seen, theirs, goes] = [here, own, where.whoseFor(begun)];
    // Not from what was known the last time this was looked at.
    const fresh = shown && Date.now() - where.lookedAt < LATELY_MS;
    untrack(() => {
      if (seen && (!begun || (!answer && begun.fid !== seen.fid)))
        begun = { ...NOBODYS, fid: seen.fid };
      // To one of the targets: that is what the list was for.
      if (
        !used &&
        moved &&
        answer?.stops.some(({ system }) => system.id64 === theirs?.system.id64)
      )
        use();
      /** The one whose list it is has stopped, and the other one flies. */
      const over = () => seen !== null && seen.fid !== begun?.fid;
      // Back to one whose list was laid aside, with a place or without: it goes on
      // from there.
      if (aside && goes !== begun?.fid && aside.begun.fid === goes)
        takeBack(aside);
      if (seen && !writesIn('exo-range')) fillRange(seen.longest_jump);
      if (seen && !typedStart && !writesIn('exo-start')) startFrom(seen);
      // The one who plays has no known system: the other one's, which the page
      // put there, is not what a search starts from now.
      if (
        !seen &&
        where.noPlace &&
        filled &&
        !typedStart &&
        !answer &&
        !writesIn('exo-start')
      ) {
        start = null;
        filled = null;
        emptied += 1;
      }
      const opens = !ready;
      ready = true;
      if (
        fresh &&
        !typedStart &&
        !asks &&
        seen &&
        !writesIn('exo-range') &&
        looksByItself(account, seen, jumpRange(typedRange), inUse, over())
      ) {
        // On a phone the first one gives its search as one line from the start,
        // so that nothing moves, and the focus least of all, when the answer
        // comes.
        if (!answer) {
          searchFolded = true;
          atOnce = opens;
        }
        void findTargets(seen.fid, true);
      }
    });
  });

  onDestroy(() => {
    remember();
    if (asks) neverMind();
    generation += 1;
    asking?.abort();
  });

  /** They are writing in that box at this moment. */
  const writesIn = (id: string): boolean =>
    document.hasFocus() && document.activeElement?.id === id;

  /** The range that was filled in last. */
  let lastFill = '';
  /** The range goes along too, where it is not one they typed. Of one who has no
   * known jump nothing is said, and what is in the box stays. */
  function fillRange(jump: Seen['longest_jump']): void {
    longestJump = jump;
    if (suggested === null) return;
    if (typedRange.trim() === lastFill) typedRange = suggested;
    lastFill = suggested;
  }

  function startFrom({ system }: Seen): void {
    if (start?.id64 !== system.id64)
      start = { id64: parseId64(system.id64), name: system.name };
    filled = system.id64;
  }

  /** What the keys of the lines above the list do, and picking a commander. */
  function lookFrom(to: Seen | null): void {
    if (!to) return;
    startFrom(to);
    fillRange(to.longest_jump);
    if (
      answer &&
      follows &&
      to.fid === begun?.fid &&
      to.system.id64 === answer.start.id64 &&
      // What is counted in it is for the codex of the one they picked; a list
      // that is being flown stays, and its figure says whose it is.
      (typeof answer.new_for_codex !== 'number' ||
        codexNow()?.fid === listCodex?.fid ||
        (inUse && !answer.only_new))
    )
      return;
    if (answer || failed || isLately(to, Date.now())) void findTargets(to.fid);
    else begun = { ...where.choose(to.fid), pressed: false };
  }
  /** A pick of one of them gives way to the other one's key. */
  function lookFromOther(to: Seen): void {
    if (where.picked) {
      where.pick(to.fid);
      codexChosen = undefined;
    }
    lookFrom(to);
  }

  /** The search is one line on a phone while what it found is what matters: a list,
   * or that nothing would be new. */
  const saysSomething = (found: ExobiologyTargets): boolean =>
    found.stops.length > 0 || found.only_new === true;

  /** What was searched for, in one line. */
  const searchLine = $derived.by((): string | null => {
    if (answer)
      return searchedFor({
        near: { name: answer.start.name, radius: answer.radius_ly },
        what: answer.looking_for.name,
      });
    if (!loading || !atOnce || !start) return null;
    return searchedFor({
      near: { name: start.name, radius: distance },
      what: SPECIES.find(({ id }) => id === species)!.name,
    });
  });

  /** `whose`: the commander it is for. `byItself`: nobody has pressed anything,
   * so what is on the page stays there until there is something to take its
   * place. */
  async function findTargets(
    whose: string | null,
    byItself = false,
    codex = codexNow(),
  ): Promise<void> {
    const range = jumpRange(typedRange);
    problems = {
      ...(start ? {} : { start: 'Choose a system from the list.' }),
      ...(range === null
        ? {
            range: `Type a number from ${JUMP_RANGE_MIN} to ${JUMP_RANGE_MAX}.`,
          }
        : {}),
    };
    if (!start || range === null) {
      // What is missing is asked for in the search.
      searchFolded = false;
      return;
    }
    exobiology.set({
      ...exobiology.read().value,
      // What was filled in is not kept as typed: next time it is the range of
      // the ship they fly then.
      jumpRange: typedRange.trim() === lastFill ? '' : typedRange.trim(),
      distance,
      lookFor: species === SPECIES[0].id ? null : species,
    });
    const mine = ++generation;
    asking?.abort();
    asking = new AbortController();
    const quietly = byItself && answer !== null;
    // They are flying along the other one's list: it is not thrown away.
    const theirs = inUse && begun?.fid !== whose ? theList() : null;
    const fromTheirPlace = !typedStart;
    asks = true;
    loading = !quietly;
    if (!quietly) {
      failed = null;
      begun = byItself
        ? { ...NOBODYS, fid: whose }
        : { ...where.choose(whose), pressed: false };
    }
    const before = begun;
    neverMind = lookedFrom(account, start.id64);
    try {
      const found = await getExobiologyTargets(
        {
          system: start.id64,
          radiusLy: distance,
          jumpRangeLy: range,
          species,
          ...(onlyNew ? { onlyNew } : {}),
          codexOf: codex?.fid,
        },
        asking.signal,
      );
      if (mine !== generation) return;
      asks = false;
      // They have begun to use the list while the new one was on its way, or
      // the one whose list it is flies again.
      if (quietly && (begun !== before || (here?.fid ?? null) !== whose))
        return;
      begun = quietly ? { ...NOBODYS, fid: whose } : begun;
      if (theirs) aside = theirs;
      else if (aside?.begun.fid === whose) aside = null;
      answer = found;
      listCodex = codex;
      follows = fromTheirPlace;
      if (!quietly) searchFolded = saysSomething(found);
      now = new Date();
      forFrontPage = '';
      everyRow = false;
      opened = null;
      order = null;
      remember();
    } catch (cause) {
      if (mine !== generation) return;
      asks = false;
      if (quietly) return;
      answer = null;
      searchFolded = false;
      opened = null;
      failed = whyNoAnswer(cause);
    }
    loading = false;
  }

  /** The same search, as far out as it goes. */
  function lookFurther(): void {
    distance = WIDEST;
    void findTargets(here?.fid ?? null);
  }

  /** The same place again, with only what would be new in their codex, or all. */
  function showOnlyNew(only: boolean): void {
    if (onlyNew === only && answer?.only_new === only) return;
    onlyNew = only;
    // For the next visit too, as how far and what for.
    exobiology.set({ ...exobiology.read().value, onlyNew });
    // For the one whom the key names.
    void findTargets(
      begun?.fid ?? here?.fid ?? null,
      false,
      answer ? listCodex : codexNow(),
    );
  }

  /** From My codex: what would be new in the one it shows, from where they are
   * now; null for all of theirs together. */
  export function newNearMe(whose: Whose | null): void {
    onlyNew = true;
    codexChosen = whose;
    if (here) {
      startFrom(here);
      fillRange(here.longest_jump);
    }
    void findTargets(here?.fid ?? null);
  }

  /** Any press on the list, or a name copied by hand: they are flying along it. */
  function use(): void {
    begun = { ...(begun ?? NOBODYS), pressed: true };
    useTargets();
  }
  /** They copied its name, and fly there. */
  function headFor(id64: string): void {
    begun = { ...(begun ?? NOBODYS), pressed: true, headed: id64 };
    remember();
  }
  /** That, of a name copied on a card: with its key or by hand. */
  function noticeCopy({ type, target }: Event): void {
    if (!(target instanceof Element)) return;
    if (type !== 'copy' && !target.closest('.copy-text')) return;
    const id64 =
      target.closest<HTMLElement>('[data-stop]')?.dataset.stop ??
      (target.closest('[data-testid="exo-next"]')
        ? leads?.stop.system.id64
        : undefined);
    if (id64) headFor(id64);
  }
  function noticeUse(box: HTMLElement): () => void {
    const kinds = ['click', 'copy'] as const;
    const noticed = (event: Event): void => {
      use();
      noticeCopy(event);
    };
    for (const kind of kinds) box.addEventListener(kind, noticed, true);
    return () => {
      for (const kind of kinds) box.removeEventListener(kind, noticed, true);
    };
  }

  /** One of those to look at first: its card, and the panel about it. */
  function lookAt(id64: string): void {
    const one = waiting.find(({ stop }) => stop.system.id64 === id64);
    if (!one) return;
    use();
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

{#snippet allTargets()}<Key onclick={() => showOnlyNew(false)}
    >Show all targets</Key
  >{/snippet}
{#snippet further()}<Key onclick={lookFurther}>Look {WIDEST} ly out</Key
  >{/snippet}
{#snippet deadEnd()}
  {#if answer?.only_new}{@render allTargets()}{/if}
  {#if answer && canLookFurther(answer)}{@render further()}{/if}
  {#if onunreported}<Key onclick={onunreported}>Where nobody has reported</Key
    >{/if}
{/snippet}
{#if $auth.loading}
  <p role="status">Loading your account…</p>
{:else if !$auth.authenticated && $auth.error}
  <SiteAway />
{:else if !$auth.authenticated}
  <Nothing title="Sign in to find targets" data-testid="exo-signed-out">
    Exobiology is for members.
    {#snippet keys()}<SignInKey />{/snippet}
  </Nothing>
{:else if !ready}
  <p role="status">Looking for where you were last seen…</p>
{:else}
  <SearchStage
    asked={searchLine}
    bind:folded={searchFolded}
    beside={opened !== null}
  >
    {#snippet search()}
      <Panel title="Search">
        <form
          novalidate
          onsubmit={(event) => {
            event.preventDefault();
            void findTargets(here?.fid ?? null);
          }}
        >
          <div class="wide">
            {#key emptied}
              <ReferenceSystemCombobox
                bind:selected={start}
                inputId="exo-start"
                label="Where you are"
                invalid={problems.start !== undefined}
                describedBy="exo-start-note"
              />
            {/key}
            <p id="exo-start-note" class="note" class:wrong={problems.start}>
              {problems.start ??
                (here && !here.commander && start?.id64 === here.system.id64
                  ? lastSeenLine(here, where.now)
                  : '')}
            </p>
            <PlaceNotKnown {where} />
            {#if !answer && here?.commander && where.without.length > 0 && start?.id64 === here.system.id64}
              {@const [who, place, when] = whereNow(here, where.now)}
              <p class="note" role="status" data-testid="exo-whose-place">
                {who} <strong>{place}</strong>{when}.
              </p>
            {/if}
            <WhosePlace
              {where}
              here={start?.id64 ?? null}
              onpick={() => {
                codexChosen = undefined;
                lookFrom(where.chosen);
                // Back to the one who plays, of whom no system is known: what was
                // begun from the other one's place is not gone on with.
                if (!where.chosen && where.noPlace && !answer) begun = null;
              }}
            />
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
                {whoseJump} longest jump lately, on {onDay(longestJump.at)}
              {:else}
                {whoseJump} longest jump lately was {suggested} ly.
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
      <Nothing
        trouble
        title="The targets could not be looked up"
        keys={onlyNew ? allTargets : undefined}
        data-testid="exo-problem">{failed}</Nothing
      >
    {:else if answer === null}
      <Nothing title="Where next?" data-testid="exo-before">
        Say where you are and how far you jump, and ED-Finder lists the planets
        nearby where {species === SPECIES[0].id
          ? 'one of the best-paid species is likely'
          : 'Stratum Tectonicas is likely'}.
      </Nothing>
    {:else if answer.only_new && answer.total === 0}
      <Nothing
        title="Nothing sure to be new here"
        keys={deadEnd}
        data-testid="exo-nothing-new"
      >
        Of what is looked for, nothing within {lookedTo(answer)} ly of {answer
          .start.name} is sure to be new in {listCodex
          ? `${listCodex.commander}’s`
          : 'your'} codex.
      </Nothing>
    {:else if answer.total === 0 && sampledHere === 0}
      <Nothing
        title="No likely planets here"
        keys={canLookFurther(answer) || onunreported ? deadEnd : undefined}
        data-testid="exo-empty">{noneLine(answer)}</Nothing
      >
    {:else}
      <MarksUnreachable marks={planetMarks} what="Done and Skip" />
      <!-- Above the next target, and as high whatever is said: nothing moves
           under a finger when they have jumped. -->
      {#if (follows && (own || listOf)) || (aside && where.named(aside.begun.fid))}
        <div class="summary">
          {#if !placeBelow}{@render whereTheyAre()}{/if}
          {#if other}
            {@const [who, place, when] = whereNow(other, where.now)}
            <p class="whose" data-testid="exo-other-place">
              <span role="status">{who} <strong>{place}</strong>{when}.</span>
              <Key
                aria-label={`Look from there, for ${other.commander}`}
                onclick={() => lookFromOther(other)}>Look from there</Key
              >
            </p>
          {/if}
          {#if aside && where.named(aside.begun.fid)}
            {@const list = aside}
            <p class="whose" data-testid="exo-aside">
              {#if listOf}<span role="status">This list is for {listOf}.</span
                >{/if}
              <Key onclick={() => takeBack(list)}
                >Back to {where.named(list.begun.fid)}'s list</Key
              >
            </p>
          {:else if listOf && !own && follows}
            <p class="whose" role="status" data-testid="exo-list-of">
              This list is for {listOf}.
            </p>
          {/if}
        </div>
      {/if}

      <div class="list" {@attach noticeUse}>
        <!-- Another search, and not what is known since of this one. -->
        {#key now}
          {#if answer.total > 0}<NextStop
              bind:this={nextStop}
              stop={leads?.stop ?? null}
              way={leads ? wayTo(leads.stop) : ''}
              planets={leads?.open ?? []}
              named={!oneSpecies}
              whose={listCodex}
              after={afterIt?.stop ?? null}
              note={leads && myNotes.of(leads.stop.system.id64)}
              oncopied={headFor}
              onmark={markPlanets}
              onundo={(planets) => markPlanets(planets, null)}
              {skipMeans}
              {forAll}
              toSend={[leads, afterIt].flatMap((one) =>
                one ? asStop(one) : [],
              )}
              {isOver}
              commander={whoseList}
              here={isHere}
              onwhy={(target) => (opened = { stop: leads!.stop, target })}
              further={canLookFurther(answer) ? further : undefined}
              goesAlong={follows && own !== null}
            />{/if}
        {/key}
      </div>
      {#if placeBelow && own && follows}
        <div class="summary">{@render whereTheyAre()}</div>
      {/if}
      {@render below()}

      <div class="summary">
        <h2 data-testid="exo-total">
          {answer.total === 0
            ? `You have sampled every likely planet within ${lookedTo(answer)} ly of ${answer.start.name}`
            : totalLine(answer)}
        </h2>
        {#if onTheWay}
          <p data-testid="exo-trip-elsewhere">
            Your trip goes to <strong>{onTheWay.system}</strong>
            first{onTheWay === trip?.over ? ', which you skipped' : ''}.
          </p>
        {/if}
        <p>
          {oneSpecies
            ? `${answer.looking_for.name} pays`
            : `These ${answer.looking_for.species.length} species pay`}
          {pays?.alone}, or {pays?.bonus} with the
          <Term of="first-time-bonus" label="first-time bonus" />.
        </p>
        {#if same}
          <p data-testid="exo-same-bonus">
            <Term of="not-walked-on" label={`${same}, for each of these`} />
          </p>
        {/if}
        {#if sampledUpTo && answer.total > 0}
          <p data-testid="exo-sampled-up-to">
            <Term
              label={`${sampledBy ?? 'You'} may have sampled some of these`}
              help={`What ${sampledBy ?? 'you'} sampled after ${sampledUpTo} is still on this list.`}
            />
          </p>
        {/if}
        {#if searchedLine(answer)}
          <p data-testid="exo-cut">{searchedLine(answer)}</p>
        {/if}
        {#if betterFurtherOut(answer)}
          <p class="whose" data-testid="exo-further">
            <span
              >Many of these are close to where people live, and such planets
              have often been walked on. Looking {WIDEST} ly out may find better ones.</span
            >
            {@render further()}
          </p>
        {:else if answer.total === 0 && canLookFurther(answer)}
          <p class="whose">{@render further()}</p>
        {/if}
      </div>

      <div class="list" {@attach noticeUse}>
        {#if rows.length > 0}
          <div class="legend">
            <h2>
              {onTrip
                ? 'Your trip first'
                : order
                  ? 'The way with the fewest jumps'
                  : hourly
                    ? headed
                      ? 'The one you copied first, then most credits an hour'
                      : hereFirst
                        ? 'Where you are first, then most credits an hour'
                        : `Most credits an hour first${measured && measured !== answer ? `, from ${measured.start.name}` : ''}`
                    : 'Best first'}
            </h2>
            <Term
              of="chance"
              help={oneSpecies
                ? undefined
                : 'The dial is for the surest planet there, and for the life named first on it.'}
            />
            {#if hourly}<Term of="an-hour" />{/if}
            <Term of="on-average" />
            <Term of="if-there" />
            {#if !same}<Term of="not-walked-on" />
              {#if answer.walks_recorded}<Term of="walked-on" />{/if}{/if}
          </div>
          {#if waiting.length > 0 && (canOrder || account)}
            <div class="route">
              {#if canOrder && !onTrip}
                <Key onclick={putInOrder} data-testid="exo-order"
                  >{order
                    ? 'Back to the best first'
                    : `First ${Math.min(IN_ORDER, waiting.length)} with the fewest jumps`}</Key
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
                {#if !allInTrip}<AddToTrip
                    stops={these.map(asStop)}
                    words={`Add these ${these.length} to trip`}
                    {trips}
                    called="Exobiology"
                  />{/if}
                <FlyTonight
                  stops={these.map(asStop)}
                  leaveOut={{ systems: poor, why: POOR_IN_WORDS }}
                  called="Exobiology"
                  commander={begun?.fid}
                  places={measured?.places}
                  start={measured?.places[measured.start.id64]}
                  rangeLy={answer.jump_range_ly}
                />
              {/if}
              <span role="status" data-testid="exo-order-said"
                >{#if order && !onTrip}{order.systems.length} stops, {order.after}
                  jumps{order.after < order.before
                    ? `. Best first it is ${order.before}`
                    : ', as many as best first'}.{/if}</span
              >
            </div>
          {/if}
          {#if answer.only_new || answer.new_for_codex}
            <div class="route" data-testid="exo-codex-switch">
              <Switch
                label="Which targets to show"
                value={answer.only_new ? 'new' : 'all'}
                options={[
                  { value: 'all', text: 'All targets' },
                  {
                    value: 'new',
                    text: `New for ${listCodex ? `${listCodex.commander}’s` : 'my'} codex: ${answer.new_for_codex}`,
                  },
                ]}
                onchange={(next) => showOnlyNew(next === 'new')}
              />
            </div>
          {/if}
          <FoundList
            bind:element={list}
            aria-label={`${totalLine(answer)}, ${onTrip ? 'your trip first' : order ? 'the way with the fewest jumps' : 'best first'}`}
            data-testid="exo-table"
          >
            {#each rows as { stop, open } (stop.system.id64)}
              {@const planets = showMarked ? stop.targets : open}
              {@const alone =
                stop.targets.length === 1 ? stop.targets[0] : null}
              {@const { hour, sums, minutes } = stopPays(
                stop,
                open.length ? open : stop.targets,
              )}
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
                          {@render bonus(target)}
                        </div>
                      {/each}
                    {/if}
                  </div>
                  <p class="worth">
                    <!-- Large is what the list is sorted by. -->
                    <strong>{hour ?? sums[0].text}</strong>
                    <span>{hour ? 'an hour' : sums[0].label}</span>
                    <span class="sums"
                      >{[
                        ...(hour ? sums : sums.slice(1)).map(
                          ({ text, label }) => `${text} ${label}`,
                        ),
                        ...(minutes ? [`in ${aboutHowLong(minutes)}`] : []),
                      ]
                        .join(', ')
                        // A figure and its unit stay on one line. The words after
                        // them do not, or they run off a phone with larger text.
                        .replaceAll(/(?<=\d) (?=M\b)/gu, '\u00a0')}</span
                    >
                  </p>
                  {#snippet actions()}
                    {#if open.length === 0}
                      <Badge tone="quiet">{offTheList(stop, marks)}</Badge>
                      {#if unsampled(stop).length > 0}
                        <Key
                          aria-label={`Put back ${stop.system.name}`}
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
                        onclick={() => {
                          nextStop?.skipped(stop.system.name, open);
                          markPlanets(open, 'skip');
                        }}>Skip</Key
                      >
                      <AddToTrip
                        stops={[asStop({ stop, open })]}
                        about={stop.system.name}
                        {trips}
                        called="Exobiology"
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
      </div>
    {/if}
    {#if !lists}{@render below()}{/if}
  </SearchStage>
{/if}

{#if opened && measured}
  {@const { target } = opened}
  {@const id64 = opened.stop.system.id64}
  {@const stop =
    measured.stops.find((one) => one.system.id64 === id64) ?? opened.stop}
  {#key target.body_id}
    <TargetPanel
      {target}
      {stop}
      {now}
      way={wayWords(
        { jumps: stop.jumps, ly: stop.distance_ly },
        own?.system.id64 === stop.system.id64,
        { between: ', ', from: measured.start.name },
      )}
      mark={marks[target.body_id] ?? null}
      {skipMeans}
      whose={listCodex}
      onmark={(as) => {
        if (as === 'skip') nextStop?.skipped(target.body_name, [target]);
        markPlanets([target], as);
        opened = null;
      }}
      onclose={() => (opened = null)}
    />
  {/key}
{/if}

{#snippet below()}
  {#if under}<div class="below">{@render under()}</div>{/if}
{/snippet}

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
    {#if farOut(target)}<span class="far" data-testid="exo-far"
        >{farOut(target)}</span
      >{/if}
    {#if !oneSpecies}
      <small>{eachWithItsChance(target)}</small>
    {/if}
  </span>
{/snippet}

{#snippet chance(target: ExobiologyTarget)}
  {#if !target.sampled_at}
    <span class="chance"
      >{chanceText(leading(target))}
      {#if lifeText(target)}<small>· {lifeText(target)}</small>{/if}</span
    >
  {/if}
{/snippet}

{#snippet bonus(target: ExobiologyTarget)}
  {#if !target.sampled_at}
    {#if !same}
      {@const badge = bonusBadge(target, now)}
      <span class="bonus" title={bonusReason(target)}
        ><Badge tone={TONES[badge.tone]}>{badge.text}</Badge></span
      >
    {/if}
    <CodexMark {target} whose={listCodex} />
  {/if}
{/snippet}

{#snippet whereTheyAre()}
  {#if own && follows}
    {@const [who, place, when] = whereNow(own, where.now)}
    <p class="whose" data-testid="exo-last-place">
      <span role="status"
        >{who} <strong>{place}</strong>{when}.{moved?.place
          ? ' Distances are from there.'
          : ''}</span
      >
      {#if moved}<Key onclick={() => lookFrom(moved)}>Look from there</Key
        >{:else if placeIsOld(own, where.now)}<Term
          label="Why so old?"
          help={whyOld(own)}
        />{/if}
    </p>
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
  .summary:not(:has(*)) {
    display: none;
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
  /* Its parts stand under one another as if it were not there. */
  .list {
    display: contents;
  }
  .below {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.6rem;
  }
  .below:empty {
    display: none;
  }
  .below > :global(.at-risk) {
    box-sizing: border-box;
    width: 100%;
    margin: 0;
  }
  /* As high with its key as without, so that nothing moves when that comes. */
  .summary .whose {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.2rem 0.75rem;
    min-height: 2.25rem;
  }
  .whose span {
    color: var(--text);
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
  .chance {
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
  @media (pointer: coarse) {
    .exo-open {
      padding-block: 0.4rem;
      margin-block: -0.4rem;
    }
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
  .far {
    display: block;
    font-size: 0.85rem;
  }
  .sums {
    display: block;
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
