// What is being looked at on the Haul page: which system, and in it one build,
// all that are planned, or the builds that count, together. What the page shows
// follows from that and from what the site has said (haul-asking.svelte.ts).
import { untrack } from 'svelte';
import { fromStore } from 'svelte/store';
import type { HaulTable } from '$lib/api/client';
import {
  commandersOf,
  isShown,
  pickedCommander,
  whoseSystems,
} from '$lib/features/build/commanders';
import { tellAgain } from '$lib/marks/news-marks';
import { commanderShown } from '$lib/persistence/stores';
import { putBuildsBack } from './build-marks';
import {
  buildNames,
  loadSystemKey,
  saveSystemKey,
  showsCarrier,
  systemGroups,
  tableFor,
  togetherTable,
  type TickedSide,
} from './haul';
import type { HaulAsking } from './haul-asking.svelte';
import {
  aboardCountsTwice,
  firstGroup,
  isPlanned,
  withPlanned,
  withPlans,
  type HaulGroup,
  type PlannedBuild,
} from './planned';
import { carrierAhead } from './carrier-ahead';
import { carrierLoad, nextTrip, tripWords } from './next-trip';
import { createPlannedBuilds } from './planned-builds.svelte';
import { bothOf, fetchedIn, isSharedWithMe, onTheWay } from './sharing';
import { createMyRoute } from '$lib/features/route/my-route.svelte';

export type HaulLooking = ReturnType<typeof createHaulLooking>;

