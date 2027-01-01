<script lang="ts">
  // The Map tab: the galaxy map as large as the window allows, with
  // everything that works it in one panel at its side: back to Find's
  // results, a system to go to, the camera, and the layers. Or it is on a view for
  // one thing he is doing (Exobiology, Exploring, Colonies, Hauling), with signs of its own; the key for all the
  // layers is beside that one's (MapViewKeys).
  //
  // What the map shows is worked out from the address (the chosen system),
  // the results Find handed over (../explore/kept-results.ts) and the list of
  // layers ($lib/galaxy-map/layers.ts).
  import { counted } from '$lib/words/figures';
  import { onMount, tick, untrack } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import {
    ArrowLeft,
    Layers,
    PanelLeftClose,
    Route,
    ShoppingCart,
  } from '@lucide/svelte';
  import { SOL_ID64, type AutocompleteSystem } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';
  import CopyText from '$lib/components/CopyText.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import PageHeader from '$lib/components/kit/PageHeader.svelte';
  import WorkspaceHeader from '$lib/components/WorkspaceHeader.svelte';
  import { parseId64, type Id64 } from '$lib/domain/id64';
  import Term from '$lib/features/explore/Term.svelte';
  import SystemSearchBox from '$lib/features/explore/SystemSearchBox.svelte';
  import {
    askedForOnMap,
    keptResults,
    mapOpened,
  } from '$lib/features/explore/kept-results';
  import {
    forgetStations,
    keptStations,
    takeHandedOver,
  } from '$lib/features/haul/kept-stations';
  import {
    forgetTargets,
    keptTargets,
    TARGETS_ON_MAP,
    takeTargets,
  } from '$lib/features/exobiology/kept-targets';
  import {
    nextTargets,
    stopsLeft,
  } from '$lib/features/exobiology/next-targets';
  import { markedPlanets } from '$lib/features/exobiology/planet-marks';
  import { targetsStart, targetsToSee } from '$lib/galaxy-map/exo-targets';
  import { createMyNotes } from '$lib/features/notes/my-notes.svelte';
  import CommanderSwitch from '$lib/features/build/CommanderSwitch.svelte';
  import { notKnownText } from '$lib/features/build/commanders';
  import { thisMinute } from '$lib/words/this-minute';
  import { isLately } from '$lib/features/last-seen/last-seen';
  import NextInEdmc from '$lib/features/route/NextInEdmc.svelte';
  import AddToTrip from '$lib/features/trips-ahead/AddToTrip.svelte';
  import { createTripsAhead } from '$lib/features/trips-ahead/trips-ahead.svelte';
  import { createCanClaim } from '$lib/features/claims/can-claim.svelte';
  import {
    aimAtAll,
    dayInWords,
    flightAimKey,
    flightDrawing,
    flightOnCard,
    systemsOfDay,
  } from '$lib/galaxy-map/flight-log';
  import {
    systemsOfTrip,
    tripAimKey,
    tripDrawing,
    tripInAddress,
    tripOnCard,
  } from '$lib/galaxy-map/trip';
  import {
    isPlanned,
    planAimKey,
    planDrawing,
    plannedInAddress,
    planOnCard,
    systemsOfPlan,
    type TripOnMap,
  } from '$lib/galaxy-map/trip-ahead';
  import GalaxyMap, { type MapAim } from '$lib/galaxy-map/GalaxyMap.svelte';
  import {
    MAP_LAYERS,
    type MapData,
    type MapLayer,
    type MapLayerId,
    type MapLookId,
  } from '$lib/galaxy-map/layers';
  import { mapLeftAtFor, rememberMapLeftAt } from '$lib/galaxy-map/left-at';
  import {
    chosenDrawing,
    chosenFromFind,
    JOURNEY_LINES_IN_SHORT,
    mapContent,
    OPENING_DISTANCE_LY,
    type MapSystem,
  } from '$lib/galaxy-map/map-content';
  import { lookAtMe, ME_AIM } from '$lib/galaxy-map/my-place';
  import {
    carriersPlaces,
    COLONIES_LIMITS,
    isInHaul,
    colonyNote,
    type Bookmark,
  } from '$lib/galaxy-map/my-systems';
  import {
    howMany,
    placeToBuyAt,
    stopsAt,
    stopsOf,
    systemsToSee,
  } from '$lib/galaxy-map/where-to-buy';
  import { createMapLayerPreferences } from '$lib/persistence/map-layers';
  import { mapPanel } from '$lib/persistence/stores';
  import { createBeenHere } from './been-here.svelte';
  import { createCardAnswers } from './card-answers.svelte';
  import { createChosenSystem } from './chosen-system.svelte';
  import FlightLog from './FlightLog.svelte';
  import { createFlightLog } from './flight-log.svelte';
  import {
    COLONIES_VIEW,
    EXOBIOLOGY_VIEW,
    EXPLORING_VIEW,
    HAULING_VIEW,
    LAYERS_VIEW,
    leftToBrowser,
    mapHref,
    viewHref,
    whereToBuyHref,
  } from './map-href';
  import ColoniesViewPanel from './ColoniesViewPanel.svelte';
  import {
    COLONIES_AIM,
    COLONIES_ROWS,
    coloniesView,
    whoMayClaim,
    type ColoniesRowId,
  } from './colonies-view';
  import CardLineList from './CardLineList.svelte';
  import ColonyCardParts from './ColonyCardParts.svelte';
  import {
    HAULING_ROWS,
    haulingAim,
    haulingView,
    type HaulingRowId,
  } from './hauling-view';
  import HaulingViewPanel from './HaulingViewPanel.svelte';
  import GoAndClaim from '$lib/features/claims/GoAndClaim.svelte';
  import MapCardParts from './MapCardParts.svelte';
  import MapLayersPanel from './MapLayersPanel.svelte';
  import MapSystemCard from './MapSystemCard.svelte';
  import { createMyCarriers } from './my-carriers.svelte';
  import {
    exobiologyView,
    KEY_ROWS,
    targetsFor,
    VIEW_AIM,
    VIEW_ME_AIM,
    type KeyRowId,
  } from './exobiology-view';
  import {
    EXPLORING_ROWS,
    exploringAim,
    exploringView,
    THIRTY_DAYS,
    type ExploringRowId,
  } from './exploring-view';
  import ExploringViewPanel from './ExploringViewPanel.svelte';
  import ExobiologyViewPanel from './ExobiologyViewPanel.svelte';
  import MapViewKeys, { type MapViewId } from './MapViewKeys.svelte';
  import { createMyClaiming } from './my-claiming.svelte';
  import { createMyColonies } from './my-colonies.svelte';
  import { createMyExploring } from './my-exploring.svelte';
  import { createMyHauling } from './my-hauling.svelte';
  import { createMyJourneys } from './my-journeys.svelte';
  import { createMyLife } from './my-life.svelte';
  import { createMyPlace } from './my-place.svelte';
  import { createMyRare } from './my-rare.svelte';
  import { createTrips } from './trips.svelte';
  import WhereToBuyList from './WhereToBuyList.svelte';

  /** Must match the phone breakpoint in this component's styles. */
  const PHONE = '(max-width: 56.25rem)';
  const SOL = { id64: SOL_ID64, name: 'Sol', x: 0, y: 0, z: 0 };

  const kept = keptResults();
  const layerPreferences = createMapLayerPreferences();
  // Before anything is asked for: a layer that was left off asks for nothing.
  layerPreferences.hydrate();
  mapPanel.hydrate();
  // What Haul or Exobiology sent here just now: its layer is on, and open.
  const handed = keptStations();
  if (takeHandedOver() && handed) openOn('buying');
  const handedTargets = keptTargets();
  if (takeTargets() && handedTargets) openOn('targets');
  function openOn(layer: MapLayerId): void {
    if (!layerPreferences.read().value[layer])
      layerPreferences.set({ ...layerPreferences.read().value, [layer]: true });
    mapPanel.set({
      ...mapPanel.read().value,
      'group:search': true,
      [`layer:${layer}`]: true,
    });
  }
  const on = $derived($layerPreferences.value);
  /** None of the layers: what they ask the site for waits while a view is open. */
  const noLayers = Object.fromEntries(
    Object.keys(layerPreferences.read().value).map((layer) => [layer, false]),
  ) as typeof on;

  /** What the Colonies view asks for of the two layers that share its question. */
  const CLAIMING = { colonies: true, planned: true };

  let galaxyMap = $state<ReturnType<typeof GalaxyMap>>();
  let phase = $state<'starting' | 'ready' | 'failed'>('starting');
  let typed = $state('');
  // On a phone the panel would cover the map, so there it opens when asked.
  // It also opens when what was asked for is not there, to say so.
  const askedFor = page.url.searchParams.get('buy');
  let panelOpen = $state(
    !onPhone() ||
      (askedFor !== null &&
        (askedFor === TARGETS_ON_MAP
          ? !handedTargets
          : handed?.search !== askedFor)),
  );
  let showPanel = $state<HTMLButtonElement>();
  let showLog = $state<HTMLButtonElement>();
  let hidePanel = $state<HTMLButtonElement>();
  /** The system whose card is open. */
  let picked = $state<string | null>(null);
  /** Groups switched off by themselves, a star class or the lines of trips. */
  const hidden = new SvelteSet<string>();

  function onPhone(): boolean {
    return window.matchMedia?.(PHONE).matches === true;
  }

  const id = $derived.by((): Id64 | null => {
    const named = page.url.searchParams.getAll('system');
    if (named.length !== 1) return null;
    try {
      return parseId64(named[0]);
    } catch {
      return null;
    }
  });
  /** The flight log is open when the address has it: on a day, the newest
   *  ("latest"), the list of trips ("trips") or one of them, by its number;
   *  or on the trips they are planning ($lib/galaxy-map/trip-ahead.ts). */
  const loggedDay = $derived(page.url.searchParams.get('log'));
  const logOpen = $derived(loggedDay !== null);
  const tripOpen = $derived(tripInAddress(loggedDay));
  const planOpen = $derived(plannedInAddress(loggedDay));
  const logView = $derived(
    isPlanned(loggedDay)
      ? ('planned' as const)
      : tripOpen || loggedDay === 'trips'
        ? ('trips' as const)
        : ('days' as const),
  );
  /** The search of Haul's that the address has, when it was opened from one;
   *  or ``TARGETS_ON_MAP``, for the targets from Exobiology. */
  const buy = $derived(page.url.searchParams.get('buy'));
  /** What was asked of the address: a view by its name, or the layers. */
  const askedView = $derived(page.url.searchParams.get('view'));
  /** The view that is open: asked for, or opened on its targets, or as the map was
   * used last where the address says nothing. */
  const VIEWS = [
    EXOBIOLOGY_VIEW,
    EXPLORING_VIEW,
    COLONIES_VIEW,
    HAULING_VIEW,
  ] as const;
  type OpenView = (typeof VIEWS)[number];
  const isView = (one: string | null): one is OpenView =>
    VIEWS.some((each) => each === one);
  const openView = $derived.by((): OpenView | null => {
    if (logOpen || id !== null) return null;
    if (isView(askedView)) return askedView;
    if (askedView !== null) return null;
    if (buy !== null) return buy === TARGETS_ON_MAP ? 'exobiology' : 'hauling';
    return VIEWS.find((one) => $mapPanel.value[`view:${one}`] === true) ?? null;
  });
  const inView = $derived(openView !== null);
  /** Which days Exploring is of: in the address, so that Back and a link have them. */
  const span = $derived.by((): string => {
    const asked = page.url.searchParams.get('span');
    return asked &&
      /^(\d{4}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/u.test(asked)
      ? asked
      : THIRTY_DAYS;
  });
  const asks = $derived(inView ? noLayers : on);
  const flightLog = createFlightLog(() => ({
    open: logOpen,
    day: loggedDay,
    trips: logView !== 'days',
  }));
  const trips = createTrips(() => ({
    // Until the log says whose commanders there are, "all" may not be meant.
    open: logOpen && flightLog.commanders.length > 0,
    // A planned trip can be flown by any of them.
    commander: logView === 'planned' ? null : flightLog.commander,
    timeZone: flightLog.timeZone,
    // Its days are counted in the log's own zone, which comes with the log.
    trip: flightLog.state === 'ready' ? tripOpen : null,
  }));
  const planned = createTripsAhead(() => logView === 'planned');
  /** The planned trip that is open, as the map draws it. */
  const plan = $derived.by((): TripOnMap | null => {
    const one = planned.trips.find((each) => each.trip_id === planOpen);
    return one
      ? {
          id: one.trip_id,
          name: one.name,
          stops: one.stops,
          places: planned.places,
        }
      : null;
  });
  /** What the layers were on when the log or a view was opened, to go back to. */
  let beforeLog: { id: Id64 | null; buy: string | null } = {
    id: null,
    buy: null,
  };
  /** The targets and the stops each have a view of their own: with all the layers the
   * address says so. */
  const withLayers = (search: string | null): string | null =>
    search === null ? null : LAYERS_VIEW;
  const onTargets = $derived(buy === TARGETS_ON_MAP);
  /** Only for the account that asked. */
  const whoAsked = $derived($auth.user?.account_id ?? null);
  const buying = $derived(
    handed && handed.account === whoAsked ? handed.buying : null,
  );
  const haulHref = $derived(
    handed && buying
      ? whereToBuyHref(handed.search, buying.build?.id64)
      : buy !== null && !onTargets
        ? whereToBuyHref(buy)
        : null,
  );
  const targets = $derived(
    handedTargets && handedTargets.account === whoAsked
      ? handedTargets.shown
      : null,
  );
  /** The address has an answer that this tab no longer holds. */
  const buyingGone = $derived(
    buy !== null &&
      !onTargets &&
      !$auth.loading &&
      (!buying || handed?.search !== buy),
  );
  const targetsGone = $derived(onTargets && !$auth.loading && !targets);
  // Somebody else has signed in: it goes from the tab as well.
  $effect(() => {
    if (handed && whoAsked && whoAsked !== handed.account) forgetStations();
    if (handedTargets && whoAsked && whoAsked !== handedTargets.account)
      forgetTargets();
  });
  /** Systems picked on this page: where they are is already known. */
  let met = $state.raw<readonly MapSystem[]>(
    [askedForOnMap()].filter((one) => one !== null),
  );
  const chosenSystem = createChosenSystem({
    id: () => id,
    known: (id64) =>
      met.find((one) => one.id64 === id64) ??
      kept?.systems.find((one) => one.id64 === id64) ??
      (kept?.anchor?.id64 === id64 ? { ...kept.anchor, star: null } : null),
    // A map that could not start has nowhere to show them.
    // "Where I've been" marks the stars and lists them, switched on by itself.
    wantStars: () =>
      (asks.stars || (asks.been && $auth.authenticated)) && phase !== 'failed',
  });
  const chosen = $derived(chosenSystem.chosen);
  const showing = $derived(chosenSystem.showing);
  const myJourneys = createMyJourneys(() => asks.journeys);
  const myColonies = createMyColonies(() =>
    openView === 'colonies' ? CLAIMING : asks,
  );
  const myNotes = createMyNotes();
  const myCarriers = createMyCarriers(() => asks.carriers);
  const myPlace = createMyPlace(() => on.me || inView);
  /** None come for a map that could not start: then there is no waiting. */
  const starsOnTheWay = $derived(
    showing?.starsState === 'loading' && phase !== 'failed',
  );
  /** Asked once, when the stars around the chosen system are known. */
  const beenHere = createBeenHere(() =>
    asks.been && !starsOnTheWay
      ? [
          ...((on.results && kept?.systems) || []),
          ...(showing ? [showing.chosen, ...showing.stars] : []),
        ].map((one) => one.id64)
      : null,
  );

  /** Asked for already, for the card's mark. */
  const bookmarks = $derived(
    on.bookmarks && myNotes.state === 'ready'
      ? myNotes.notes.map((one): Bookmark => {
          const name = one.system_name ?? `System ${one.system_id64}`;
          return {
            id64: one.system_id64,
            name,
            place: chosenFromFind({
              id64: one.system_id64,
              name,
              coords: one.place,
            }),
            bookmarked: one.bookmarked,
            note: one.note,
          };
        })
      : null,
  );

  /** What the layers draw from: a new layer's data goes in here. */
  const mapData = $derived<MapData>({
    results: kept,
    showing,
    me: myPlace.me,
    journeys: myJourneys.journeys,
    colonies: myColonies.colonies,
    carriers: myCarriers.carriers,
    planned: myColonies.planned,
    been: beenHere.here,
    bookmarks,
    buying,
    targets,
  });
  /** The layers that are on and cannot show anything, or not all they should:
   *  each says why, whatever is folded away. */
  const trouble = $derived.by((): ReadonlySet<MapLayerId> => {
    const none = (list: readonly unknown[] | null) => !list?.length;
    const colonies =
      myColonies.state === 'error' ||
      (myColonies.state === 'ready' &&
        (none(mapData.colonies) || !myColonies.claimsKnown));
    const says: Record<MapLayerId, boolean> = {
      buying: false,
      targets: false,
      results: false,
      me: myPlace.missing !== null || myPlace.unknown.length > 0,
      colonies,
      planned:
        myColonies.state === 'error'
          ? !on.colonies
          : myColonies.state === 'ready' && none(mapData.planned),
      carriers: myCarriers.state !== 'loading' && none(mapData.carriers),
      bookmarks: myNotes.state !== 'loading' && none(bookmarks),
      been:
        beenHere.state === 'error' ||
        beenHere.state === 'nothing' ||
        beenHere.here?.been.size === 0,
      journeys: !['checking', 'loading', 'off', 'ready'].includes(
        myJourneys.state,
      ),
      stars: showing?.starsState === 'failed',
    };
    return new Set(
      (Object.keys(says) as MapLayerId[]).filter(
        (one) =>
          (on[one] && says[one]) ||
          // Not about the stars alone: the page has nowhere else to say it.
          (one === 'stars' && (phase === 'failed' || chosenSystem.nowhere)),
      ),
    );
  });
  const noPlace = $derived(
    mapData.bookmarks?.filter((one) => one.place === null) ?? [],
  );
  const nowhere = $derived(
    mapData.colonies?.filter((colony) => colony.place === null) ?? [],
  );
  const offTheMap = $derived(
    mapData.carriers?.filter((carrier) => carrier.place === null) ?? [],
  );

  // -- the views ---------------------------------------------------------------
  const life = createMyLife(
    () => openView === 'exobiology',
    () => inView,
  );
  const flown = createMyExploring(
    () => (openView === 'exploring' ? span : null),
    life.where,
  );
  /** The lines of its key that are switched off, kept in the browser. On a phone
   * what is done with starts off: there is little room. */
  const signsOff = $derived(
    new Set<KeyRowId>(
      KEY_ROWS.filter(
        (row) =>
          !($mapPanel.value[`sign:${row}`] ?? !(row === 'sold' && onPhone())),
      ),
    ),
  );
  const lifeTargets = $derived(
    life.signedIn
      ? targetsFor(
          targets,
          {
            stops: stopsLeft($nextTargets.value, $markedPlanets, new Date()),
            whose: $nextTargets.value?.whose ?? null,
          },
          $markedPlanets,
          onTargets,
        )
      : { stops: [], whose: null },
  );
  /** Found for another one of theirs than the one the page goes by. */
  const targetsFoundFor = $derived(
    lifeTargets.whose && lifeTargets.whose !== life.where.whose
      ? life.where.named(lifeTargets.whose)
      : null,
  );
  const lifeMe = $derived.by((): MapSystem | null => {
    const seen = life.where.chosen;
    return seen && chosenFromFind({ ...seen.system, coords: seen.place });
  });
  const isThere = $derived(
    life.where.chosen !== null && isLately(life.where.chosen, life.where.now),
  );
  const here = $derived.by((): string => {
    const who = life.where.chosen?.commander ?? null;
    return isThere
      ? who
        ? `${who} is here`
        : 'You are here'
      : `${who ?? 'You'} ${who ? 'was' : 'were'} last seen here`;
  });
  const exploringOff = $derived(
    new Set<ExploringRowId>(
      EXPLORING_ROWS.filter((row) => $mapPanel.value[`sign:${row}`] === false),
    ),
  );
  const rare = createMyRare(
    () => ({
      // After their own way: one question after the other.
      rare:
        openView === 'exploring' &&
        !exploringOff.has('rare') &&
        flown.found !== null,
      nebulae:
        openView === 'exploring' &&
        !exploringOff.has('nebulae') &&
        phase === 'ready',
    }),
    life.where,
  );
  const exploring = $derived(
    openView === 'exploring'
      ? exploringView({
          me: life.signedIn ? lifeMe : null,
          here,
          span,
          found: flown.found,
          near: rare.near,
          nearAsked: rare.asked,
          nearWhere: rare.where,
          nebulae: rare.nebulae,
          // With no map to read them from they will not come.
          nebulaeFailed: rare.nebulaeFailed || phase === 'failed',
          off: exploringOff,
          // A way goes from side to side of the picture.
          room: onPhone() ? 2.2 : 1,
        })
      : null,
  );
  const claiming = createMyClaiming(
    () => openView === 'colonies',
    myColonies,
    myNotes,
    () => kept?.systems ?? [],
    () => picked,
  );
  const coloniesOff = $derived(
    new Set<ColoniesRowId>(
      COLONIES_ROWS.filter(
        (row) =>
          // On a phone what cannot be claimed today starts off: there is little room.
          !($mapPanel.value[`sign:${row}`] ?? row !== 'result-not-yet'),
      ),
    ),
  );
  const claimable = $derived(
    openView === 'colonies'
      ? coloniesView({
          me: claiming.visitor ? null : lifeMe,
          settled: claiming.settled,
          colonies:
            claiming.visitor === 'signed-out' ? [] : myColonies.colonies,
          sites: claiming.sites,
          clocks: claiming.clocks,
          wanted: claiming.wanted,
          results: kept?.systems ?? [],
          before: Number(new URLSearchParams(kept?.search).get('offset')) || 0,
          line: claiming.line,
          ofIt: claiming.ofIt,
          may: claiming.may,
          commanders: claiming.commanders,
          now: claiming.now,
          off: coloniesOff,
          picked,
          phone: onPhone(),
        })
      : null,
  );
  const hauling = createMyHauling(
    () => openView === 'hauling',
    () => ({ buying, asked: buy !== null && !buyingGone }),
    life.where,
  );
  const haulingOff = $derived(
    new Set<HaulingRowId>(
      HAULING_ROWS.filter((row) => $mapPanel.value[`sign:${row}`] === false),
    ),
  );
  const toHaul = $derived(
    openView === 'hauling'
      ? haulingView({
          me: hauling.visitor ? null : lifeMe,
          here,
          shopper: hauling.shopper,
          list: hauling.list,
          haul: hauling.haul,
          builds: hauling.builds,
          carriers: hauling.carriers,
          places: hauling.places,
          now: thisMinute().valueOf(),
          settled: hauling.settled,
          off: haulingOff,
          phone: onPhone(),
        })
      : null,
  );
  /** The stops of Haul's search in the system that is open, without the ones that are
   * done. A list in EDMC has its own on the card. */
  const cardStops = $derived.by(() => {
    if (!buying || !pickedSystem) return [];
    const here = stopsAt(buying, pickedSystem.id64);
    if (!toHaul) return on.buying ? here : [];
    const { list } = hauling;
    return list?.from === 'haul'
      ? here.filter((one) =>
          list.stops.some(({ market }) => market === one.market),
        )
      : [];
  });
  const lifeView = $derived.by(() => {
    if (openView !== 'exobiology') return null;
    return exobiologyView({
      me: lifeMe,
      here,
      isThere,
      rangeLy: life.where.chosen?.longest_jump?.ly ?? null,
      targets: lifeTargets.stops,
      trip: life.signedIn ? life.trip : null,
      marked: $markedPlanets,
      holding: life.holding,
      maybeSold: life.maybeSold,
      onMap: life.onMap,
      passed: life.passed,
      sell: life.sell,
      off: signsOff,
      settled:
        !$auth.loading &&
        (!life.signedIn ||
          (life.where.settled && life.asked.trip !== 'waiting')),
      room: onPhone() ? 1.7 : 1,
    });
  });
  const view = $derived(lifeView ?? exploring ?? claimable ?? toHaul);
  /** What the view looks at: its first look, all there is, or where they are. */
  let looksAt = $state<'all' | 'whole' | 'me'>('all');
  const viewAim = $derived<MapAim | null>(
    view && looksAt === 'me' && lifeMe
      ? { ...aimAtAll(VIEW_ME_AIM, [lifeMe])!, pick: lifeMe.id64 }
      : looksAt === 'whole' && claimable?.whole
        ? claimable.whole
        : (view?.aim ?? null),
  );
  function lookAt(what: 'all' | 'whole' | 'me'): void {
    if (onPhone()) panelOpen = false;
    if (looksAt === what) galaxyMap?.centre();
    looksAt = what;
  }
  function switchSign(
    row: KeyRowId | ExploringRowId | ColoniesRowId | HaulingRowId,
  ): void {
    const isOff =
      signsOff.has(row as KeyRowId) ||
      exploringOff.has(row as ExploringRowId) ||
      coloniesOff.has(row as ColoniesRowId) ||
      haulingOff.has(row as HaulingRowId);
    mapPanel.set({ ...$mapPanel.value, [`sign:${row}`]: isOff });
  }
  /** Other days: the way is another one, and its systems. */
  function turnToSpan(to: string): void {
    if (to === span) return;
    pick(null);
    looksAt = 'all';
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- viewHref resolves the Map route
    void goto(viewHref(EXPLORING_VIEW, to === THIRTY_DAYS ? null : to), {
      keepFocus: true,
      noScroll: true,
    });
  }

  const content = $derived(
    view
      ? mapContent([view.drawing])
      : mapContent([
          // The day that is being read, before anything else on the map.
          ...(flightLog.flown ? [flightDrawing(flightLog.flown)] : []),
          ...(trips.flown ? [tripDrawing(trips.flown)] : []),
          ...(plan ? [planDrawing(plan)] : []),
          ...MAP_LAYERS.flatMap((layer: MapLayer & { id: MapLayerId }) => {
            const drawing = on[layer.id] ? layer.draw(mapData) : null;
            return drawing ? [drawing] : [];
          }),
          ...(showing ? [chosenDrawing(showing)] : []),
        ]),
  );

  // All the results in one view, for the map opened on all of them.
  const resultsAim: MapAim | null = untrack(() => {
    if (!kept || !on.results) return null;
    return aimAtAll(`results${kept.search}`, kept.systems);
  });
  /** All the stops, and what they are for. */
  const buyingAim = $derived<MapAim | null>(
    buying && on.buying
      ? aimAtAll(
          `buy ${buying.searchedAt}`,
          systemsToSee(buying),
          onPhone() ? 1.6 : 1,
        )
      : null,
  );
  const targetsAim = $derived<MapAim | null>(
    targets && on.targets
      ? aimAtAll(TARGETS_ON_MAP, targetsToSee(targets), onPhone() ? 1.6 : 1)
      : null,
  );
  /** The first look of a visit, where nothing else was asked for: them, and
   *  their carrier where it is near. */
  let looksAtMe = $state(false);
  const meAim = $derived(
    looksAtMe && myPlace.me
      ? lookAtMe(
          myPlace.me,
          carriersPlaces(myCarriers.carriers ?? []),
          onPhone() ? 1.6 : 1,
        )
      : null,
  );
  const aim = $derived<MapAim | null>(
    view
      ? viewAim
      : chosen
        ? {
            key: chosen.id64,
            cursor: [chosen.x, chosen.y, chosen.z],
            distance: OPENING_DISTANCE_LY,
            pick: chosen.id64,
          }
        : id !== null
          ? null
          : !logOpen
            ? buy !== null
              ? onTargets
                ? targetsAim
                : buyingAim
              : (resultsAim ?? meAim)
            : flightLog.flown
              ? aimAtAll(
                  flightAimKey(flightLog.flown.day),
                  systemsOfDay(flightLog.flown),
                  onPhone() ? 1.6 : 1,
                )
              : trips.flown
                ? aimAtAll(
                    tripAimKey(trips.flown.trip.trip_id),
                    systemsOfTrip(trips.flown),
                    onPhone() ? 1.6 : 1,
                  )
                : plan
                  ? aimAtAll(
                      planAimKey(plan.id),
                      systemsOfPlan(plan),
                      onPhone() ? 1.6 : 1,
                    )
                  : null,
  );

  /** What the page was opened on, as the camera names it. */
  const openedOn = untrack(
    () =>
      (openView === 'exobiology'
        ? VIEW_AIM
        : openView === 'exploring'
          ? exploringAim(span)
          : openView === 'colonies'
            ? COLONIES_AIM
            : openView === 'hauling'
              ? haulingAim(handed?.buying.searchedAt ?? null)
              : id) ??
      (tripOpen
        ? tripAimKey(tripOpen)
        : planOpen
          ? planAimKey(planOpen)
          : loggedDay
            ? flightAimKey(loggedDay)
            : buy !== null
              ? onTargets
                ? TARGETS_ON_MAP
                : handed && `buy ${handed.buying.searchedAt}`
              : (resultsAim?.key ?? null)),
  );
  /** The view it had when this page was last left, if it opens on the same. */
  const resume =
    mapLeftAtFor(openedOn) ?? (openedOn === null ? mapLeftAtFor(ME_AIM) : null);
  /** Whether the first look is settled: there is one of a visit, and none once
   *  they have taken the map in hand themselves. */
  let looked = openedOn !== null || resume !== null;
  $effect(() => {
    if (!myPlace.settled || (on.carriers && myCarriers.state === 'loading'))
      return;
    if (!looked && myPlace.me) looksAtMe = true;
    looked = true;
  });
  // Only the first: once they have looked at something else, nothing brings them
  // back but the key.
  $effect(() => {
    if (meAim && aim !== meAim) looksAtMe = false;
  });
  const inHand = () => (looked = true);
  const own = $derived(myPlace.me?.find(({ first }) => first)?.place ?? null);

  // Where the map cannot start (or has not yet), the chosen system still has
  // its card, with its links. A map that has started says what is picked.
  $effect(() => {
    if (chosen && phase !== 'ready') picked = chosen.id64;
  });
  const pickedSystem = $derived.by((): MapSystem | null => {
    const found = content.records.find((one) => one.id64 === picked);
    return found
      ? {
          id64: found.id64,
          name: found.name,
          ...found.coords,
          star: found.primaryStar ?? null,
        }
      : null;
  });
  /** What there is to do in the system on the card, for whoever flies there. */
  const pickedFor = $derived(
    view
      ? pickedSystem && view.todo.get(pickedSystem.id64)
      : on.targets
        ? targets?.targets.find((one) => one.id64 === pickedSystem?.id64)?.what
        : undefined,
  );
  /** The same as long as it is picked, though the map is worked out anew: nothing is
   * asked twice for that. */
  const pickedId = $derived(pickedSystem?.id64 ?? null);
  /** The Colonies view has asked about it with all the others. */
  const claimAsked = $derived(
    openView === 'colonies' &&
      pickedSystem !== null &&
      claiming.has(pickedSystem.id64),
  );
  const claims = createCanClaim(
    () => (pickedId && !claimAsked ? [parseId64(pickedId)] : []),
    // In a view nothing of the layers is asked for: then it waits for a card.
    { mine: () => !inView || (pickedSystem !== null && !claimAsked) },
  );
  /** What lives in the system on the card, and what they found there. */
  const answers = createCardAnswers(() =>
    // In Colonies after what a port there would open.
    openView === 'colonies' && claiming.opens === undefined
      ? null
      : (pickedSystem?.id64 ?? null),
  );
  const cardFacts = $derived.by((): string[] => {
    if (!pickedSystem) return [];
    const that = pickedSystem.id64;
    // A view has lines of its own there (MapCardParts).
    if (view) return [];
    const flown = flightLog.flown
      ? flightOnCard(flightLog.flown, that, flightLog.whose)
      : trips.flown
        ? tripOnCard(trips.flown, that)
        : plan && planOnCard(plan, that);
    return [
      ...(flown ? [flown] : []),
      ...MAP_LAYERS.flatMap((layer: MapLayer & { id: MapLayerId }) => {
        const said = on[layer.id] ? layer.tells(mapData, that) : null;
        return said ? [said].flat() : [];
      }),
    ];
  });
  /** What the map is on, in the page's header. */
  const facts = $derived.by((): string => {
    if (openView === 'exploring')
      return exploring?.days
        ? `Where you flew, ${exploring.days}`
        : 'Where you flew and what you found';
    if (openView === 'colonies')
      return (
        // What was not read keeps nobody from a claim, and is not said as known.
        (claiming.visitor || claiming.asked.sites === 'failed'
          ? null
          : whoMayClaim(claiming.may, claiming.commanders)) ??
        'Where you can claim next'
      );
    if (openView === 'hauling') {
      const stops = hauling.list?.stops.length ?? 0;
      return stops
        ? `${toHaul!.toBuy} to buy in ${howMany(stops, 'stop', 'stops')}`
        : 'What to buy, where, and where your carriers are';
    }
    if (inView) {
      const who = life.where.chosen?.commander;
      return who
        ? `Life near ${who}, and what they have of it`
        : 'Life near you, and what you have of it';
    }
    if (logOpen && logView === 'planned')
      return plan ? `Planned trip · ${plan.name}` : 'Your planned trips';
    if (logOpen && logView === 'trips')
      return trips.flown ? `Trip · ${trips.flown.trip.name}` : 'Your trips';
    if (logOpen)
      return flightLog.open
        ? `Flight log · ${dayInWords(flightLog.open, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}`
        : 'Flight log';
    const stops = buying && on.buying ? stopsOf(buying).length : 0;
    const words = [
      ...(chosen ? [`Around ${chosen.name}`] : []),
      ...(buying && on.buying
        ? [
            `Where to buy${buying.build ? ` for ${buying.build.name}` : ''}${stops ? `, ${howMany(stops, 'stop', 'stops')}` : ''}`,
          ]
        : []),
      ...(targets && on.targets
        ? [`${targets.lookingFor} near ${targets.start.name}`]
        : []),
      ...(kept?.systems.length
        ? [
            `${kept.systems.length} ${kept.systems.length === 1 ? 'system' : 'systems'} from Find`,
          ]
        : []),
    ];
    return (
      words.join(' · ') ||
      (meAim
        ? 'Where you were last seen, with your own systems on it'
        : 'The whole galaxy, with your own systems on it')
    );
  });
  /** Where a distance is told from: the search's system, the chosen one, Sol. */
  const buyingFrom = $derived(
    buying?.from && on.buying ? placeToBuyAt(buying, buying.from) : null,
  );
  const targetsFrom = $derived(
    targets && on.targets ? targetsStart(targets) : null,
  );
  const measuredFrom = $derived(
    (view
      ? [...(lifeMe ? [lifeMe] : []), SOL]
      : [
          ...(buyingFrom ? [buyingFrom] : []),
          ...(targetsFrom ? [targetsFrom] : []),
          ...(kept?.anchor && on.results ? [kept.anchor] : []),
          ...(chosen ? [chosen] : []),
          SOL,
        ]
    ).filter(
      (one, at, all) =>
        all.findIndex((other) => other.id64 === one.id64) === at,
    ),
  );

  onMount(() => mapOpened());

  /** Choose a system: the map flies there and shows the stars around it. */
  function choose(system: MapSystem): void {
    met = [system, ...met.filter((one) => one.id64 !== system.id64)];
    if (onPhone()) panelOpen = false;
    if (system.id64 === id) {
      pick(system.id64);
      galaxyMap?.centre();
      return;
    }
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- mapHref resolves the Map route
    void goto(mapHref(system.id64, loggedDay), {
      keepFocus: true,
      noScroll: true,
    });
  }

  function goToSystem(hit: AutocompleteSystem): void {
    const system = chosenFromFind({
      id64: hit.id64,
      name: hit.name,
      coords: { x: hit.x, y: hit.y, z: hit.z },
    });
    if (system) choose(system);
    // Where it is did not come with its name: it is looked up.
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- mapHref resolves the Map route
    else void goto(mapHref(hit.id64), { keepFocus: true, noScroll: true });
  }

  /** Open a system's card, as pressing it on the map does. */
  function pick(id64: string | null): void {
    picked = id64;
    galaxyMap?.pick(id64);
  }

  function pickFromList(id64: string): void {
    if (onPhone()) panelOpen = false;
    pick(id64);
  }

  function closeCard(): void {
    pick(null);
    galaxyMap?.focus();
  }

  function backToResults(event: MouseEvent): void {
    if (!kept || leftToBrowser(event)) return;
    event.preventDefault();
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- Find's own address, as it was
    void goto(`${kept.pathname}${kept.search}`, {
      state: { anchor: kept.anchor, finderRequested: kept.finderRequested },
      // Find puts the page and the keyboard back where they were.
      keepFocus: true,
      noScroll: true,
    });
  }

  /** The view that the map opens on next time; null for all the layers. */
  function usedLast(view: OpenView | null): void {
    const before = mapPanel.read().value;
    if ((VIEWS.find((one) => before[`view:${one}`] === true) ?? null) === view)
      return;
    mapPanel.set({
      ...before,
      ...Object.fromEntries(VIEWS.map((one) => [`view:${one}`, one === view])),
    });
  }
  // Also one that a link opened: Show on map, or Back.
  $effect(() => {
    const view = openView;
    if (view) untrack(() => usedLast(view));
  });

  /** Turn the map to a view, to the flight log, or back to the layers and what they
   *  were on. The view that was used last is the one the map opens on. */
  function turnTo(to: MapViewId | 'log'): void {
    const now = logOpen ? 'log' : (openView ?? 'layers');
    if (to === now) {
      if (inView) lookAt('all');
      return;
    }
    // A view has no system and no search of its own, but for the targets.
    if (now === 'layers' || (now !== 'log' && buy !== null))
      beforeLog = { id, buy };
    const opens = isView(to) ? to : null;
    if (to !== 'log') usedLast(opens);
    // Each has different systems on the map.
    if (opens || inView) pick(null);
    looksAt = 'all';
    const { id: system, buy: search } = beforeLog;
    void goto(
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- both resolve the Map route
      opens
        ? viewHref(opens)
        : to === 'log'
          ? mapHref(null, 'latest')
          : mapHref(id ?? system, null, search, withLayers(search)),
      { keepFocus: true, noScroll: true },
    );
  }

  /** Another day or trip takes the place of this one: Back leaves the log. */
  function goInLog(log: string): void {
    picked = null;
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- mapHref resolves the Map route
    void goto(mapHref(null, log), {
      replaceState: true,
      keepFocus: true,
      noScroll: true,
    });
  }

  /** All of Find's results, or the whole of the log's day or trip; or all the
   *  stops, for a search of Haul's. */
  function showAll(search: string | null = null): void {
    if (onPhone()) panelOpen = false;
    if (id === null && buy === search) {
      galaxyMap?.centre();
      return;
    }
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- mapHref resolves the Map route
    void goto(mapHref(null, loggedDay, search, withLayers(search)), {
      keepFocus: true,
      noScroll: true,
    });
  }

  async function togglePanel(open: boolean): Promise<void> {
    panelOpen = open;
    await tick();
    (open ? hidePanel : logOpen ? showLog : showPanel)?.focus({
      preventScroll: true,
    });
  }

  function switchLayer(which: MapLayerId | MapLookId): void {
    layerPreferences.set({ ...on, [which]: !on[which] });
  }

  function hideGroup(name: string): void {
    if (!hidden.delete(name)) hidden.add(name);
  }

  /** Escape closes the card, or on a phone the panel, from anywhere in it. */
  function keydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (event.target instanceof HTMLInputElement) return;
    if (panelOpen && onPhone()) void togglePanel(false);
    else if (picked) closeCard();
    else return;
    event.preventDefault();
  }
