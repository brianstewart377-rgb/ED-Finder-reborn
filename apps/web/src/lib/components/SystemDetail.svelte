<script lang="ts">
  import { figure } from '$lib/words/figures';
  import { landingWords } from '$lib/words/landing';
  import { onDay } from '$lib/words/on-day';
  import { createQuery } from '@tanstack/svelte-query';
  import { tick, untrack, type Snippet } from 'svelte';
  import {
    ApiError,
    getHaulSites,
    getPopulationSince,
    getSystem,
    getSystemFactions,
    getSystemFirsts,
    getSystemPorts,
    listV3PlanBodies,
    type SystemDetailBody,
    type SystemDetailRing,
    type SystemDetailStation,
  } from '$lib/api/client';
  import { queryKeys } from '$lib/api/query';
  import { signInEnded, whileOpen } from '$lib/api/while-open';
  import { auth } from '$lib/auth/auth';
  import type { Id64 } from '$lib/domain/id64';
  import { starsAndPlanets } from '$lib/domain/stars-and-planets';
  import {
    bodyTypeLabel,
    stellarClassification,
  } from '$lib/spatial/system-scene';
  import {
    percent as inPercent,
    standing,
  } from '$lib/features/factions/factions';
  import { peopleSince } from '$lib/features/factions/people';
  import PopulationSince from '$lib/features/factions/PopulationSince.svelte';
  import SystemFactions from '$lib/features/factions/SystemFactions.svelte';
  import NotesPanel from '$lib/features/notes/NotesPanel.svelte';
  import StationSeen from '$lib/features/ports/StationSeen.svelte';
  import SystemPeople from '$lib/features/ports/SystemPeople.svelte';
  import { createMyColoniesAnswer } from '$lib/features/claims/can-claim.svelte';
  import { percentDone } from '$lib/features/haul/haul';
  import { countedSlots } from '$lib/features/plan/counted-slots';
  import { HAUL_SITES_KEY } from '$lib/features/plan/haul-sites';
  import { findPlannerProject } from '$lib/features/plan/model';
  import { systemOverviews } from '$lib/features/plan/overview';
  import { SNAPSHOT_SOL_ID64 } from '$lib/persistence/storage';
  import { colonyProjects } from '$lib/persistence/stores';
  import {
    LIFE_ID,
    lifeComesFirst,
    lifeOfBody,
  } from '$lib/features/exobiology/system-life';
  import { createSystemLife } from '$lib/features/exobiology/system-life.svelte';
  import SystemLife from '$lib/features/exobiology/SystemLife.svelte';
  import { createOnPhone } from '$lib/components/kit/on-phone.svelte';
  import { portsFor } from '$lib/features/explore/already-for';
  import PassOn from '$lib/features/explore/PassOn.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import { windowRem } from '$lib/look/window-width';
  import SystemMap from '$lib/system-map/SystemMap.svelte';
  import SystemMapLegend from '$lib/system-map/SystemMapLegend.svelte';
  import { buildTree, inOrder, systemFromDetail } from '$lib/system-map/tree';
  import {
    builtHere,
    groundSlotsInWords,
    orbitsInWords,
    placedInWords,
    notPlacedInWords,
    stationInWords,
  } from '$lib/system-map/words';
  import { apart } from '$lib/spatial/apart';
  import CopyText from './CopyText.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import Nothing from '$lib/components/kit/Nothing.svelte';
  import { awayText, createMyPlaces } from './system-from-me.svelte';
  import { livedIn } from './system-lived';
  import SystemGlance from './SystemGlance.svelte';
  import YourHistory from './YourHistory.svelte';
  import {
    doneInWords,
    doneMark,
    firstsInWords,
    firstsMark,
    firstsOf,
    NOT_IN_JOURNALS,
  } from './journal-firsts';
  import { INSPECT_TABS, type InspectTab } from './inspect-tabs';
  import BodyName from './BodyName.svelte';
  import SystemEconomies from './SystemEconomies.svelte';
  import SourcesFreshness from './SourcesFreshness.svelte';
  import {
    AVAILABILITY_LABELS,
    type FactsSourceState,
  } from './source-freshness';
  import {
    bodySignalSummary,
    hotspotSummary,
    isFleetCarrier,
    percent,
    titleFromCode,
  } from './system-detail-format';

  let {
    id64,
    headingId = 'system-detail-title',
    autofocusHeading = false,
    tab = 'overview',
    onTabChange,
    actions,
    stands,
  } = $props<{
    id64: Id64;
    headingId?: string;
    autofocusHeading?: boolean;
    tab?: InspectTab;
    onTabChange?: (tab: InspectTab) => void;
    /** Where to go from here, at the right of the name. */
    actions?: Snippet;
    /** The line under the name, given the name. */
    stands?: Snippet<[string]>;
  }>();
  const tabId = $props.id();
  let tablist = $state<HTMLDivElement>();
  let overviewPanel = $state<HTMLDivElement>();
  let bodiesPanel = $state<HTMLDivElement>();
  let stationsPanel = $state<HTMLDivElement>();
  let factionsPanel = $state<HTMLDivElement>();

  // The Bodies tab is at least as tall as the window below its tabs (the
  // styles below), and the map takes all of that which the map's buttons and
  // the key under it leave. Only where the list stands beside the map; below that width the
  // list goes under it.
  const MAP_LEAST_PX = 352;
  // The widest window in which app.css puts the list under the map.
  const UNDER_IT_REM = 62.5;
  let mapHeight = $state<number | null>(null);
  function fitMap(): void {
    if (tab !== 'bodies' || !bodiesPanel) return;
    const stage = bodiesPanel.querySelector<HTMLElement>('.system-map-stage');
    const section = bodiesPanel.querySelector<HTMLElement>('.system-map-panel');
    const key =
      bodiesPanel.querySelector<HTMLDetailsElement>('.system-map-key');
    // An open key is read below the map: the map keeps its height.
    if (!stage || !section || key?.open) return;
    if (windowRem() <= UNDER_IT_REM) {
      if (mapHeight !== null) mapHeight = null;
      return;
    }
    const panel = bodiesPanel.getBoundingClientRect();
    const box = stage.getBoundingClientRect();
    // From the top of the tab's content to the map, and from the map to the
    // foot of the key.
    const above = box.top - panel.top;
    const below = section.getBoundingClientRect().bottom - box.bottom;
    const style = getComputedStyle(bodiesPanel);
    // Its least height, not the one it has, which grows with the map.
    const least = parseFloat(style.minHeight);
    if (Number.isNaN(least)) return;
    const room = least - above - below - (parseFloat(style.paddingBottom) || 0);
    const next = Math.max(MAP_LEAST_PX, Math.floor(room));
    // A pixel or two either way is not worth a new layout, and could
    // otherwise go back and forth for ever.
    if (mapHeight === null || Math.abs(next - mapHeight) > 2) mapHeight = next;
  }
  $effect(() => {
    // Measured again for a new map, which can come after the tab is drawn.
    if (tab !== 'bodies' || !bodiesPanel || !mapTree) return;
    // Measured when the tab, the map's section or the window changes size;
    // never as part of this effect, which would then hang on the height it
    // sets. A size seen by the watcher is measured at the next frame, so
    // the browser is not asked for a new layout while it reports one.
    let frame = 0;
    const watch = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fitMap);
    });
    watch.observe(bodiesPanel);
    const section = bodiesPanel.querySelector('.system-map-panel');
    if (section) watch.observe(section);
    window.addEventListener('resize', fitMap);
    untrack(fitMap);
    return () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
      window.removeEventListener('resize', fitMap);
    };
  });

  function focusTab(next: InspectTab): void {
    tablist
      ?.querySelector<HTMLButtonElement>(`[data-inspect-tab="${next}"]`)
      ?.focus({ preventScroll: true });
  }

  function activateTab(next: InspectTab): void {
    // Focus before hiding the outgoing panel, including pointer activation in
    // browsers that do not focus buttons on click.
    focusTab(next);
    if (tab === next) return;
    tab = next;
    onTabChange?.(next);
  }

  function navigateTabs(event: KeyboardEvent, current: InspectTab): void {
    const index = INSPECT_TABS.findIndex((item) => item.value === current);
    let next: number;
    switch (event.key) {
      case 'ArrowRight':
        next = (index + 1) % INSPECT_TABS.length;
        break;
      case 'ArrowLeft':
        next = (index + INSPECT_TABS.length - 1) % INSPECT_TABS.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = INSPECT_TABS.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    activateTab(INSPECT_TABS[next].value);
  }

  $effect.pre(() => {
    const active = tab;
    // URL/history changes can hide a panel while focus is still inside it.
    const focused = document.activeElement;
    const panels = {
      overview: overviewPanel,
      bodies: bodiesPanel,
      stations: stationsPanel,
      factions: factionsPanel,
    };
    for (const item of INSPECT_TABS) {
      if (item.value !== active && panels[item.value]?.contains(focused)) {
        focusTab(active);
        break;
      }
    }
  });

  let heading = $state<HTMLHeadingElement>();
  let lastFocusedId: Id64 | null = null;
  let selection = $state<{
    systemId: Id64;
    bodyKey: string;
    name: string;
  }>();
  const selectionAnnouncement = $derived(
    selection && selection.systemId === id64
      ? `Selected ${selection.name}`
      : '',
  );
  let factsSource = $state<FactsSourceState | null>(null);
  const currentFactsSource = $derived(
    factsSource?.id64 === id64 ? factsSource : null,
  );

  function updateFactsSource(source: FactsSourceState): void {
    if (source.id64 === id64) factsSource = source;
  }

  const detail = createQuery(() => ({
    queryKey: queryKeys.system(id64),
    queryFn: ({ signal }) => getSystem(id64, signal),
    retry: (failureCount, error) =>
      !(error instanceof ApiError && isAbsent(error.status)) &&
      failureCount < 1,
  }));
  // A selection belongs to one system. Guard every consumer before any
  // render, including while the query is switching to the next system.
  const selectedBodyKey = $derived(
    selection && selection.systemId === id64 && detail.data?.id64 === id64
      ? selection.bodyKey
      : undefined,
  );
  // 404: no such system in the published catalogue. 422: an id64 beyond the
  // catalogue's signed 64-bit key space, which therefore cannot exist there.
  function isAbsent(status: number): boolean {
    return status === 404 || status === 422;
  }
  const notFound = $derived(
    detail.error instanceof ApiError && isAbsent(detail.error.status),
  );
  const coordinates = $derived.by(() => {
    if (!detail.data) return null;
    const { x, y, z } = detail.data;
    if (x == null || y == null || z == null) return AVAILABILITY_LABELS.unknown;
    return `${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)} ly`;
  });
  const places = createMyPlaces();
  /** What lives here, for one who is signed in: the site knows of no planet's
   * life for anybody else. */
  const life = createSystemLife(() => String(id64));
  const onPhone = createOnPhone();
  const lifeAt = (bodyKey: string): string | null =>
    life.life ? lifeOfBody(life.life, bodyKey) : null;
  /** From them and their carriers, and always from Sol: with nothing known of
   * them, it is all there is to say. */
  const away = $derived.by(() => {
    if (!detail.data) return [];
    const { x, y, z } = detail.data;
    if (x == null || y == null || z == null) return [];
    const place = { x, y, z };
    return [
      ...places.awayFrom(place),
      ...(id64 === SNAPSHOT_SOL_ID64
        ? []
        : [
            {
              from: 'Sol',
              ly: apart(place, { x: 0, y: 0, z: 0 }),
              where: `Its place on the galaxy map: ${coordinates}`,
            },
          ]),
    ];
  });
  const knownBodies = $derived(
    starsAndPlanets(detail.data?.bodies ?? []).length,
  );
  /** Only where some are missing: how many there are is said above. The source's
   * own total can lag behind the bodies actually loaded, which is no gap. */
  const bodiesMissing = $derived.by(() => {
    const total = detail.data?.sourceBodyCount;
    return total != null && knownBodies < total
      ? `${integer(knownBodies)} of ${integer(total)} known`
      : null;
  });
  const planets = $derived(
    (detail.data?.bodies ?? []).filter((body) => body.bodyType === 'planet'),
  );
  const gasGiants = $derived(
    planets.filter((body) => /gas giant/iu.test(body.bodyClass ?? '')).length,
  );
  const withRings = $derived(
    planets.filter((body) => body.rings.some((ring) => ring.kind === 'RING'))
      .length,
  );
  const catalogueUpdated = $derived.by(() => {
    const value = detail.data?.sourceUpdatedAt;
    if (!value) return null;
    return Number.isNaN(Date.parse(value)) ? null : onDay(value);
  });
  /** Whose journals, colonies and plans are asked for; null: signed out. */
  const accountId = $derived(
    $auth.authenticated ? ($auth.user?.account_id ?? null) : null,
  );
  // Busy systems can hold dozens of fleet carriers, and the catalogue only has
  // a snapshot of where they were, so they sit behind a toggle.
  const ports = $derived(
    (detail.data?.stations ?? []).filter(
      (station) => !isFleetCarrier(station.stationType),
    ),
  );
  const carriers = $derived(
    (detail.data?.stations ?? []).filter((station) =>
      isFleetCarrier(station.stationType),
    ),
  );

  // Whether it is the member's own colony: their colonies are asked for by the
  // line under its name too.
  const colonies = createMyColoniesAnswer();
  const colony = $derived(
    colonies.data?.claims_known === true &&
      colonies.data.colonies.some((one) => one.system_id64 === String(id64)),
  );
  /** Somebody may live there: it has a station, or the member claimed it. */
  const mayBeLived = $derived(colony || ports.length > 0);
  // What the ports really are, as players last saw them: asked for once the
  // Stations tab is opened, and for the Overview where somebody may live there.
  // Until it comes, and without it if it fails, the tab has what the catalogue
  // says.
  const seenPorts = createQuery(() => ({
    queryKey: queryKeys.systemPorts(id64),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getSystemPorts(id64, signal),
    enabled: tab === 'stations' || (tab === 'overview' && mayBeLived),
    retry: false,
  }));
  const seen = $derived(
    seenPorts.data?.system_id64 === String(id64) ? seenPorts.data : null,
  );
  /** Ports players have docked at that the catalogue does not have yet. */
  const newPorts = $derived(
    (seen?.ports ?? []).filter(
      (port) =>
        port.market_id &&
        !detail.data?.stations.some(
          (station) => station.stationKey === port.market_id,
        ),
    ),
  );
  /** Every station of the tab, those being built last: nothing can be bought or
   * sold there yet. */
  const rows = $derived(
    [
      ...ports.map((station) => ({
        station,
        port: seen?.ports.find((one) => one.market_id === station.stationKey),
        name: station.name,
        key: station.stationKey,
      })),
      ...newPorts.map((port) => ({
        station: null,
        port,
        name: port.name,
        key: port.market_id!,
      })),
    ].toSorted(
      (one, other) =>
        Number(one.port?.building ?? false) -
        Number(other.port?.building ?? false),
    ),
  );
  const lived = $derived(livedIn(seen, colony));
  /** On a phone Life stands straight under the star, where nobody lives in the
   * system and there is life to sample: that is what a member opens its page
   * for from EDMC, and it was on the second screen. Not while it is still being
   * asked whether somebody lives there: it would move once that is known. */
  const lifeFirstNow = $derived(
    !(mayBeLived && seenPorts.isPending) &&
      lifeComesFirst(life.life, lived !== null),
  );
  /** The system it has stood first for on this visit. It stays there when the
   * last kind is sampled with the page open: the answer comes again as they
   * sample, and the panel they are reading must not leave for the bottom. */
  let stoodFirst = $state<Id64 | null>(null);
  $effect(() => {
    if (lifeFirstNow) stoodFirst = id64;
  });
  const lifeFirst = $derived(
    onPhone.current &&
      (lifeFirstNow || (stoodFirst === id64 && life.life !== null)),
  );
  // A link to "#life" (the Exobiology page has one) is followed once the answer
  // is there: it comes after the page, so the browser finds nothing to go to.
  let wentToLife = false;
  $effect(() => {
    if (wentToLife || !life.life || tab !== 'overview') return;
    if (typeof window === 'undefined' || window.location.hash !== `#${LIFE_ID}`)
      return;
    wentToLife = true;
    void tick().then(() =>
      document.getElementById(LIFE_ID)?.scrollIntoView({ block: 'start' }),
    );
  });
  // How many people live there, and since when: for who has the system.
  const people = createQuery(() => ({
    queryKey: queryKeys.populationSince(accountId ?? '', id64),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getPopulationSince(id64, signal),
    enabled: tab === 'overview' && accountId !== null && lived !== null,
    ...whileOpen({}),
    retry: false,
  }));
  const grown = $derived(accountId ? peopleSince(people.data) : null);
  // How far each site of theirs is, where one is being built.
  const sites = createQuery(() => ({
    queryKey: HAUL_SITES_KEY,
    queryFn: ({ signal }: { signal: AbortSignal }) => getHaulSites(signal),
    enabled: accountId !== null && colony,
    ...whileOpen({ haul: 30 }),
    retry: false,
  }));
  const progressOf = (marketId: string | null | undefined): number | null => {
    const site = colony
      ? sites.data?.sites.find((one) => String(one.market_id) === marketId)
      : undefined;
    return site?.state === 'building' ? percentDone(site.progress) : null;
  };
  /** How much of the member's plan stands, by the plan itself. */
  const built = $derived.by(() => {
    const plan = findPlannerProject($colonyProjects.value.state.projects, id64);
    const counts = plan && systemOverviews({ [plan.id]: plan }, [])[0]?.counts;
    return counts
      ? {
          complete: counts.complete,
          all: counts.complete + counts.building + counts.planned,
        }
      : null;
  });
  // Who runs it, for the Overview. The Factions tab asks; this only watches the
  // same answer.
  const factions = createQuery(() => ({
    queryKey: queryKeys.systemFactions(id64),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getSystemFactions(id64, signal),
    enabled: false,
  }));
  const ruler = $derived(standing(factions.data?.factions ?? []).controlling);
  // The builder's list of the same bodies adds each one's temperature and
  // predicted ground slots. It is asked for once the Bodies tab is opened;
  // the map is drawn without it until it comes, and without it if it fails.
  const planBodies = createQuery(() => ({
    queryKey: queryKeys.planBodies(String(id64)),
    queryFn: ({ signal }) => listV3PlanBodies(String(id64), signal),
    enabled: tab === 'bodies',
    retry: false,
  }));
  // What the signed-in member's own journals say of the system: their visits,
  // what they did at each body, and who was there first. Signed out, or if it
  // fails, nothing is said.
  const journalFirsts = createQuery(() => ({
    queryKey: queryKeys.journalFirsts(accountId ?? '', id64),
    queryFn: ({ signal }) => getSystemFirsts(String(id64), signal),
    enabled: accountId !== null,
    ...whileOpen({ flown: 60 }),
    retry: false,
  }));
  const history = $derived(
    accountId !== null &&
      !signInEnded(journalFirsts.error) &&
      journalFirsts.data?.system_id64 === String(id64)
      ? journalFirsts.data
      : null,
  );
  const firsts = $derived(history?.bodies ?? null);
  // The slots the member counted in the game and typed in Plan come before
  // what the site predicts.
  const counted = $derived(
    countedSlots($colonyProjects.value.state.projects, id64),
  );
  const mapTree = $derived.by(() => {
    const system = detail.data;
    if (!system || system.id64 !== id64) return null;
    const plan =
      planBodies.data?.system_id64 === String(id64) ? planBodies.data : null;
    return buildTree(
      systemFromDetail(system, plan, (key) => counted?.at(key).ground ?? null),
    );
  });
  /** The bodies as the map beside the list hangs them: a moon after its planet, a
   * step further in. */
  const listed = $derived.by(() => {
    const bodies = detail.data?.bodies ?? [];
    if (!mapTree) return bodies.map((body) => ({ body, depth: 0 }));
    const hung = inOrder(mapTree).flatMap(({ node, depth }) => {
      const body = bodies.find((one) => one.bodyKey === node.id);
      return body ? [{ body, depth }] : [];
    });
    return [
      ...hung,
      ...bodies
        .filter((body) => !hung.some((one) => one.body === body))
        .map((body) => ({ body, depth: 0 })),
    ];
  });
  const selectedBody = $derived(
    detail.data?.bodies.find((body) => body.bodyKey === selectedBodyKey) ??
      null,
  );
  const selectedLife = $derived(
    selectedBody ? lifeAt(selectedBody.bodyKey) : null,
  );
  const selectedNode = $derived(
    selectedBodyKey && mapTree
      ? (mapTree.nodes.get(selectedBodyKey) ?? null)
      : null,
  );
  /**
   * Bodies the map placed by their name or distance: our data gives no
   * parent for them, or for the pair they are in.
   */
  const guessedBodies = $derived(
    mapTree
      ? [...mapTree.nodes.values()].filter(
          (node) => node.placedBy !== false && node.type !== 'barycentre',
        )
      : [],
  );
  const selectedRings = $derived(
    selectedBody?.rings.filter((ring) => ring.kind === 'RING').length ?? 0,
  );
  const selectedBelts = $derived(
    selectedBody?.rings.filter((ring) => ring.kind === 'BELT').length ?? 0,
  );
  const bodyNames = $derived(
    new Map(
      (detail.data?.bodies ?? []).map((body) => [body.bodyKey, body.name]),
    ),
  );
  $effect.pre(() => {
    // Leaving a system ends the visit; returning must not restore its pick.
    // Refetches of the same system leave the selection intact.
    if (selection && selection.systemId !== id64) selection = undefined;
  });

  $effect(() => {
    if (!autofocusHeading || !detail.data || lastFocusedId === id64) return;
    lastFocusedId = id64;
    void tick().then(() => heading?.focus({ preventScroll: true }));
  });

  const integer = (value: number | null | undefined) =>
    typeof value === 'number' ? figure(value, 0) : null;

  function bodyClass(body: SystemDetailBody): string {
    if (body.bodyType === 'planet' && body.bodyClass != null)
      return body.bodyClass;
    const label = bodyTypeLabel(body.bodyType) ?? 'Unknown body type';
    const classification = stellarClassification(body);
    return classification ? `${label} · ${classification}` : label;
  }

  /** `Metallic · Pristine reserves`; null when neither is catalogued. */
  function ringFacts(ring: SystemDetailRing): string | null {
    const reserve = titleFromCode(ring.reserveLevel);
    const facts = [
      titleFromCode(ring.ringType),
      reserve ? `${reserve} reserves` : null,
    ].filter((fact): fact is string => fact !== null);
    return facts.length > 0 ? facts.join(' · ') : null;
  }

  function ringHotspots(ring: SystemDetailRing): string {
    const summary = hotspotSummary(ring.hotspots);
    if (summary) return `Hotspots: ${summary}`;
    return ring.signalsComplete === true
      ? 'No hotspots'
      : 'Hotspots not recorded';
  }

  /** `Coriolis Starport · 500 ls · Reference System 3`. */
  function stationFacts(station: SystemDetailStation): string {
    const body = station.bodyKey ? bodyNames.get(station.bodyKey) : undefined;
    return [
      titleFromCode(station.stationType) ?? 'Type not recorded',
      station.distanceFromArrivalLs != null
        ? `${integer(station.distanceFromArrivalLs)} ls`
        : null,
      body ?? null,
    ]
      .filter((fact): fact is string => fact !== null)
      .join(' · ');
  }

  /**
   * `Extraction (primary) · Refinery (secondary)`; null when none is
   * catalogued. A share appears only if the catalogue holds one: the Spansh
   * import deliberately stores designations without shares.
   */
  function stationEconomies(station: SystemDetailStation): string | null {
    if (station.economies.length === 0) return null;
    return station.economies
      .map((economy) => {
        const name = titleFromCode(economy.economy) ?? economy.economy;
        const share =
          economy.weight != null ? ` ${percent(economy.weight)}` : '';
        const role = economy.isPrimary
          ? ' (primary)'
          : economy.isSecondary
            ? ' (secondary)'
            : '';
        return `${name}${share}${role}`;
      })
      .join(' · ');
  }

  /** Where the list is under the map, its details are above it: show them. */
  function pickFromList(bodyKey: string): void {
    selectBody(bodyKey);
    if (windowRem() > UNDER_IT_REM) return;
    void tick().then(() =>
      bodiesPanel
        ?.querySelector('.system-body-card')
        ?.scrollIntoView({ block: 'nearest' }),
    );
  }

  /** A body pressed at the top of the Overview: the Bodies tab, on it. */
  function showBody(bodyKey: string): void {
    pickFromList(bodyKey);
    activateTab('bodies');
  }

  function selectBody(bodyKey: string): void {
    const system = detail.data;
    if (!system || system.id64 !== id64) return;
    const body = system.bodies.find((body) => body.bodyKey === bodyKey);
    if (!body) return;
    // Capture the announcement on selection, not on catalogue refetches.
    selection = { systemId: id64, bodyKey, name: body.name };
  }
</script>

<section
  class="system-detail"
  data-system-id64={id64}
  aria-busy={detail.isPending}
>
  <p class="system-detail-announcement" aria-live="polite" aria-atomic="true">
    {selectionAnnouncement}
  </p>
  {#if detail.isPending}
    <header class="system-top">
      <div class="system-title"><h1 id={headingId}>Loading system…</h1></div>
      {@render actions?.()}
    </header>
    <p class="state-copy" role="status">
      Reading what we know of <code>{id64}</code>.
    </p>
  {:else if detail.isError}
    <header class="system-top">
      <div class="system-title">
        <h1 id={headingId}>
          {notFound ? 'System not found' : 'This system could not be read'}
        </h1>
      </div>
      {@render actions?.()}
    </header>
    <Nothing
      trouble
      title={notFound ? 'Not known here' : 'Not just now'}
      data-unavailable-fields
      data-availability={notFound ? 'unknown' : 'unavailable'}
    >
      {#if notFound}
        We have no system with the ID64 <code>{id64}</code>.
      {:else}
        Try again in a minute.
      {/if}
      {#snippet keys()}
        <Key onclick={() => detail.refetch()}>Try again</Key>
      {/snippet}
    </Nothing>
  {:else if detail.data}
    <header class="system-top">
      <div class="system-title">
        <div class="system-name">
          <h1 id={headingId} tabindex="-1" bind:this={heading}>
            {detail.data.name}
          </h1>
          <CopyText text={detail.data.name} />
        </div>
        {@render stands?.(detail.data.name)}
      </div>
      <div bind:this={tablist} role="tablist" aria-label="System sections">
        {#each INSPECT_TABS as item (item.value)}
          <button
            id={`${tabId}-tab-${item.value}`}
            type="button"
            role="tab"
            data-inspect-tab={item.value}
            aria-selected={tab === item.value}
            aria-controls={`${tabId}-panel-${item.value}`}
            tabindex={tab === item.value ? 0 : -1}
            onclick={() => activateTab(item.value)}
            onkeydown={(event) => navigateTabs(event, item.value)}
            >{item.label}</button
          >
        {/each}
      </div>
      {@render actions?.()}
    </header>

    <!-- Keep every query, map, selection and scroll container mounted. -->
    <div
      bind:this={overviewPanel}
      id={`${tabId}-panel-overview`}
      class="overview-tab"
      role="tabpanel"
      aria-labelledby={`${tabId}-tab-overview`}
      tabindex="0"
      hidden={tab !== 'overview'}
      inert={tab !== 'overview'}
    >
      <SystemGlance
        detail={detail.data}
        tree={mapTree}
        {lived}
        waiting={mayBeLived && seenPorts.isPending}
        since={grown?.since ?? null}
        ruler={ruler && `${ruler.name}, ${inPercent(ruler.influence)}`}
        {built}
        onbody={showBody}
        ontab={activateTab}
      />
      {#if lifeFirst}
        <SystemLife
          id={LIFE_ID}
          of={life}
          whose={places.whose}
          onbody={showBody}
        />
      {/if}
      <!-- At a desk, a column at the side. On a phone the member's own notes
           come here, and what is known of the system last. -->
      <div class="beside">
        <NotesPanel {id64} name={detail.data.name} />
        <section
          class="kit-panel about-system"
          aria-labelledby={`${headingId}-about`}
        >
          <h2 id={`${headingId}-about`}>About the system</h2>
          <dl class="detail-grid">
            {#if away.length > 0 && places.notKnown}
              <div data-away-from={places.notKnown.from} data-not-known>
                <dt>
                  <Term
                    label={`From ${places.notKnown.from}`}
                    help={places.notKnown.why}
                  />
                </dt>
                <dd>place not known</dd>
              </div>
            {/if}
            {#each away as { from, ly, where }, at (`${at} ${from}`)}
              <div data-away-from={from}>
                <dt>
                  <Term label={`From ${from}`} help={`${where}.`} />
                </dt>
                <dd>{awayText(ly)}</dd>
              </div>
            {:else}
              {#if coordinates === AVAILABILITY_LABELS.unknown}
                <div data-unavailable-fields data-availability="unknown">
                  <dt>Its place</dt>
                  <dd>{coordinates}</dd>
                </div>
              {/if}
            {/each}
            {#if detail.data.lifecycleState !== 'ACTIVE'}<div
                data-system-lifecycle={detail.data.lifecycleState}
              >
                <dt>In the galaxy data</dt>
                <dd>
                  {detail.data.lifecycleState === 'RETIRED'
                    ? 'No longer: it was taken out'
                    : 'Not in the newest copy'}
                </dd>
              </div>{/if}
            {#if bodiesMissing}
              <div>
                <dt>Bodies</dt>
                <dd>{bodiesMissing}</dd>
              </div>
            {/if}
            <div>
              <dt>Planets and moons</dt>
              <dd>{integer(planets.length)}</dd>
            </div>
            <div>
              <dt>Gas giants</dt>
              <dd>{integer(gasGiants)}</dd>
            </div>
            <div>
              <dt>With rings</dt>
              <dd>{integer(withRings)}</dd>
            </div>
            <div>
              <dt>Stations</dt>
              <dd>{integer(ports.length + newPorts.length)}</dd>
            </div>
            {#if !lived}<PopulationSince
                {id64}
                active={tab === 'overview'}
              />{/if}
            {#if ruler && !lived}
              <div data-run-by>
                <dt>Run by</dt>
                <dd>
                  <button
                    type="button"
                    class="run-by"
                    onclick={() => activateTab('factions')}
                    >{ruler.name}, {inPercent(ruler.influence)}</button
                  >
                </dd>
              </div>
            {/if}
            <div>
              <dt>ID64</dt>
              <dd>{detail.data.id64}</dd>
            </div>
            <div>
              <dt>Updated</dt>
              <dd>
                {#if catalogueUpdated}
                  <time datetime={detail.data.sourceUpdatedAt ?? undefined}
                    >{catalogueUpdated}</time
                  >
                {:else}
                  <span data-unavailable-fields data-availability="unknown"
                    >{AVAILABILITY_LABELS.unknown}</span
                  >
                {/if}
                <SourcesFreshness
                  active={tab === 'overview'}
                  systemId={id64}
                  sourceUpdatedAt={detail.data.sourceUpdatedAt}
                  bodies={detail.data.bodies}
                  canonicalGenerationId={detail.data.canonicalGenerationId}
                  canonicalGenerationLabel={detail.data
                    .canonicalGenerationLabel}
                  facts={currentFactsSource}
                  stations={ports}
                />
              </dd>
            </div>
          </dl>
          <PassOn detail={detail.data} />
        </section>
      </div>
      <SystemEconomies
        name={detail.data.name}
        lived={lived !== null}
        portsStand={(lived?.finished ?? 0) > 0}
        standing={portsFor(seen?.ports ?? [], mapTree)}
        active={tab === 'overview'}
        {id64}
        {headingId}
        onSourceChange={updateFactsSource}
      />
      <!-- It comes late, and pushes nothing down but the member's history. On a
           phone it may stand under the star instead (`lifeFirst`). -->
      {#if !lifeFirst}
        <SystemLife
          id={LIFE_ID}
          of={life}
          whose={places.whose}
          onbody={showBody}
        />
      {/if}
      {#if history}
        <YourHistory {history} bodies={detail.data.bodies} />
      {/if}
    </div>
    <div
      bind:this={bodiesPanel}
      id={`${tabId}-panel-bodies`}
      class="bodies-tab"
      role="tabpanel"
      aria-labelledby={`${tabId}-tab-bodies`}
      tabindex="0"
      hidden={tab !== 'bodies'}
      inert={tab !== 'bodies'}
    >
      {#if detail.data.bodies.length > 0}
        <section
          class="system-map-panel cut-frame"
          aria-labelledby={`${headingId}-map`}
          style:--system-map-height={mapHeight === null
            ? null
            : `${mapHeight}px`}
        >
          <!-- The tab says what this is; its heading is for screen readers,
               and the room is the map's. -->
          <h2 class="system-map-title" id={`${headingId}-map`}>System map</h2>
          <div class="system-map-layout">
            <div class="system-map-main">
              {#if mapTree}
                <SystemMap
                  tree={mapTree}
                  selectedKey={selectedBodyKey ?? null}
                  onSelect={selectBody}
                />
              {/if}
            </div>
            <div class="system-map-side">
              <div class="system-map-side-inner">
                {#if selectedBody}
                  <article
                    class="system-body-card"
                    data-selected-body-id={selectedBody.id}
                    data-selected-body-key={selectedBody.bodyKey}
                  >
                    <p class="eyebrow">Selected body</p>
                    <h3>{selectedBody.name}</h3>
                    <dl>
                      <div>
                        <dt>Class</dt>
                        <dd>{bodyClass(selectedBody)}</dd>
                      </div>
                      {#if mapTree && selectedNode}
                        {@const orbits = orbitsInWords(mapTree, selectedNode)}
                        {#if orbits}
                          <div>
                            <dt>Orbits</dt>
                            <dd>{orbits}</dd>
                          </div>
                        {/if}
                      {/if}
                      {#if selectedBody.distanceFromArrivalLs != null}
                        <div>
                          <dt><Term of="ls" label="From the main star" /></dt>
                          <dd>
                            {integer(selectedBody.distanceFromArrivalLs)} ls
                          </dd>
                        </div>
                      {/if}
                      {#if selectedBody.radiusKm != null}
                        <div>
                          <dt>Radius</dt>
                          <dd>{integer(selectedBody.radiusKm)} km</dd>
                        </div>
                      {/if}
                      <div>
                        <dt>Rings</dt>
                        <dd>
                          {selectedRings > 0
                            ? `${selectedRings} known`
                            : 'None recorded'}
                        </dd>
                      </div>
                      {#if selectedBelts > 0}
                        <div>
                          <dt>Belts</dt>
                          <dd>{selectedBelts} known</dd>
                        </div>
                      {/if}
                      {#if selectedBody.isLandable != null}
                        <div>
                          <dt><Term of="landable" /></dt>
                          <dd>
                            {landingWords({
                              landable: selectedBody.isLandable,
                              byTodaysRules: selectedBody.landableByTodaysRules,
                              scannedAt: selectedBody.sourceUpdatedAt,
                            })}
                          </dd>
                        </div>
                      {/if}
                      <div>
                        <dt>Signals</dt>
                        <dd>
                          {bodySignalSummary(selectedBody.signals) ??
                            'None recorded'}
                        </dd>
                      </div>
                      {#if selectedLife}
                        <div class="body-ring-list" data-body-life>
                          <dt>Life</dt>
                          <dd><p class="alive">{selectedLife}</p></dd>
                        </div>
                      {/if}
                      {#if selectedNode}
                        {@const slots = groundSlotsInWords(selectedNode)}
                        {#if slots}
                          <div>
                            <dt>Ground slots</dt>
                            <dd>{slots}</dd>
                          </div>
                        {/if}
                        {@const orbital =
                          counted?.at(selectedNode.id).orbital ?? null}
                        {#if orbital !== null}
                          <div>
                            <dt>Orbital slots</dt>
                            <dd>{orbital} (you counted)</dd>
                          </div>
                        {/if}
                        {@const built = builtHere(selectedNode)}
                        {#if built.length > 0}
                          <div class="body-ring-list">
                            <dt>Built here</dt>
                            <dd>
                              {#each built as group (group.where)}
                                <p class="ring-name">{group.where}</p>
                                <ul>
                                  {#each group.stations as station (station.id)}
                                    <li>{stationInWords(station)}</li>
                                  {/each}
                                </ul>
                              {/each}
                            </dd>
                          </div>
                        {/if}
                      {/if}
                      {#if firsts}
                        {@const own = firstsOf(firsts, selectedBody)}
                        <div class="body-ring-list" data-journal-firsts>
                          <dt>Your journals</dt>
                          <dd>
                            {#if own}
                              {#each [...doneInWords(own.done), ...firstsInWords(own, selectedBody.isLandable)] as sentence (sentence)}
                                <p>{sentence}</p>
                              {/each}
                            {:else}
                              <p>{NOT_IN_JOURNALS}</p>
                            {/if}
                          </dd>
                        </div>
                      {/if}
                      {#if selectedBody.rings.length > 0}
                        <div class="body-ring-list">
                          <dt>Rings, belts and hotspots</dt>
                          <dd>
                            <ul>
                              {#each selectedBody.rings as ring (ring.ringKey)}
                                {@const facts = ringFacts(ring)}
                                <li data-ring-key={ring.ringKey}>
                                  <p class="ring-name">{ring.name}</p>
                                  {#if facts}
                                    <p>{facts}</p>
                                  {/if}
                                  <p>{ringHotspots(ring)}</p>
                                </li>
                              {/each}
                            </ul>
                          </dd>
                        </div>
                      {/if}
                    </dl>
                  </article>
                {:else}
                  <p class="system-body-empty">
                    {integer(knownBodies)}
                    {knownBodies === 1 ? 'body' : 'bodies'}. Select one in the
                    map or the list for details.
                  </p>
                {/if}
                <ol aria-label="System bodies">
                  {#each listed as { body, depth } (body.bodyKey)}
                    {@const own = firsts ? firstsOf(firsts, body) : null}
                    {@const marks = own
                      ? [doneMark(own.done), firstsMark(own)].filter(
                          (mark) => mark !== null,
                        )
                      : []}
                    {@const alive = lifeAt(body.bodyKey)}
                    <li>
                      <button
                        type="button"
                        style:--depth={depth}
                        class:active={body.bodyKey === selectedBodyKey}
                        aria-pressed={body.bodyKey === selectedBodyKey}
                        onclick={() => pickFromList(body.bodyKey)}
                      >
                        <strong
                          ><BodyName
                            name={body.name}
                            system={detail.data.name}
                          /></strong
                        >
                        <span>{bodyClass(body)}</span>
                        {#if alive}<span class="alive">{alive}</span>{/if}
                        {#each marks as mark (mark)}<span class="journal-mark"
                            >{mark}</span
                          >{/each}
                      </button>
                    </li>
                  {/each}
                </ol>
              </div>
            </div>
          </div>
          <details class="system-map-key">
            <summary
              >What the marks mean, and where the layout comes from</summary
            >
            <aside class="system-map-legend" aria-label="System map legend">
              <p class="system-map-truth-note">
                Laid out like the game's own map; sizes are for reading, not to
                scale. A body whose parent our data does not give is placed by
                its name or its distance, and marked so.
              </p>
              <SystemMapLegend />
              {#if guessedBodies.length > 0}
                <h3>Placed by name or distance</h3>
                <p>
                  Our data does not say what these bodies orbit, or what the
                  pair they are in orbits.
                </p>
                <ul aria-label="Bodies placed by name or distance">
                  {#each guessedBodies as node (node.id)}
                    <li data-guessed-body-key={node.id}>
                      <strong>{node.name}</strong>: {placedInWords(node)}
                    </li>
                  {/each}
                </ul>
              {/if}
              {#if mapTree && mapTree.notPlaced.length > 0}
                <h3>Stations not placed at any body</h3>
                <p>
                  Our data does not say which body these are at. Their distance
                  from the star fits more than one, named here, or none.
                </p>
                <ul aria-label="Stations not placed at any body">
                  {#each mapTree.notPlaced as station (station.id)}
                    <li>{notPlacedInWords(station)}</li>
                  {/each}
                </ul>
              {/if}
            </aside>
          </details>
        </section>
      {:else}
        <p class="kit-panel none-here">
          No bodies are recorded for this system.
        </p>
      {/if}
    </div>
    <div
      bind:this={stationsPanel}
      id={`${tabId}-panel-stations`}
      role="tabpanel"
      aria-labelledby={`${tabId}-tab-stations`}
      tabindex="0"
      hidden={tab !== 'stations'}
      inert={tab !== 'stations'}
    >
      {#if detail.data.stations.length > 0 || newPorts.length > 0}
        <section
          class="system-stations"
          aria-labelledby={`${headingId}-stations`}
        >
          <h2 id={`${headingId}-stations`}>Stations</h2>
          {#if seen}<SystemPeople system={seen} />{/if}
          {#if ports.length > 0 || newPorts.length > 0}
            <ul>
              {#each rows as { station, port, name, key } (key)}
                {@const progress = progressOf(port?.market_id ?? key)}
                <li data-station-key={key}>
                  <p class="station-name">
                    {name}
                    {#if !station}<small
                        ><Term
                          label="New"
                          help="Players have docked there. The nightly galaxy file does not have it yet."
                        /></small
                      >{/if}
                  </p>
                  {#if station}<p>{stationFacts(station)}</p>{/if}
                  {#if port}
                    <StationSeen
                      {port}
                      {progress}
                      of={seen?.building_goods ?? 0}
                      placed={station?.bodyKey != null}
                    />
                  {:else if station}
                    {@const economies = stationEconomies(station)}
                    <p
                      data-unavailable-fields={economies === null
                        ? ''
                        : undefined}
                      data-availability={economies === null
                        ? 'unknown'
                        : undefined}
                    >
                      {#if economies}
                        {economies}
                      {:else}
                        Economy: <span>{AVAILABILITY_LABELS.unknown}</span>
                      {/if}
                    </p>
                  {/if}
                </li>
              {/each}
            </ul>
          {/if}
          {#if carriers.length > 0}
            <details class="station-carriers">
              <summary>
                {carriers.length === 1
                  ? '1 fleet carrier'
                  : `${integer(carriers.length)} fleet carriers`}
              </summary>
              <p class="station-carriers-note">
                Carriers can move at any time; this is where they were last
                seen.
              </p>
              <ul>
                {#each carriers as station (station.stationKey)}
                  <li data-station-key={station.stationKey}>
                    <p class="station-name">{station.name}</p>
                    <p>{stationFacts(station)}</p>
                  </li>
                {/each}
              </ul>
            </details>
          {/if}
        </section>
      {:else}
        <Nothing title="Stations">
          No stations are recorded for this system.
        </Nothing>
      {/if}
    </div>
    <div
      bind:this={factionsPanel}
      id={`${tabId}-panel-factions`}
      role="tabpanel"
      aria-labelledby={`${tabId}-tab-factions`}
      tabindex="0"
      hidden={tab !== 'factions'}
      inert={tab !== 'factions'}
    >
      <SystemFactions {id64} active={tab === 'factions'} />
    </div>
  {/if}
</section>

<style>
  /* The page is not one frame: its header stands on it, and each part below
     has a frame of its own. */
  .system-detail {
    padding: 0;
    border: 0;
    background: none;
    box-shadow: none;
  }
  .system-top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem 1.1rem;
    padding: 0.9rem 0.35rem;
  }
  /* In the window over Find: room for its own × at the top right. */
  :global(.dialog) .system-detail {
    padding: 0.25rem 0.9rem 0.9rem;
  }
  :global(.dialog) .system-top {
    padding-right: 3.5rem;
  }
  /* What a member has there takes some width: the keys go to a line of their
     own before it is squeezed. */
  .system-title {
    flex: 1 1 25rem;
    display: block;
    padding: 0;
    min-width: 0;
    margin: 0;
  }
  /* The button stays beside the last word of a name on two lines, as in the
     kit's SystemName. */
  .system-name {
    font-size: clamp(1.6rem, 2.4vw, 2.15rem);
    line-height: 1.1;
  }
  .system-name h1 {
    display: inline;
    padding-right: 1.75rem;
  }
  .system-name > :global(.copy-text) {
    /* The space before it is taken back: it stands as near as on Find. */
    margin: -0.3rem 0 -0.3rem calc(-1.5rem - 0.28em - 1px);
  }
  .system-title h1 {
    min-width: 0;
    margin: 0;
    font-size: clamp(1.6rem, 2.4vw, 2.15rem);
    line-height: 1.1;
    overflow-wrap: anywhere;
  }
  [role='tablist'] {
    display: flex;
    flex: none;
    gap: 0.15rem;
  }
  [role='tab'] {
    min-height: 2.1rem;
    padding: 0 0.95rem;
  }
  /* Four of them fill the width of a phone. */
  @media (max-width: 40rem) {
    [role='tablist'] {
      flex: 1 1 100%;
      min-width: 0;
    }
    [role='tab'] {
      flex: 1 1 auto;
      min-width: 0;
      padding: 0 0.3rem;
    }
  }
  [role='tabpanel']:focus-visible {
    outline: 2px solid var(--neon);
    outline-offset: 4px;
  }
  /* As tall as what is in it: the page scrolls, not a box in the page. */
  [role='tabpanel'] {
    min-height: 20rem;
  }
  [role='tabpanel'][hidden] {
    display: none;
  }

  /* What decides at the left, in order; what it is at the right. */
  .overview-tab:not([hidden]) {
    display: grid;
    gap: 1rem;
    align-items: start;
  }
  h2 {
    margin: 0;
    font-size: 1.25rem;
    line-height: 1.15;
  }
  .beside {
    display: contents;
  }
  /* A moon is set in under its planet. */
  .system-map-side ol button {
    padding-left: calc(1rem + var(--depth, 0) * 0.9rem);
  }
  .about-system {
    order: 1;
    padding: 0.9rem 1rem 1rem;
  }
  .about-system .detail-grid {
    display: block;
    margin: 0.4rem 0 0;
    border: 0;
  }
  /* Its population is a row from a part of its own. */
  .about-system .detail-grid > :global(div) {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.25rem 1rem;
    min-height: 0;
    padding: 0.5rem 0;
    border: 0;
    border-bottom: 1px solid var(--line);
  }
  .about-system .detail-grid > :global(div:last-child) {
    border-bottom: 0;
  }
  .about-system .detail-grid > :global(div > dt) {
    margin: 0;
    font-size: 0.85rem;
  }
  .run-by {
    min-height: 0;
    padding: 0;
    border: 0;
    background: none;
    color: var(--neon-hi);
    font: inherit;
    text-align: right;
    text-decoration: underline;
    text-underline-offset: 0.2em;
    cursor: pointer;
  }
  .run-by:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .about-system .detail-grid > :global(div > dd) {
    font-size: 0.88rem;
    font-variant-numeric: tabular-nums;
    font-weight: 650;
    text-align: right;
  }
  @media (width > 68.75rem) {
    .overview-tab:not([hidden]) {
      grid-template-columns: minmax(0, 1fr) 19.5rem;
      grid-template-rows: auto auto 1fr;
    }
    .overview-tab > :global(*) {
      grid-column: 1;
    }
    .overview-tab > .beside {
      display: grid;
      grid-row: 1 / span 3;
      grid-column: 2;
      gap: 1rem;
      min-width: 0;
    }
  }

  /* The map in a frame of its own. */
  .bodies-tab > .system-map-panel {
    border: var(--bezel) solid transparent;
    border-radius: var(--radius-frame);
    background: var(--frame-face);
    box-shadow: var(--shadow-frame);
  }
  .system-body-card h3 {
    font-size: 1.3rem;
  }
  .system-map-side li button strong {
    font-family: var(--font-hud);
    font-size: 1.05rem;
  }
  /* Where the list stands beside the map, the Bodies tab fills the window
     below its tabs, once scrolled to them: the map is the point of it.
     A key that is opened makes the tab longer. */
  @media (width > 62.5rem) {
    [role='tabpanel'].bodies-tab {
      min-height: calc(100dvh - 5.5rem);
    }
  }

  /* Each station on a plate of its own. */
  .system-stations {
    margin: 0;
  }
  .system-stations ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(19rem, 100%), 1fr));
    align-items: start;
    gap: 0.75rem;
    margin-top: 0.75rem;
  }
  .system-stations li {
    --text-muted: var(--text-on-plate);
    margin: 0;
    padding: 0.75rem 1rem 0.85rem;
    border: 1.5px solid var(--tile-line);
    border-radius: var(--radius-lg);
    background: var(--tile-face);
    background-origin: border-box;
    box-shadow: var(--shadow-tile);
  }
  .system-stations .station-name {
    font-family: var(--font-hud);
    font-size: 1.15rem;
    font-weight: 700;
  }
  .station-carriers {
    margin-top: 1.25rem;
  }

  .system-map-legend {
    padding: 0.75rem 1rem;
    color: var(--text-muted);
    font-size: 0.78rem;
    line-height: 1.55;
  }

  .system-map-legend p {
    margin: 0;
  }

  .system-map-legend .system-map-truth-note {
    margin-bottom: 0.6rem;
  }

  .system-map-legend h3 {
    margin: 0.75rem 0 0.25rem;
    color: var(--text);
    font-size: 0.85rem;
  }

  .system-map-legend ul {
    max-height: 12rem;
    overflow: auto;
    margin: 0.5rem 0 0;
    padding-left: 1.25rem;
  }
  .journal-mark {
    color: var(--text-muted);
    white-space: normal;
  }
  .alive {
    color: var(--ok);
    white-space: normal;
  }
  .alive::first-letter {
    text-transform: uppercase;
  }
</style>
