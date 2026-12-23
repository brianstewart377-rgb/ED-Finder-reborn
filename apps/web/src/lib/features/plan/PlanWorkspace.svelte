<script lang="ts">
  import { createQuery } from '@tanstack/svelte-query';
  import { onDestroy, tick, untrack } from 'svelte';
  import { resolve } from '$app/paths';
  import {
    ApiError,
    evaluateV3Plan,
    getV3PlanCatalogue,
    listV3PlanBodies,
    getPlanSystem,
    sellV3Plan,
    chooseV3PlanBody,
    type PlanBodiesV1,
    type PlanEvaluationV1,
    type PlanFacilityV1,
    type PlanInvalidV1,
    type PlanIssueV1,
  } from '$lib/api';
  import { getHaulSites, removeHaulBuild } from '$lib/api/client';
  import { queryKeys } from '$lib/api/query';
  import { auth } from '$lib/auth/auth';
  import type { Id64 } from '$lib/domain/id64';
  import { colonyProjects, planStatsWeighting } from '$lib/persistence/stores';
  import CopyText from '$lib/components/CopyText.svelte';
  import PlanClaim from '$lib/features/claims/PlanClaim.svelte';
  import {
    ChartBarStacked,
    ExternalLink,
    Lightbulb,
    ListOrdered,
    MapPin,
    Package,
    Redo2,
    Undo2,
  } from '@lucide/svelte';
  import {
    locationLabel,
    resolvePlanLocations,
    shortBodyName,
  } from './locations';
  import { parseRavenLayout } from './raven-import';
  import { ravenToPlannerModel } from './raven-apply';
  import { fetchRavenLayout, keepId64Digits } from './raven-fetch';
  import {
    planToRaven,
    ravenExportError,
    ravenExportNote,
    ravenFileName,
    readRavenRecord,
  } from './raven-export';
  import {
    emptyPlan,
    recordToPlanner,
    plannerToRecord,
    findPlannerProject,
    toPlanRequest,
    addSite,
    insertSiteBefore,
    moveSiteTo,
    removeSite,
    updateSite,
    abandonPlan,
    isProtectedPrimary,
    setSlotCount,
    findFreeLocation,
    exportPlan,
    importPlan,
    replacePlan,
    rejectInvalidLocations,
    unplaceMissingLocations,
    MAX_SITES,
    MAX_IMPORT_BYTES,
    type PlannerModel,
    type PlannerSite,
  } from './model';
  import PageHeader from '$lib/components/kit/PageHeader.svelte';
  import BuildSwitch from '$lib/features/build/BuildSwitch.svelte';
  import PlanCargo from './PlanCargo.svelte';
  import PlanCopies from './PlanCopies.svelte';
  import PlanAccountNotice from './account/PlanAccountNotice.svelte';
  import PlanKept from './account/PlanKept.svelte';
  import { planAccount } from './account/plan-account.svelte';
  import { keepOpened, openedNow, type PlanCopy } from './copies';
  import SidePanel from '$lib/components/SidePanel.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import PlanPropose from './PlanPropose.svelte';
  import {
    predictedSurfaceRefs,
    PROPOSE_NAME,
    takeProposal,
    type Ask,
    type StatName,
  } from './propose';
  import type { WantToSell } from './sell-ways';
  import PlanHaulSites from './PlanHaulSites.svelte';
  import {
    HAUL_SITES_KEY,
    moveKey,
    movesPutBack,
    putMovesBack,
    sitesIn,
    statusWord,
  } from './haul-sites';
  import PlanMoved from './PlanMoved.svelte';
  import PlanNewSite from './PlanNewSite.svelte';
  import WhatStands from './WhatStands.svelte';
  import type { Put } from './what-stands';
  import { createSiteLinks, type SiteLinks } from './site-links.svelte';
  import { createSnapshots } from './snapshots';
  import SystemPane from './SystemPane.svelte';
  import MarksKey from './MarksKey.svelte';
  import BuildOrder from './BuildOrder.svelte';
  import SummaryPane from './SummaryPane.svelte';
  import ReviewExport from './ReviewExport.svelte';
  import WhyDrawer from './WhyDrawer.svelte';
  import SiteCard from './SiteCard.svelte';
  import { siteCardTitle } from './site-card';
  import BodyCard from './BodyCard.svelte';
  import { bodyCardHeading } from './body-card';
  import EconomyBars from './EconomyBars.svelte';
  import { goodsTable } from './goods';
  import FromFind from './FromFind.svelte';
  import { askOf, type FindAdvice } from './find-advice';
  import type { CouldHave } from './body-could-have';
  import { keepFreeOf, setKeptFree, type KeptFree } from './kept-free';
  import PlanIcon from './PlanIcon.svelte';
  import { PLAN_WORDS } from './presentation';
  import { attentionCount, attentionItems } from './attention';
  import { facilityName } from './facility-names';
  import { findHome } from '$lib/features/explore/find-home';
  import type { PlanTab } from './tabs';
  import {
    signedPoints,
    slotTotalText,
    slotTotalTitle,
    slotTotals,
  } from './header';
  import {
    describeChange,
    historyShortcut,
    isTextField,
    planKey,
    pushHistory,
    renamedSite,
    type ChangeWords,
    type HistoryEntry,
  } from './history';
  import {
    economyRuleIds,
    type EconomyWhySelection,
  } from './economy-presentation';
  import './plan.css';

  let {
    systemId,
    activeTab = $bindable('system-layout'),
    ontabchange,
    advice = null,
    onadviceaway,
  }: {
    systemId: Id64;
    /** From the address: 'build-order' is the Build order panel open. */
    activeTab?: PlanTab;
    ontabchange?: (tab: PlanTab) => void;
    /** What Find advised, when the member came from there. */
    advice?: FindAdvice | null;
    onadviceaway?: () => void;
  } = $props();
  const catalogue = createQuery(() => ({
    queryKey: ['ed-finder', 'plan-catalogue'],
    queryFn: ({ signal }) => getV3PlanCatalogue(signal),
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  }));
  const bodies = createQuery(() => ({
    queryKey: queryKeys.planBodies(systemId),
    queryFn: ({ signal }) => listV3PlanBodies(systemId, signal),
    retry: false,
  }));
  const identity = createQuery(() => ({
    queryKey: ['ed-finder', 'plan-system', systemId],
    queryFn: ({ signal }) => getPlanSystem(systemId, signal),
    staleTime: Infinity,
    retry: false,
  }));
  // The member's real construction sites, from Haul: the same question "Your
  // sites" asks, so it is asked once. The build order shows each step's real
  // site, and "Docked? Build it" on its card says which site it is.
  const haulSites = createQuery(() => ({
    queryKey: HAUL_SITES_KEY,
    queryFn: ({ signal }) => getHaulSites(signal),
    enabled: $auth.authenticated,
    staleTime: 60_000,
    retry: false,
    // An open plan follows the game: it asks as often as Haul does, while the
    // page is in view, and when the member comes back to it.
    refetchInterval: 30_000,
    refetchOnWindowFocus: 'always' as const,
  }));
  const realSites = $derived(
    $auth.authenticated && haulSites.data
      ? sitesIn(haulSites.data.sites, systemId)
      : null,
  );
  // "Look again" on a step's card, as against the page asking by itself.
  let lookingForSites = $state(false);
  async function lookForSites(): Promise<void> {
    lookingForSites = true;
    await haulSites.refetch();
    lookingForSites = false;
  }
  // What the game has moved on in the plan since it was opened, said at the
  // top until it is put away; and the moves the member has undone.
  const storage = typeof localStorage === 'undefined' ? null : localStorage;
  let moved = $state.raw<
    { id: string; was: PlannerSite['status']; now: PlannerSite['status'] }[]
  >([]);
  let putBack = $state.raw(movesPutBack(storage));
  function noteMove(
    id: string,
    was: PlannerSite['status'],
    now: PlannerSite['status'],
  ): void {
    const before = moved.find((one) => one.id === id);
    moved = [
      ...moved.filter((one) => one !== before),
      { id, was: before?.was ?? was, now },
    ];
  }
  function undoMoves(): void {
    const back = moved;
    putBack = putMovesBack(
      storage,
      back.map(({ id, now }) => moveKey(id, now)),
    );
    moved = [];
    change(
      (current) =>
        back.reduce(
          (plan, { id, was, now }) =>
            plan.sites.some(
              (site) => site.site_id === id && site.status === now,
            )
              ? updateSite(plan, id, { status: was })
              : plan,
          current,
        ),
      'what the game moved on put back',
    );
  }
  // Which step the member has said each real site is: one record, shared by
  // the build order and "Your sites".
  const siteLinks = createSiteLinks();
  // The real site a step's card is asking about taking off Haul, once the
  // step is set to demolished: Build order does not list it meanwhile as a
  // site not in the plan.
  let askingOffHaul = $state<number | null>(null);
  /** Takes a real site off the member's Haul list: the same removal as the
   * bin on Haul's own page. The link goes with it, and the sites are asked
   * for again so that the page stops listing the site. */
  async function takeOffHaul(marketId: number): Promise<void> {
    await removeHaulBuild(marketId);
    siteLinks.join(marketId, null);
    await haulSites.refetch();
  }
  const record = $derived(
    findPlannerProject($colonyProjects.value.state.projects, systemId),
  );
  const model = $derived(
    record ? recordToPlanner(record) : emptyPlan(systemId),
  );
  /** The Summary's snapshot and each site's: they outlast the panes that
   * show them, and a site's goes when the site does. */
  const snapshots = createSnapshots();
  $effect(() => snapshots.keepSites(model.sites));
  const primaryProtected = $derived(
    !!model.sites[0] && isProtectedPrimary(model, model.sites[0].site_id),
  );
  const systemName = $derived(
    identity.data?.name ??
      (typeof record?.system_name === 'string'
        ? record.system_name
        : `System ${systemId}`),
  );
  const facilities = $derived(catalogue.data?.facilities ?? []);
  const goods = $derived(goodsTable(catalogue.data));
  const plannerDataAvailable = $derived(
    !!bodies.data &&
      !bodies.isPending &&
      !bodies.isError &&
      !catalogue.isPending &&
      !catalogue.isError,
  );
  const locations = $derived(
    bodies.data ? resolvePlanLocations(bodies.data) : [],
  );
  /** Whether the system's real name is known (not "System <id>"). */
  const nameKnown = $derived(
    !!identity.data?.name ||
      (typeof record?.system_name === 'string' &&
        record.system_name !== `System ${systemId}`),
  );
  /** The title row's slot totals, counted as each body's slot editors count. */
  const slotSums = $derived(
    bodies.data && locations.length
      ? slotTotals(model, bodies.data, locations)
      : null,
  );
  const SLOT_KINDS = ['orbital', 'surface'] as const;
  const TIERS = [2, 3] as const;
  const older = $derived(
    record?.build_plan_placements.filter(
      (item) => item.schema !== 'cpe_site_v1',
    ) ?? [],
  );
  let evaluation = $state<PlanEvaluationV1 | null>(null);
  let evaluatedRequest = $state('');
  let evaluationError = $state('');
  let evaluationIssues = $state<PlanIssueV1[]>([]);
  let canRetry = $state(false);
  let retryAt = $state(0);
  let retrySeconds = $state(0);
  let retryEvaluation = $state<(() => void) | null>(null);
  let actionError = $state('');
  let pending = $state(false);
  let announcement = $state('');
  let view = $state<'now' | 'after_plan'>('after_plan');
  /** The points balance in the title row, for the view the Summary shows. */
  const balance = $derived(
    model.sites.length && evaluation ? evaluation[view] : null,
  );
  /** How much Needs attention lists, for the strip that opens it: counted
   * as the Summary and Review & export count it (attention.ts). */
  const attentionTotal = $derived(
    bodies.data
      ? attentionCount(
          attentionItems({
            model,
            bodies: bodies.data,
            facilities,
            evaluation,
            view,
            systemName,
          }),
        )
      : 0,
  );
  const blockedCount = $derived(
    model.sites.length && evaluation ? evaluation.summary.BLOCKED : 0,
  );
  let selectedBody = $state<string | null>(null);
  /** For showing a body's row when the Summary or Review points at it. */
  let systemPane = $state<{ showBody: (ref: string) => void }>();
  let selectedSite = $state<string | null>(null);
  let whySite = $state<string | null>(null);
  let whyEconomy = $state<EconomyWhySelection | null>(null);
  let filter = $state('All');
  let fileInput = $state<HTMLInputElement>();
  let ravenFileInput = $state<HTMLInputElement>();
  // The command bar's "More" menu: export, the imports and abandoning the
  // plan; where the bar is short of room, the side panels and Now / After
  // the plan too, and on a phone Review & export.
  let moreOpen = $state(false);
  let moreMenu = $state<HTMLDetailsElement>();
  let moreButton = $state<HTMLElement>();
  /** The command bar, which stays at the top of the window. */
  let commandBar = $state<HTMLElement>();
  const VIEWS = [
    ['now', PLAN_WORDS.now, 'Counts finished builds only'],
    [
      'after_plan',
      PLAN_WORDS.afterThePlan,
      'Counts finished, being built and planned builds',
    ],
  ] as const;
  /** Built so far or Whole plan built, from the command bar or from More: the one
   * choice the title row, the Summary, the body list and the card follow. */
  function chooseView(value: 'now' | 'after_plan', fromMenu = false): void {
    view = value;
    if (fromMenu) closeMore();
  }

  /** A file picker opens from the menu (or from the empty plan's own button),
   * and the menu closes behind it. */
  function chooseImport(input: HTMLInputElement | undefined): void {
    closeMore();
    input?.click();
  }

  /** Shuts the menu. When focus was inside it (on a choice that is about to
   * go, or on its button) focus goes back to the button, so a keyboard user is
   * not left on nothing; focus anywhere else, such as the empty plan's own
   * buttons, is left where it is. */
  function closeMore(): void {
    const hadFocus = !!moreMenu?.contains(document.activeElement);
    moreOpen = false;
    if (hadFocus) moreMenu?.querySelector('summary')?.focus();
  }

  function moreKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || !moreOpen) return;
    // Only the menu closes: the page's other Escape handlers do not also act.
    event.stopPropagation();
    closeMore();
  }

  $effect(() => {
    // On a short screen, with the title still in view, the menu can open past
    // the foot of the window: the page scrolls just enough to show it whole.
    // (It is never taller than the window under the bar, and scrolls inside
    // itself; see plan.css.)
    if (!moreOpen) return;
    void tick().then(() => {
      if (moreOpen)
        moreMenu
          ?.querySelector<HTMLElement>('.plan-more-panel')
          ?.scrollIntoView?.({ block: 'nearest' });
    });
  });

  function moreOutside(event: MouseEvent): void {
    if (moreOpen && moreMenu && !moreMenu.contains(event.target as Node))
      moreOpen = false;
  }
  /** Which of the side panels is open: one at a time. The Summary is one
   * where there is no room for it beside the plan; the Summary in short
   * opens it, not a button of its own. Build order is one too, opened from
   * the first button of the command bar at every width: it is looked at when
   * the member wants to see what to build next, and System layout is always
   * the page. */
  type PanelName =
    | 'order'
    | 'sites'
    | 'economies'
    | 'cargo'
    | 'propose'
    | 'summary'
    | 'copies'
    | 'key';
  /** The side panels' buttons, each with a small picture and, where the
   * command bar is short of room, a shorter word (the full name is still
   * what a screen reader says). */
  const PANELS: {
    name: PanelName;
    id: string;
    label: string;
    short: string;
    icon: typeof MapPin;
  }[] = [
    {
      name: 'sites',
      id: 'plan-panel-sites',
      label: 'Your sites',
      short: 'Sites',
      icon: MapPin,
    },
    {
      name: 'economies',
      id: 'plan-panel-economies',
      label: 'Port economies',
      short: 'Economies',
      icon: ChartBarStacked,
    },
    {
      name: 'cargo',
      id: 'plan-panel-cargo',
      label: 'Cargo for planned builds',
      short: 'Cargo',
      icon: Package,
    },
    {
      name: 'propose',
      id: 'plan-panel-propose',
      label: PROPOSE_NAME,
      short: 'Work it out',
      icon: Lightbulb,
    },
  ];
  let panel = $state<PanelName | null>(null);
  /** Build order was opened by the address, not by a press: it leaves the
   * focus where it is. */
  let byAddress = $state(false);
  /** The stats of the whole plan as the Summary shows them, weighted where
   * the member has that on: what "Work it out for me" starts from. */
  planStatsWeighting.hydrate();
  const weightedStats = $derived(
    !!evaluation?.stats_weighted && $planStatsWeighting.value !== 'off',
  );
  /** The solver's panel, for a request made elsewhere on the page. */
  let proposePane = $state<{
    improve: (stat: StatName) => void;
    market: (ask: Ask) => void;
  }>();
  /** "Improve this" beside a stat in the Summary. */
  async function improveStat(stat: StatName): Promise<void> {
    await openPanel('propose');
    proposePane?.improve(stat);
  }
  /** What Find advised, as a request to work out. */
  async function solveFromFind(from: FindAdvice): Promise<void> {
    await openPanel('propose');
    proposePane?.market(askOf(from));
  }
  /** The named copies: their panel, and the box that asks for a name. */
  let copies = $state<{ saveCopy: () => void }>();
  /** How far down the order the member was, for when its panel is back. */
  let orderScroll = 0;
  /** The part of Build order's panel that scrolls. */
  const orderPanel = () =>
    document.querySelector<HTMLElement>('#plan-panel-order .side-panel-body');

  /** Shows a side panel, or none: every change of panel comes here, so that
   * the page's address says whether Build order is open. */
  function setPanel(name: PanelName | null): void {
    if (panel === name) return;
    if (panel === 'order') orderScroll = orderPanel()?.scrollTop ?? 0;
    panel = name;
    const tab: PlanTab = name === 'order' ? 'build-order' : 'system-layout';
    if (activeTab !== tab) {
      activeTab = tab;
      ontabchange?.(tab);
    }
    if (name === 'order')
      void tick().then(() => {
        const element = orderPanel();
        if (element && panel === 'order') element.scrollTop = orderScroll;
      });
  }

  /** Build order gets out of the way for something in System layout. */
  function leaveOrder(): void {
    cardFrom = 'page';
    if (panel === 'order') setPanel(null);
  }

  async function togglePanel(name: PanelName): Promise<void> {
    // From the More menu: the menu shuts as the panel opens.
    if (moreOpen) moreOpen = false;
    if (panel === name) closePanel(name);
    else await openPanel(name);
  }

  /** The button that opens a panel, for the focus to go back to when the
   * panel closes; where that button is in the More menu, which has shut, More
   * itself. (The panel sees to the focus: SidePanel.svelte.) */
  function toolButton(name: PanelName): HTMLElement | null {
    const button = document.getElementById(`plan-tool-${name}`);
    return button && moreMenu?.contains(button)
      ? moreMenu.querySelector('summary')
      : button;
  }

  async function openPanel(name: PanelName): Promise<void> {
    // On a narrow screen the open card is one of the side panels too.
    if (!wide) cardChoice = null;
    cardFrom = 'page';
    byAddress = false;
    setPanel(name);
    await tick();
  }

  /** Closes a panel. A panel that another has already taken the place of is
   * closed as well, and that changes nothing here. */
  function closePanel(name: PanelName): void {
    if (panel !== name) return;
    // The window became narrow with a card beside Build order: the card is
    // in front, and Build order is back once it closes.
    cardFrom = name === 'order' && !wide && cardOpen ? 'order' : 'page';
    setPanel(null);
  }
  /** How many of the member's real sites in this system Haul knows of. */
  let siteCount = $state(0);
  const toolbarPanels = $derived(
    PANELS.filter((item) => item.name !== 'sites' || siteCount > 0),
  );
  $effect(() => {
    // The sites panel goes with the sites (the member signed out, say).
    if (panel === 'sites' && siteCount === 0) untrack(() => setPanel(null));
  });
  /** The card open beside the plan, one at a time: a site's, chosen from its
   * tile in System layout, or a body's, chosen from its name there. */
  type CardChoice =
    { kind: 'site'; id: string } | { kind: 'body'; ref: string };
  let cardChoice = $state<CardChoice | null>(null);
  /** Where the open card was opened from. From Build order, closing it goes
   * back to the step there: to the panel beside the card on a wide screen,
   * and on a narrow one, where the card took the panel's place, to the panel
   * opened again where it was. */
  let cardFrom: 'order' | 'page' = 'page';
  const cardSite = $derived(cardChoice?.kind === 'site' ? cardChoice.id : null);
  const card = $derived(model.sites.find((site) => site.site_id === cardSite));
  const cardBodyRef = $derived(
    cardChoice?.kind === 'body' ? cardChoice.ref : null,
  );
  const cardBody = $derived(
    locations.find((location) => location.body_ref === cardBodyRef),
  );
  const bodyHeading = $derived(
    cardBody
      ? bodyCardHeading(cardBody, shortBodyName(cardBody.name, systemName))
      : null,
  );
  const cardOpen = $derived(!!card || !!cardBody);
  /**
   * Where the card and the Summary go, by the width of the window:
   * - 1400 px and wider (`roomy`): the card has a column of its own, beside
   *   the Summary's, as Raven Colonial puts its pinned site beside the
   *   system's stats. Neither covers the other.
   * - 1100 to 1399 px (`wide`): one column beside the plan. The card takes
   *   it, under a strip with the points, the blocked steps and what needs
   *   attention; the strip opens the whole Summary as a side panel.
   * - Narrower: one column. The card is a side panel, and the strip is in
   *   the command bar at the top, so the Summary is not 5,000 px down the
   *   page. The bar has no room for the side panels' buttons or Built so far /
   *   Whole plan built: they are in its More menu.
   * - 600 px and narrower (a phone): Review & export is in More too, so that
   *   the bar keeps to one row.
   */
  let wide = $state(true);
  let roomy = $state(true);
  let phone = $state(false);
  $effect(() => {
    const queries = [
      [
        window.matchMedia?.('(min-width: 1100px)'),
        (on: boolean) => (wide = on),
      ],
      [
        window.matchMedia?.('(min-width: 1400px)'),
        (on: boolean) => (roomy = on),
      ],
      [
        window.matchMedia?.('(min-width: 601px)'),
        (on: boolean) => (phone = !on),
      ],
    ] as const;
    const stops = queries.map(([query, set]) => {
      if (!query) return () => {};
      const update = () => set(query.matches);
      update();
      query.addEventListener?.('change', update);
      return () => query.removeEventListener?.('change', update);
    });
    return () => stops.forEach((stop) => stop());
  });
  $effect(() => {
    // The command bar's height, for what goes under it: the columns beside
    // the plan stay in view below it, and what is brought into view (by a
    // press, the keyboard or a skip link) stops below it, not under it.
    const bar = commandBar;
    const root = document.documentElement;
    if (!bar || typeof ResizeObserver === 'undefined') return;
    const measure = () =>
      root.style.setProperty('--plan-bar-height', `${bar.offsetHeight}px`);
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    measure();
    return () => {
      observer.disconnect();
      root.style.removeProperty('--plan-bar-height');
    };
  });
  /** On a wide screen a card open together with Build order stands beside
   * the panel, at its left, so that the member can go down the order card by
   * card. It is the same element as in its column, moved by plan.css, so
   * that nothing being typed in it is lost when the panel opens or closes. */
  const cardBesideOrder = $derived(wide && cardOpen && panel === 'order');
  $effect(() => {
    // The window became narrow with both open: the card is in front, and
    // Build order is back once it closes.
    if (wide || panel !== 'order' || !cardOpen) return;
    untrack(() => {
      cardFrom = 'order';
      setPanel(null);
    });
  });
  $effect.pre(() => {
    // The address changed (an old link, or Back): the panel follows it.
    const open = activeTab === 'build-order';
    untrack(() => {
      if (open === (panel === 'order')) return;
      if (open) {
        if (!wide) cardChoice = null;
        cardFrom = 'page';
        byAddress = true;
        setPanel('order');
        return;
      }
      leaveOrder();
    });
  });
  /** The card has its own column, between the plan and the Summary. */
  const cardColumn = $derived(wide && roomy && cardOpen);
  /** The columns beside the plan: the card's own, and the Summary's, which
   * holds the strip and the card from 1100 to 1399 px. */
  let cardColumnElement = $state<HTMLElement>();
  let asideColumn = $state<HTMLElement>();
  $effect(() => {
    // The open card's head (its step, Close and name) stays at the top of
    // its column while the card scrolls, under the strip where there is one
    // (plan.css). The strip's height places the head, and the two heights
    // keep what is brought into view in the column below them.
    void cardChoice;
    const holders = [cardColumnElement, asideColumn].filter(
      (holder): holder is HTMLElement => !!holder,
    );
    if (!holders.length || typeof ResizeObserver === 'undefined') return;
    const parts = (holder: HTMLElement) => ({
      strip: holder.querySelector<HTMLElement>(':scope > .plan-summary-strip'),
      head: holder.querySelector<HTMLElement>(
        ':scope > .site-card > .site-card-head, :scope > .body-card > .body-card-head',
      ),
    });
    const measure = () => {
      for (const holder of holders) {
        const { strip, head } = parts(holder);
        holder.style.setProperty(
          '--plan-strip-height',
          `${strip?.offsetHeight ?? 0}px`,
        );
        holder.style.setProperty(
          '--plan-card-head-height',
          `${head?.offsetHeight ?? 0}px`,
        );
      }
    };
    const observer = new ResizeObserver(measure);
    let current = true;
    // The card is drawn once this has run: its head is measured after.
    void tick().then(() => {
      if (!current) return;
      for (const holder of holders)
        for (const part of Object.values(parts(holder)))
          if (part) observer.observe(part);
      measure();
    });
    return () => {
      current = false;
      observer.disconnect();
    };
  });
  /** The Summary is in the column beside the plan; otherwise it is a side
   * panel, opened from the strip. */
  const summaryBeside = $derived(wide && (roomy || !cardOpen));
  $effect(() => {
    // The Summary is back beside the plan (the card closed, or the window
    // grew): its side panel goes, and focus that was in it follows it.
    if (panel !== 'summary' || !summaryBeside) return;
    const hadFocus = !!document
      .getElementById('plan-panel-summary')
      ?.contains(document.activeElement);
    untrack(() => setPanel(null));
    if (hadFocus)
      void tick().then(() =>
        document.getElementById('plan-summary-title')?.focus(),
      );
  });
  $effect(() => {
    // The card goes with its site (removed in Build order, say), or with its
    // body once the galaxy data no longer has it.
    if (
      (cardSite !== null && !card) ||
      (cardBodyRef !== null && bodies.data && !cardBody)
    ) {
      cardChoice = null;
      // Build order comes back where the card had taken its place.
      untrack(() => {
        if (cardFrom === 'order' && panel === null) void openPanel('order');
      });
    }
  });

  /**
   * Keeps what was pressed where it is on the screen while a card opens or
   * closes beside it: the plan is then narrower or wider, its cards are laid
   * out again, and the build just pressed would otherwise move away.
   */
  async function holdInPlace(
    selector: string,
    change: () => void | Promise<void>,
  ): Promise<void> {
    const find = () => document.querySelector<HTMLElement>(selector);
    const before = find()?.getBoundingClientRect().top;
    await change();
    if (before === undefined || typeof requestAnimationFrame === 'undefined')
      return;
    // The cards are measured and laid out over the next two frames.
    for (let frame = 0; frame < 3 && active; frame += 1) {
      const moved = (find()?.getBoundingClientRect().top ?? before) - before;
      if (Math.abs(moved) > 1) window.scrollBy({ top: moved });
      await new Promise((done) => requestAnimationFrame(done));
    }
  }

  /** A tile opens its site's card, and pressing it again closes the card. */
  function toggleCard(id: string): void {
    void holdInPlace(`[data-plan-tile="${CSS.escape(id)}"]`, () =>
      cardSite === id ? closeCard() : showCard(id, 'page'),
    );
  }

  /** To the open card's name: its own heading in its column, or the heading
   * of the side panel it is in. */
  function focusCard(kind: 'site' | 'body'): void {
    (
      document.querySelector<HTMLElement>(`[data-plan-${kind}-card] h2`) ??
      document.getElementById(`plan-panel-${kind}-title`)
    )?.focus({ preventScroll: true });
  }

  async function showCard(id: string, from = cardFrom): Promise<void> {
    cardChoice = { kind: 'site', id };
    cardFrom = from;
    selectedSite = id;
    // On a narrow screen the card is a side panel, one at a time. The
    // Summary's panel makes way at any width: the card opens where it was.
    if (!wide || panel === 'summary') setPanel(null);
    await tick();
    focusCard('site');
  }

  /** A body's name selects it and opens its card; pressing it again closes
   * the card. */
  function toggleBodyCard(ref: string): void {
    selectedBody = ref;
    void holdInPlace(`[data-plan-body="${CSS.escape(ref)}"]`, () =>
      cardBodyRef === ref ? closeCard() : showBodyCard(ref),
    );
  }

  async function showBodyCard(ref: string): Promise<void> {
    cardChoice = { kind: 'body', ref };
    cardFrom = 'page';
    selectedBody = ref;
    if (!wide || panel === 'summary') setPanel(null);
    await tick();
    focusCard('body');
  }

  /** "Add a build here" on a body's card opens the same choices as the "+"
   * in the body's row, beside that "+". On a narrow screen the card is a side
   * panel that would cover them, so it makes way. */
  async function addFromBodyCard(ref: string): Promise<void> {
    if (!wide) cardChoice = null;
    leaveOrder();
    systemPane?.showBody(ref);
    await tick();
    if (!active) return;
    [...document.querySelectorAll<HTMLElement>('[data-plan-body]')]
      .find((row) => row.dataset.planBody === ref)
      ?.querySelector<HTMLButtonElement>('.add-build')
      ?.click();
  }

  /** Closes the card. Opened from Build order, focus goes back to its step
   * there, the panel opened again where the card took its place. Otherwise
   * it goes to the site's tile or the body's name, or, where that is gone or
   * hidden, to the site's body's name, else to System layout itself. */
  async function closeCard(bodyRef?: string | null): Promise<void> {
    const open = cardChoice;
    if (open === null) return;
    const toOrder =
      cardFrom === 'order' && (panel === 'order' || panel === null);
    cardChoice = null;
    if (toOrder && panel === null) await openPanel('order');
    else await tick();
    if (!active) return;
    if (toOrder) {
      const step =
        open.kind === 'site'
          ? document.getElementById(`plan-step-${open.id}`)
          : null;
      (
        step?.querySelector<HTMLElement>('[data-step-open]') ??
        document.getElementById('plan-panel-order-title')
      )?.focus({ preventScroll: true });
      step?.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    const shown = (element: HTMLElement | undefined) =>
      element && !element.closest('[hidden]') ? element : undefined;
    const bodyName = (ref: string | null | undefined) =>
      shown(
        [...document.querySelectorAll<HTMLElement>('[data-plan-body]')]
          .find((row) => row.dataset.planBody === ref)
          ?.querySelector<HTMLElement>('.body-name') ?? undefined,
      );
    const target =
      (open.kind === 'site'
        ? shown(
            [
              ...document.querySelectorAll<HTMLElement>('[data-plan-tile]'),
            ].find((tile) => tile.dataset.planTile === open.id),
          )
        : undefined) ??
      bodyName(open.kind === 'body' ? open.ref : bodyRef) ??
      document.getElementById('plan-system-layout') ??
      undefined;
    target?.focus({ preventScroll: true });
  }

  function removeFromCard(id: string): void {
    const site = model.sites.find((item) => item.site_id === id);
    if (!site || !change((current) => removeSite(current, id))) return;
    announcement = `${
      site.name ||
      facilities.find((item) => item.id === site.facility_id)?.name ||
      site.facility_id
    } removed from the plan.`;
    void closeCard(site.body_ref);
  }
  /** A step named in a side panel (Your sites, Cargo for planned builds): the panel
   * gets out of the way and the step's card opens, as from the Summary. */
  function goToStep(id: string): void {
    setPanel(null);
    void goToSite(id);
  }
  let reviewOpen = $state(false);
  let reviewTrigger = $state<HTMLButtonElement>();
  /** What More holds, for its title: more where the bar is short of room. */
  const moreTitle = $derived(
    [
      phone ? 'Review & export' : '',
      wide ? '' : 'Built so far or Whole plan built, the side panels',
      'export, copy, import or abandon the plan, or open the system on another site',
    ]
      .filter(Boolean)
      .join('; ')
      .replace(/^./u, (first) => first.toUpperCase()),
  );
  /** Review & export from the More menu (on a phone): the menu shuts, and
   * More is what Review goes back to when it closes. */
  function reviewFromMenu(): void {
    closeMore();
    reviewOpen = !reviewOpen;
  }
  /** A build or body chosen in Review & export: Review closes first, so the
   * card or row it goes to is not left behind it, and focus goes there (the
   * card's heading, or the body's name or slot count). */
  function fromReview(go: () => Promise<void>): void {
    reviewOpen = false;
    void go();
  }
  let importNotes = $state<{ code: string; detail: string }[]>([]);
  let ravenBusy = $state(false);
  /** What the last "Download for Raven Colonial" saved, and what it left out. */
  let ravenNote = $state('');
  let active = true;
  onDestroy(() => {
    active = false;
  });
  const request = $derived(
    bodies.data ? toPlanRequest(model, bodies.data) : null,
  );
  const requestKey = $derived(request ? JSON.stringify(request) : '');
  const stale = $derived(
    requestKey !== evaluatedRequest || !!evaluationError || pending,
  );
  const whyStep = $derived(
    evaluation?.steps.find((step) => step.site_id === whySite),
  );
  const whyBuild = $derived(
    model.sites.find(
      (site) => site.site_id === (whyEconomy?.siteId ?? whySite),
    ),
  );
  const economyRules = $derived(
    evaluation && whyEconomy
      ? economyRuleIds(
          whyEconomy.economyName,
          evaluation.economies.now.find(
            (port) => port.site_id === whyEconomy?.siteId,
          )?.economies ?? [],
          evaluation.economies.after_plan.find(
            (port) => port.site_id === whyEconomy?.siteId,
          )?.economies ?? [],
        )
      : [],
  );

  $effect(() => {
    const deadline = retryAt;
    if (!deadline) {
      retrySeconds = 0;
      return;
    }
    const update = () => {
      retrySeconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    };
    update();
    const timer = setInterval(() => {
      update();
      if (retrySeconds === 0) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  });

  function tryAgain(): void {
    if (canRetry && !pending && Date.now() >= retryAt) retryEvaluation?.();
  }

  $effect(() => {
    // Checked again when the question is another one, not each time the plan
    // is read afresh from where it is kept.
    const fingerprint = requestKey;
    const snapshot = untrack(() => request);
    canRetry = false;
    retryAt = 0;
    retryEvaluation = null;
    if (!snapshot || !$colonyProjects.hydrated) return;
    if (snapshot.sites.length === 0) {
      pending = false;
      evaluationError = '';
      evaluationIssues = [];
      announcement = '';
      return;
    }
    const controller = new AbortController();
    let current = true;
    pending = true;
    evaluationError = '';
    evaluationIssues = [];
    announcement = '';
    const evaluate = (): void => {
      pending = true;
      evaluationError = '';
      evaluationIssues = [];
      canRetry = false;
      retryAt = 0;
      void evaluateV3Plan(snapshot, controller.signal)
        .then((result) => {
          if (!current) return;
          evaluation = result;
          evaluatedRequest = fingerprint;
          announcement = `${result.summary.BLOCKED} blocked steps. ${result.summary.NEEDS_INFO} steps need information.`;
        })
        .catch((error: unknown) => {
          if (!current) return;
          const invalid =
            error instanceof ApiError && error.status === 400
              ? (error.body as PlanInvalidV1)
              : null;
          evaluationIssues =
            invalid?.error === 'plan_invalid' && Array.isArray(invalid.issues)
              ? invalid.issues
              : [];
          evaluationError = evaluationIssues.length
            ? evaluationIssues.map((issue) => issue.message).join(' ')
            : 'The plan could not be evaluated. Try again shortly.';
          const status = error instanceof ApiError ? error.status : 0;
          canRetry =
            status === 0 || status === 429 || (status >= 500 && status < 600);
          const seconds =
            error instanceof Error && 'retryAfterSeconds' in error
              ? error.retryAfterSeconds
              : null;
          if (canRetry && typeof seconds === 'number' && seconds > 0)
            retryAt = Date.now() + seconds * 1000;
        })
        .finally(() => {
          if (current) pending = false;
        });
    };
    retryEvaluation = evaluate;
    const timer = setTimeout(evaluate, 250);
    return () => {
      current = false;
      clearTimeout(timer);
      controller.abort();
    };
  });

  /** Keeps a plan in this browser, from where it goes to the member's
   * account: every change, undo and redo comes here. */
  function save(next: PlannerModel): boolean {
    const projects = $colonyProjects.value;
    const nextRecord = plannerToRecord(next, record, { systemName });
    const saved = colonyProjects.set({
      ...projects,
      state: {
        ...projects.state,
        projects: { ...projects.state.projects, [nextRecord.id]: nextRecord },
      },
    });
    actionError = saved
      ? ''
      : 'This browser could not save the plan. Export a copy before leaving.';
    return saved;
  }

  /** Opens a named copy over the plan, as one change. Undo also puts back
   * which copy the plan was opened from before. False when it did not open:
   * the page says why. */
  function openCopy(copy: PlanCopy, plan: PlannerModel): boolean {
    const was = openedNow(systemId);
    const lastStep = past.at(-1);
    change((current) => replacePlan(current, plan), `“${copy.name}” opened`);
    if (planKey(model) !== planKey(plan)) return false;
    // The copy's own links to real sites, for the sites that no step of the
    // opened plan has.
    const steps = new Set(plan.sites.map((site) => site.site_id));
    const links = Object.entries(copy.links).flatMap(([market, stepId]) => {
      const now = siteLinks.joined[market] ?? null;
      if (!steps.has(stepId) || (now !== null && steps.has(now))) return [];
      const marketId = Number(market);
      siteLinks.join(marketId, stepId);
      return [{ marketId, stepId: now }];
    });
    const step = past.at(-1);
    if (step && step !== lastStep)
      past = [
        ...past.slice(0, -1),
        { ...step, openedCopy: was, ...(links.length ? { links } : {}) },
      ];
    keepOpened(systemId, copy.id);
    return true;
  }

  /** Changes the plan. ``label`` says what the change was, for Undo; without
   * one, it is worked out from the plan before and after. */
  function change(
    action: (current: PlannerModel) => PlannerModel,
    label?: string,
  ): boolean {
    try {
      const before = model;
      const saved = save(action(before));
      remember(before, label ?? describeChange(before, model, changeWords));
      return saved;
    } catch (error) {
      actionError =
        error instanceof Error
          ? error.message
          : 'The plan could not be changed.';
      return false;
    }
  }

  // Undo and redo: the plan before each change, up to 50 of them, kept in
  // memory while the page is open (not in the browser's storage).
  let past = $state.raw<HistoryEntry[]>([]);
  let future = $state.raw<HistoryEntry[]>([]);
  /** The plan as this page last left it. A different one came from elsewhere
   * (another tab, say), and the steps no longer lead back from it. */
  let lastWritten: string | null = null;
  let historySystem: Id64 | null = null;
  const changeWords: ChangeWords = {
    site: (site) =>
      site.name ||
      facilities.find((item) => item.id === site.facility_id)?.name ||
      site.facility_id,
    facility: (id) => facilities.find((item) => item.id === id)?.name ?? id,
    body: (ref) => locationLabel(ref, locations, bodies.data, systemName),
  };
  const undoTitle = $derived.by(() => {
    const last = past.at(-1);
    if (!last) return 'Nothing to undo';
    return last.label ? `Undo: ${last.label}` : 'Undo the last change';
  });
  const redoTitle = $derived.by(() => {
    const last = future.at(-1);
    if (!last) return 'Nothing to redo';
    return last.label ? `Redo: ${last.label}` : 'Redo the change undone';
  });

  function forgetHistory(): void {
    past = [];
    future = [];
    lastWritten = null;
  }
  $effect.pre(() => {
    // Another system starts with nothing to undo.
    if (systemId === historySystem) return;
    historySystem = systemId;
    forgetHistory();
  });
  $effect(() => {
    const key = planKey(model);
    if (lastWritten !== null && key !== lastWritten) forgetHistory();
  });

  /** Keeps the plan from before a change, when the change was made. */
  function remember(before: PlannerModel, label: string | null): void {
    const key = planKey(model);
    if (key === planKey(before)) return;
    if (linking !== null && past.at(-1) === linking) {
      // "Docked? Build it" links a real site and changes its step in one
      // press: one step, which keeps the plan from before both.
      future = [];
      lastWritten = key;
      return;
    }
    const renamed = renamedSite(before, model) ?? undefined;
    const last = past.at(-1);
    if (
      renamed !== undefined &&
      last?.renamed === renamed &&
      !future.length &&
      lastWritten === planKey(before)
    ) {
      // A name typed letter by letter is one step: the plan from before the
      // first letter is kept, and the words say the name as it is now.
      past =
        key === planKey(last.model)
          ? past.slice(0, -1)
          : [
              ...past.slice(0, -1),
              {
                ...last,
                label: describeChange(last.model, model, changeWords),
              },
            ];
      lastWritten = key;
      return;
    }
    past = pushHistory(past, { model: before, label, renamed });
    future = [];
    lastWritten = key;
  }

  /** The link just made, for the step change that comes with it. */
  let linking: HistoryEntry | null = null;

  /** Says a real site is a step, or with null that it is no step: from
   * "Docked? Build it" or Your sites. It can be undone like a change. */
  function linkSite(marketId: number, stepId: string | null): void {
    const was = siteLinks.joined[String(marketId)] ?? null;
    if (was === stepId) return;
    siteLinks.join(marketId, stepId);
    const site =
      realSites?.find((item) => item.market_id === marketId)?.site_name ||
      'A construction site';
    const step = model.sites.find((item) => item.site_id === (stepId ?? was));
    // The step by its facility: the step may have taken the site's name.
    const name = step ? changeWords.facility(step.facility_id) : 'its step';
    const entry: HistoryEntry = {
      model,
      label: stepId
        ? `${site} linked to ${name}`
        : `${site} unlinked from ${name}`,
      links: [{ marketId, stepId: was }],
    };
    past = pushHistory(past, entry);
    future = [];
    lastWritten = planKey(model);
    linking = entry;
    queueMicrotask(() => {
      if (linking === entry) linking = null;
    });
  }
  /** Puts what stands in the game in the plan, with the links to its sites:
   * one change, and one Undo for all of it. */
  function putFromGame({ model: next, links }: Put, label: string): boolean {
    const was = links.map(({ marketId }) => ({
      marketId,
      stepId: siteLinks.joined[String(marketId)] ?? null,
    }));
    const before = model;
    if (!change(() => next, label)) return false;
    // Links alone change nothing in the plan, and are an Undo of their own.
    if (planKey(before) === planKey(model))
      past = pushHistory(past, { model: before, label });
    past = [...past.slice(0, -1), { ...past.at(-1)!, links: was }];
    lastWritten = planKey(model);
    for (const { marketId, stepId } of links) siteLinks.join(marketId, stepId);
    return true;
  }
  /** The links as Your sites sees them, with each one it makes kept for Undo. */
  const linksWithUndo: SiteLinks = {
    get joined() {
      return siteLinks.joined;
    },
    join: linkSite,
  };

  /** Puts the plan back as it was before the last change, or makes again the
   * change last undone, through the same save as any change. */
  async function stepHistory(direction: 'undo' | 'redo'): Promise<void> {
    const entry = (direction === 'undo' ? past : future).at(-1);
    if (!entry) return;
    const current = model;
    const links = entry.links?.map(({ marketId }) => ({
      marketId,
      stepId: siteLinks.joined[String(marketId)] ?? null,
    }));
    try {
      // A link alone leaves the plan as it is.
      if (planKey(entry.model) !== planKey(current)) save(entry.model);
    } catch (error) {
      actionError =
        error instanceof Error
          ? error.message
          : 'The plan could not be changed.';
      return;
    }
    const key = planKey(model);
    // The browser kept the plan as it was (a newer copy of the app wrote it).
    if (key !== planKey(entry.model)) return;
    for (const link of entry.links ?? [])
      siteLinks.join(link.marketId, link.stepId);
    const back: HistoryEntry = { model: current, label: entry.label, links };
    if (entry.openedCopy !== undefined) {
      back.openedCopy = openedNow(systemId);
      keepOpened(systemId, entry.openedCopy);
    }
    if (direction === 'undo') {
      past = past.slice(0, -1);
      future = pushHistory(future, back);
    } else {
      future = future.slice(0, -1);
      past = pushHistory(past, back);
    }
    lastWritten = key;
    await tick();
    if (!active) return;
    announcement = `${direction === 'undo' ? 'Undone' : 'Redone'}: ${
      entry.label ??
      (direction === 'undo' ? 'the last change' : 'the change undone')
    }.`;
    // A button that has nothing more to do is switched off: focus goes to
    // the other one, so it is not left on nothing.
    const pressed = document.activeElement;
    if (pressed instanceof HTMLButtonElement && pressed.disabled)
      pressed.parentElement
        ?.querySelector<HTMLElement>('.plan-history-button:not(:disabled)')
        ?.focus();
  }

  /** Ctrl+Z (⌘Z) undoes and Ctrl+Shift+Z or Ctrl+Y (⌘⇧Z) redoes, except
   * while typing, where they undo the typing, and in a pop-out (a slot editor,
   * say, which shows its own figures) or behind the Why drawer. A side panel
   * is part of the page: they work in it. */
  function historyKeydown(event: KeyboardEvent): void {
    const direction = historyShortcut(event);
    if (!direction || event.defaultPrevented || isTextField(event.target))
      return;
    if (
      whySite !== null ||
      whyEconomy !== null ||
      (event.target instanceof Element &&
        event.target.closest('[role="dialog"]:not(.side-panel)'))
    )
      return;
    if (!(direction === 'undo' ? past : future).length) return;
    event.preventDefault();
    void stepHistory(direction);
  }
  function makeSite(facility: PlanFacilityV1, ref: string | null): PlannerSite {
    return {
      schema: 'cpe_site_v1',
      site_id: crypto.randomUUID(),
      facility_id: facility.id,
      body_ref: ref,
      slot_kind: facility.allowed_location.includes('surface')
        ? 'surface'
        : 'orbital',
      status: 'planned',
      name: '',
    };
  }
  function add(
    facility: PlanFacilityV1,
    ref: string,
    layout?: string,
  ): boolean {
    const site = { ...makeSite(facility, ref), ...(layout ? { layout } : {}) };
    change((current) => addSite(current, site));
    // Storage failures can retain a usable in-memory plan. Announce only if
    // the site actually exists; a rejected model/version change adds nothing.
    const added = model.sites.some((item) => item.site_id === site.site_id);
    if (added) selectedSite = site.site_id;
    return added;
  }
  /** Builds the engine found, at the end of the plan as one change, which one
   * Undo takes back. False when the plan did not take them. */
  function addFound(
    builds: readonly Pick<
      PlannerSite,
      'facility_id' | 'body_ref' | 'slot_kind'
    >[],
    label: string,
  ): boolean {
    const before = model.sites.length;
    change(
      (current) =>
        builds.reduce(
          (plan, { facility_id, body_ref, slot_kind }) =>
            addSite(plan, {
              schema: 'cpe_site_v1',
              site_id: crypto.randomUUID(),
              facility_id,
              body_ref,
              slot_kind,
              status: 'planned',
              name: '',
            }),
          current,
        ),
      label,
    );
    if (model.sites.length === before) return false;
    announcement = `${label}.`;
    return true;
  }
  /** The free slots the member leaves empty: Plan's suggestions build in none
   * of them, so an answer is for these too. */
  const keepFree = $derived(
    request && bodies.data ? keepFreeOf(model, bodies.data, request) : [],
  );
  const askedFor = $derived(`${requestKey} ${JSON.stringify(keepFree)}`);
  function leaveEmpty(ref: string, slots: Partial<KeptFree>): void {
    change((current) => setKeptFree(current, bodies.data, ref, slots));
  }
  /** "I want it to sell", on a port's card: the ways are asked for the plan
   * as it is. */
  const want = $derived<WantToSell | null>(
    request && bodies.data
      ? {
          planKey: askedFor,
          ask: (siteId, good, signal) =>
            sellV3Plan(
              { plan: request, site_id: siteId, good, keep_free: keepFree },
              signal,
            ),
          add: (way, label) => addFound(way.builds, label),
          isGuess: (ref) =>
            !!bodies.data &&
            predictedSurfaceRefs(model, bodies.data, request).includes(ref),
        }
      : null,
  );
  /** "What could this body have?", on a body's card. */
  const could = $derived<CouldHave | null>(
    request && bodies.data
      ? {
          planKey: askedFor,
          started: request.sites.length > 0,
          signedIn: $auth.authenticated,
          ask: (body_ref, signal) =>
            chooseV3PlanBody(
              {
                plan: request,
                predicted_surface_slots: bodies.data
                  ? predictedSurfaceRefs(model, bodies.data, request)
                  : [],
                body_ref,
                keep_free: keepFree,
              },
              signal,
            ),
          add: (choice, label) => addFound(choice.builds, label),
          table: goods,
        }
      : null,
  );
  function isPort(facilityId: string): boolean {
    return facilities.some(
      (facility) => facility.id === facilityId && facility.is_port,
    );
  }
  async function abandon(): Promise<void> {
    if (!model.sites.length || primaryProtected) return;
    if (
      !window.confirm(
        `Abandon this plan? All ${model.sites.length} sites for ${systemName} will be removed${planAccount.onAccount ? ', on every device you sign in on' : ''}, as if the claim were cancelled. Slot counts are kept.`,
      )
    )
      return;
    if (!change(abandonPlan, 'Plan abandoned')) return;
    await tick();
    if (active) announcement = 'Plan abandoned.';
  }
  /** A tile still on the page (not filtered away). */
  function shownTile(id: string): HTMLElement | undefined {
    return [...document.querySelectorAll<HTMLElement>('[data-plan-tile]')].find(
      (tile) => tile.dataset.planTile === id && !tile.closest('[hidden]'),
    );
  }

  /**
   * Goes to a site the way a tile does: its card opens, and its tile (or,
   * with Build order open, its step) is brought into view. From a step's
   * name in Build order, from the Summary (a step in Needs attention, or a
   * build in Building now), from Review & export, and from Your sites and
   * Cargo for planned builds. Why stays a button on the card.
   */
  async function goToSite(id: string): Promise<void> {
    const site = model.sites.find((item) => item.site_id === id);
    if (!site) return;
    const from = panel === 'order' ? 'order' : 'page';
    await showCard(id, from);
    if (!active) return;
    if (from === 'order') {
      // On a narrow screen the card is where the order was: nothing moves.
      if (panel !== 'order') return;
      // The step may be filtered out of the list: then the list shows all.
      if (!document.getElementById(`plan-step-${id}`)) {
        filter = 'All';
        await tick();
        if (!active) return;
      }
      document
        .getElementById(`plan-step-${id}`)
        ?.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    let tile = shownTile(id);
    if (!tile && site.body_ref) {
      // Its body is filtered away: the body list shows it again.
      systemPane?.showBody(site.body_ref);
      await tick();
      if (!active) return;
      tile = shownTile(id);
    }
    tile?.scrollIntoView?.({ block: 'nearest' });
  }

  /** Goes to a body from Needs attention: its card opens, and its row in
   * System layout is brought into view (the body list comes back, and a
   * filter that hides it is lifted). */
  async function goToBody(ref: string): Promise<void> {
    await showBodyCard(ref);
    if (!active) return;
    systemPane?.showBody(ref);
    await tick();
    if (!active) return;
    [...document.querySelectorAll<HTMLElement>('[data-plan-body]')]
      .find((row) => row.dataset.planBody === ref)
      ?.scrollIntoView?.({ block: 'nearest' });
  }

  /** "Skip to Summary": to the Summary beside the plan, or, where it is a
   * side panel, that panel opened. Focus goes to its heading, which Build
   * order would cover. */
  async function skipToSummary(event: MouseEvent): Promise<void> {
    event.preventDefault();
    if (summaryBeside) leaveOrder();
    if (!summaryBeside && panel !== 'summary') await openPanel('summary');
    else await tick();
    if (!active) return;
    const heading = document.getElementById(
      summaryBeside ? 'plan-summary-title' : 'plan-panel-summary-title',
    );
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView?.({ block: 'nearest' });
  }

  /** "Skip to bodies": to the first body's name, past System layout's own
   * controls. On a narrow screen Build order would cover it. */
  async function skipToBodies(event: MouseEvent): Promise<void> {
    event.preventDefault();
    if (!wide) leaveOrder();
    await tick();
    if (!active) return;
    const pane = document.getElementById('plan-system-layout');
    const target =
      pane?.querySelector<HTMLElement>(
        '[data-plan-body] .body-name, [data-plan-tile]',
      ) ?? pane;
    target?.focus();
    target?.scrollIntoView?.({ block: 'nearest' });
  }

  /** "Skip to build order": its panel opens, and focus goes to the first
   * step, past the panel's own buttons. */
  async function skipToOrder(event: MouseEvent): Promise<void> {
    event.preventDefault();
    if (panel !== 'order') await openPanel('order');
    if (!active) return;
    const target =
      orderPanel()?.querySelector<HTMLElement>('.build-step') ??
      document.getElementById('plan-panel-order-title');
    target?.focus();
    target?.scrollIntoView?.({ block: 'nearest' });
  }

  function showWhy(id: string): void {
    whyEconomy = null;
    selectedSite = id;
    filter = 'All';
    whySite = id;
  }
  function showEconomyWhy(selection: EconomyWhySelection): void {
    whySite = null;
    whyEconomy = selection;
  }
  async function closeWhy(): Promise<void> {
    whySite = null;
    whyEconomy = null;
    await tick();
    // A panel that closed can hide the opener the drawer would return to.
    if (
      active &&
      (document.activeElement === document.body ||
        document.activeElement?.closest('[hidden]'))
    ) {
      document.getElementById('plan-system-layout')?.focus();
    }
  }
  async function selectBody(
    ref: string,
    kind?: 'orbital' | 'surface',
  ): Promise<void> {
    selectedBody = ref;
    leaveOrder();
    systemPane?.showBody(ref);
    await tick();
    if (!active) return;
    const row = [
      ...document.querySelectorAll<HTMLElement>('[data-plan-body]'),
    ].find((element) => element.dataset.planBody === ref);
    const target = row?.querySelector<HTMLElement>(
      kind ? `[data-slot-kind="${kind}"]` : '.body-name',
    );
    target?.focus();
    target?.scrollIntoView?.({ block: 'nearest' });
  }
  function insertPayer(facilityId: string): void {
    const facility = facilities.find((item) => item.id === facilityId);
    if (!facility || !whySite) return;
    const before = whySite;
    change((current) =>
      insertSiteBefore(
        current,
        makeSite(
          facility,
          findFreeLocation(current, locations, facility, bodies.data),
        ),
        before,
      ),
    );
  }
  function saveFile(name: string, text: string): void {
    const url = URL.createObjectURL(
      new Blob([text], { type: 'application/json' }),
    );
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function download(): void {
    saveFile(`colony-plan-DRAFT-${systemId}.json`, exportPlan(model));
  }
  /** "Download for Raven Colonial": Raven's own record of this system, asked
   * for once, with the plan's builds written into it (raven-export.ts). */
  async function downloadForRaven(): Promise<void> {
    closeMore();
    if (ravenBusy || !bodies.data) return;
    const data = bodies.data;
    ravenBusy = true;
    actionError = '';
    ravenNote = '';
    try {
      const text = await fetchRavenLayout(systemId);
      if (!active) return;
      const result = planToRaven(
        model,
        data,
        readRavenRecord(text, systemId),
        Date.now(),
      );
      // The line says what is left out before the file is saved.
      ravenNote = ravenExportNote(result);
      announcement = ravenNote;
      await tick();
      if (!active || !result.written) return;
      saveFile(ravenFileName(nameKnown ? systemName : systemId), result.text);
    } catch (error) {
      if (active) actionError = ravenExportError(error);
    } finally {
      ravenBusy = false;
    }
  }
  /** "Export plan (draft)" from the More menu: the menu closes first. */
  function exportFromMenu(): void {
    closeMore();
    download();
  }
  /** "Abandon plan" from the More menu: the menu closes as the question is
   * answered (the page cannot redraw while the browser's question is up). */
  async function abandonFromMenu(): Promise<void> {
    closeMore();
    await abandon();
  }
  async function upload(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      if (file.size > MAX_IMPORT_BYTES)
        throw new Error('Plan files must be no larger than 2 MB.');
      const text = await file.text();
      if (!active) return;
      // Validate the entire file before presenting a replacement confirmation.
      let candidate = importPlan(text, systemId, { confirmOtherSystem: true });
      const source = (JSON.parse(text) as { system_id64: string }).system_id64;
      if (!bodies.data)
        throw new Error(
          'Wait for the system bodies to load before importing a plan.',
        );
      if (candidate.sites[0] && !isPort(candidate.sites[0].facility_id))
        throw new Error(
          "This plan's first site is not a port, so it cannot be the Primary Port.",
        );
      if (source !== systemId) {
        if (
          !window.confirm(
            `This file belongs to system ${source}. Import its sites and slot counts into ${systemName} (${systemId})? Missing or non-current locations will become Unplaced. A completed Primary Port without a location here will stay editable until you give it one.`,
          )
        )
          return;
        candidate = unplaceMissingLocations(candidate, bodies.data);
      }
      rejectInvalidLocations(candidate, bodies.data);
      if (
        !window.confirm(
          `Replace this system's planner sites and slot counts with ${candidate.sites.length} imported sites? Older plan items will be kept.`,
        )
      )
        return;
      change(
        (current) => replacePlan(current, candidate),
        'Plan imported from a file',
      );
    } catch (error) {
      actionError =
        error instanceof Error
          ? error.message
          : 'The plan file could not be read.';
    }
  }
  async function uploadRaven(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      if (file.size > MAX_IMPORT_BYTES)
        throw new Error('Plan files must be no larger than 2 MB.');
      const text = await file.text();
      if (!active) return;
      await applyRaven(keepId64Digits(text), 'This file');
    } catch (error) {
      actionError =
        error instanceof Error
          ? error.message
          : 'The Raven layout file could not be read.';
    }
  }
  /** Import from Raven: asks Raven Colonial for this system, with no file. */
  async function fetchRaven(): Promise<void> {
    closeMore();
    if (ravenBusy) return;
    ravenBusy = true;
    actionError = '';
    try {
      const text = await fetchRavenLayout(systemId);
      if (!active) return;
      await applyRaven(text, "Raven Colonial's answer");
    } catch (error) {
      if (active)
        actionError =
          error instanceof Error
            ? error.message
            : 'Raven Colonial could not be read.';
    } finally {
      ravenBusy = false;
    }
  }
  /** Checks a Raven layout's text, asks before replacing, and applies it.
   * ``what`` names where the text came from, for the messages. */
  async function applyRaven(text: string, what: string): Promise<void> {
    let raw: unknown;
    try {
      raw = JSON.parse(text, (key: string, value: unknown) => {
        // Reject rounded numeric identifiers at the boundary. A system's
        // number has already been quoted (keepId64Digits); string
        // identifiers keep their exact digits through JSON decoding.
        if (
          ['id64', 'id', 'num', 'bodyNum'].includes(key) &&
          typeof value === 'number' &&
          !Number.isSafeInteger(value)
        )
          throw new Error(
            `This Raven layout contains a numeric ${key} that is not a safe integer; its exact digits cannot be imported. Use a string for a large system or site id.`,
          );
        return value;
      });
    } catch (error) {
      if (error instanceof SyntaxError)
        throw new Error(
          `${what} is not a Raven Colonial layout (it is not valid JSON).`,
        );
      throw error;
    }
    const result = parseRavenLayout(raw);
    if (!result.ok || !result.system)
      throw new Error(
        result.errors[0]?.detail ?? `${what} is not a Raven Colonial layout.`,
      );
    if (!bodies.data)
      throw new Error(
        'Wait for the system bodies to load before importing a plan.',
      );
    if (result.system.id64 !== systemId)
      throw new Error(
        `This Raven layout is for ${result.system.name} (${result.system.id64}). Open that system's planner to import it.`,
      );
    if (!catalogue.data)
      throw new Error(
        'Wait for the planner catalogue to load before importing a Raven layout.',
      );
    const { model: candidate, warnings } = ravenToPlannerModel(
      result,
      bodies.data,
      facilities,
      model,
    );
    if (candidate.sites.length === 0)
      throw new Error('Raven Colonial has no sites for this system yet.');
    if (candidate.sites[0] && !isPort(candidate.sites[0].facility_id))
      throw new Error(
        "This plan's first site is not a port, so it cannot be the Primary Port.",
      );
    rejectInvalidLocations(candidate, bodies.data);
    const count = candidate.sites.length;
    const unplaced = candidate.sites.filter(
      (site) => site.body_ref === null,
    ).length;
    if (
      !window.confirm(
        `Replace this system's planner sites and slot counts with ${count} sites from Raven Colonial? ${unplaced} will be Unplaced and ${warnings.length} items need checking. The first site becomes the Primary Port.`,
      )
    )
      return;
    if (
      !change(
        (current) => replacePlan(current, candidate),
        'Plan imported from Raven Colonial',
      )
    )
      return;
    importNotes = warnings;
    await tick();
    if (active) announcement = `${count} sites imported from Raven Colonial.`;
  }
</script>

<svelte:window onclick={moreOutside} onkeydown={historyKeydown} />

{#snippet bodyCard(data: PlanBodiesV1, closeButton: boolean)}
  {#if cardBody}
    {#key cardBody.body_ref}
      <BodyCard
        location={cardBody}
        {model}
        {facilities}
        bodies={data}
        {systemName}
        {closeButton}
        onclose={() => closeCard()}
        onslot={(ref, kind, value) =>
          change((current) => setSlotCount(current, ref, kind, value))}
        onkeep={leaveEmpty}
        onaddbuild={addFromBodyCard}
        onselectsite={showCard}
        {could}
      />
    {/key}
  {/if}
{/snippet}

{#snippet siteCard(data: PlanBodiesV1, closeButton: boolean)}
  {#if card}
    {#key card.site_id}
      <SiteCard
        site={card}
        {model}
        {facilities}
        {locations}
        bodies={data}
        {systemName}
        {evaluation}
        {stale}
        {view}
        {closeButton}
        onclose={() => closeCard()}
        onupdate={(id, patch) =>
          change((current) => updateSite(current, id, patch))}
        onremove={removeFromCard}
        onselectsite={showCard}
        onwhy={showWhy}
        oneconomywhy={showEconomyWhy}
        {realSites}
        joined={siteLinks.joined}
        {lookingForSites}
        onlink={(id, marketId) => linkSite(marketId, id)}
        onlook={() => void lookForSites()}
        onoffhaul={takeOffHaul}
        onasking={(marketId) => (askingOffHaul = marketId)}
        {snapshots}
        {goods}
        {want}
        gameSystem={systemId}
      />
    {/key}
  {/if}
{/snippet}

{#snippet summary(data: PlanBodiesV1, inPanel: boolean)}
  <SummaryPane
    {model}
    bodies={data}
    {facilities}
    {locations}
    {evaluation}
    {view}
    error={evaluationError}
    {canRetry}
    {retrySeconds}
    onretry={tryAgain}
    {pending}
    {stale}
    onsite={goToSite}
    onbody={goToBody}
    {systemName}
    {inPanel}
    {realSites}
    joined={siteLinks.joined}
    {snapshots}
    onimprove={(stat) => void improveStat(stat)}
  />
{/snippet}

{#snippet stripTier(tier: 2 | 3, value: number)}
  <span
    class="plan-chip plan-balance-tier"
    class:short={value < 0}
    data-plan-strip-balance={tier}
    >T{tier}
    {signedPoints(value)}{#if value < 0}<span class="plan-sr-only"
        >&nbsp;short</span
      >{/if}</span
  >
{/snippet}

<!-- The Summary in short, where it cannot be beside the plan in full: the
     points for the view it shows, how many steps are blocked and how much
     needs attention. Pressing it opens the whole Summary. -->
{#snippet summaryStrip(where: 'bar' | 'column')}
  <button
    type="button"
    id="plan-tool-summary"
    class={`plan-summary-strip ${where}`}
    aria-expanded={panel === 'summary'}
    aria-controls="plan-panel-summary"
    title="Open the Summary: points, system stats, what needs attention and what is being built"
    data-plan-summary-strip
    onclick={() => togglePanel('summary')}
  >
    <span class="plan-summary-strip-name">Summary</span>
    {#if balance}<span class="plan-balance" class:stale
        ><span class="plan-sr-only"
          >{view === 'now'
            ? 'Points built so far:'
            : 'Points with the whole plan built:'}</span
        >
        {@render stripTier(2, balance.t2)}
        {@render stripTier(3, balance.t3)}<span class="plan-sr-only">,</span
        ></span
      >{/if}
    <!-- Where the bar is short of room the word "blocked" goes, and the ✗
         and the number stay; a screen reader still hears "6 blocked". -->
    {#if blockedCount > 0}<span
        class="plan-summary-strip-blocked"
        class:stale
        data-plan-strip-blocked
        ><PlanIcon kind="BLOCKED" />{`${blockedCount} `}<span
          class="plan-summary-strip-blocked-word">blocked</span
        ><span class="plan-sr-only">,</span></span
      >{/if}
    <span class="plan-summary-strip-attention"
      >{attentionTotal
        ? `Needs attention: ${attentionTotal}`
        : 'Nothing needs attention'}<span aria-hidden="true">›</span></span
    >
  </button>
{/snippet}

<!-- Built so far or Whole plan built: in the command bar, or in its More menu where
     the bar is short of room. -->
{#snippet viewChoice(inMenu: boolean)}
  <div class="plan-view" role="group" aria-label="Builds counted">
    <span class="plan-view-label" aria-hidden="true">Show:</span>
    {#each VIEWS as [value, label, title] (value)}<button
        type="button"
        {title}
        aria-pressed={view === value}
        onkeydown={inMenu ? moreKeydown : undefined}
        onclick={() => chooseView(value, inMenu)}>{label}</button
      >{/each}
  </div>
{/snippet}

<!-- A side panel's button: in the command bar, or in its More menu where
     the bar is short of room. -->
{#snippet panelButton(item: (typeof PANELS)[number], inMenu: boolean)}
  <button
    type="button"
    id={`plan-tool-${item.name}`}
    class="plan-tool"
    aria-expanded={panel === item.name}
    aria-controls={item.id}
    onkeydown={inMenu ? moreKeydown : undefined}
    onclick={() => togglePanel(item.name)}
    ><item.icon size={16} aria-hidden="true" /><span class="plan-bar-long"
      >{item.label}</span
    ><span class="plan-bar-short" aria-hidden="true">{item.short}</span
    >{item.name === 'sites' ? ` (${siteCount})` : ''}</button
  >
{/snippet}

<!-- Undo and Redo: in the command bar, and in Build order's panel, which
     covers them there: a build moved by mistake is put back where it was
     moved. -->
{#snippet historyButtons()}
  <button
    type="button"
    class="plan-history-button"
    disabled={!past.length}
    title={undoTitle}
    aria-keyshortcuts="Control+Z Meta+Z"
    onclick={() => stepHistory('undo')}
    ><Undo2 size={16} aria-hidden="true" /><span class="plan-history-word"
      >Undo</span
    ></button
  >
  <button
    type="button"
    class="plan-history-button"
    disabled={!future.length}
    title={redoTitle}
    aria-keyshortcuts="Control+Shift+Z Control+Y Meta+Shift+Z"
    onclick={() => stepHistory('redo')}
    ><Redo2 size={16} aria-hidden="true" /><span class="plan-history-word"
      >Redo</span
    ></button
  >
{/snippet}

<main class="plan-workspace product-page">
  {#if bodies.data}
    <!-- For the keyboard: past the header and the toolbar, to the plan or to
         the Summary, which are a long way apart in a big plan. Shown only
         while they have focus. -->
    <div class="plan-skip-links">
      <a href="#plan-system-layout" onclick={skipToBodies}>Skip to bodies</a>
      <a href="#plan-build-order" onclick={skipToOrder}>Skip to build order</a>
      <a href="#plan-summary-title" onclick={skipToSummary}>Skip to Summary</a>
    </div>
  {/if}
  <!-- What the page is about: the system's name, then the plan in one line. -->
  <div class="plan-header">
    <p class="plan-sr-only">Plan</p>
    <PageHeader title={systemName} system={nameKnown}>
      {#snippet facts()}
        <div class="plan-facts">
          {#if balance || slotSums}<p
              class="plan-title-figures"
              data-plan-title-figures
            >
              {#if balance}<span class="plan-balance" class:stale>
                  <span class="plan-sr-only"
                    >{view === 'now'
                      ? 'Points built so far:'
                      : 'Points with the whole plan built:'}</span
                  >
                  {#each TIERS as tier (tier)}
                    {@const value = tier === 2 ? balance.t2 : balance.t3}
                    <span
                      class="plan-chip plan-balance-tier"
                      class:short={value < 0}
                      data-plan-balance={tier}
                      title={`Tier ${tier} points ${
                        view === 'now'
                          ? 'built so far'
                          : 'with the whole plan built'
                      }: ${signedPoints(value)}${
                        value < 0 ? `, short by ${-value}` : ''
                      }`}
                      >T{tier}
                      {signedPoints(value)}{#if value < 0}<span
                          class="plan-sr-only">&nbsp;short</span
                        >{/if}</span
                    >
                  {/each}
                </span>{/if}
              {#if slotSums}{#each SLOT_KINDS as kind (kind)}<span
                    class="plan-slot-total"
                    data-plan-slot-total={kind}
                    title={slotTotalTitle(kind, slotSums[kind])}
                    >{slotTotalText(kind, slotSums[kind])}</span
                  >{/each}{/if}
            </p>{/if}
          <p class="plan-title-line">
            <span
              >ID64 <code>{systemId}</code><CopyText
                text={systemId}
                what="ID64"
              /></span
            >
            <PlanKept />
            <PlanClaim id64={systemId} name={systemName} />
            <a class="plan-change-system" href={resolve('/build')}
              >Choose another system</a
            >
          </p>
        </div>
      {/snippet}
      {#snippet switches()}
        <nav class="plan-crumbs" aria-label="Planner breadcrumbs">
          <a href={resolve(findHome())}>Find</a><span aria-hidden="true">›</span
          ><a href={resolve(`/system?system=${systemId}`)}>System</a><span
            aria-hidden="true">›</span
          ><span aria-current="page">Build</span>
        </nav>
        <BuildSwitch on="plan" system={systemId} />
      {/snippet}
    </PageHeader>
  </div>
  <PlanAccountNotice
    system={systemId}
    oncopies={() => void openPanel('copies')}
  />
  {#if moved.length > 0}
    <PlanMoved
      moved={moved.map(({ id, now }) => {
        const at = model.sites.findIndex((site) => site.site_id === id);
        const name = at < 0 ? '' : `, ${changeWords.site(model.sites[at])},`;
        return `Step ${at + 1}${name} is now ${statusWord(now)}`;
      })}
      onundo={undoMoves}
      onclose={() => (moved = [])}
    />
  {/if}
  {#if realSites && plannerDataAvailable}
    <PlanNewSite
      sites={realSites}
      steps={model.sites}
      joined={siteLinks.joined}
      {facilities}
      {locations}
      {systemName}
      onlink={(id, marketId, patch) => {
        linkSite(marketId, id);
        if (Object.keys(patch).length > 0)
          change((current) => updateSite(current, id, patch));
      }}
    />
  {/if}
  <!-- One row of commands under the title, as on Raven Colonial, that stays
       at the top of the window while the plan scrolls: Build order, Built so
       far or Whole plan built, the other side panels, then what to do with
       the plan. Where the bar is short of room, the Summary in short takes
       the place of the side panels' buttons and of Built so far / Whole plan
       built, which go into More; on a phone, so does Review & export. -->
  <div
    class="plan-command-bar"
    class:compact={!wide}
    class:phone
    class:menu-open={moreOpen}
    role="group"
    aria-label="Plan commands"
    data-plan-command-bar
    bind:this={commandBar}
  >
    {#if plannerDataAvailable}
      <button
        type="button"
        id="plan-tool-order"
        class="plan-tool plan-order-button"
        aria-expanded={panel === 'order'}
        aria-controls="plan-panel-order"
        title="What to build next: the builds in order, with their points"
        onclick={() => togglePanel('order')}
        ><ListOrdered size={16} aria-hidden="true" /><span
          ><span class="plan-bar-long">Build order</span><span
            class="plan-bar-short"
            aria-hidden="true">Order</span
          >{` (${model.sites.length}) `}{#if evaluation && !stale && model.sites.length > 0 && evaluation.summary.BLOCKED > 0}<span
              class="build-order-blocked"
              >{`· ${evaluation.summary.BLOCKED} blocked`}</span
            >{/if}</span
        ></button
      >
      {#if wide}
        {@render viewChoice(false)}
        <div class="plan-tools" role="group" aria-label="Side panels">
          {#each toolbarPanels as item (item.name)}
            {@render panelButton(item, false)}
          {/each}
        </div>
      {:else}
        {@render summaryStrip('bar')}
      {/if}
    {/if}
    <div class="plan-header-actions">
      {@render historyButtons()}
      {#if !phone}<button
          bind:this={reviewTrigger}
          type="button"
          class="plan-review-button"
          aria-haspopup="dialog"
          aria-expanded={reviewOpen}
          aria-controls={reviewOpen ? 'plan-review-export' : undefined}
          onclick={() => (reviewOpen = !reviewOpen)}
          >Review <span class="plan-review-rest">&amp; export</span></button
        >{/if}
      <details class="plan-more" bind:open={moreOpen} bind:this={moreMenu}>
        <summary
          bind:this={moreButton}
          onkeydown={moreKeydown}
          aria-label="More plan actions"
          title={moreTitle}>More</summary
        >
        <div class="plan-more-panel">
          {#if phone}<div class="plan-more-group">
              <button
                type="button"
                class="plan-more-review"
                aria-haspopup="dialog"
                aria-expanded={reviewOpen}
                aria-controls={reviewOpen ? 'plan-review-export' : undefined}
                onkeydown={moreKeydown}
                onclick={reviewFromMenu}>Review &amp; export</button
              >
            </div>{/if}
          {#if !wide && plannerDataAvailable}
            <div class="plan-more-group">{@render viewChoice(true)}</div>
            <div class="plan-more-group" role="group" aria-label="Side panels">
              {#each toolbarPanels as item (item.name)}
                {@render panelButton(item, true)}
              {/each}
            </div>
          {/if}
          <div class="plan-more-group">
            <button
              type="button"
              aria-label="Export plan (draft)"
              onkeydown={moreKeydown}
              onclick={exportFromMenu}>Export plan (draft)</button
            >
            <button
              type="button"
              onkeydown={moreKeydown}
              disabled={ravenBusy || !model.sites.length || !bodies.data}
              title="Save this plan as a file. On Raven, press the pencil, then Restore."
              onclick={downloadForRaven}>Download for Raven Colonial</button
            >
          </div>
          <div class="plan-more-group" role="group" aria-label="Copies">
            <button
              type="button"
              aria-haspopup="dialog"
              onkeydown={moreKeydown}
              disabled={!model.sites.length}
              title="Keep the plan as it is now under a name"
              onclick={() => {
                closeMore();
                copies?.saveCopy();
              }}>Save a copy…</button
            >
            <button
              type="button"
              id="plan-tool-copies"
              aria-expanded={panel === 'copies'}
              aria-controls="plan-panel-copies"
              onkeydown={moreKeydown}
              onclick={() => togglePanel('copies')}>Open a copy…</button
            >
          </div>
          <div class="plan-more-group">
            <button
              type="button"
              onkeydown={moreKeydown}
              disabled={ravenBusy}
              onclick={fetchRaven}>Import from Raven</button
            >
            <button
              type="button"
              onkeydown={moreKeydown}
              onclick={() => chooseImport(ravenFileInput)}
              >Import a Raven file</button
            >
            <button
              type="button"
              onkeydown={moreKeydown}
              onclick={() => chooseImport(fileInput)}>Import plan</button
            >
          </div>
          <div class="plan-more-group">
            {#if nameKnown}<a
                class="plan-more-link"
                href={`https://inara.cz/starsystem/?search=${encodeURIComponent(systemName)}`}
                target="_blank"
                rel="noopener noreferrer"
                onkeydown={moreKeydown}
                onclick={closeMore}
                ><span
                  >Open on Inara <span class="plan-sr-only"
                    >(opens in a new tab)</span
                  ></span
                ><ExternalLink size={14} aria-hidden="true" /></a
              >{/if}
            <a
              class="plan-more-link"
              href={`https://spansh.co.uk/system/${systemId}`}
              target="_blank"
              rel="noopener noreferrer"
              onkeydown={moreKeydown}
              onclick={closeMore}
              ><span
                >Open on Spansh <span class="plan-sr-only"
                  >(opens in a new tab)</span
                ></span
              ><ExternalLink size={14} aria-hidden="true" /></a
            >
            <a
              class="plan-more-link"
              href={`https://www.edsm.net/en/system?systemID64=${systemId}`}
              target="_blank"
              rel="noopener noreferrer"
              onkeydown={moreKeydown}
              onclick={closeMore}
              ><span
                >Open on EDSM <span class="plan-sr-only"
                  >(opens in a new tab)</span
                ></span
              ><ExternalLink size={14} aria-hidden="true" /></a
            >
          </div>
          <div class="plan-more-group">
            <button
              type="button"
              class="plan-more-danger"
              onkeydown={moreKeydown}
              disabled={!model.sites.length || primaryProtected}
              title={primaryProtected
                ? 'A finished Primary Port can never be removed.'
                : undefined}
              onclick={abandonFromMenu}>Abandon plan</button
            >
          </div>
        </div>
      </details>
      <!-- The file pickers, out of sight: the menu's buttons open them, so
           the Tab key passes them by. -->
      <input
        bind:this={fileInput}
        type="file"
        accept="application/json,.json"
        aria-label="Import plan file"
        class="plan-file-input"
        tabindex="-1"
        onchange={upload}
      /><input
        bind:this={ravenFileInput}
        type="file"
        accept="application/json,.json"
        aria-label="Import Raven Colonial layout file"
        class="plan-file-input"
        tabindex="-1"
        onchange={uploadRaven}
      />
    </div>
  </div>
  <p class="plan-sr-only" aria-live="polite" aria-atomic="true">
    {announcement}
  </p>
  {#if importNotes.length}
    <details class="plan-pane plan-import-notes">
      <summary>Import notes ({importNotes.length})</summary>
      <ul>
        {#each importNotes as note, index (index)}
          <li>{note.detail}</li>
        {/each}
      </ul>
      <button type="button" onclick={() => (importNotes = [])}>Dismiss</button>
    </details>
  {/if}
  {#if actionError}<p class="plan-error" role="alert">{actionError}</p>{/if}
  {#if ravenNote}<p class="plan-muted" data-testid="plan-raven-note">
      {ravenNote}
    </p>{/if}
  {#key systemId}
    <PlanCopies
      bind:this={copies}
      {systemId}
      {model}
      open={panel === 'copies'}
      trigger={() => toolButton('copies')}
      onclose={() => closePanel('copies')}
      onopen={openCopy}
      onsay={async (text) => {
        await tick();
        if (active) announcement = text;
      }}
    />
  {/key}
  {#if $colonyProjects.diagnostic}<p class="plan-error" role="alert">
      Browser storage: {$colonyProjects.diagnostic.detail}. Export your plan to
      keep a copy.
    </p>{/if}
  {#if bodies.isPending || catalogue.isPending}<p role="status">
      Loading planner catalogue and system bodies…
    </p>
  {:else if bodies.isError || catalogue.isError}<section class="plan-pane">
      <h2>Planner data unavailable</h2>
      <p role="alert">The catalogue or system bodies could not be loaded.</p>
      <button
        type="button"
        onclick={() => {
          void bodies.refetch();
          void catalogue.refetch();
        }}>Try again</button
      >
    </section>
  {:else if bodies.data}
    {#if advice}
      <FromFind
        {advice}
        {model}
        bodies={bodies.data}
        {locations}
        {systemName}
        onbody={(ref) => void goToBody(ref)}
        onsolve={() => void solveFromFind(advice)}
        onclose={() => onadviceaway?.()}
      />
    {/if}
    {#if $auth.authenticated}
      <WhatStands
        {systemId}
        {systemName}
        {model}
        joined={siteLinks.joined}
        {facilities}
        {locations}
        onput={putFromGame}
      />
    {/if}
    {#if model.sites.length === 0}
      <section
        class="plan-pane plan-start"
        aria-labelledby="plan-start-heading"
        data-testid="plan-start"
      >
        <h2 id="plan-start-heading">No plan for this system yet</h2>
        <p>
          Say what the system should be good at and have a plan worked out,
          bring in the one you have on Raven Colonial, or add builds to the
          bodies below yourself.
        </p>
        <div class="plan-start-actions">
          <button
            type="button"
            class="plan-start-main"
            aria-expanded={panel === 'propose'}
            aria-controls="plan-panel-propose"
            onclick={() => togglePanel('propose')}
            data-testid="plan-start-propose">{PROPOSE_NAME}</button
          >
          <button
            type="button"
            disabled={ravenBusy}
            onclick={fetchRaven}
            data-testid="plan-start-raven"
            >{ravenBusy
              ? 'Asking Raven Colonial…'
              : 'Import from Raven'}</button
          >
          <button
            type="button"
            onclick={() => chooseImport(ravenFileInput)}
            data-testid="plan-start-raven-file">Import a Raven file</button
          >
          <span class="plan-muted"
            ><Term
              label="Where is that file?"
              help="On Raven, open the system, press the pencil (“Edit system data”), then Download."
            /></span
          >
        </div>
      </section>
    {/if}
    <div class="plan-columns" class:with-card={cardColumn && !cardBesideOrder}>
      <SystemPane
        bodies={bodies.data}
        {model}
        {systemName}
        {facilities}
        {evaluation}
        {selectedBody}
        {stale}
        {view}
        selectedSite={cardSite}
        onselectbody={(ref) => (selectedBody = ref)}
        onopenbody={toggleBodyCard}
        onselectsite={toggleCard}
        onslot={(ref, kind, value) =>
          change((current) => setSlotCount(current, ref, kind, value))}
        onkeep={leaveEmpty}
        onadd={add}
        onupdate={(id, patch) =>
          change((current) => updateSite(current, id, patch))}
        onremove={(id) => change((current) => removeSite(current, id))}
        keyOpen={panel === 'key'}
        onkey={() => void togglePanel('key')}
        bind:this={systemPane}
      />
      {#if cardColumn}
        <div
          class="plan-card-column"
          class:beside-order={cardBesideOrder}
          data-plan-card-column
          bind:this={cardColumnElement}
        >
          {@render siteCard(bodies.data, true)}{@render bodyCard(
            bodies.data,
            true,
          )}
        </div>
      {/if}
      {#if wide}
        <div
          class="plan-aside"
          class:beside-order={cardBesideOrder && !summaryBeside}
          bind:this={asideColumn}
        >
          {#if summaryBeside}
            {@render summary(bodies.data, false)}
          {:else}
            {@render summaryStrip('column')}{@render siteCard(
              bodies.data,
              true,
            )}{@render bodyCard(bodies.data, true)}
          {/if}
        </div>
      {/if}
    </div>
    <SidePanel
      id="plan-panel-order"
      heading="Build order"
      early
      open={panel === 'order'}
      quiet={byAddress}
      trigger={() => toolButton('order')}
      onclose={() => closePanel('order')}
      actions={historyButtons}
    >
      <BuildOrder
        bodies={bodies.data}
        {model}
        {facilities}
        {locations}
        {systemName}
        {evaluation}
        {view}
        {stale}
        {selectedBody}
        {selectedSite}
        {cardSite}
        {filter}
        onfilter={(value) => (filter = value)}
        onselectsite={(id) =>
          void (cardSite === id ? closeCard() : goToSite(id))}
        onmoveto={(id, toIndex) =>
          change((current) => moveSiteTo(current, id, toIndex))}
        {realSites}
        joined={siteLinks.joined}
        {askingOffHaul}
        checkPlan={async (next, signal) => {
          if (!bodies.data) throw new Error('The bodies are not loaded.');
          return evaluateV3Plan(toPlanRequest(next, bodies.data), signal);
        }}
        onrearrange={(next) => change(() => next, 'Build order rearranged')}
      />
    </SidePanel>
    <SidePanel
      id="plan-panel-summary"
      heading="Summary"
      early
      open={panel === 'summary' && !summaryBeside}
      trigger={() => toolButton('summary')}
      onclose={() => closePanel('summary')}
    >
      {#if !summaryBeside}{@render summary(bodies.data, true)}{/if}
    </SidePanel>
    <SidePanel
      id="plan-panel-site"
      heading={card ? siteCardTitle(card, facilities) : 'Selected site'}
      label={card
        ? `Selected site: ${siteCardTitle(card, facilities)}`
        : undefined}
      subtitle={card
        ? `Step ${model.sites.indexOf(card) + 1}${card === model.sites[0] ? ' · ★ Primary Port' : ''}`
        : undefined}
      open={!!card && !wide}
      onclose={() => closeCard()}
    >
      {#if !wide}{@render siteCard(bodies.data, false)}{/if}
    </SidePanel>
    <SidePanel
      id="plan-panel-body"
      heading={bodyHeading?.name ?? 'Selected body'}
      label={bodyHeading
        ? `Selected body: ${[bodyHeading.name, bodyHeading.kind].filter(Boolean).join(' · ')}`
        : undefined}
      subtitle={bodyHeading?.kind ?? undefined}
      open={!!cardBody && !wide}
      onclose={() => closeCard()}
    >
      {#if !wide}{@render bodyCard(bodies.data, false)}{/if}
    </SidePanel>
    <SidePanel
      id="plan-panel-sites"
      heading={`Your sites (${siteCount})`}
      label="Your sites"
      subtitle="Your construction sites here, from Haul"
      early
      open={panel === 'sites'}
      trigger={() => toolButton('sites')}
      onclose={() => closePanel('sites')}
    >
      <PlanHaulSites
        {systemId}
        {model}
        bind:count={siteCount}
        links={linksWithUndo}
        hold={planAccount.looking}
        {putBack}
        onmoved={noteMove}
        onstatus={(id, status) =>
          change((current) => updateSite(current, id, { status }))}
        onstep={goToStep}
        facilityName={(id) => {
          // As the picker and the card call it: "Industrial outpost".
          const facility = facilities.find((item) => item.id === id);
          return facility ? facilityName(facility, facilities) : id;
        }}
      />
    </SidePanel>
    <SidePanel
      id="plan-panel-key"
      heading="What the marks mean"
      reading
      open={panel === 'key'}
      trigger={() => toolButton('key')}
      onclose={() => closePanel('key')}
    >
      <MarksKey />
    </SidePanel>
    <SidePanel
      id="plan-panel-economies"
      heading="Port economies"
      open={panel === 'economies'}
      trigger={() => toolButton('economies')}
      onclose={() => closePanel('economies')}
    >
      <EconomyBars
        {model}
        {facilities}
        bodies={bodies.data}
        {evaluation}
        {stale}
        {view}
        {goods}
        {systemName}
        onwhy={showEconomyWhy}
      />
    </SidePanel>
    <SidePanel
      id="plan-panel-propose"
      heading={PROPOSE_NAME}
      subtitle="Say what you want. It works out what to build."
      open={panel === 'propose'}
      trigger={() => toolButton('propose')}
      onclose={() => closePanel('propose')}
    >
      <PlanPropose
        bind:this={proposePane}
        {model}
        bodies={bodies.data}
        {facilities}
        {locations}
        {systemName}
        {request}
        stats={stale
          ? null
          : ((weightedStats ? evaluation?.stats_weighted : evaluation?.stats)
              ?.after_plan ?? null)}
        weighted={weightedStats}
        builtSoFar={stale ? null : (evaluation?.now ?? null)}
        {goods}
        ontake={(setAside, stop) =>
          change(
            (current) => takeProposal(current, setAside, stop),
            `${stop.new_sites.length} worked-out build${stop.new_sites.length === 1 ? '' : 's'} added${stop.taken_down?.length ? `, ${stop.taken_down.length} demolished` : ''}`,
          )}
        onfirst={add}
      />
    </SidePanel>
    <SidePanel
      id="plan-panel-cargo"
      heading="Cargo for planned builds"
      open={panel === 'cargo'}
      trigger={() => toolButton('cargo')}
      onclose={() => closePanel('cargo')}
    >
      <PlanCargo {model} {facilities} {evaluation} {stale} onstep={goToStep} />
      {#if !evaluation?.cargo}
        <p class="plan-pane plan-muted" data-testid="plan-cargo-wait">
          {#if model.sites.length > 0}
            The cargo is counted once Plan has checked the plan. If the check
            failed, the Summary says so and has a Try again button.
          {:else}
            The cargo for this plan is counted when the plan has been checked.
            Add a facility to a body, and it appears here.
          {/if}
        </p>
      {/if}
    </SidePanel>
  {/if}
  <ReviewExport
    open={reviewOpen}
    trigger={phone ? moreButton : reviewTrigger}
    {model}
    bodies={bodies.data}
    {facilities}
    {locations}
    {systemName}
    {evaluation}
    {pending}
    {stale}
    error={evaluationError}
    issues={evaluationIssues}
    canNavigate={plannerDataAvailable}
    onclose={() => (reviewOpen = false)}
    onexport={download}
    onstep={(id) => fromReview(() => goToSite(id))}
    onbody={(ref, kind) => fromReview(() => selectBody(ref, kind))}
  />
  {#if older.length}<details class="plan-pane older-items">
      <summary>Older plan items (read-only) · {older.length}</summary>
      <ul>
        {#each older as item, index (index)}<li>
            <strong>Older item {index + 1}</strong>
            <pre>{JSON.stringify(item, null, 2)}</pre>
          </li>{/each}
      </ul>
    </details>{/if}
  {#if whyEconomy && whyBuild && evaluation}
    <WhyDrawer
      name={whyBuild.name ||
        facilities.find((item) => item.id === whyBuild.facility_id)?.name ||
        whyBuild.facility_id}
      economy={{ name: whyEconomy.economyName, ruleIds: economyRules }}
      {evaluation}
      {stale}
      onclose={closeWhy}
    />
  {:else if whyStep && whyBuild && evaluation}
    <WhyDrawer
      step={whyStep}
      index={model.sites.indexOf(whyBuild)}
      name={whyBuild.name ||
        facilities.find((item) => item.id === whyBuild.facility_id)?.name ||
        whyBuild.facility_id}
      {evaluation}
      {facilities}
      {stale}
      onclose={closeWhy}
      oninsert={insertPayer}
      canInsert={!stale &&
        model.sites.length < MAX_SITES &&
        model.sites.indexOf(whyBuild) > 0}
    />
  {/if}
</main>
