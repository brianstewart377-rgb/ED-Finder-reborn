<script lang="ts">
  // The Haul page ("Haul — design", step 4): the member's unfinished builds,
  // what each still needs, and the ones they count added up together. Every
  // figure is the game's own list from the member's newest docking at the
  // site, sent by ED-Finder's EDMC plugin. The game says nothing when a site
  // is finished unless the member is docked there, so builds not read for a
  // fortnight start unticked, and the member ticks what counts.
  import { onDestroy, onMount, tick, untrack, type Snippet } from 'svelte';
  import { resolve } from '$app/paths';
  import { ApiError } from '@ed-finder/api-client/core';
  import {
    Check,
    CircleAlert,
    Container,
    PackageCheck,
    ShoppingCart,
    Split,
  } from '@lucide/svelte';
  import {
    getHaul,
    getHaulCarriers,
    type CarrierLinkAnswer,
    type HaulAnswer,
    type HaulCarriersAnswer,
    type HaulTable,
  } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';
  import CopyText from '$lib/components/CopyText.svelte';
  import PluginKeysPanel from '$lib/components/PluginKeysPanel.svelte';
  import BigNumber from '$lib/components/kit/BigNumber.svelte';
  import Gauge from '$lib/components/kit/Gauge.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import PageHeader from '$lib/components/kit/PageHeader.svelte';
  import Panel from '$lib/components/kit/Panel.svelte';
  import SidePanel from '$lib/components/SidePanel.svelte';
  import { claimMarks } from '$lib/features/build/claim-marks';
  import CommanderSwitch from '$lib/features/build/CommanderSwitch.svelte';
  import {
    commandersOf,
    isShown,
    notKnownText,
    pickedCommander,
    whoseSystems,
    whoseText,
  } from '$lib/features/build/commanders';
  import { clockOf } from '$lib/features/build/first-port';
  import FirstPortClock from '$lib/features/build/FirstPortClock.svelte';
  import { commanderShown } from '$lib/persistence/stores';
  import Term from '$lib/features/explore/Term.svelte';
  import BringForm from './BringForm.svelte';
  import BuildPace from './BuildPace.svelte';
  import CarrierFitPanel from './CarrierFitPanel.svelte';
  import { carrierHeading, carrierRoom } from './carrier-fit';
  import { carrierState } from './carrier-link';
  import CarrierPanel from './CarrierPanel.svelte';
  import FinishedBuilds from './FinishedBuilds.svelte';
  import OnTheWay from './OnTheWay.svelte';
  import { fitToWindow } from './pane-height';
  import { PHONE_PX, tableShape } from './table-shape';
  import PlannedBuilds from './PlannedBuilds.svelte';
  import {
    firstGroup,
    isPlanned,
    withPlanned,
    withPlans,
    type HaulGroup,
    type PlannedBuild,
  } from './planned';
  import { createPlannedBuilds } from './planned-builds.svelte';
  import {
    isEveryBuild,
    loadPutBack,
    savePutBack,
    withPutBack,
  } from './put-back';
  import RemoveBuild from './RemoveBuild.svelte';
  import ShareBuild from './ShareBuild.svelte';
  import SharedWithMe from './SharedWithMe.svelte';
  import SiteNews from './SiteNews.svelte';
  import {
    canBring,
    isSharedWithMe,
    onTheWay,
    readText,
    sharedWithText,
    tickedIds,
  } from './sharing';
  import WhereToBuy from './WhereToBuy.svelte';
  import {
    buildNames,
    carrierNote,
    addsUpWanted,
    countedIds,
    groupTick,
    carrierColumns,
    carrierLabel,
    commanderHolds,
    commanderName,
    eachHolds,
    HAULER_HOLD_T,
    holdLine,
    isCovered,
    isHauler,
    isSplit,
    onCarrier,
    isStale,
    loadChoices,
    loadSystemKey,
    percentDone,
    pluginLine,
    saveChoices,
    saveSystemKey,
    shareDelivered,
    showsCarrier,
    siteType,
    STALE_AFTER_DAYS,
    systemGroups,
    togetherTable,
    tonnes,
    tripsAtHold,
    tripsText,
    type CountChoices,
    type SearchMemory,
  } from './haul';
  import type { HaulBuild } from '$lib/api/client';

  /** "Site, System" once both are known; otherwise whichever is. */
  function buildTitle(build: HaulBuild): string {
    if (build.site_name && build.system_name)
      return `${build.site_name}, ${build.system_name}`;
    return build.site_name ?? build.system_name ?? 'A construction site';
  }

  let {
    system = null,
    step = null,
    buy = null,
    open = null,
    switches,
    onpick,
  }: {
    /** The system number from the address (?system=), when there is one: the
     * system the page opens on instead of the one chosen last time. */
    system?: string | null;
    /** The planned step the page opens on (?step=, "Shop for this" in Plan):
     * its id in the plan, or "all" for every one planned in the system. */
    step?: string | null;
    /** The search the map was sent from (?buy=): Where to buy opens on it. */
    buy?: string | null;
    /** The panel to open at once (?open=carrier). */
    open?: string | null;
    /** The page's own switches, in its header: Plan | Haul. */
    switches?: Snippet;
    /** Called when the member chooses another system. */
    onpick?: (system: string) => void;
  } = $props();

  const storage = typeof localStorage === 'undefined' ? null : localStorage;
  let given = $state.raw<HaulAnswer | null>(null);
  // The finished builds the member has put back in the list.
  let putBack = $state.raw(loadPutBack(storage));
  const answer = $derived(given && withPutBack(given, putBack));
  let loading = $state(false);
  // True from a tick (or showing other sites) until the site has added the
  // builds up again, so a table that is still the old one is not read as the
  // new total.
  let adding = $state(false);
  let notReady = $state(false);
  let problem = $state<string | null>(null);
  // What is being looked at: one build by its market number (a planned one's
  // is below zero), all that are planned in the system, or the ticked ones.
  let chosen = $state<number | 'all' | 'planned'>('all');
  let wasAuthenticated = false;
  let generation = 0;
  // What the member has ticked or unticked, kept in this browser.
  let choices = $state<CountChoices>(loadChoices(storage));
  // When the builds were read from the site, for "not read for a fortnight".
  let now = $state(new Date());
  // The side panel that is open, if any. Where to buy is about the build being
  // looked at, or the builds being counted when none is chosen. The other two
  // stay open as builds are ticked or another is chosen.
  let panel = $state<'where' | 'fit' | 'carrier' | null>(null);
  // The sites of a carrier load, by market number, when Where to buy was
  // opened from Fill a carrier for them; null when it is about what is being
  // looked at.
  let loadMarkets = $state<number[] | null>(null);
  // What the carrier panel has been told about the Frontier links, for the
  // Carrier button, which the panel gives the focus back to.
  let link = $state<CarrierLinkAnswer | null>(null);
  let linkFailed = $state(false);
  // Where the member's carriers are, asked for when a panel that says so opens.
  let carriers = $state.raw<HaulCarriersAnswer | null>(null);
  let carriersFailed = $state(false);
  // The system being looked at: the one chosen last time, kept in this
  // browser, otherwise the one docked at most recently.
  // A system named in the address (Plan's "Open Haul" link) comes first.
  let systemKey = $state<string | null>(
    untrack(() => system) || loadSystemKey(storage),
  );

  // Once any of the member's claims is known, the site lists only the builds
  // in systems they have claimed, so everything here is theirs to list.
  const builds = $derived(answer?.builds ?? []);
  const shown = $derived(builds);
  // The builds other members share with this one: listed apart, and counted
  // only once they are ticked. The site keeps those ticks.
  const shared = $derived(answer?.shared ?? []);
  const ticked = $derived(tickedIds(shared));
  const sharedGroups = $derived(systemGroups(shared));
  const counted = $derived([...countedIds(shown, choices, now), ...ticked]);
  // Whose systems the list shows: everyone's, or one commander's. It changes
  // the list alone. What is counted, and so every figure and what is to buy,
  // stays as it was ticked, and the page says when some of it is not listed.
  const commanders = $derived(answer?.my_commanders ?? []);
  const picked = $derived(pickedCommander($commanderShown.value, commanders));
  // The system the address asks for is shown whoever's it is, and with no
  // build in it, until another commander or system is picked here: a link to
  // it must not open a different one.
  let asked = $state<string | null>(untrack(() => system));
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
      systemGroups(shown),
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
    new Set(
      groups.flatMap((group) =>
        [...group.builds, ...group.planned].map((build) => build.market_id),
      ),
    ),
  );
  const countedElsewhere = $derived(
    [
      ...counted.filter((market) => !ticked.includes(market)),
      ...planned.counted.map((build) => build.market_id),
    ].filter((market) => !listed.has(market)).length,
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
  const note = $derived(
    answer
      ? carrierNote(
          answer.carrier_total_t,
          answer.carrier_counted_t,
          answer.carrier_total_at,
          now,
          answer.carrier_at,
        )
      : null,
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
        : planned.counted,
  );
  const together = $derived(
    answer && withPlanned(answer.together, planned.counted, answer.hold_size_t),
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
      : counted.length === 1 && estimated.length === 0
        ? (builds.find((build) => build.market_id === counted[0]) ?? null)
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
  const carrierColumn = $derived(table ? showsCarrier(table) : false);
  // Two or more carriers: a column each, headed by the commander's name.
  const splitCarriers = $derived(carrierColumns(answer?.carriers));
  // With one carrier the column has one heading, and its room goes there.
  const onlyCarrierRoom = $derived(
    answer?.carriers?.length === 1 ? carrierRoom(answer.carriers[0]) : null,
  );
  // How much of the table there is room for. The width is 0 until it is on the
  // screen, and on a phone, where each good is a card with room for all of it.
  let tableRem = $state(0);
  const shape = $derived(tableShape(tableRem, splitCarriers.length));
  // The carriers' columns, unless they share one because there is no room.
  const columnsOfTheirOwn = $derived(shape === 'merged' ? [] : splitCarriers);
  const carrierSpan = $derived(
    carrierColumn ? Math.max(1, columnsOfTheirOwn.length) : 0,
  );
  // One empty cell for each carrier column, for the rows with no figures.
  const carrierSlots = $derived(
    Array.from({ length: carrierSpan }, (_, slot) => slot),
  );
  // Two or more commanders with a hold size of their own: trips are counted
  // at each one's hold instead of at the one the account has.
  const ownHolds = $derived(commanderHolds(answer?.commanders));
  // Until a carrier is known, still to buy is still needed: one column says
  // it.
  const buyColumn = $derived(carrierColumn);
  // Whether anything is left to buy of what is being looked at.
  const somethingToBuy = $derived(
    table ? table.goods.some((good) => good.to_buy > 0) : false,
  );
  // The builds Fill a carrier offers: the ones being counted in the system
  // being looked at, because a carrier is in one system. A shared build's
  // system is looked at when it is chosen, or when there is no other.
  const fitGroup = $derived.by((): { key: string; name: string } | null => {
    const holds = (market: number | undefined) =>
      sharedGroups.find((group) =>
        group.builds.some((build) => build.market_id === market),
      ) ?? null;
    return chosenShared
      ? holds(chosenShared.market_id)
      : (active ?? holds(ticked[0]));
  });
  const fitBuilds = $derived.by(() => {
    const own = everyGroup.find((group) => group.key === fitGroup?.key);
    const theirs = sharedGroups.find((group) => group.key === fitGroup?.key);
    return [
      ...[...(own?.builds ?? []), ...(theirs?.builds ?? [])].filter((build) =>
        counted.includes(build.market_id),
      ),
      ...(own?.planned ?? []).filter((build) =>
        planned.counted.includes(build),
      ),
    ];
  });
  // Where what is being looked at is, for how far each carrier is from it.
  const haulingKey = $derived(chosenShared?.system_id64 ?? planKey);
  // What is on its way, under each good: of the build being looked at, or of
  // all that are being counted.
  const coming = $derived(
    chosenBuild
      ? onTheWay([chosenBuild], false)
      : onTheWay(
          [...builds, ...shared].filter((build) =>
            counted.includes(build.market_id),
          ),
          true,
        ),
  );
  // The load's sites that are still listed, and what they need together.
  const loadBuilds = $derived(
    loadMarkets
      ? [...builds, ...shared, ...planned.builds].filter((build) =>
          loadMarkets?.includes(build.market_id),
        )
      : [],
  );
  const loadTable = $derived(
    loadBuilds.length > 0 ? togetherTable(loadBuilds) : null,
  );
  // How far along what is being looked at is, as a whole percentage: the
  // game's own share for one build; for the builds being counted, the tonnes
  // delivered out of all they ask for.
  const done = $derived(
    chosenBuild
      ? percentDone(chosenBuild.progress)
      : table
        ? shareDelivered(table)
        : null,
  );
  const countedAll = $derived(
    allPlanned.length > 0
      ? allPlanned.length
      : counted.length + planned.counted.length,
  );
  const goodsTitle = $derived(
    chosenBuild
      ? `Goods for ${buildNames(chosenBuild).site}`
      : countedAll === 1
        ? 'Goods for 1 build'
        : `Goods for ${countedAll} builds`,
  );
  const aboardT = $derived(table ? table.left_t - table.to_buy_t : 0);
  const carrierWord = $derived(
    splitCarriers.length > 1 ? 'carriers' : 'carrier',
  );
  const whereTitle = $derived(
    chosenBuild
      ? buildTitle(chosenBuild)
      : allPlanned.length > 0
        ? `what is planned in ${active?.name}`
        : 'the builds you are counting',
  );
  // What the Where to buy panel is about.
  const whereAbout = $derived(
    loadTable
      ? loadBuilds.length === 1
        ? `A carrier load: ${buildTitle(loadBuilds[0])}`
        : `A carrier load: ${loadBuilds.length} sites`
      : chosenBuild
        ? buildTitle(chosenBuild)
        : allPlanned.length > 0
          ? `Planned in ${active?.name}`
          : 'Builds you are counting',
  );
  // The search kept for what is being looked at. A planned build has no
  // market number, so its step's id names it.
  const whereMemory = $derived.by((): SearchMemory | undefined => {
    if (chosenBuild)
      return isPlanned(chosenBuild)
        ? `plan:${chosenBuild.planned.id}`
        : undefined;
    return allPlanned.length > 0 && active
      ? `planned:${active.key}`
      : undefined;
  });
  /** The system goods for planned builds are for: the newest real build's
   * among those counted, as the site has it, or else the planned ones'. */
  function estimatedFor(all: readonly HaulBuild[]): string | null {
    return (
      (all.find((build) => build.system_id64) ?? null)?.system_id64 ?? null
    );
  }
  // When the plugin last reached the site, amber once it has been quiet a while.
  const plugin = $derived(pluginLine(answer?.plugin_seen_at, now));
  const hold = $derived(
    holdLine(answer?.hold_size_t, answer?.hold_size_at, ownHolds, now),
  );
  const carrier = $derived(
    carrierState(
      link,
      answer?.carrier_counted_t === null ||
        answer?.carrier_counted_t === undefined
        ? null
        : answer.carrier_at,
      linkFailed,
      now.valueOf(),
    ),
  );

  /** Where the carriers are, and how far from the system being looked at. What
   * is known stays on the screen until the answer has come. */
  async function askForCarriers(to: string | null): Promise<void> {
    carriersFailed = false;
    try {
      const next = await getHaulCarriers(to);
      // Another system may have been chosen meanwhile.
      if (to === haulingKey) carriers = next;
    } catch {
      if (to === haulingKey) carriersFailed = true;
    }
  }
  $effect(() => {
    if (panel !== 'carrier' && panel !== 'where') return;
    const to = haulingKey;
    untrack(() => void askForCarriers(to));
  });

  /** Keeps the table's width, in the page's own letter sizes. */
  function measure(node: HTMLElement): () => void {
    const read = (): void => {
      const rem = parseFloat(
        getComputedStyle(document.documentElement).fontSize,
      );
      tableRem =
        window.innerWidth <= PHONE_PX ? 0 : node.clientWidth / (rem || 16);
    };
    read();
    if (typeof ResizeObserver === 'undefined') return () => {};
    const watcher = new ResizeObserver(read);
    watcher.observe(node);
    return () => watcher.disconnect();
  }

  function shut(which: typeof panel): void {
    if (panel === which) panel = null;
  }

  /** The member is back from Frontier: show the carrier panel, once. The
   * words Frontier's answer left in the address go, so that loading the page
   * again does not open it again. */
  function backFromFrontier(): void {
    panel = 'carrier';
    const address = new URL(location.href);
    address.searchParams.delete('carrier');
    address.searchParams.delete('auth');
    history.replaceState(history.state, '', address);
  }

  function explain(cause: unknown): string {
    if (cause instanceof ApiError) {
      const detail =
        cause.body && typeof cause.body === 'object' && 'detail' in cause.body
          ? (cause.body as { detail: unknown }).detail
          : null;
      if (typeof detail === 'string') return detail;
      // A page in place of an answer (Cloudflare's, when the site is down):
      // say so plainly rather than show the page's text.
      return 'The site could not be reached. Try again in a minute.';
    }
    return cause instanceof Error ? cause.message : String(cause);
  }

  /** Asks the site again. A quiet one (the page doing it by itself) shows
   * nothing while it waits and says nothing when it fails: what is on screen
   * stays. */
  async function refresh(quiet = false): Promise<void> {
    const mine = ++generation;
    if (!quiet) {
      loading = true;
      problem = null;
    }
    try {
      // Every open build is listed, but the total adds up only those that
      // count. They are nearly always the ones that counted last time, so
      // those are asked for at once.
      const listed = answer?.builds ?? [];
      const last = [...countedIds(listed, choices, new Date()), ...ticked];
      const every = [
        ...(given?.builds ?? []),
        ...shared.filter((build) => build.helping),
      ];
      const asked = isEveryBuild(last, { builds: every }) ? undefined : last;
      let next = await (asked ? getHaul(undefined, asked) : getHaul());
      if (mine !== generation) return;
      const when = new Date();
      // Asked again only where that was not it: at the first look, or when the
      // list of builds, or how old one's reading is, has changed. A finished
      // one the member put back counts too, and is in the total only when it is
      // asked for. Of the builds shared with them, the ticked ones count.
      const shownNow = withPutBack(next, putBack).builds;
      const theirs = next.shared ?? [];
      const wanted = [
        ...countedIds(shownNow, choices, when),
        ...tickedIds(theirs),
      ];
      const added = asked
        ? [...shownNow, ...theirs]
        : [...next.builds, ...theirs.filter((build) => build.helping)];
      if (!addsUpWanted(added, asked, wanted)) {
        next = await getHaul(undefined, wanted);
        if (mine !== generation) return;
      }
      now = when;
      given = next;
      // One put back is finished no longer by what the site says now, or gone.
      const still = putBack.filter((id) =>
        next.finished?.some((build) => build.market_id === id),
      );
      if (still.length < putBack.length) keepPutBack(still);
      notReady = false;
      if (
        typeof chosen === 'number' &&
        chosen > 0 &&
        ![...builds, ...shared].some((build) => build.market_id === chosen)
      )
        chosen = 'all';
    } catch (cause) {
      if (mine !== generation || quiet) return;
      if (cause instanceof ApiError && cause.status === 503) notReady = true;
      else problem = explain(cause);
    } finally {
      if (mine === generation) {
        // The newest question has been answered, whatever it was: an older
        // Refresh it overtook is not coming back to clear its own flag.
        adding = false;
        loading = false;
      }
    }
  }

  // While the page is open and in view it asks again every half minute, and
  // when the member comes back to it, so what the plugin has just sent shows
  // without pressing Refresh. Not while they are typing in a box.
  const AGAIN_EVERY_MS = 30_000;
  // The boxes a member types into. A tick box or a drop-down keeps the focus
  // once it has been clicked, but nothing is being typed in it: counting those
  // would stop the page asking again until the member clicked somewhere else.
  const TEXT_BOXES = new Set([
    'text',
    'search',
    'number',
    'email',
    'url',
    'tel',
    'password',
  ]);
  function typing(): boolean {
    const active = document.activeElement;
    return (
      active instanceof HTMLTextAreaElement ||
      (active instanceof HTMLInputElement && TEXT_BOXES.has(active.type))
    );
  }
  function askAgain(): void {
    if (
      answer === null ||
      loading ||
      document.visibilityState !== 'visible' ||
      typing()
    )
      return;
    void refresh(true);
  }
  onMount(() => {
    const timer = setInterval(askAgain, AGAIN_EVERY_MS);
    document.addEventListener('visibilitychange', askAgain);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', askAgain);
    };
  });

  /** Ticks or unticks builds (one, or all of a system's), keeps the choice,
   * and adds up again once. */
  async function count(marketIds: number[], on: boolean): Promise<void> {
    choices = {
      ...choices,
      ...Object.fromEntries(marketIds.map((id) => [String(id), on])),
    };
    saveChoices(storage, choices);
    const mine = ++generation;
    adding = true;
    try {
      const next = await getHaul(undefined, counted);
      if (mine !== generation) return;
      given = next;
      problem = null;
    } catch (cause) {
      if (mine !== generation) return;
      problem = explain(cause);
    } finally {
      if (mine === generation) {
        adding = false;
        loading = false;
      }
    }
  }

  function keepPutBack(ids: number[]): void {
    putBack = ids;
    savePutBack(storage, ids);
  }

  /** Lists builds again that were taken for finished, and opens the first. */
  function bringBack(marketIds: number[]): void {
    keepPutBack([...new Set([...putBack, ...marketIds])]);
    void count(marketIds, true);
    const group = everyGroup.find((one) =>
      one.builds.some((build) => build.market_id === marketIds[0]),
    );
    if (group && group.key !== active?.key) pickSystem(group.key);
    chosen = marketIds[0] ?? chosen;
  }

  // The panel belongs to what was being looked at: choosing another build, or
  // all of them, shuts it.
  $effect(() => {
    void chosen;
    untrack(() => shut('where'));
    loadMarkets = null;
  });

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
    onpick?.(key);
    chosen = startOn(groups.find((group) => group.key === key));
  }

  /** What a system opens on: the builds being counted, or where there is none
   * yet, the next one planned there. */
  function startOn(group: HaulGroup | undefined | null): number | 'all' {
    return group?.builds.length === 0 && group.planned.length > 0
      ? group.planned[0].market_id
      : 'all';
  }

  // What the address asks for among the planned builds: "Shop for this" in
  // Plan, or a search the map was sent from. It is opened as soon as the
  // plans are here, unless the member has chosen something by then.
  let seeking = $state.raw<{ step: string | null; where: boolean } | null>(
    untrack(() => {
      const [what, id] = buy?.split(/:(.*)/su) ?? [];
      if (what === 'plan' || what === 'planned')
        return { step: what === 'plan' ? id : 'all', where: true };
      return { step, where: false };
    }),
  );
  $effect(() => {
    if (!seeking || !answer || !planned.ready || !active) return;
    const { step: wanted, where } = seeking;
    const group = active;
    untrack(() => {
      seeking = null;
      if (chosen !== 'all') return;
      if (wanted === 'all' && group.planned.length > 0) chosen = 'planned';
      else
        chosen =
          group.planned.find((build) => build.planned.id === wanted)
            ?.market_id ??
          planned.siteOf(wanted, group.builds) ??
          (buy ? 'all' : startOn(group));
      // Choosing shuts the panel; it opens once that is done.
      if (where && chosen !== 'all') void tick().then(() => (panel = 'where'));
    });
  });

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

  /** Back from the map: Where to buy opens on the search it was sent from, a
   * build's own or the ticked builds'. A carrier load is made anew, so there
   * the panel it is made in opens. */
  async function openAsked(): Promise<void> {
    if (answer && open === 'carrier') panel = 'carrier';
    if (!buy || !answer) return;
    if (buy === 'load') {
      panel = 'fit';
      return;
    }
    // A planned build's search opens once the plans are here.
    if (/^plan(ned)?:/u.test(buy)) return;
    if (buy !== 'together') {
      const market = Number(buy);
      const group = everyGroup.find((one) =>
        one.builds.some((build) => build.market_id === market),
      );
      if (group) asked = systemKey = group.key;
      else if (!shared.some((build) => build.market_id === market)) return;
      chosen = market;
      // Choosing a build shuts the panel; it opens once that is done.
      await tick();
    }
    if (somethingToBuy) panel = 'where';
  }

  $effect(() => {
    const authenticated = $auth.authenticated;
    if (!authenticated) {
      wasAuthenticated = false;
      given = null;
      carriers = null;
      return;
    }
    if (!wasAuthenticated) {
      wasAuthenticated = true;
      void refresh().then(openAsked);
    }
  });

  onDestroy(() => {
    generation += 1;
  });