export function createHaulLooking({
  asking,
  first,
  opensOn,
  onpick,
}: {
  asking: HaulAsking;
  /** The system the address asks for, by its number. */
  first: string | null;
  /** Whose ticks it opens on: this system's, or all. */
  opensOn: TickedSide;
  /** Another system has been chosen, or the other side of the switch. */
  onpick: (system: string, side: TickedSide) => void;
}) {
  const storage = typeof localStorage === 'undefined' ? null : localStorage;
  const answer = $derived(asking.answer);
  const { builds, shared, ticked, counted } = $derived(asking);
  const sharedGroups = $derived(systemGroups(shared));
  // What is being looked at: one build by its market number (a planned one's
  // is below zero), all that are planned in the system, or the ticked ones.
  let chosen = $state<number | 'all' | 'planned'>('all');
  // The system being looked at: the one chosen last time, kept in this
  // browser, otherwise the one docked at most recently.
  // A system named in the address (Plan's "Open Haul" link) comes first.
  let systemKey = $state<string | null>(first || loadSystemKey(storage));

  // Whose systems the list shows: everyone's, or one commander's. It changes
  // the list alone. What is counted, and so every figure and what is to buy,
  // stays as it was ticked, and the page says when some of it is not listed.
  const commanders = $derived(answer?.my_commanders ?? []);
  const shown = fromStore(commanderShown);
  const picked = $derived(pickedCommander(shown.current.value, commanders));
  // The system the address asks for is shown whoever's it is, and with no
  // build in it, until another commander or system is picked here: a link to
  // it must not open a different one.
  let asked = $state<string | null>(first);
  const planned = createPlannedBuilds({
    get answer() {
      return answer;
    },
    get asked() {
      return asked;
    },
  });
  const everyGroup = $derived(
    withPlans(
      systemGroups(builds),
      planned.systems,
      asked && /^[1-9][0-9]{0,19}$/u.test(asked)
        ? { key: asked, name: planned.askedName ?? 'this system' }
        : null,
    ),
  );
  /** Whose a system is: by its builds, or with only a plan by who claimed it. */
  const claimedBy = $derived(
    whoseSystems(planned.sites?.sites ?? [], planned.sites?.claims ?? []),
  );
  const groups = $derived(
    everyGroup.filter(
      (group) =>
        group.key === asked ||
        isShown(
          group.builds.length > 0
            ? commandersOf(group.builds)
            : (claimedBy.get(group.key)?.fids ?? []),
          picked,
        ),
    ),
  );
  const listed = $derived(
    groups.flatMap((group) =>
      [...group.builds, ...group.planned].map((build) => build.market_id),
    ),
  );
  const notKnown = $derived(
    picked
      ? everyGroup.filter(
          (group) =>
            group.builds.length > 0 && commandersOf(group.builds).length === 0,
        ).length
      : 0,
  );
  const somethingListed = $derived(
    builds.length + shared.length > 0 || planned.builds.length > 0,
  );
  const active = $derived(
    groups.find((group) => group.key === systemKey) ?? firstGroup(groups),
  );
  // This system | All ticked: which of the ticked builds every figure and every
  // search is of. It is no tick, and changes none.
  let side = $state<TickedSide>(opensOn);
  /** Every build here that has a tick: the member's own, and those shared with
   * them. */
  const tickable = $derived([
    ...(active?.builds ?? []),
    ...(sharedGroups.find((group) => group.key === active?.key)?.builds ?? []),
  ]);
  const tickedHere = $derived({
    real: tickable.filter((build) => counted.includes(build.market_id)),
    planned: (active?.planned ?? []).filter((build) =>
      planned.counted.includes(build),
    ),
  });
  const countedHere = $derived(
    tickedHere.real.length + tickedHere.planned.length,
  );
  const everyTick = $derived(counted.length + planned.counted.length);
  /** The two sides differ: something is ticked in another system, and here
   * there is something to tick. */
  const split = $derived(
    everyTick > countedHere &&
      tickable.length + (active?.planned.length ?? 0) > 0,
  );
  const hereAlone = $derived(split && side === 'here');
  /** The ticked builds that the page is about, by market number, and the ones
   * of them that are only planned. */
  const counting = $derived(
    hereAlone ? tickedHere.real.map((build) => build.market_id) : counted,
  );
  const countingPlanned = $derived(
    hereAlone ? tickedHere.planned : planned.counted,
  );
  const countedElsewhere = $derived(
    [
      ...counting.filter((market) => !ticked.includes(market)),
      ...countingPlanned.map((build) => build.market_id),
    ].filter((market) => !listed.includes(market)).length,
  );
  /** What the system is called in a sentence. */
  const hereName = $derived(
    active?.builds[0]?.system_name ??
      (active?.builds.length === 0 ? active.name : 'this system'),
  );
  /** " in LP 634-1", where the page is about that system's ticked builds. */
  const inHere = $derived(hereAlone ? ` in ${hereName}` : '');
  // Its planned builds say which body each is on.
  $effect(() =>
    planned.lookAt(active && planned.hasPlan(active.key) ? active.key : null),
  );
  // Real builds in some other system, for the way back from one with none.
  const elsewhere = $derived(
    firstGroup(
      groups.filter(
        (group) => group.key !== active?.key && group.builds.length > 0,
      ),
    ),
  );
  // The system's number, for the link to its plan: a site whose system the
  // game has not told us is grouped by name, and has no plan to open.
  const planKey = $derived(
    active && /^[0-9]{1,20}$/.test(active.key) ? active.key : null,
  );
  const chosenBuild = $derived(
    typeof chosen !== 'number'
      ? null
      : ([
          ...(active?.builds ?? []),
          ...(active?.planned ?? []),
          ...shared,
        ].find((build) => build.market_id === chosen) ?? null),
  );
  // Everything planned in the system being looked at, together.
  const allPlanned = $derived<PlannedBuild[]>(
    chosen === 'planned' ? (active?.planned ?? []) : [],
  );
  // The planned builds among what is being looked at: the ticked ones, or the
  // one or the ones chosen. Their goods are an estimate, and the site has no
  // build of theirs to look up.
  const estimated = $derived<readonly PlannedBuild[]>(
    chosenBuild
      ? isPlanned(chosenBuild)
        ? [chosenBuild]
        : []
      : allPlanned.length > 0
        ? allPlanned
        : countingPlanned,
  );
  const together = $derived(
    answer &&
      withPlanned(
        hereAlone
          ? tableFor(tickedHere.real, answer.hold_size_t)
          : answer.together,
        countingPlanned,
        answer.hold_size_t,
      ),
  );
  /** What is aboard is taken off for this system alone, and the ticked builds
   * left out want some of the same. */
  const aboardWantedElsewhere = $derived(
    !!together &&
      aboardCountsTwice([
        { needs: together },
        {
          needs: togetherTable([
            ...[...builds, ...shared].filter(
              ({ market_id }) =>
                counted.includes(market_id) && !counting.includes(market_id),
            ),
            ...planned.counted.filter((one) => !countingPlanned.includes(one)),
          ]),
        },
      ]),
  );
  const chosenShared = $derived(
    chosenBuild && isSharedWithMe(chosenBuild) ? chosenBuild : null,
  );
  // The one build of the member's own the figures at the top are about, for its
  // pace: a friend's is not told, as only the friend's own list has it.
  const oneBuild = $derived(
    chosenBuild
      ? isPlanned(chosenBuild) || chosenShared
        ? null
        : chosenBuild
      : counting.length === 1 && estimated.length === 0
        ? (builds.find((build) => build.market_id === counting[0]) ?? null)
        : null,
  );
  /** The claim of a system whose first port is still due. */
  const claimOf = (system: string | null | undefined) =>
    answer?.first_ports?.find((claim) => claim.system_id64 === system) ?? null;
  const oneClaim = $derived(oneBuild && claimOf(oneBuild.system_id64));
  const table = $derived<HaulTable | null>(
    chosenBuild
      ? chosenBuild.needs
      : allPlanned.length > 0
        ? togetherTable(allPlanned)
        : together,
  );
  // What to do next for the one build the top is about (the one pressed, a
  // friend's too, or the only one ticked), where that is one thing: nothing of
  // a build that is only planned, and nothing of several builds, which are not
  // one trip.
  const about = $derived(chosenBuild ?? oneBuild);
  const owner = $derived(
    answer?.my_commanders?.find((one) => one.journal_fid === about?.journal_fid)
      ?.commander_name,
  );
  const next = $derived(
    table && answer && about && !isPlanned(about)
      ? nextTrip(table, answer, owner)
      : null,
  );
  // One load of a carrier finishes it: said only where no ship's trip does.
  const carrierFirst = $derived(
    table && answer && about && !isPlanned(about) && !tripWords(next)
      ? carrierLoad(table, answer, owner)
      : null,
  );
  /** The one build that is finished so, and the carrier to load, or each of
   * them. */
  const finishes = $derived(
    carrierFirst && about
      ? {
          build: about.market_id,
          carriers: carrierFirst.carriers.map((one) => one.carrier_id),
        }
      : null,
  );
  const carrierColumn = $derived(table ? showsCarrier(table) : false);
  // Whether anything is left to buy of what is being looked at.
  const somethingToBuy = $derived(
    table ? table.goods.some((good) => good.to_buy > 0) : false,
  );
  // The builds Fill a carrier offers: the ones being counted in the system
  // being looked at, because a carrier is in one system. A shared build's
  // system is looked at when it is chosen, or when there is no other. Where the
  // top says that one load finishes a build, it is that build's system, and that
  // build is among them, ticked or not.
  const fitGroup = $derived.by((): { key: string; name: string } | null => {
    const holds = (market: number | undefined) =>
      sharedGroups.find((group) =>
        group.builds.some((build) => build.market_id === market),
      ) ?? null;
    const own = finishes
      ? everyGroup.find((group) =>
          group.builds.some((build) => build.market_id === finishes.build),
        )
      : null;
    if (own) return own;
    return chosenShared
      ? holds(chosenShared.market_id)
      : (active ?? holds(ticked[0]));
  });
  const fitBuilds = $derived.by(() => {
    const own = everyGroup.find((group) => group.key === fitGroup?.key);
    const theirs = sharedGroups.find((group) => group.key === fitGroup?.key);
    return [
      ...[...(own?.builds ?? []), ...(theirs?.builds ?? [])].filter(
        (build) =>
          counted.includes(build.market_id) ||
          build.market_id === finishes?.build,
      ),
      ...(own?.planned ?? []).filter((build) =>
        planned.counted.includes(build),
      ),
    ];
  });
  /** Every step of that system's plan still to start, in the plan's order. */
  const fitPlan = $derived(
    everyGroup.find((group) => group.key === fitGroup?.key)?.planned ?? [],
  );
  /** What one load of a carrier does for all that Fill a carrier is for, with
   * the next of the plan: where the top is about that one build, or adds up
   * those and no others, and no ship's trip finishes it. */
  const ahead = $derived.by(() => {
    if (!answer || allPlanned.length > 0 || (about && !finishes)) return null;
    const real = fitBuilds.filter((build) => !isPlanned(build));
    const ticks = fitPlan.filter((step) => planned.counted.includes(step));
    if (
      !about &&
      (ticks.length < countingPlanned.length ||
        !counting.every((market) =>
          real.some((build) => build.market_id === market),
        ))
    )
      return null;
    return carrierAhead({
      sites: real,
      ticked: ticks,
      plan: fitPlan,
      known: answer,
      owner:
        real.length === 1
          ? answer.my_commanders?.find(
              (one) => one.journal_fid === real[0].journal_fid,
            )?.commander_name
          : null,
      one: finishes?.carriers[0],
    });
  });
  /** What the top has named, for Fill a carrier to open on: the carrier to
   * load, or each of them, and the build, where it is one. */
  const named = $derived(
    finishes ?? (ahead && { build: ahead.build, carriers: [ahead.carrier_id] }),
  );
  /** "the ticked builds", with the one that is looked at and not ticked. */
  const fitAbout = $derived.by((): string => {
    const more = fitBuilds.find(
      (build) =>
        build.market_id === finishes?.build &&
        !counted.includes(build.market_id),
    );
    if (!more) return 'the ticked builds';
    const site = buildNames(more).site;
    return fitBuilds.length > 1 ? `${site} and the ticked builds` : site;
  });
  // Where what is being looked at is, for how far each carrier is from it.
  const haulingKey = $derived(chosenShared?.system_id64 ?? planKey);
  // What is on its way, under each good: of the build being looked at, or of
  // all that are being counted.
  const these = $derived(
    chosenBuild
      ? [chosenBuild]
      : [...builds, ...shared].filter((build) =>
          counting.includes(build.market_id),
        ),
  );
  const told = $derived(onTheWay(these, chosenBuild === null));
  const route = createMyRoute();
  /** Two who fly: each is told what the other has gone for. */
  const twoFly = $derived(route.commanders.length > 1);
  /** And what their own commanders have gone for, by their lists in EDMC. One
   * alone knows that. */
  const coming = $derived(
    bothOf(
      told,
      fetchedIn(twoFly ? route.routes : [], {
        goods: table?.goods ?? [],
        markets: [
          ...these.map((build) => build.market_id),
          ...(answer?.carriers ?? []).map((one) => Number(one.carrier_id)),
        ],
        nameOf: (fid) =>
          route.commanders.find((one) => one.journal_fid === fid)
            ?.commander_name ?? null,
        told,
      }),
    ),
  );
  const countedAll = $derived(
    allPlanned.length > 0
      ? allPlanned.length
      : counting.length + countingPlanned.length,
  );
  /** "2 of 3 builds and 1 planned", of which each is counted. */
  const countedText = $derived.by(() => {
    const own = hereAlone ? (active?.builds ?? []) : builds;
    const all =
      own.length + ticked.filter((market) => counting.includes(market)).length;
    // With nothing but a plan there is no build to be one of.
    if (all === 0 && (hereAlone || countingPlanned.length > 0))
      return `${countingPlanned.length} planned`;
    return `${counting.length} of ${all === 1 ? '1 build' : `${all} builds`}${
      countingPlanned.length > 0 ? ` and ${countingPlanned.length} planned` : ''
    }`;
  });

  /** Lists builds again that were taken for finished, and opens the first. */
  function bringBack(marketIds: number[]): void {
    void putBuildsBack(marketIds, true);
    void tellAgain(marketIds);
    void asking.count(marketIds, true);
    const group = everyGroup.find((one) =>
      one.builds.some((build) => build.market_id === marketIds[0]),
    );
    if (group && group.key !== active?.key) pickSystem(group.key);
    chosen = marketIds[0] ?? chosen;
  }

  /** Another commander's builds, or everyone's, have been picked: when the
   * system being looked at is not in the list now, the newest one that is. */
  function commanderPicked(): void {
    asked = null;
    if (active && active.key !== systemKey) pickSystem(active.key);
  }

  /** Shows one system's builds, and remembers which. */
  function pickSystem(key: string): void {
    systemKey = key;
    saveSystemKey(storage, key);
    onpick(key, side);
    chosen = startOn(groups.find((group) => group.key === key));
  }

  /** This system | All ticked. Every tick stays as it is. */
  function pickSide(next: TickedSide): void {
    side = next;
    if (active) onpick(active.key, next);
  }

  /** What a system with nothing being built says of itself. */
  const noneIn = (key: string): string =>
    planned.finishedIn(key) ? 'Nothing being built now' : 'No builds yet';

  /** What a system opens on: the builds being counted, or where there is none
   * yet, the next one planned there. */
  function startOn(group: HaulGroup | undefined | null): number | 'all' {
    return group?.builds.length === 0 && group.planned.length > 0
      ? group.planned[0].market_id
      : 'all';
  }

  /** The system being looked at, while something is being built there. */
  let building: string | null = null;
  /** The last build there is finished, and nothing else is counted: the page
   * goes on to what its plan has next, and not to "0 builds". */
  function goOn(): void {
    const there = groups.find((group) => group.key === building);
    if (there?.builds.length === 0 && chosen === 'all' && countedAll === 0) {
      const next = startOn(there);
      if (next !== 'all') [systemKey, chosen] = [there.key, next];
    }
    building = active && active.builds.length > 0 ? active.key : null;
  }

  // The planned build being looked at has been started: the game's own list
  // has come for it, and takes its place.
  let lookedAt: string | null = null;
  $effect(() => {
    if (chosenBuild && isPlanned(chosenBuild))
      lookedAt = chosenBuild.planned.id;
    else if (typeof chosen === 'number' && chosen < 0 && active) {
      const site = planned.siteOf(lookedAt, active.builds);
      untrack(() => (chosen = site ?? 'all'));
    }
  });

  /** Looks at a real build that is listed; false when it is not. */
  function lookAt(market: number): boolean {
    const group = everyGroup.find((one) =>
      one.builds.some((build) => build.market_id === market),
    );
    if (group) {
      asked = systemKey = group.key;
      side = 'here';
    } else if (!shared.some((build) => build.market_id === market))
      return false;
    chosen = market;
    return true;
  }

  return {
    get chosen() {
      return chosen;
    },
    set chosen(which: number | 'all' | 'planned') {
      chosen = which;
    },
    /** The builds have been read anew: one that is gone is looked at no more. */
    read(): void {
      if (
        typeof chosen === 'number' &&
        chosen > 0 &&
        ![...builds, ...shared].some((build) => build.market_id === chosen)
      )
        chosen = 'all';
      goOn();
    },
    planned,
    get chosenBuild() {
      return chosenBuild;
    },
    get allPlanned() {
      return allPlanned;
    },
    get estimated() {
      return estimated;
    },
    get together() {
      return together;
    },
    get chosenShared() {
      return chosenShared;
    },
    get oneBuild() {
      return oneBuild;
    },
    get next() {
      return next;
    },
    get carrierFirst() {
      return carrierFirst;
    },
    get ahead() {
      return ahead;
    },
    get named() {
      return named;
    },
    get oneClaim() {
      return oneClaim;
    },
    get table() {
      return table;
    },
    get carrierColumn() {
      return carrierColumn;
    },
    get somethingToBuy() {
      return somethingToBuy;
    },
    get fitGroup() {
      return fitGroup;
    },
    get fitBuilds() {
      return fitBuilds;
    },
    get fitPlan() {
      return fitPlan;
    },
    get fitAbout() {
      return fitAbout;
    },
    get haulingKey() {
      return haulingKey;
    },
    get coming() {
      return coming;
    },
    get twoFly() {
      return twoFly;
    },
    /** The market numbers of the ticked builds the page is about: this
     * system's, or all. `asking.counted` is every tick. */
    get counting() {
      return counting;
    },
    get side() {
      return side;
    },
    /** Whether This system | All ticked is a choice at all. */
    get split() {
      return split;
    },
    /** Only this system's ticked builds are added up, and others are ticked. */
    get hereAlone() {
      return hereAlone;
    },
    get aboardWantedElsewhere() {
      return aboardWantedElsewhere;
    },
    get countedHere() {
      return countedHere;
    },
    get everyTick() {
      return everyTick;
    },
    get inHere() {
      return inHere;
    },
    get countedAll() {
      return countedAll;
    },
    get countedText() {
      return countedText;
    },
    get commanders() {
      return commanders;
    },
    get picked() {
      return picked;
    },
    get everyGroup() {
      return everyGroup;
    },
    get groups() {
      return groups;
    },
    get countedElsewhere() {
      return countedElsewhere;
    },
    get notKnown() {
      return notKnown;
    },
    get somethingListed() {
      return somethingListed;
    },
    get active() {
      return active;
    },
    get elsewhere() {
      return elsewhere;
    },
    get planKey() {
      return planKey;
    },
    claimOf,
    noneIn,
    startOn,
    pickSystem,
    pickSide,
    commanderPicked,
    lookAt,
    bringBack,
  };
}