</script>

<svelte:head>
  <title>Map · ED-Finder</title>
  <meta
    name="description"
    content="The Elite Dangerous galaxy, with your search results on it"
  />
</svelte:head>

{#snippet backToBuying()}
  <Key href={haulHref!} data-back-to-buying>
    {#snippet icon()}<ShoppingCart aria-hidden="true" size={15} />{/snippet}
    Back to Where to buy
  </Key>
{/snippet}

{#snippet backToTargets()}
  <Key href={resolve('/exobiology')} data-back-to-targets>
    {#snippet icon()}<ArrowLeft aria-hidden="true" size={15} />{/snippet}
    Back to Exobiology
  </Key>
{/snippet}

{#snippet wholeGalaxy()}
  <button
    type="button"
    class="quiet-button"
    data-map-camera="galaxy"
    disabled={phase !== 'ready'}
    onclick={() => {
      if (onPhone()) panelOpen = false;
      galaxyMap?.wholeGalaxy();
    }}>Whole galaxy</button
  >
{/snippet}

{#snippet whereIAm()}
  {#if lifeMe}
    <button
      type="button"
      class="quiet-button"
      data-map-camera="me"
      disabled={phase !== 'ready'}
      onclick={() => lookAt('me')}>Where I am</button
    >
  {/if}
{/snippet}

{#snippet back()}
  <Key
    href={`${kept!.pathname}${kept!.search}`}
    data-back-to-results
    onclick={backToResults}
  >
    {#snippet icon()}<ArrowLeft aria-hidden="true" size={15} />{/snippet}
    Back to results
  </Key>
{/snippet}

<WorkspaceHeader />
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<main
  class="map-page"
  onkeydown={keydown}
  onkeydowncapture={inHand}
  onpointerdowncapture={inHand}
  onwheelcapture={inHand}
>
  <PageHeader
    title="Map"
    {facts}
    actions={onTargets
      ? backToTargets
      : (buy !== null || openView === 'hauling') && haulHref
        ? backToBuying
        : kept
          ? back
          : undefined}
  />
  <div
    class="map-stage"
    class:panel-hidden={!panelOpen}
    class:with-log={logOpen}
  >
    <aside
      id="map-tools"
      class="kit-panel map-tools"
      aria-label="Map tools"
      hidden={!panelOpen}
    >
      <div class="tools-top">
        <MapViewKeys
          value={logOpen ? 'log' : (openView ?? 'layers')}
          onchange={turnTo}
        >
          {#snippet hide()}
            <button
              bind:this={hidePanel}
              type="button"
              class="quiet-button hide"
              aria-controls="map-tools"
              aria-expanded="true"
              data-map-panel-hide
              onclick={() => void togglePanel(false)}
              ><PanelLeftClose aria-hidden="true" size={15} />Hide</button
            >
          {/snippet}
        </MapViewKeys>
      </div>
      {#if logOpen}
        <FlightLog
          log={flightLog}
          {trips}
          {planned}
          view={logView}
          trip={tripOpen}
          plan={planOpen}
          {picked}
          ongo={goInLog}
          onpick={pickFromList}
          onwhole={phase === 'ready' ? () => showAll() : undefined}
        />
      {:else if exploring}
        <ExploringViewPanel
          view={exploring}
          {flown}
          where={life.where}
          visitor={life.visitor}
          {span}
          off={exploringOff}
          {picked}
          onspan={turnToSpan}
          onswitch={switchSign}
          onpick={pickFromList}
        >
          {#snippet camera()}
            <div class="camera in-a-row" role="group" aria-label="Map camera">
              {#if flown.found?.way.length}
                <button
                  type="button"
                  class="quiet-button"
                  data-map-camera="way"
                  disabled={phase !== 'ready'}
                  onclick={() => lookAt('all')}>All of it</button
                >
              {/if}
              {@render whereIAm()}
              {@render wholeGalaxy()}
            </div>
          {/snippet}
        </ExploringViewPanel>
      {:else if toHaul}
        <HaulingViewPanel
          view={toHaul}
          {hauling}
          where={life.where}
          {buying}
          haulHref={haulHref ?? resolve('/build/haul')}
          gone={buyingGone}
          off={haulingOff}
          {picked}
          onswitch={switchSign}
          onpick={pickFromList}
        >
          {#snippet camera()}
            <div class="camera in-a-row" role="group" aria-label="Map camera">
              {#if toHaul.aim}
                <button
                  type="button"
                  class="quiet-button"
                  data-map-camera="stops"
                  disabled={phase !== 'ready'}
                  onclick={() => lookAt('all')}
                  >{toHaul.next.length ? 'All stops' : 'All of it'}</button
                >
              {/if}
              {@render whereIAm()}
              {@render wholeGalaxy()}
            </div>
          {/snippet}
        </HaulingViewPanel>
      {:else if claimable}
        <ColoniesViewPanel
          view={claimable}
          {claiming}
          colonies={myColonies}
          off={coloniesOff}
          {picked}
          onswitch={switchSign}
          onpick={pickFromList}
        >
          {#snippet camera()}
            <div class="camera in-a-row" role="group" aria-label="Map camera">
              {#if claimable.aim}
                <button
                  type="button"
                  class="quiet-button"
                  data-map-camera="chain"
                  disabled={phase !== 'ready'}
                  onclick={() => lookAt('all')}
                  >{claimable.whole ? 'Newest chain' : 'All of it'}</button
                >
              {/if}
              {#if claimable.whole}
                <button
                  type="button"
                  class="quiet-button"
                  data-map-camera="whole"
                  disabled={phase !== 'ready'}
                  onclick={() => lookAt('whole')}>All of it</button
                >
              {/if}
              {#if !claimable.whole}{@render whereIAm()}{/if}
              {@render wholeGalaxy()}
            </div>
          {/snippet}
        </ColoniesViewPanel>
      {:else if lifeView}
        <ExobiologyViewPanel
          view={lifeView}
          {life}
          off={signsOff}
          {picked}
          targetsGone={targetsGone && !lifeTargets.stops.length}
          foundFor={targetsFoundFor}
          onswitch={switchSign}
          onpick={pickFromList}
        >
          {#snippet camera()}
            <div class="camera in-a-row" role="group" aria-label="Map camera">
              {#if lifeView.next.length}
                <button
                  type="button"
                  class="quiet-button"
                  data-map-camera="targets"
                  disabled={phase !== 'ready'}
                  onclick={() => lookAt('all')}>All targets</button
                >
              {/if}
              {@render whereIAm()}
              {@render wholeGalaxy()}
            </div>
          {/snippet}
        </ExobiologyViewPanel>
      {:else}
        <section aria-labelledby="map-go-title">
          <h2 id="map-go-title">Go to a system</h2>
          <SystemSearchBox
            bind:query={typed}
            onchoose={goToSystem}
            onemptied={() => {}}
          />
          <div class="camera" role="group" aria-label="Map camera">
            {#if chosen}
              <button
                type="button"
                class="quiet-button"
                data-map-camera="chosen"
                disabled={phase !== 'ready'}
                onclick={() => {
                  if (onPhone()) panelOpen = false;
                  galaxyMap?.centre();
                }}>Centre on {chosen.name}</button
              >
            {/if}
            {#if buyingAim}
              <button
                type="button"
                class="quiet-button"
                data-map-camera="stops"
                disabled={phase !== 'ready'}
                onclick={() => showAll(handed!.search)}>All stops</button
              >
            {/if}
            {#if targetsAim}
              <button
                type="button"
                class="quiet-button"
                data-map-camera="targets"
                disabled={phase !== 'ready'}
                onclick={() => showAll(TARGETS_ON_MAP)}>All targets</button
              >
            {/if}
            {#if resultsAim}
              <button
                type="button"
                class="quiet-button"
                data-map-camera="results"
                disabled={phase !== 'ready'}
                onclick={() => showAll()}>All results</button
              >
            {/if}
            {#if own && own.id64 !== id}
              <button
                type="button"
                class="quiet-button"
                data-map-camera="me"
                disabled={phase !== 'ready'}
                onclick={() => choose(own)}>Where I am</button
              >
            {/if}
            {@render wholeGalaxy()}
          </div>
        </section>

        {#if buyingGone}
          <p class="layer-status take-care" role="status" data-buying-gone>
            The stations from Haul are no longer kept in this tab.
            <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- whereToBuyHref resolves it -->
            <a href={haulHref}>Open Where to buy</a> and press Show on map again.
          </p>
        {/if}

        {#if targetsGone}
          <p class="layer-status take-care" role="status" data-targets-gone>
            The targets are no longer kept in this tab.
            <a href={resolve('/exobiology')}>Open Exobiology</a> and press Show on
            map again.
          </p>
        {/if}

        {#snippet retry(again: () => unknown)}
          · <button type="button" onclick={() => again()}>Try again</button>
        {/snippet}
        {#snippet signedOutHint()}
          {#if !$auth.loading && !$auth.authenticated && !$auth.error}
            <p class="layer-status signed-out" data-map-signed-out>
              <a href={resolve('/account')}>Sign in</a> to see your colonies, your
              carriers and where you’ve been.
            </p>
          {/if}
        {/snippet}
        {#snippet status(layer: MapLayerId, words: string)}
          {#if layer === 'me'}
            {#each myPlace.unknown as { what, todo } (what)}
              <p class="layer-status" data-map-status="me-unknown">
                <span role="status">{what}</span>
                <Term label="What to do" help={todo} />
              </p>
            {/each}
            {#if myPlace.missing}
              <p class="layer-status" role="status" data-map-status="me">
                {myPlace.missing}
              </p>
            {/if}
          {:else if layer === 'colonies' || layer === 'planned'}
            {#if on[layer]}
              {#if layer === 'colonies' && myColonies.commanders.length > 1}
                <div class="whose">
                  <CommanderSwitch commanders={myColonies.commanders} />
                </div>
              {/if}
              <p class="layer-status" role="status" data-map-status={layer}>
                {#if myColonies.state === 'error'}
                  {myColonies.notReady
                    ? 'Not ready on this site yet'
                    : 'Could not be read just now'}
                  {@render retry(myColonies.retry)}
                {:else if myColonies.state === 'loading'}
                  Reading your colonies…
                {:else if layer === 'colonies' && myColonies.picked && myColonies.every?.length && !mapData.colonies?.length}
                  None of your colonies is {myColonies.picked.commander_name}'s.
                {:else if layer === 'colonies' && !mapData.colonies?.length}
                  None known yet. In EDMC, press Send past journals in the
                  ED-Finder plugin once.
                {:else}
                  {words}
                {/if}
                {#if layer === 'colonies' && mapData.colonies?.length}
                  · <Term label="Good to know" help={COLONIES_LIMITS} />
                {/if}
              </p>
              {#if layer === 'colonies' && myColonies.notKnown > 0}
                <p class="layer-status take-care" data-map-whose-not-known>
                  {notKnownText(myColonies.notKnown)}
                </p>
              {/if}
              {#if layer === 'colonies' && !myColonies.claimsKnown && mapData.colonies?.length}
                <p class="layer-status take-care" data-map-claims-unknown>
                  This may include other commanders’ systems. To fix it, press
                  Send past journals in the plugin once.
                </p>
              {/if}
              {#if layer === 'colonies' && nowhere.length}
                <ul
                  class="nowhere"
                  aria-label="Colonies that are not on the map"
                >
                  {#each nowhere as colony (colony.id64)}
                    <li>
                      {colony.name}<CopyText text={colony.name} />
                      <span
                        >{colonyNote(colony)} · not on the map: we do not know where
                        it is</span
                      >
                    </li>
                  {/each}
                </ul>
              {/if}
            {/if}
          {:else if layer === 'buying'}
            {#if on.buying && buying && haulHref}
              <WhereToBuyList
                {buying}
                {haulHref}
                {picked}
                onpick={pickFromList}
              />
            {/if}
          {:else if layer === 'bookmarks'}
            {#if on.bookmarks}
              <p class="layer-status" role="status" data-map-status="bookmarks">
                {#if myNotes.state === 'error'}
                  Could not be read just now
                  {@render retry(myNotes.retry)}
                {:else if myNotes.state === 'not-ready'}
                  Not ready on this site yet
                {:else if myNotes.state === 'loading'}
                  Reading your bookmarks…
                {:else if !bookmarks?.length}
                  None yet. Press Bookmark on a system’s page.
                {/if}
              </p>
              {#if noPlace.length}
                <ul
                  class="nowhere"
                  aria-label="Bookmarks that are not on the map"
                >
                  {#each noPlace as one (one.id64)}
                    <li>
                      {one.name}<CopyText text={one.name} />
                      <span>Not on the map: we do not know where it is</span>
                    </li>
                  {/each}
                </ul>
              {/if}
            {/if}
          {:else if layer === 'carriers'}
            {#if on.carriers}
              <p class="layer-status" role="status" data-map-status="carriers">
                {#if myCarriers.state === 'error'}
                  Could not be read just now
                  {@render retry(myCarriers.retry)}
                {:else if myCarriers.state === 'loading'}
                  Looking for your carriers…
                {:else if myCarriers.state === 'not-ready'}
                  Not ready on this site yet
                {:else if !mapData.carriers?.length}
                  None known yet. Open Carrier Management in the game with EDMC
                  running.
                {/if}
              </p>
              {#if offTheMap.length}
                <ul
                  class="nowhere"
                  aria-label="Carriers that are not on the map"
                >
                  {#each offTheMap as carrier (carrier.id)}
                    <li>
                      {#if carrier.system}
                        {carrier.system}<CopyText text={carrier.system} />
                        <span
                          >{[carrier.name, carrier.seen, carrier.jump]
                            .filter((part) => part)
                            .join(' · ')} · not on the map: we do not know where it
                          is</span
                        >
                      {:else}
                        {carrier.name}
                        <span>Not seen yet. Dock at it with EDMC running.</span>
                      {/if}
                    </li>
                  {/each}
                </ul>
              {/if}
            {/if}
          {:else if layer === 'been'}
            {#if on.been}
              <p class="layer-status" role="status" data-map-status="been">
                {#if beenHere.state === 'error'}
                  Your journals could not be read just now
                  {@render retry(beenHere.retry)}
                {:else if starsOnTheWay || beenHere.state === 'loading'}
                  Reading your journals…
                {:else if beenHere.state === 'nothing'}
                  Choose a system, or search in Find first.
                {:else if beenHere.here?.been.size === 0}
                  None of these is in the journals you have uploaded.
                  <a href={resolve('/account')}>Upload journals</a>
                {:else}
                  {words}
                {/if}
              </p>
            {/if}
          {:else if layer === 'journeys'}
            <p
              class="layer-status"
              role="status"
              aria-label="My journeys"
              data-commander-history-count={myJourneys.state === 'ready'
                ? myJourneys.count
                : 0}
              data-commander-history-state={myJourneys.state}
            >
              {#if myJourneys.state === 'checking'}
                Checking your sign-in…
              {:else if myJourneys.state === 'auth-error'}
                Your sign-in could not be checked · <button
                  type="button"
                  onclick={() => void auth.bootstrap()}>Try again</button
                >
              {:else if myJourneys.state === 'signed-out'}
                <a href={resolve('/account')}
                  >Sign in and import your journals</a
                >
              {:else if myJourneys.state === 'summary-error'}
                Your journals could not be read just now · <button
                  type="button"
                  onclick={() => myJourneys.retrySummary()}>Try again</button
                >
              {:else if myJourneys.state === 'off'}
                My journeys hidden
              {:else if myJourneys.state === 'no-journals'}
                No imported journals yet
              {:else if myJourneys.state === 'loading'}
                Reading your journals…
              {:else if myJourneys.state === 'error'}
                Your journeys could not be read just now · <button
                  type="button"
                  onclick={() => myJourneys.retryVisits()}>Try again</button
                >
              {:else if myJourneys.state === 'empty'}
                No travel in your imported journals yet
              {:else}
                {counted(
                  myJourneys.count,
                  'visited system',
                )}{myJourneys.truncated
                  ? ' · your most recent'
                  : ''}{myJourneys.haveLines
                  ? ` · ${JOURNEY_LINES_IN_SHORT}`
                  : ''}
              {/if}
            </p>
            {#if $auth.authenticated}
              <button
                type="button"
                class="secondary-button day-by-day"
                data-map-day-by-day
                onclick={() => turnTo('log')}
                ><Route aria-hidden="true" size={15} /> Flight log, a day at a time</button
              >
            {/if}
          {:else if layer === 'stars'}
            <p
              class="layer-status selection-status"
              role="status"
              data-map-showing={showing?.chosen.id64 ?? ''}
              data-map-stars={showing?.starsState ?? ''}
            >
              {#if phase === 'failed'}
                The galaxy map could not start on this device.
              {:else if chosenSystem.lookingUp}
                Looking up the system…
              {:else if chosenSystem.nowhere}
                We do not know where {chosenSystem.name} is, so it cannot be shown.
              {:else if on.stars}
                {words}
              {/if}
              {#if phase !== 'failed' && on.stars && showing?.starsState === 'failed'}
                · <button
                  type="button"
                  onclick={() => chosenSystem.retryStars()}>Try again</button
                >
              {/if}
            </p>
          {:else if words}
            <p class="layer-status">{words}</p>
          {/if}
        {/snippet}
        <MapLayersPanel
          data={mapData}
          {on}
          {hidden}
          signedIn={$auth.authenticated}
          {signedOutHint}
          {trouble}
          {status}
          onswitch={switchLayer}
          onhide={hideGroup}
          onpick={pickFromList}
        />
      {/if}
    </aside>

    <section
      class="kit-panel map-window"
      aria-label={chosenSystem.name
        ? `${chosenSystem.name} · Galaxy map`
        : 'Galaxy map'}
      inert={panelOpen && onPhone()}
    >
      <GalaxyMap
        bind:this={galaxyMap}
        bind:phase
        {content}
        {aim}
        looks={on}
        marks={view?.marks ?? null}
        {picked}
        hidden={new Set(hidden)}
        {resume}
        onLeave={rememberMapLeftAt}
        onPick={(id64) => (picked = id64)}
      >
        {#snippet over()}
          {#if !panelOpen}
            {#if !logOpen && !pickedSystem}
              <div class="on-phone" data-over-map>
                <MapViewKeys
                  value={openView ?? 'layers'}
                  whole={false}
                  onchange={turnTo}
                />
              </div>
            {/if}
            <div class="show-panel" data-over-map>
              <button
                bind:this={showPanel}
                type="button"
                class="quiet-button show"
                aria-controls="map-tools"
                aria-expanded="false"
                data-map-panel-show
                onclick={() => {
                  if (!inView) turnTo('layers');
                  void togglePanel(true);
                }}
                ><Layers aria-hidden="true" size={15} />
                {inView ? 'Key and list' : 'Search and layers'}</button
              >
              <button
                bind:this={showLog}
                type="button"
                class="quiet-button show"
                aria-controls="map-tools"
                aria-expanded="false"
                data-map-log-show
                onclick={() => {
                  turnTo('log');
                  void togglePanel(true);
                }}><Route aria-hidden="true" size={15} /> Flight log</button
              >
            </div>
          {/if}
          {#if pickedSystem}
            <div class="card-place">
              <MapSystemCard
                system={pickedSystem}
                from={measuredFrom}
                facts={cardFacts}
                stops={cardStops}
                search={kept?.search ?? null}
                haul={myColonies.every?.some(
                  (one) => one.id64 === pickedSystem.id64 && isInHaul(one),
                ) ||
                  (toHaul !== null &&
                    hauling.builds?.some(
                      (one) => one.system_id64 === pickedSystem.id64,
                    ))}
                claim={claimAsked
                  ? claiming.line(pickedSystem.id64)
                  : claims.line(pickedSystem.id64)}
                note={myNotes.of(pickedSystem.id64)}
                onaround={pickedSystem.id64 === id ||
                !(on.stars || mapData.been)
                  ? undefined
                  : () => choose(pickedSystem)}
                onclose={closeCard}
              >
                {#snippet parts()}
                  {#if toHaul}
                    {@const lines = toHaul.lines.get(pickedSystem.id64) ?? []}
                    {#if lines.length}
                      <section aria-label="Hauling" data-card-part="hauling">
                        <CardLineList {lines} />
                      </section>
                    {/if}
                  {/if}
                  {#if claimable}
                    <ColonyCardParts
                      name={pickedSystem.name}
                      lines={claimable.lines.get(pickedSystem.id64) ?? []}
                      opens={claiming.opens}
                    />
                  {/if}
                  <MapCardParts
                    system={pickedSystem}
                    lines={(claimable || toHaul
                      ? null
                      : view?.lines.get(pickedSystem.id64)) ?? []}
                    {answers}
                    whose={life.where.whose}
                    told={cardFacts}
                  />
                {/snippet}
                {#snippet first()}
                  {@const line = claimable && claiming.line(pickedSystem.id64)}
                  {#if line?.tone === 'yes' && line.seller && line.inReach}
                    <GoAndClaim
                      system={line.inReach}
                      name={pickedSystem.name}
                      seller={line.seller}
                      commander={line.commander}
                      main
                    />
                  {/if}
                {/snippet}
                {#snippet more()}
                  <NextInEdmc
                    stop={{
                      system_id64: pickedSystem.id64,
                      system: pickedSystem.name,
                      ...(pickedFor ? { words: pickedFor } : {}),
                    }}
                  />
                  {#if !plan?.stops.some((one) => one.system_id64 === pickedSystem.id64)}
                    <AddToTrip
                      stops={[
                        {
                          system_id64: pickedSystem.id64,
                          system: pickedSystem.name,
                          words: pickedFor,
                        },
                      ]}
                      into={planOpen}
                      trips={planned}
                      button="secondary-button"
                    />
                  {/if}
                {/snippet}
              </MapSystemCard>
            </div>
          {/if}
        {/snippet}
      </GalaxyMap>
    </section>
  </div>
</main>

<style>
  /* The map takes all the window has below the site's header, and on a phone
     above the menu at its foot. */
  :global(#main-content:has(> .map-page)) {
    display: flex;
    flex-direction: column;
    height: calc(100dvh - var(--phone-foot));
    min-height: 34rem;
  }
  .map-page {
    display: flex;
    flex: 1;
    flex-direction: column;
    width: min(100rem, calc(100% - 2rem));
    min-height: 0;
    margin-inline: auto;
    padding: 0 0 1rem;
  }
  .map-stage {
    position: relative;
    display: grid;
    flex: 1;
    /* Four keys beside one another at its top, in either look. */
    grid-template-columns: 22.25rem minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    gap: 1rem;
    min-width: 0;
    min-height: 0;
  }
  /* A line of the log has a time, a star and what was done there. */
  .map-stage.with-log {
    grid-template-columns: 24.5rem minmax(0, 1fr);
  }
  .map-stage.panel-hidden {
    grid-template-columns: minmax(0, 1fr);
  }
  .map-tools {
    /* What a copy button says to a screen reader stays inside its scroll. */
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 1rem;
    min-height: 0;
    padding: 0.8rem 0.9rem;
    overflow: auto;
    scrollbar-width: thin;
  }
  .map-tools[hidden] {
    display: none;
  }
  .hide,
  .show {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    min-height: 2.1rem;
    margin: 0;
    padding: 0.3rem 0.75rem;
    font-size: 0.8rem;
  }
  /* At a desk every layer is in the window without scrolling. */
  .tools-top {
    margin-bottom: -0.45rem;
  }
  .tools-top .hide {
    min-height: 1.75rem;
    padding-block: 0.15rem;
  }
  .map-tools h2 {
    margin: 0 0 0.45rem;
    font-size: 1.25rem;
    line-height: 1.25;
  }
  .camera {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    margin-top: 0.5rem;
  }
  .camera button {
    max-width: 100%;
    padding: 0.3rem 0.7rem;
    overflow: hidden;
    font-size: 0.78rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* Three on one line, in both looks. */
  .camera.in-a-row button {
    padding-inline: 0.45rem;
  }
  .camera button:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
  .whose {
    margin: 0.35rem 0;
  }
  .layer-status {
    min-height: 0;
    margin: 0;
    padding: 0;
    border: 0;
    color: var(--text-muted);
    font-size: 0.8rem;
    line-height: 1.45;
  }
  .signed-out {
    padding: 0 0.75rem 0.6rem;
  }
  .take-care {
    color: var(--warn);
  }
  /* None of the panel's parts gives way: the panel scrolls. */
  .map-tools > :global(*) {
    flex: none;
  }
  .nowhere {
    margin: 0.3rem 0 0;
    padding: 0;
    list-style: none;
    font-size: 0.82rem;
  }
  .nowhere span {
    display: block;
    color: var(--text-muted);
    font-size: 0.76rem;
  }
  .layer-status a {
    text-decoration: underline;
  }
  .map-window {
    position: relative;
    display: flex;
    min-width: 0;
    min-height: 0;
    padding: 0.35rem;
  }
  .show-panel {
    position: absolute;
    top: 0.75rem;
    left: 0.75rem;
    z-index: 3;
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
  /* The keys of the views lie over the map's foot where the panel is not beside it. */
  .on-phone {
    display: none;
  }
  .day-by-day {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    min-height: 2.1rem;
    margin: 0.5rem 0 0;
    padding: 0.3rem 0.75rem;
    font-size: 0.8rem;
  }
  [data-card-part='hauling'] {
    margin-top: 0.7rem;
  }
  /* Only the card itself takes presses: the rest is the map's. */
  .card-place {
    position: absolute;
    top: 0.75rem;
    right: 0.75rem;
    bottom: 0.75rem;
    left: 0.75rem;
    z-index: 3;
    display: flex;
    align-items: flex-start;
    justify-content: flex-end;
    pointer-events: none;
  }
  .card-place > :global(*) {
    pointer-events: auto;
  }
  @media (max-width: 56.25rem) {
    .map-page {
      width: calc(100% - 1rem);
      padding-bottom: 0.5rem;
    }
    /* The map has little enough room: its header stays one short row. */
    .map-page :global(.kit-page-header) {
      flex-wrap: nowrap;
      padding-block: 0.4rem 0.6rem;
    }
    .map-page :global(.kit-page-header > *) {
      flex: 0 1 auto;
    }
    .map-page :global(.kit-page-header > .actions) {
      flex: none;
      margin-left: auto;
    }
    .map-page :global(.kit-key.main) {
      min-height: 2.4rem;
      padding-inline: 0.8rem;
      font-size: 0.85rem;
    }
    .map-stage,
    .map-stage.with-log,
    .map-stage.panel-hidden {
      grid-template-columns: minmax(0, 1fr);
    }
    /* Over the map, which keeps its size behind it. */
    .map-tools {
      position: absolute;
      inset: 0;
      z-index: 5;
    }
    .on-phone {
      position: absolute;
      right: 0.75rem;
      bottom: 0.75rem;
      left: 0.75rem;
      z-index: 3;
      display: block;
      max-width: 20rem;
      margin-inline: auto;
      border-radius: var(--radius);
      background: var(--panel);
    }
    /* Under the middle, which is where the map puts the system. */
    .card-place {
      /* Clear of the buttons that open the panel. */
      top: 3.25rem;
      bottom: 0.5rem;
      align-items: flex-end;
      right: 0.5rem;
      left: 0.5rem;
    }
  }
</style>