</script>

{#snippet status()}
  {#if $auth.authenticated && answer}
    <div class="haul-status">
      <span
        class="haul-plugin"
        class:haul-plugin-quiet={plugin.quiet}
        data-testid="haul-plugin-line"
        ><Term
          label="Plugin"
          help="When ED-Finder's plugin for EDMC last sent something. Haul only learns what happens while the game and EDMC are running."
        />: {plugin.text}</span
      >
      <span data-testid="haul-hold"
        ><Term label="Hold" help={hold.help} />: {hold.text}</span
      >
      <button
        type="button"
        class="haul-text-button"
        onclick={() => void refresh()}
        disabled={loading}
        data-testid="haul-refresh">{loading ? 'Refreshing…' : 'Refresh'}</button
      >
    </div>
  {/if}
{/snippet}

{#snippet actions()}
  <div class="haul-bar">
    <Key
      class={carrier.needsYou ? 'haul-carrier-needs-you' : undefined}
      aria-expanded={panel === 'carrier'}
      title={carrier.each}
      onclick={() => (panel = 'carrier')}
      data-testid="haul-carrier-open"
    >
      {#snippet icon()}<Container size={17} aria-hidden="true" />{/snippet}
      Carrier: {carrier.text}{#if carrier.late}<span
          class="haul-carrier-late"
          data-testid="haul-carrier-late"
          ><CircleAlert size={15} aria-hidden="true" /><span class="sr-only"
            >{carrier.late}</span
          ></span
        >{/if}
    </Key>
    <Key
      aria-expanded={panel === 'fit'}
      title="Which whole sites one load of a carrier could finish"
      onclick={() => (panel = 'fit')}
      data-testid="haul-fit-open"
    >
      {#snippet icon()}<PackageCheck size={17} aria-hidden="true" />{/snippet}
      Fill a carrier
    </Key>
    <Key
      kind="main"
      aria-expanded={panel === 'where'}
      aria-label={`Where to buy for ${whereTitle}`}
      title={somethingToBuy
        ? `Where to buy what ${chosenBuild ? 'this build' : 'the builds you are counting'} still need${chosenBuild ? 's' : ''}`
        : 'Nothing is left to buy'}
      disabled={!somethingToBuy}
      onclick={() => {
        loadMarkets = null;
        panel = 'where';
      }}
      data-testid="haul-where-open"
    >
      {#snippet icon()}<ShoppingCart size={19} aria-hidden="true" />{/snippet}
      Where to buy
    </Key>
  </div>
{/snippet}

<PageHeader
  title="Haul"
  facts={status}
  {switches}
  actions={$auth.authenticated && somethingListed ? actions : undefined}
/>
{#if $auth.loading}
  <p role="status">Loading your account…</p>
{:else if !$auth.authenticated}
  <section class="identity-panel">
    <h2>Sign in to see your builds</h2>
    <p class="state-copy">
      Haul lists the construction sites you are working on. Use the sign-in
      button above to continue with Frontier.
    </p>
  </section>
{:else if notReady}
  <p role="status" data-testid="haul-not-ready">
    Haul is not ready on this site yet.
  </p>
{:else if answer === null}
  {#if problem}
    <p role="alert" data-testid="haul-problem">{problem}</p>
  {:else}
    <p aria-live="polite">Loading your builds…</p>
  {/if}
{:else}
  {#if problem}
    <p role="alert" data-testid="haul-problem">{problem}</p>
  {/if}
  {#if builds.length + shared.length === 0}
    <section class="identity-panel" data-testid="haul-empty">
      {#if answer?.claims_known}
        <h2>No builds in your systems</h2>
        <p class="state-copy" data-testid="haul-empty-claimed">
          Haul lists the construction sites in the systems you have claimed, and
          it has read none there that is still being built. Dock at one of your
          sites while ED-Finder's plugin for EDMC is running and it will be
          listed. Sites in other commanders' systems are not.
        </p>
      {:else}
        <h2>No builds yet</h2>
        <p class="state-copy">
          Haul lists the construction sites you dock at while ED-Finder's plugin
          for EDMC is running. Set it up below, then dock at a site, or press
          Send past journals in the plugin's settings.
        </p>
      {/if}
    </section>
    {#if !somethingListed && planned.ready}<FinishedBuilds
        builds={answer.finished ?? []}
        onputback={bringBack}
      /><PluginKeysPanel />{/if}
  {/if}
  <SiteNews
    {answer}
    {planned}
    {now}
    {putBack}
    onputback={bringBack}
    onshop={(build) => {
      if (build.system_id64 && build.system_id64 !== active?.key)
        pickSystem(build.system_id64);
      chosen = build.market_id;
    }}
  />
  {#if planned.failed}
    <p class="haul-notice" role="status" data-testid="haul-planned-failed">
      What your planned builds take could not be read.
      <button
        type="button"
        class="haul-text-button"
        onclick={() => planned.again()}>Try again</button
      >
    </p>
  {/if}
  {#if somethingListed}
    {#if builds.length > 0 && active?.builds.length === 0 && planned.ready}
      <p class="haul-notice haul-none-here" data-testid="haul-none-here">
        <span
          ><strong
            >{planned.finishedIn(active.key)
              ? `Nothing is being built in ${active.name} now.`
              : `No builds in ${active.name} yet.`}</strong
          >
          {active.planned.length > 0
            ? 'What its plan has next is here, as an estimate.'
            : 'Dock at a site there and it is listed.'}</span
        >
        {#if elsewhere}
          {@const other = elsewhere}
          <button
            type="button"
            class="haul-text-button"
            onclick={() => pickSystem(other.key)}
            data-testid="haul-show-others">Show my other builds</button
          >
        {/if}
      </p>
    {/if}
    <div class="haul-layout" {@attach fitToWindow}>
      {#if table}
        <section
          class="kit-panel haul-now"
          aria-labelledby="haul-needs-heading"
          data-testid="haul-now"
        >
          {#if done !== null && (chosenBuild ? !isPlanned(chosenBuild) : allPlanned.length === 0 && countedAll > 0)}
            <Gauge value={done} max={100} text={`${done}%`} label="done" />
          {/if}
          <div class="haul-about">
            <h2 id="haul-needs-heading">
              {chosenBuild
                ? buildTitle(chosenBuild)
                : allPlanned.length > 0
                  ? `Planned in ${active?.name}`
                  : 'Builds you are counting'}{#if chosenBuild?.system_name}<CopyText
                  text={chosenBuild.system_name}
                />{/if}
            </h2>
            <p data-testid="haul-about">
              {#if estimated.length > 0 && (chosenBuild || allPlanned.length > 0)}
                Planned, an estimate: a real site asks a little more or less.
                Once you have docked there, the game's own list takes over.
              {:else if chosenBuild}
                {#if chosenShared}
                  <strong data-testid="haul-whose-build"
                    >{chosenShared.owner_name}'s build.</strong
                  >
                {/if}
                The game's own list from {chosenBuild.read_by
                  ? 'the last docking'
                  : 'your last docking'} there, {readText(chosenBuild)}.
              {:else}
                The builds you have ticked, added up. What is on your carrier is
                counted once.
                {#if estimated.length > 0}{estimated.length === 1
                    ? '1 of them is only planned: an estimate.'
                    : `${estimated.length} of them are only planned: an estimate.`}{/if}
              {/if}
            </p>
            {#if table.goods.length > 0}
              <p data-testid="haul-trips">
                {#if ownHolds.length > 0}
                  {#each ownHolds as one, index (index)}
                    {@const count = tripsAtHold(table.left_t, one.hold_size_t)}
                    {#if !isHauler(one.hold_size_t)}<span
                        class="haul-own-trips"
                        data-testid="haul-own-trips"
                        >{commanderName(one)}: no trips counted yet, as only a {tonnes(
                          one.hold_size_t,
                        )} ship has been seen. Press Send past journals in the plugin,
                        or fly a ship with a hold of {tonnes(HAULER_HOLD_T)} or more.{index <
                        ownHolds.length - 1
                          ? ' '
                          : ''}</span
                      >{:else if count !== null}<span
                        class="haul-own-trips"
                        data-testid="haul-own-trips"
                        >Carried by {commanderName(one)} alone: about {tripsText(
                          count,
                        )} (hold {tonnes(one.hold_size_t)}).{index <
                        ownHolds.length - 1
                          ? ' '
                          : ''}</span
                      >{/if}
                  {/each}
                {:else if table.trips !== null && table.trips !== undefined && answer.hold_size_t}
                  About {tripsText(table.trips)} at your hold of {tonnes(
                    answer.hold_size_t,
                  )}.
                {:else}
                  To see trips, fly a cargo ship with EDMC running.
                {/if}
              </p>
            {/if}
            {#if chosenBuild && !chosenShared && answer.sharing_ready}
              {#key chosenBuild.market_id}
                <div class="haul-sharing">
                  <ShareBuild
                    marketId={chosenBuild.market_id}
                    title={buildTitle(chosenBuild)}
                    sharing={chosenBuild.sharing}
                    onchanged={() => refresh(true)}
                  />
                </div>
              {/key}
            {/if}
          </div>
          {#if table.goods.length > 0}
            <div class="haul-numbers">
              {#if buyColumn}
                <BigNumber
                  label="Still to buy"
                  value={table.to_buy_t}
                  format={(figure) => tonnes(figure)}
                  note={aboardT > 0
                    ? `${tonnes(aboardT)} is on your ${carrierWord}`
                    : `None is on your ${carrierWord}`}
                />
              {/if}
              <BigNumber
                label="Still to deliver"
                value={table.left_t}
                format={(figure) => tonnes(figure)}
                note={table.goods.length === 1
                  ? '1 good'
                  : `${table.goods.length} goods`}
              />
            </div>
          {/if}
          {#if oneBuild}
            <div class="haul-when">
              <BuildPace
                build={oneBuild}
                dueOn={clockOf(oneClaim, $claimMarks.value, now)?.day}
                {now}
              />
              <FirstPortClock claim={oneClaim} {now} />
            </div>
          {/if}
        </section>
      {/if}
      <nav class="haul-builds" aria-label="Your builds">
        {#if commanders.length > 1}
          <div class="haul-whose">
            <CommanderSwitch {commanders} onpick={commanderPicked} />
          </div>
        {/if}
        {#if groups.length > 1}
          <label class="haul-system-pick">
            <span>System</span>
            <select
              onchange={(event) => pickSystem(event.currentTarget.value)}
              data-testid="haul-system-select"
            >
              {#each groups as group (group.key)}
                {@const on =
                  group.builds.filter((build) =>
                    counted.includes(build.market_id),
                  ).length +
                  group.planned.filter((build) =>
                    planned.counted.includes(build),
                  ).length}
                <!-- Says which systems have builds in the total, so nobody
                     has to open each one to find a tick. -->
                <option value={group.key} selected={group.key === active?.key}
                  >{group.name}{group.builds.length === 0
                    ? ', no builds yet'
                    : ''}{on > 0 ? ` (${on} counted)` : ''}</option
                >
              {/each}
            </select>
          </label>
        {/if}
        <ul>
          <li>
            <button
              type="button"
              class="haul-build"
              aria-pressed={chosenBuild === null && allPlanned.length === 0}
              onclick={() => (chosen = 'all')}
              data-testid="haul-all"
            >
              <strong>Builds you are counting</strong>
              <span
                >{counted.length} of {shown.length + ticked.length === 1
                  ? '1 build'
                  : `${shown.length + ticked.length} builds`}{planned.counted
                  .length > 0
                  ? ` and ${planned.counted.length} planned`
                  : ''}
                · {tonnes(together?.left_t ?? 0)} still to deliver</span
              >
            </button>
            {#if countedElsewhere > 0}
              <p class="haul-elsewhere" data-testid="haul-counted-elsewhere">
                {countedElsewhere === 1
                  ? '1 build you are counting is not in this list.'
                  : `${countedElsewhere} builds you are counting are not in this list.`}
                <button
                  type="button"
                  class="haul-text-button"
                  onclick={() => {
                    commanderShown.set('all');
                    commanderPicked();
                  }}>Show all</button
                >
              </p>
            {/if}
          </li>
          {#each active ? [active] : [] as group (group.key)}
            {@const tick = groupTick(group, counted)}
            {@const on = group.builds.filter((build) =>
              counted.includes(build.market_id),
            ).length}
            {@const systemName = group.builds[0]?.system_name ?? null}
            {@const whose = whoseText(
              {
                fids: commandersOf(group.builds),
                claimed: answer.claims_known !== false,
              },
              commanders,
            )}
            <li class="haul-system" data-testid={`haul-system-${group.key}`}>
              {#if group.builds.length === 0}
                <p class="haul-system-count haul-system-plan">
                  <span
                    ><strong>{group.name}</strong><CopyText
                      text={group.name}
                    /><small>No builds yet</small></span
                  >
                </p>
              {:else}
                <label class="haul-system-count">
                  <span>
                    <!-- One press copies the name for the galaxy map; it does
                       not tick the box this label belongs to. -->
                    <strong>{group.name}</strong>{#if systemName}<CopyText
                        text={systemName}
                      />{/if}
                    <small
                      >{#if whose}<span data-testid="haul-whose">{whose}</span> ·{/if}
                      {on} of {group.builds.length === 1
                        ? '1 build'
                        : `${group.builds.length} builds`} counted</small
                    >
                  </span>
                  <input
                    type="checkbox"
                    checked={tick === 'all'}
                    indeterminate={tick === 'some'}
                    onchange={(event) =>
                      void count(
                        group.builds.map((build) => build.market_id),
                        event.currentTarget.checked,
                      )}
                    data-testid={`haul-count-system-${group.key}`}
                  />
                  <span class="sr-only"
                    >Count all {group.builds.length === 1
                      ? '1 build'
                      : `${group.builds.length} builds`} in {group.name} in the total</span
                  >
                </label>
              {/if}
              {#if group.key !== oneClaim?.system_id64}
                <FirstPortClock claim={claimOf(group.key)} {now} />
              {/if}
              <ul class="haul-system-builds">
                {#each group.builds as build (build.market_id)}
                  {@const names = buildNames(build)}
                  <li class="haul-row">
                    <label class="haul-count">
                      <input
                        type="checkbox"
                        checked={counted.includes(build.market_id)}
                        onchange={(event) =>
                          void count(
                            [build.market_id],
                            event.currentTarget.checked,
                          )}
                        data-testid={`haul-count-${build.market_id}`}
                      />
                      <span class="sr-only"
                        >Count {names.site} in the total</span
                      >
                    </label>
                    <button
                      type="button"
                      class="haul-build"
                      aria-pressed={chosen === build.market_id}
                      onclick={() => (chosen = build.market_id)}
                      data-testid={`haul-build-${build.market_id}`}
                    >
                      <Gauge
                        value={percentDone(build.progress)}
                        max={100}
                        text={`${percentDone(build.progress)}%`}
                        label="done"
                      />
                      <span class="haul-build-words">
                        <strong>{names.site}</strong>
                        {#if siteType(build.site_type)}<span
                            >{siteType(build.site_type)}</span
                          >{/if}
                        <span class="haul-build-left"
                          >{tonnes(build.needs.left_t)} still to deliver</span
                        >
                        <small>{readText(build)}</small>
                        {#if sharedWithText(build.sharing)}
                          <small data-testid="haul-shared-mark"
                            >{sharedWithText(build.sharing)}</small
                          >
                        {/if}
                        {#if isStale(build.read_at, now)}
                          <small class="haul-stale" data-testid="haul-stale"
                            >Not read for over {STALE_AFTER_DAYS} days: it may be
                            finished.</small
                          >
                        {/if}
                      </span>
                    </button>
                    <!-- For a site demolished in the game: on its own card,
                         where the member sees it, and not inside the card's
                         button. -->
                    <RemoveBuild
                      marketId={build.market_id}
                      title={names.site}
                      onremoved={() => refresh()}
                    />
                  </li>
                {/each}
              </ul>
              {#if group.planned.length > 0}
                <PlannedBuilds
                  builds={group.planned}
                  systemName={group.name}
                  counted={planned.counted}
                  {chosen}
                  placeOf={(build) => planned.placeOf(build)}
                  onchoose={(which) => (chosen = which)}
                  oncount={(these, on) => planned.count(these, on)}
                />
              {/if}
            </li>
          {/each}
        </ul>
        {#if picked && groups.length === 0}
          <p class="haul-notice" data-testid="haul-none-picked">
            No build here is {picked.commander_name}'s.
          </p>
        {/if}
        {#if notKnown > 0}
          <p class="haul-notice" data-testid="haul-whose-not-known">
            {notKnownText(notKnown)}
          </p>
        {/if}
        {#if planKey}
          <a
            class="haul-plan-link"
            href={resolve(`/build/plan?system=${planKey}`)}
            data-testid="haul-open-plan">Open the plan for this system</a
          >
        {/if}
        <FinishedBuilds builds={answer.finished ?? []} onputback={bringBack} />
        {#if answer.claims_known === false && builds.length > 0}
          <p class="haul-notice" data-testid="haul-claims-unknown">
            This list may include other commanders' sites. To fix it, press Send
            past journals in the plugin once.
          </p>
        {/if}
        {#if shared.length > 0}
          <SharedWithMe
            builds={shared}
            {chosen}
            {now}
            onpick={(market) => (chosen = market)}
            onticked={() => refresh()}
          />
        {/if}
      </nav>
      {#if table}
        <Panel title={goodsTitle} class="haul-needs">
          {#if table.goods.length === 0}
            <p class="state-copy" data-testid="haul-nothing-to-add">
              {#if !chosenBuild && countedAll === 0}
                No build is ticked. Tick the builds on the left to add them up.
              {:else if adding && !chosenBuild}
                Adding up…
              {:else}
                Nothing more is needed.
              {/if}
            </p>
          {:else}
            {#if chosenBuild && canBring(chosenBuild)}
              {#key chosenBuild.market_id}
                <BringForm build={chosenBuild} onsaid={() => refresh(true)} />
              {/key}
            {/if}
            <div
              class="haul-table-scroll"
              class:haul-table-lifted={shape === 'whole' &&
                !(chosenBuild && canBring(chosenBuild)) &&
                (splitCarriers.length > 0 || onlyCarrierRoom !== null)}
              {@attach measure}
            >
              <table
                class="haul-table"
                class:haul-table-snug={shape !== 'whole'}
                data-testid="haul-table"
              >
                <thead>
                  <tr>
                    <th scope="col" class="haul-head-plain">Good</th>
                    <th scope="col" class="haul-head-plain">Still to deliver</th
                    >
                    {#if carrierColumn && shape === 'merged'}<th
                        scope="col"
                        class="haul-head-plain"
                        data-testid="haul-carriers-merged"
                        ><Term
                          label="On carriers"
                          help={splitCarriers.map(carrierHeading).join('. ')}
                        /></th
                      >
                    {:else if carrierColumn && splitCarriers.length > 0}
                      {#each splitCarriers as one, index (one.carrier_id)}
                        {@const room = carrierRoom(one)}
                        <th
                          scope="col"
                          class="haul-carrier-head"
                          data-testid="haul-carrier-head"
                          >{carrierLabel(
                            one,
                            index,
                          )}{#if one.commander_name && one.callsign}<span
                              class="haul-carrier-sub">{one.callsign}</span
                            >{/if}{#if room !== null}<span
                              class="haul-carrier-room"
                              data-testid="haul-carrier-room"
                              >{tonnes(room)} free</span
                            >{/if}</th
                        >
                      {/each}
                    {:else if carrierColumn}<th
                        scope="col"
                        class:haul-head-plain={onlyCarrierRoom === null}
                        class:haul-carrier-head={onlyCarrierRoom !== null}
                        >On your carrier{#if onlyCarrierRoom !== null}<span
                            class="haul-carrier-room"
                            data-testid="haul-carrier-room"
                            >{tonnes(onlyCarrierRoom)} free</span
                          >{/if}</th
                      >{/if}
                    {#if buyColumn}<th scope="col" class="haul-head-plain"
                        >Still to buy</th
                      >{/if}
                  </tr>
                </thead>
                <tbody>
                  {#each table.goods as good (good.symbol)}
                    <tr
                      class:haul-row-covered={isCovered(good) &&
                        !isSplit(good, splitCarriers)}
                      class:haul-row-split={isSplit(good, splitCarriers)}
                    >
                      <th
                        scope="row"
                        title={`${tonnes(good.provided)} of ${tonnes(good.required)} delivered`}
                        style:--share={good.required > 0
                          ? good.provided / good.required
                          : 0}
                        ><span class="haul-good"
                          ><span class="haul-good-name"
                            >{good.name ??
                              good.symbol}{#if isSplit(good, splitCarriers)}<span
                                class="haul-mark haul-mark-split"
                                data-testid="haul-split-mark"
                                ><Split
                                  size={14}
                                  aria-hidden="true"
                                />Split</span
                              >{:else if isCovered(good)}<span
                                class="haul-mark haul-mark-covered"
                                ><Check
                                  size={14}
                                  aria-hidden="true"
                                />Covered</span
                              >{/if}</span
                          ><span class="haul-share"></span></span
                        >{#if coming.has(good.symbol)}<OnTheWay
                            lines={coming.get(good.symbol) ?? []}
                            good={good.name ?? good.symbol}
                            ontaken={() => refresh(true)}
                          />{/if}</th
                      >
                      <td class="haul-cell-needed" data-label="Still to deliver"
                        >{tonnes(good.left)}</td
                      >
                      {#if carrierColumn && shape === 'merged'}<td
                          class="haul-cell-carrier"
                          class:haul-cell-none={(good.carrier ?? 0) === 0}
                          data-label="On carriers"
                          data-testid="haul-carriers-cell"
                          >{#if (good.carrier ?? 0) > 0}<Term
                              label={tonnes(good.carrier ?? 0)}
                              help={eachHolds(good, splitCarriers)}
                            />{:else}{tonnes(0)}{/if}</td
                        >{:else if carrierColumn && splitCarriers.length > 0}
                        {#each splitCarriers as one, index (one.carrier_id)}
                          <td
                            class="haul-cell-carrier"
                            class:haul-cell-none={onCarrier(good, one) === 0}
                            data-label={carrierLabel(one, index)}
                            data-testid="haul-carrier-cell"
                            >{tonnes(onCarrier(good, one))}</td
                          >
                        {/each}
                      {:else if carrierColumn}<td
                          class="haul-cell-carrier"
                          class:haul-cell-none={(good.carrier ?? 0) === 0}
                          data-label="On your carrier"
                          >{tonnes(good.carrier ?? 0)}</td
                        >{/if}
                      {#if buyColumn}<td
                          class="haul-cell-buy"
                          data-label="Still to buy">{tonnes(good.to_buy)}</td
                        >{/if}
                    </tr>
                  {/each}
                  {#each table.delivered ?? [] as good (good.symbol)}
                    <tr
                      class="haul-row-delivered"
                      data-testid="haul-delivered-row"
                    >
                      <th scope="row"
                        >{good.name ?? good.symbol}<span
                          class="haul-mark haul-mark-delivered"
                          ><Check size={14} aria-hidden="true" />Delivered</span
                        ></th
                      >
                      <td class="haul-cell-needed" data-label="Still to deliver"
                        >{tonnes(0)}</td
                      >
                      {#each carrierSlots as slot (slot)}<td></td>{/each}
                      {#if buyColumn}<td></td>{/if}
                    </tr>
                  {/each}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row">Total</th>
                    <td
                      class="haul-cell-needed"
                      data-label="Still to deliver"
                      data-testid="haul-left-total">{tonnes(table.left_t)}</td
                    >
                    {#each carrierSlots as slot (slot)}<td></td>{/each}
                    {#if buyColumn}<td
                        class="haul-cell-buy"
                        data-label="Still to buy"
                        data-testid="haul-buy-total"
                        >{tonnes(table.to_buy_t)}</td
                      >{/if}
                  </tr>
                </tfoot>
              </table>
            </div>
            {#if table.goods.some(isCovered) || (table.delivered?.length ?? 0) > 0}
              <p class="state-copy haul-legend" data-testid="haul-legend">
                {#if table.goods.some((good) => isCovered(good) && !isSplit(good, splitCarriers))}<span
                    class="haul-mark haul-mark-covered">Covered</span
                  >
                  your carrier already holds all that is left.{/if}
                {#if table.goods.some( (good) => isSplit(good, splitCarriers) )}<span
                    class="haul-mark haul-mark-split">Split</span
                  >
                  no one carrier holds all of it, but your carriers together do.{/if}
                {#if (table.delivered?.length ?? 0) > 0}<span
                    class="haul-mark haul-mark-delivered">Delivered</span
                  >
                  the site has all of it, so the row is struck through.{/if}
              </p>
            {/if}
          {/if}
          {#if note || (!carrierColumn && table.goods.length > 0)}
            <p class="state-copy" data-testid="haul-carrier-note">
              {note ?? "Your carrier's goods are not counted yet."}
              {#if !carrierColumn}
                <button
                  type="button"
                  class="haul-text-button"
                  onclick={() => (panel = 'carrier')}
                  data-testid="haul-carrier-set-up">Set up your carrier</button
                >
              {/if}
            </p>
          {/if}
        </Panel>
      {/if}
    </div>
    <SidePanel
      id="haul-where-panel"
      heading="Where to buy"
      subtitle={whereAbout}
      label={`Where to buy for ${whereAbout}`}
      width="wide"
      open={panel === 'where'}
      onclose={() => shut('where')}
    >
      {#if loadTable}
        <!-- Opened from Fill a carrier: the sites of the load alone. -->
        {#if loadTable.to_buy_t === 0}
          <p class="state-copy" data-testid="haul-where-load-nothing">
            Nothing to buy for this load: your carriers already have what {loadBuilds.length ===
            1
              ? 'this site still needs'
              : 'these sites still need'}.
          </p>
        {:else}
          <p class="state-copy" data-testid="haul-where-load-note">
            For {loadBuilds.length === 1
              ? 'the site'
              : `the ${loadBuilds.length} sites`} in the load: {loadBuilds
              .map((build) => buildNames(build).site)
              .join(', ')}. What all your carriers already have is taken off.
          </p>
          {#key loadBuilds.map((build) => build.market_id).join(',')}
            <WhereToBuy
              carriers={carriers?.carriers}
              marketId={null}
              needs={loadTable}
              counted={loadBuilds.map((build) => build.market_id)}
              memory="load"
              listed={loadBuilds.some(isPlanned)
                ? { system: estimatedFor(loadBuilds) }
                : null}
            />
          {/key}
        {/if}
      {:else if table && somethingToBuy}
        {#key chosenBuild ? chosenBuild.market_id : (whereMemory ?? 'together')}
          <WhereToBuy
            carriers={carriers?.carriers}
            marketId={chosenBuild && !isPlanned(chosenBuild)
              ? chosenBuild.market_id
              : null}
            needs={table}
            {counted}
            memory={whereMemory}
            listed={estimated.length > 0
              ? {
                  system: estimatedFor([
                    ...(chosenBuild || allPlanned.length > 0
                      ? []
                      : [...builds, ...shared].filter((build) =>
                          counted.includes(build.market_id),
                        )),
                    ...estimated,
                  ]),
                }
              : null}
          />
        {/key}
      {:else}
        <p class="state-copy">Nothing is left to buy.</p>
      {/if}
    </SidePanel>
    <SidePanel
      id="haul-fit-panel"
      heading="Fill a carrier"
      subtitle={fitGroup
        ? `${fitGroup.name}: the builds you are counting`
        : 'The builds you are counting'}
      width="wide"
      open={panel === 'fit'}
      onclose={() => shut('fit')}
    >
      <CarrierFitPanel
        builds={fitBuilds}
        carriers={answer.carriers ?? []}
        carrierAt={answer.carrier_at}
        systemName={fitGroup?.name ?? 'this system'}
        onwhere={(markets) => {
          loadMarkets = markets;
          panel = 'where';
        }}
      />
    </SidePanel>
    <!-- Made before it is opened: what the Carrier button says is asked for
         in it. -->
    <SidePanel
      id="haul-carrier-panel"
      heading="Your carrier"
      early
      trigger={() =>
        document.querySelector<HTMLElement>('[data-testid=haul-carrier-open]')}
      open={panel === 'carrier'}
      onclose={() => shut('carrier')}
    >
      <CarrierPanel
        goods={table?.goods ?? []}
        mine={answer.my_carriers}
        seen={answer.carrier_total_t !== null &&
          answer.carrier_total_t !== undefined}
        bind:link
        bind:failed={linkFailed}
        {carriers}
        {carriersFailed}
        haulingTo={chosenShared?.system_name ??
          (planKey ? (active?.name ?? null) : null)}
        oncarriers={() => void askForCarriers(haulingKey)}
        counted={{ carriers: answer.carriers ?? [], at: answer.carrier_at }}
        onreturned={backFromFrontier}
        onsaved={() => refresh()}
      />
    </SidePanel>
    <details class="haul-setup" data-testid="haul-setup">
      <summary>The EDMC plugin: download it, and your keys</summary>
      <PluginKeysPanel />
    </details>
  {/if}
{/if}

<style>
  .haul-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  .haul-status {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem 1.25rem;
  }
  .haul-plugin-quiet,
  .haul-stale {
    color: var(--warn);
  }
  .haul-bar :global(.kit-key svg) {
    flex: none;
  }
  /* More than the edge: it says "needs you" too. */
  .haul-bar :global(.haul-carrier-needs-you) {
    border-color: var(--warn);
    color: var(--warn);
  }
  .haul-text-button {
    padding: 0;
    border: 0;
    background: none;
    color: var(--neon);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 0.2em;
    cursor: pointer;
  }
  .haul-text-button:hover,
  .haul-text-button:focus-visible {
    color: var(--neon-hi);
  }
  [data-testid='haul-empty'] {
    margin-bottom: 1rem;
  }
  .haul-notice {
    margin: 0.9rem 0 0;
    padding: 0.6rem 0.9rem;
    border: 1px solid var(--badge-line);
    border-radius: var(--radius);
    background: var(--badge-face);
    color: var(--badge-text);
    font-size: 0.8rem;
    line-height: 1.5;
  }

  .haul-none-here {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.35rem 1rem;
    margin: 0 0 1rem;
    font-size: 0.88rem;
  }

  .haul-carrier-late {
    display: inline-flex;
    margin-left: 0.4rem;
    color: var(--warn);
    vertical-align: -0.15em;
  }

  /* The builds at the left; the figures, then the goods, beside them. The
     goods need the room more: the list gives way first. */
  .haul-layout {
    display: grid;
    grid-template-columns: clamp(17.5rem, 27vw, 21rem) minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
    gap: 1rem;
    align-items: start;
  }
  .haul-builds {
    grid-column: 1;
    grid-row: 1 / span 2;
    display: block;
  }
  .haul-now,
  .haul-layout > :global(.haul-needs) {
    grid-column: 2;
  }
  /* At a desk the list of builds keeps its place while the goods table
     scrolls with the page, and scrolls on its own when it is longer than the
     part of the window it is in (pane-height.ts sets that height). Before,
     the two could only be scrolled together: the builds at the foot of a long
     list and the goods at the foot of a long table were never on the screen
     at once. The padding is room for a card's focus ring, which a scrolling
     box would cut off. */
  @media (min-width: 901px) {
    .haul-builds {
      position: sticky;
      top: 12px;
      max-height: var(--haul-pane-h, calc(100vh - 24px));
      overflow-y: auto;
      scrollbar-gutter: stable;
      scrollbar-width: thin;
      scrollbar-color: var(--line-strong) transparent;
      margin: -0.3rem 0 0 -0.3rem;
      padding: 0.3rem 0.45rem 0.6rem 0.3rem;
    }
  }

  /* What is being looked at, on instruments: how far along, and how much. */
  .haul-now {
    --gauge-size: 9.5rem;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem 1.5rem;
    padding: 0.85rem 1.1rem;
  }
  .haul-about {
    flex: 1 1 16rem;
    min-width: 0;
  }
  .haul-about p {
    margin: 0.35rem 0 0;
    color: var(--text-muted);
    font-size: 0.85rem;
    line-height: 1.5;
  }
  .haul-about p[data-testid='haul-trips'] {
    color: var(--text);
  }
  /* When it would be done, and by when it has to be: a line of their own. */
  .haul-when {
    display: flex;
    flex: 1 0 100%;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1.5rem;
  }
  .haul-when:not(:has(*)) {
    display: none;
  }
  h2 {
    margin: 0;
    color: var(--name);
    font-size: 1.55rem;
    line-height: 1.15;
  }
  .haul-sharing {
    margin-top: 0.6rem;
  }
  /* A commander's name is as long as it is: it takes a second line rather
     than running off the side. */
  .haul-sharing :global(.kit-key) {
    max-width: 100%;
    padding-block: 0.35rem;
    overflow-wrap: anywhere;
    text-align: left;
    white-space: normal;
  }
  .haul-sharing :global(.kit-key svg) {
    flex: none;
  }
  .haul-numbers {
    display: grid;
    grid-auto-columns: minmax(12.5rem, 1fr);
    grid-auto-flow: column;
    gap: 0.75rem;
  }
  /* One commander's trips: side by side when there is room, and one under
     the other when there is not. */
  .haul-own-trips {
    display: inline-block;
    margin-right: 0.75rem;
  }

  .haul-builds ul {
    display: grid;
    gap: 0.7rem;
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .haul-whose {
    margin-bottom: 0.7rem;
  }
  .haul-elsewhere {
    margin: 0.45rem 0.35rem 0;
    color: var(--warn);
    font-size: 0.8rem;
    line-height: 1.5;
  }
  .haul-system-pick {
    display: grid;
    gap: 0.3rem;
    margin-bottom: 0.7rem;
    color: var(--text-muted);
    font-size: 0.78rem;
  }
  .haul-system-pick select {
    width: 100%;
    min-height: 2.6rem;
    padding: 0 0.7rem;
    font-size: 0.9rem;
  }
  /* The navigation's own link colour is dim grey; this one has to read as a link. */
  .haul-plan-link {
    display: inline-block;
    margin: 0.9rem 0 0 0.35rem;
    color: var(--neon);
    font-size: 0.85rem;
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
  .haul-plan-link:hover,
  .haul-plan-link:focus-visible {
    color: var(--neon-hi);
  }

  /* A system: a metal plate, with each of its builds sunk into it. */
  .haul-system {
    --text-muted: var(--text-on-plate);
    display: grid;
    gap: 0.5rem;
    padding: 0.5rem;
    border: 1.5px solid var(--tile-line);
    border-radius: var(--radius-lg);
    background: var(--tile-face);
    background-origin: border-box;
    box-shadow: var(--shadow-tile);
  }
  .haul-system-builds {
    display: grid;
    gap: 0.5rem;
  }
  .haul-system-count {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.2rem 0.4rem;
    cursor: pointer;
  }
  .haul-system-plan {
    margin: 0;
    cursor: default;
  }
  .haul-system-count strong {
    font-family: var(--font-hud);
    font-size: 1.1rem;
  }
  .haul-system-count small {
    display: block;
    color: var(--text-muted);
    font-size: 0.78rem;
  }
  .haul-builds input[type='checkbox'] {
    width: 1.15rem;
    height: 1.15rem;
    cursor: pointer;
  }
  .haul-row {
    position: relative;
  }
  .haul-count {
    position: absolute;
    z-index: 1;
    top: 0.75rem;
    right: 0.9rem;
    display: flex;
    cursor: pointer;
  }

  /* A build is one press: the figures beside it are then about it. */
  .haul-build {
    --gauge-size: clamp(4.4rem, 6vw, 5.4rem);
    display: grid;
    gap: 0.2rem;
    width: 100%;
    padding: 0.75rem 0.9rem;
    border: 1.5px solid var(--field-line);
    border-radius: var(--radius);
    background: var(--well-face);
    background-origin: border-box;
    box-shadow: var(--shadow-well);
    color: var(--text);
    font: inherit;
    font-size: 0.85rem;
    text-align: left;
    cursor: pointer;
    transition:
      border-color 0.16s var(--ease),
      box-shadow 0.16s var(--ease),
      transform 0.16s var(--ease);
  }
  .haul-build:is(:hover, :focus-visible) {
    border-color: var(--key-line-lit);
  }
  .haul-build:active {
    transform: scale(0.985);
  }
  .haul-build[aria-pressed='true'] {
    border-color: var(--accent);
    background: var(--number-face);
    background-origin: border-box;
    box-shadow: var(--line-glow);
  }
  .haul-row .haul-build {
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 0.8rem;
    padding: 0.6rem 2.6rem 0.6rem 0.7rem;
  }
  .haul-build strong {
    overflow-wrap: anywhere;
    font-family: var(--font-hud);
    font-size: 1.1rem;
    line-height: 1.15;
  }
  .haul-build span,
  .haul-build small {
    color: var(--text-muted);
  }
  .haul-build-words {
    display: grid;
    gap: 0.15rem;
  }
  .haul-build .haul-build-left {
    color: var(--text);
    font-variant-numeric: tabular-nums;
    font-weight: 650;
  }
  .haul-build small {
    font-size: 0.75rem;
  }
  .haul-build .haul-stale {
    color: var(--warn);
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  /* The goods: a bar for how much of each has been delivered, and its figures
     in columns of their own. */
  .haul-table-scroll {
    overflow-x: auto;
  }
  /* Headings of two lines and more stand beside the panel's own name, where
     there is width for both. */
  @media (min-width: 901px) {
    .haul-table-lifted {
      margin-top: -1.9rem;
    }
  }
  .haul-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.88rem;
    font-variant-numeric: tabular-nums;
  }
  .haul-table th,
  .haul-table td {
    padding: 0.42rem 0.75rem;
    border-bottom: 1px solid var(--line);
    text-align: right;
    white-space: nowrap;
  }
  .haul-table tr > :first-child {
    padding-left: 0.25rem;
  }
  .haul-table tr > :last-child {
    padding-right: 0.25rem;
  }
  .haul-table th[scope='row'],
  .haul-table thead th:first-child {
    text-align: left;
  }
  .haul-table tbody th {
    width: 100%;
    font-weight: 500;
  }
  /* The bars start at one place, or after a name that is longer than most: a
     name and its mark never lie over one. */
  .haul-good {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }
  .haul-good-name {
    min-width: 13.5rem;
    white-space: normal;
  }
  .haul-share {
    flex: 1 1 3rem;
    min-width: 3rem;
    height: 0.56rem;
    border-radius: var(--bar-radius);
    background:
      var(--bar-face) 0 / calc(var(--share, 0) * 100%) 100% no-repeat,
      var(--bar-rest);
    mask-image: var(--bar-cut);
  }
  .haul-table tbody tr:hover {
    background: var(--neon-soft);
  }
  /* Less room: the bar is a line under the name, and a long name takes a
     second line. table-shape.ts says when. */
  .haul-table-snug tbody th {
    min-width: 10.5rem;
    white-space: normal;
  }
  .haul-table-snug .haul-good {
    display: grid;
    gap: 0.25rem;
  }
  .haul-table-snug .haul-good-name {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .haul-table-snug .haul-share {
    min-width: 0;
    height: 0.25rem;
  }
  .haul-table-snug :is(th, td) {
    padding-inline: 0.55rem;
  }
  .haul-table thead th {
    color: var(--text-muted);
    font-size: 0.75rem;
    font-weight: 500;
    /* A heading may wrap (a commander's name, "Still to deliver") so that a table
       with a column for each carrier fits beside the list of builds. */
    white-space: normal;
    vertical-align: bottom;
  }
  .haul-table thead .haul-head-plain {
    white-space: nowrap;
  }
  .haul-carrier-head {
    min-width: 8.75rem;
    overflow-wrap: anywhere;
  }
  .haul-table-snug .haul-carrier-head {
    min-width: 7rem;
  }
  .haul-cell-needed {
    font-weight: 650;
  }
  .haul-cell-carrier {
    color: var(--text-muted);
  }
  .haul-cell-carrier.haul-cell-none {
    color: var(--text-dim);
  }
  .haul-cell-buy {
    color: var(--neon);
    font-weight: 700;
  }
  .haul-mark {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    margin-inline: 0.5rem 0;
    padding: 0.05rem 0.45rem;
    border: 1px solid;
    border-radius: var(--radius-pill);
    font-size: 0.72rem;
    font-weight: 600;
    text-decoration: none;
  }
  .haul-legend {
    margin: 0.75rem 0 0;
    color: var(--text-muted);
    font-size: 0.82rem;
    line-height: 1.7;
  }
  .haul-legend .haul-mark {
    margin-inline: 0 0.25rem;
  }
  .haul-mark-covered {
    border-color: var(--badge-good-line);
    background: var(--badge-good-face);
    color: var(--badge-good-text);
  }
  .haul-mark-delivered {
    border-color: var(--badge-quiet-line);
    background: var(--badge-quiet-face);
    color: var(--badge-quiet-text);
  }
  .haul-mark-split {
    border-color: var(--badge-line);
    background: var(--badge-face);
    color: var(--badge-text);
  }
  .haul-carrier-sub {
    display: block;
    font-weight: 400;
    color: var(--text-muted);
  }
  .haul-carrier-room {
    display: block;
    font-weight: 600;
    color: var(--text);
  }
  .haul-row-split th[scope='row'] {
    box-shadow: inset 3px 0 0 var(--warn);
  }
  .haul-row-covered th[scope='row'] {
    box-shadow: inset 3px 0 0 var(--ok);
  }
  :is(.haul-row-split, .haul-row-covered) th[scope='row'] {
    padding-left: 0.6rem;
  }
  .haul-row-delivered th,
  .haul-row-delivered td {
    color: var(--text-dim);
    text-decoration: line-through;
  }
  .haul-table tfoot :is(th, td) {
    border-bottom: 0;
    font-weight: 700;
  }
  .haul-setup {
    margin-block: 1.5rem 1rem;
  }
  .haul-setup summary {
    width: fit-content;
    margin-bottom: 0.5rem;
    color: var(--neon);
    font-size: 0.9rem;
    cursor: pointer;
  }

  @media (max-width: 1400px) {
    .haul-now {
      --gauge-size: 7.5rem;
      --big-number-size: 2.5rem;
      gap: 0.75rem 1.1rem;
      padding-inline: 0.8rem;
    }
    .haul-about {
      flex-basis: 13rem;
    }
    .haul-numbers {
      grid-auto-columns: minmax(10.25rem, 1fr);
      gap: 0.6rem;
    }
    h2 {
      font-size: 1.3rem;
    }
  }
  @media (max-width: 900px) {
    .haul-layout {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: none;
    }
    .haul-builds,
    .haul-now,
    .haul-layout > :global(.haul-needs) {
      grid-row: auto;
      grid-column: 1;
    }
    .haul-numbers {
      width: 100%;
      grid-auto-columns: minmax(0, 1fr);
    }
  }
  /* On a phone six columns do not fit, and "Still to buy" was the one pushed
     off the side. So each good becomes a card: its name, how much of it has
     been delivered, then its figures three to a line, each under its column's
     name (the cell's data-label), with "Still to buy" second instead of last.
     A carrier with none of the good is left out of its card, so most cards are
     two lines. The table's own headings are put away, except the carriers',
     which say whose each is and its room. */
  @media (max-width: 640px) {
    .haul-bar {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      width: 100%;
    }
    .haul-bar :global(.kit-key:not(.main)) {
      padding: 0.3rem 0.6rem;
      font-size: 0.78rem;
      white-space: normal;
    }
    .haul-bar :global(.kit-key.main) {
      grid-row: 1;
      grid-column: 1 / -1;
    }
    .haul-now {
      --gauge-size: 6.5rem;
      --big-number-size: 1.95rem;
      gap: 0.75rem;
    }
    .haul-about {
      flex-basis: 9rem;
    }
    .haul-table,
    .haul-table thead,
    .haul-table tbody,
    .haul-table tfoot {
      display: block;
    }
    .haul-table thead tr {
      display: flex;
      flex-wrap: wrap;
      gap: 0.4rem;
      padding-bottom: 0.5rem;
    }
    .haul-table thead th.haul-head-plain {
      display: none;
    }
    .haul-table thead th {
      flex: 1 1 8rem;
      padding: 0.4rem 0.6rem;
      border: 1px solid var(--line);
      border-radius: var(--radius-sm);
      text-align: left;
    }
    .haul-table tbody tr,
    .haul-table tfoot tr {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 0.3rem 0.6rem;
      padding: 0.6rem 0;
      border-bottom: 1px solid var(--line);
    }
    .haul-table tfoot tr {
      border-bottom: none;
    }
    .haul-table tbody :is(th, td),
    .haul-table tfoot :is(th, td) {
      width: auto;
      min-width: 0;
      padding: 0;
      border-bottom: none;
      text-align: left;
      white-space: normal;
    }
    .haul-table th[scope='row'] {
      grid-column: 1 / -1;
    }
    .haul-table tbody th[scope='row'] {
      padding-bottom: 0.25rem;
      font-weight: 650;
    }
    .haul-good {
      display: grid;
      gap: 0.35rem;
    }
    .haul-good-name {
      min-width: 0;
    }
    .haul-share {
      height: 0.4rem;
    }
    .haul-table td[data-label]::before {
      content: attr(data-label);
      display: block;
      color: var(--text-muted);
      font-size: 0.72rem;
      font-weight: 400;
      line-height: 1.25;
      overflow-wrap: anywhere;
    }
    /* The name on top and the figure at the foot, so figures line up when
       one name takes two lines. */
    .haul-table tbody td,
    .haul-table tfoot td {
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .haul-table td:empty,
    .haul-table td.haul-cell-none,
    .haul-table .haul-row-delivered td {
      display: none;
    }
    .haul-table .haul-row-delivered th[scope='row'] {
      padding-bottom: 0;
    }
    .haul-cell-needed {
      order: 1;
    }
    .haul-cell-buy {
      order: 2;
    }
    .haul-cell-carrier {
      order: 4;
    }
    /* The mark down the side belongs to the whole card now. */
    :is(.haul-row-covered, .haul-row-split) th[scope='row'] {
      box-shadow: none;
    }
    .haul-table tr:is(.haul-row-covered, .haul-row-split) {
      padding-left: 0.6rem;
    }
    .haul-table tr.haul-row-covered {
      box-shadow: inset 3px 0 0 var(--ok);
    }
    .haul-table tr.haul-row-split {
      box-shadow: inset 3px 0 0 var(--warn);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .haul-build {
      transition: none;
    }
  }
</style>
