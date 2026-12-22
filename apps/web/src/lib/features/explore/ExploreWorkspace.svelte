<script lang="ts">
  import { createQuery } from '@tanstack/svelte-query';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { onDestroy, tick, untrack } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { ArrowRight, ChevronDown, CircleHelp, MapPin } from '@lucide/svelte';
  import { findGuideSeen } from '$lib/persistence/stores';
  import {
    ApiError,
    getSystem,
    type AutocompleteSystem,
    type EconomyName,
    type ExploreSystem,
  } from '$lib/api/client';
  import { queryClient, queryKeys } from '$lib/api/query';
  import type { Id64 } from '$lib/domain/id64';
  import {
    hasRankingSearchParams,
    normalizeRankingState,
    serializeRankingSearchParams,
    stripRankingSearchParams,
    type FinderRankingState,
  } from './ranking-state';
  import { claimNoteWords } from './claim-note';
  import {
    ECONOMY_SEARCH_RADIUS_CAP_LY,
    economySearchRadius,
    selectEconomyRequest,
    serializeEconomySearchParams,
    type EconomyOrder,
  } from './economy-state';
  import {
    economyHeading,
    emptyWords,
    keyWords,
    scopeWords,
  } from './economy-words';
  import EconomyPicker from './EconomyPicker.svelte';
  import EconomyResultCard from './EconomyResultCard.svelte';
  import EconomySummary from './EconomySummary.svelte';
  import FindGuide from './FindGuide.svelte';
  import EconomyWhy from './EconomyWhy.svelte';
  import {
    inspectHref,
    navigateWithAnchor,
    readExploreAnchor,
  } from './navigation';
  import ResultsSummary from './ResultsSummary.svelte';
  import BodyFilters from './BodyFilters.svelte';
  import { starClassLabel } from './star-label';
  import {
    normalizeBodyFilters,
    type BodyFilterKey,
    type BodyFilterValues,
  } from './body-filters';
  import {
    normalizeReach,
    normalizeSearchRadius,
    REACH_OPTIONS,
    SEARCH_RADIUS_OPTIONS,
    serializeExploreSearchParams,
    type Reach,
    type SearchRadius,
  } from './search-state';
  import type { ExploreResultCache } from './explore-result-cache';
  import type { ExploreViewState } from './explore-view-state.svelte.ts';
  import { chosenFromFind, type MapSystem } from '$lib/galaxy-map/map-content';
  import { leftToBrowser, mapHref } from '$lib/features/map/map-href';
  import { createMapLayerPreferences } from '$lib/persistence/map-layers';
  import { askForOnMap, keepPlace, keepResults } from './kept-results';
  import WorkspaceHeader from '$lib/components/WorkspaceHeader.svelte';
  import SystemActions from './SystemActions.svelte';
  import WatchlistPanel from './WatchlistPanel.svelte';
  import ComparePanel from './ComparePanel.svelte';
  import InspectPopout from '$lib/components/InspectPopout.svelte';
  import SystemSearchBox from './SystemSearchBox.svelte';
  import { createFinderResults } from './finder-results.svelte';

  let { viewState, resultCache } = $props<{
    viewState: ExploreViewState;
    resultCache: ExploreResultCache;
  }>();
  const { selectedSystem, pins, compare } = untrack(() => viewState);
  // Only a layout remount reuses this instance. A fresh route visit retains
  // the existing query freshness/refetch policy.
  const remount = untrack(() => viewState.hasMounted);
  untrack(() => {
    viewState.hasMounted = true;
  });
  const anchorDetail = createQuery(() => {
    const id64 = viewState.nearId;
    return {
      queryKey: [...queryKeys.all, 'explore', 'selected-point', id64],
      queryFn: ({ signal }: { signal: AbortSignal }) => {
        if (!id64) throw new Error('No search anchor');
        return getSystem(id64, signal);
      },
      enabled: id64 !== null && viewState.historyAnchor?.id64 !== id64,
      retry: 0,
    };
  });
  const anchor = $derived(viewState.resolveAnchor(anchorDetail.data));
  $effect(() => {
    // Only the small, validated view anchor survives the layout. The detail
    // response and observer keep their existing query ownership.
    viewState.resolvedAnchor = anchor;
  });
  // Find (Find by economy): systems in order for one economy, a pair or
  // none, each with its card. It looks no further from a system than its
  // own limit; the URL keeps the chosen radius.
  const effectiveRadius = $derived(economySearchRadius(viewState.radius));
  // The system-name box, which lives in a file of its own.
  let searchBox = $state<ReturnType<typeof SystemSearchBox>>();
  // Saved systems and Compare open as pop-outs from the Finder panel, so
  // they are in reach without leaving the results.
  let savedOpen = $state(false);
  let compareOpen = $state(false);
  let savedTrigger = $state<HTMLButtonElement>();
  // A result's details open as a pop-out when its line is chosen, over the
  // end of the results' lines, so the list stays where it is.
  let detailsFor = $state<Id64 | null>(null);
  let detailsTrigger = $state<HTMLButtonElement>();
  let finderPanel = $state<HTMLElement>();
  let compareTrigger = $state<HTMLButtonElement>();
  let resultsSection = $state<HTMLElement>();
  let stage = $state<HTMLDivElement>();
  let stageTop = $state(0);
  $effect(() => {
    const element = stage;
    if (!element) return;
    // The selected-system bar above the page comes and goes with the
    // selection, which moves the stage without a window resize.
    void $selectedSystem.value;
    void $selectedSystem.hydrated;
    // The results fill the window below the site header. The header wraps at
    // narrower widths, so measure where the stage starts in the document.
    const measure = () => {
      stageTop = Math.max(
        0,
        Math.round(element.getBoundingClientRect().top + window.scrollY),
      );
    };
    measure();
    const frame = requestAnimationFrame(measure);
    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', measure);
    };
  });
  let resultList = $state<HTMLUListElement>();
  let restoredResultScroll = false;
  $effect(() => {
    const list = resultList;
    if (list && !restoredResultScroll) {
      const back = viewState.comingBack;
      // Back from the map after a reload the rows are asked for again: there
      // is nothing to scroll to until they are in.
      if (back && systems.length === 0 && !results.isError) return;
      restoredResultScroll = true;
      untrack(() => {
        viewState.restoreResultScroll(list);
        if (!back) return;
        viewState.comingBack = null;
        window.scrollTo?.(0, back.page);
        // Until the page has measured its own height the list is taller, and
        // scrolls less far: once more when it has.
        const again = () => {
          if (list.isConnected) list.scrollTop = back.list;
        };
        void tick().then(again);
        requestAnimationFrame(() => void tick().then(again));
        // The keyboard goes back to where the map was opened from.
        const line = viewState.urlSelection
          ? list.querySelector(
              `[data-system-result="${viewState.urlSelection}"] [data-result-map-open]`,
            )
          : null;
        const opener =
          line ?? document.querySelector('[data-results-map-open]');
        if (opener instanceof HTMLElement)
          opener.focus({ preventScroll: true });
      });
    } else if (list) {
      // An explicit search can replace the list with a new element. Preserve
      // that existing reset rather than restoring another result set's scroll.
      untrack(() => viewState.captureResultScroll(list.scrollTop));
    }
  });

  // Body filters join every search: near a system, and galaxy-wide, where
  // they thin the window of the best 10,000. The radius needs a system.
  const radiusDisabled = $derived(!anchor);
  const galaxyFiltered = $derived(
    !anchor && Object.keys(viewState.bodyFilters).length > 0,
  );
  // Find's request, its results and their count live in a file of their own.
  const finder = createFinderResults({
    viewState: () => viewState,
    resultCache: () => resultCache,
    remount,
    anchor: () => anchor,
    effectiveRadius: () => effectiveRadius,
  });
  const results = finder.results;
  const resultsEnabled = $derived(finder.resultsEnabled);
  const anchorReference = $derived(finder.anchorReference);
  const displayedResults = $derived(finder.displayedResults);
  const currentResponse = $derived(finder.currentResponse);
  const pageCorrection = $derived(finder.pageCorrection);
  const updatingResults = $derived(finder.updatingResults);
  const shownPage = $derived(finder.shownPage);
  const countingMatches = $derived(finder.countingMatches);
  // The answer on screen: its rows carry their cards.
  const economyAnswer = $derived(displayedResults ?? null);
  // The results whose details are open. A result's line says the most; its
  // details open under it, one by one.
  const openDetails = new SvelteSet<string>(
    untrack(() => viewState.openDetails),
  );
  function toggleDetails(id64: string): void {
    if (openDetails.has(id64)) openDetails.delete(id64);
    else openDetails.add(id64);
  }
  // "How to read a result" opens over the page by itself the first time
  // results of Find by economy are on screen in this browser; after that,
  // only from its button.
  findGuideSeen.hydrate();
  let guideOpen = $state(false);
  let guideOffered = false;
  $effect(() => {
    if (guideOffered || !economyAnswer || systems.length === 0) return;
    if (!$findGuideSeen.hydrated) return;
    guideOffered = true;
    if ($findGuideSeen.value !== 'seen') untrack(() => (guideOpen = true));
  });
  function closeGuide(): void {
    guideOpen = false;
    findGuideSeen.set('seen');
  }
  // Find by economy, in words: what is asked for, and where it looks.
  const economyAsked = $derived({
    economies: viewState.economyState.economies,
    order:
      viewState.economyState.economies.length > 1
        ? 'pair'
        : viewState.economyState.economies.length === 1
          ? viewState.economyState.order
          : anchor
            ? 'nearest'
            : 'ground_slots',
  });
  // Where it looks and in what order. Across the band the answer says how
  // deep its list goes, so the page can say "of the best 20,000".
  const economyScope = $derived(
    scopeWords({
      ...economyAsked,
      near: anchor ? { name: anchor.name, radius: effectiveRadius } : null,
      reach: viewState.reach,
      depth: economyAnswer?.economy.lists?.depth ?? null,
      filtered: galaxyFiltered,
    }),
  );
  // Why a search by economy found nothing, as far as the page can tell.
  const economyEmptyWords = $derived(
    emptyWords({
      economies: viewState.economyState.economies,
      near: anchor ? { name: anchor.name, radius: effectiveRadius } : null,
      reach: viewState.reach,
      filtered: Object.keys(viewState.bodyFilters).length > 0,
    }),
  );
  // What the API said where Find by economy could not answer: its own
  // words say why (the facts are still being worked out, and how far).
  const economyNotReady = $derived.by(() => {
    const error = results.error;
    if (!(error instanceof ApiError) || error.status !== 503) return null;
    const body = error.body;
    const detail =
      body && typeof body === 'object' && 'detail' in body ? body.detail : null;
    return typeof detail === 'string' && detail ? detail : null;
  });

  $effect(() => {
    const current = page.url;
    const restoredAnchor = anchor;
    const identity = restoredAnchor ? JSON.stringify(restoredAnchor) : '';
    if (
      identity !== viewState.hydratedAnchorIdentity ||
      current.href !== viewState.hydratedExploreUrl
    ) {
      viewState.hydratedAnchorIdentity = identity;
      viewState.hydratedExploreUrl = current.href;
      viewState.query = restoredAnchor?.name ?? '';
    }
    if ($selectedSystem.value !== viewState.urlSelection) {
      selectedSystem.set(viewState.urlSelection);
    }
    if (!viewState.rankingUrlReady) {
      if (
        viewState.parsedSearch.issues.length ||
        viewState.parsedRanking?.issues.length ||
        viewState.parsedEconomy?.issues.length
      )
        viewState.rankingNotice = viewState.parsedSearch.issues.length
          ? 'Invalid search link option removed.'
          : 'Unsupported link option removed.';
      void navigateWithAnchor(
        `${current.pathname}${viewState.canonicalSearch}${current.hash}`,
        {
          replaceState: true,
          state: {
            ...(viewState.invalidAnchorState ||
            (current.searchParams.has('near') && !viewState.parsedSearch.near)
              ? { anchor: null }
              : {}),
            // Explicit default/ignored URL parameters can canonicalize away.
            // Keep that link's search intent in its history entry.
            finderRequested:
              !(viewState.rejectedNear && viewState.nearOnly) &&
              (hasRankingSearchParams(current.searchParams) ||
                page.state.finderRequested === true),
          },
        },
      );
    }
  });

  $effect(() => {
    // A lookup can fail, return a different id, or lack usable coordinates.
    // Never let that turn an intended nearby search into a galaxy-wide one.
    if (
      !viewState.rankingUrlReady ||
      !viewState.nearId ||
      anchor ||
      anchorDetail.isPending ||
      anchorDetail.isFetching
    )
      return;
    viewState.rankingNotice =
      'Search anchor could not be restored; choose a system again.';
    // A link's pagination belonged to the nearby search; dropping the anchor
    // must leave no results intent behind, or the page would run a search
    // across the band the user never asked for. A named economy is a search
    // across the band in its own right and keeps its parameters.
    let params = serializeExploreSearchParams(
      {
        near: null,
        bodyFilters: viewState.bodyFilters,
        radius: viewState.radius,
        reach: viewState.reach,
      },
      page.url.searchParams,
    );
    if (viewState.nearOnly) params = stripRankingSearchParams(params);
    void navigateWithAnchor(exploreDestination(params), {
      replaceState: true,
      state: { anchor: null, finderRequested: false },
    });
  });

  $effect(() => {
    if (pageCorrection === null) return;
    viewState.rankingNotice = 'Page reset to the last available results.';
    const params = serializeRankingSearchParams(
      { ...viewState.rankingState, offset: pageCorrection },
      page.url.searchParams,
    );
    void navigateWithAnchor(exploreDestination(params), {
      replaceState: true,
      state: { finderRequested: true },
    });
  });

  function exploreDestination(params: URLSearchParams): string {
    const search = params.toString();
    return `${page.url.pathname}${search ? `?${search}` : ''}${page.url.hash}`;
  }

  function commitRanking(
    patch: Partial<FinderRankingState>,
    resetOffset = true,
  ): void {
    viewState.rankingNotice = '';
    // A later picker/page action supersedes an unfinished anchor autofocus.
    viewState.focusedAnchorRevision = viewState.anchorSelectionRevision;
    const state = normalizeRankingState({
      ...viewState.rankingState,
      ...patch,
      ...(resetOffset ? { offset: 0 } : {}),
    });
    void navigateWithAnchor(
      exploreDestination(
        serializeRankingSearchParams(state, page.url.searchParams),
      ),
      {
        state: {
          // Paging back to defaults can remove the last URL parameter too.
          finderRequested:
            (patch.offset !== undefined || patch.pageSize !== undefined) &&
            viewState.hasResultsIntent,
        },
      },
    );
  }

  /** The economy picker: another economy, a pair, or another order. */
  function commitEconomy(next: {
    economies: readonly EconomyName[];
    order: EconomyOrder;
  }): void {
    viewState.rankingNotice = '';
    viewState.focusedAnchorRevision = viewState.anchorSelectionRevision;
    const params = serializeEconomySearchParams(
      { on: true, ...next },
      page.url.searchParams,
    );
    void navigateWithAnchor(
      exploreDestination(
        serializeRankingSearchParams(
          { ...viewState.rankingState, offset: 0 },
          params,
        ),
      ),
      {
        state: {
          // Back to no economy with results on screen: the list goes on,
          // now of the systems with most room (or the nearest).
          finderRequested:
            next.economies.length === 0 && viewState.hasResultsIntent,
        },
      },
    );
  }

  /** "Show the systems with the most room": no economy, no system. */
  function showMostRoom(): void {
    viewState.rankingNotice = '';
    void navigateWithAnchor(
      exploreDestination(
        serializeRankingSearchParams(
          { ...viewState.rankingState, offset: 0 },
          page.url.searchParams,
        ),
      ),
      { state: { finderRequested: true } },
    );
  }

  function commitSelection(id64: Id64): void {
    const params = new URLSearchParams(page.url.searchParams);
    params.set('selected', id64);
    void navigateWithAnchor(
      exploreDestination(
        serializeRankingSearchParams(viewState.rankingState, params),
      ),
    );
  }

  async function clearAnchor(): Promise<void> {
    searchBox?.close();
    viewState.query = '';
    const params = serializeRankingSearchParams(
      { ...viewState.rankingState, offset: 0 },
      serializeExploreSearchParams(
        {
          near: null,
          bodyFilters: viewState.bodyFilters,
          radius: viewState.radius,
          reach: viewState.reach,
        },
        page.url.searchParams,
      ),
    );
    await navigateWithAnchor(exploreDestination(params), {
      state: { anchor: null, finderRequested: false },
    });
    viewState.rankingNotice = viewState.hasResultsIntent
      ? 'Showing the best systems anywhere in reach.'
      : '';
    searchBox?.focus();
  }

  function commitBodyFilters(value: BodyFilterValues): Promise<void> {
    return commitSearchInputs(value, viewState.radius);
  }

  function commitRadius(value: number): void {
    const nextRadius = normalizeSearchRadius(value);
    if (radiusDisabled || nextRadius === viewState.radius) return;
    void commitSearchInputs(viewState.bodyFilters, nextRadius);
  }

  function commitReach(value: number): void {
    const nextReach = normalizeReach(value);
    if (nextReach === viewState.reach) return;
    void commitSearchInputs(
      viewState.bodyFilters,
      viewState.radius,
      nextReach,
      true,
    );
  }

  async function commitSearchInputs(
    value: BodyFilterValues,
    nextRadius: SearchRadius,
    nextReach: Reach = viewState.reach,
    // Filters, radius and reach all apply to the search, so any change
    // starts the results again from the first page.
    resultsChange = true,
  ): Promise<void> {
    viewState.focusedAnchorRevision = viewState.anchorSelectionRevision;
    const committed = normalizeBodyFilters(value);
    const params = serializeExploreSearchParams(
      {
        near: viewState.nearId,
        bodyFilters: committed,
        radius: nextRadius,
        reach: nextReach,
      },
      page.url.searchParams,
    );
    // Paused chips do not take part in the active search, so clearing them
    // must not move a ranking off its current page.
    const nextRankingState = resultsChange
      ? { ...viewState.rankingState, offset: 0 }
      : viewState.rankingState;
    if (resultsChange) params.delete('offset');
    const destination = exploreDestination(
      serializeRankingSearchParams(nextRankingState, params),
    );
    // Applying the same draft still means one refresh. A changed query is
    // fetched by its observer exactly once after URL hydration.
    if (
      destination === `${page.url.pathname}${page.url.search}${page.url.hash}`
    ) {
      if (resultsEnabled && resultsChange) await results.refetch();
      return;
    }
    if (resultsChange) {
      const next = selectEconomyRequest(
        viewState.economyState,
        { ...viewState.rankingState, offset: 0 },
        anchor,
        { radius: nextRadius, reach: nextReach, bodyFilters: committed },
      );
      await queryClient.invalidateQueries({
        queryKey: queryKeys.findByEconomy(
          next.request,
          anchorReference,
          next.pageSize,
        ),
        exact: true,
        refetchType: 'none',
      });
    }
    await navigateWithAnchor(destination);
  }

  function removeBodyFilter(key: BodyFilterKey): void {
    const next = { ...viewState.bodyFilters };
    delete next[key];
    void commitBodyFilters(next);
  }

  function followInspect(event: MouseEvent, id64: Id64): void {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    void navigateWithAnchor(inspectHref(id64, page.url));
  }

  const systems = $derived(
    viewState.hasResultsIntent ? (displayedResults?.results ?? []) : [],
  );
  const selectedId = $derived(viewState.urlSelection);
  // The result whose details are shown, while its line is on the page.
  const detailsSystem = $derived(
    detailsFor === null
      ? undefined
      : systems.find((system) => system.id64 === detailsFor),
  );
  $effect(() => {
    // Its line has gone (another page, another search): the details go too,
    // and do not come back by themselves when the line does.
    if (detailsFor !== null && !systems.some((s) => s.id64 === detailsFor))
      detailsFor = null;
  });
  let lastSelected: Id64 | null = null;
  $effect(() => {
    // Another system was selected (with Back, say): these details are no
    // longer the selected system's.
    const selected = selectedId;
    if (
      selected !== lastSelected &&
      selected !== null &&
      selected !== untrack(() => detailsFor)
    )
      detailsFor = null;
    lastSelected = selected;
  });
  // What is on screen is kept for the Map tab, which draws it, and for coming
  // back from there. See ./kept-results.ts.
  let onScreenIsKept = false;
  $effect(() => {
    onScreenIsKept = false;
    const answer = economyAnswer;
    const key = viewState.displayedResultsKey;
    if (!currentResponse || !answer || !key || systems.length === 0) return;
    keepResults(
      {
        pathname: page.url.pathname,
        search: page.url.search,
        anchor,
        finderRequested: page.state.finderRequested === true,
        title: economyHeading(economyAsked, anchor?.name ?? null),
        systems: systems
          .map(chosenFromFind)
          .filter((system): system is MapSystem => system !== null),
        openDetails: [...openDetails],
      },
      { key, data: answer, at: results.dataUpdatedAt },
    );
    onScreenIsKept = true;
  });
  onDestroy(() => {
    if (onScreenIsKept)
      keepPlace({ list: viewState.resultScrollTop, page: window.scrollY });
  });

  $effect(() => {
    if (!anchor || !results.data || results.isFetching) return;
    if (
      !currentResponse ||
      viewState.anchorSelectionRevision === 0 ||
      viewState.anchorSelectionRevision === viewState.focusedAnchorRevision
    )
      return;
    viewState.focusedAnchorRevision = viewState.anchorSelectionRevision;
    void tick().then(() =>
      resultList
        ?.querySelector<HTMLButtonElement>('[data-result-select]')
        ?.focus({ preventScroll: true }),
    );
  });

  // The box has already written the chosen name and closed its suggestions.
  function chooseSuggestion(hit: AutocompleteSystem): void {
    viewState.rankingNotice = '';
    const committedAnchor = readExploreAnchor({ anchor: hit });
    const params = serializeExploreSearchParams(
      {
        near: committedAnchor?.id64 ?? null,
        bodyFilters: viewState.bodyFilters,
        radius: viewState.radius,
        reach: viewState.reach,
      },
      page.url.searchParams,
    );
    params.set('selected', hit.id64);
    if (committedAnchor) viewState.anchorSelectionRevision += 1;
    void navigateWithAnchor(
      exploreDestination(
        serializeRankingSearchParams(
          { ...viewState.rankingState, offset: 0 },
          params,
        ),
      ),
      { state: { anchor: committedAnchor } },
    );
  }

  function selectResult(system: ExploreSystem): void {
    commitSelection(system.id64);
  }

  /** "M (Red dwarf) Star · 42.94 LY from Sol": what a result is and where. */
  function resultWhere(system: ExploreSystem): string {
    const reference = system.distance_reference;
    const from = reference?.kind === 'sol' ? 'Sol' : (reference?.name ?? null);
    return [
      system.main_star_type ? starClassLabel(system.main_star_type) : null,
      system.distance != null
        ? `${system.distance.toFixed(2)} LY${from ? ` from ${from}` : ''}`
        : null,
    ]
      .filter((part) => part !== null)
      .join(' · ');
  }

  /** A result's line was chosen: select it and show its details. */
  function openResult(event: Event, system: ExploreSystem): void {
    selectResult(system);
    detailsTrigger = event.currentTarget as HTMLButtonElement;
    detailsFor = system.id64;
  }

  const mapSwitches = createMapLayerPreferences();
  /**
   * Show on map: these results on the Map tab, with this system chosen there,
   * or all of them in one view.
   */
  async function showOnMap(
    event: MouseEvent,
    system: ExploreSystem | null,
  ): Promise<void> {
    if (leftToBrowser(event)) return;
    event.preventDefault();
    detailsFor = null;
    askForOnMap(chosenFromFind(system));
    // Asked for by name, so shown even if that layer was switched off.
    mapSwitches.hydrate();
    const switches = mapSwitches.read().value;
    if (!switches.results) mapSwitches.set({ ...switches, results: true });
    if (system && system.id64 !== selectedId) {
      // The line it was opened from is the selected one on coming back, by
      // Back to results or by the browser's own Back.
      const params = new URLSearchParams(page.url.searchParams);
      params.set('selected', system.id64);
      await navigateWithAnchor(
        exploreDestination(
          serializeRankingSearchParams(viewState.rankingState, params),
        ),
        { replaceState: true },
      );
      await tick();
    }
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- mapHref resolves the Map route
    void goto(mapHref(system?.id64 ?? null));
  }

  function captureResultScroll(event: Event): void {
    viewState.captureResultScroll(
      (event.currentTarget as HTMLUListElement).scrollTop,
    );
  }

  function handleResultKeydown(
    event: KeyboardEvent,
    system: ExploreSystem,
  ): void {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    openResult(event, system);
  }
</script>

<svelte:head>
  <title>Explore — ED-Finder V3</title>
  <meta
    name="description"
    content="Discover and inspect Elite Dangerous systems"
  />
</svelte:head>

<WorkspaceHeader />
<main class="explore-page product-page">
  <div
    class="explore-stage"
    bind:this={stage}
    style:--explore-stage-top={`${stageTop}px`}
  >
    <section
      bind:this={finderPanel}
      id="finder-panel"
      class="finder-panel"
      aria-labelledby="explore-title"
    >
      <header class="product-intro">
        <div>
          <p class="eyebrow">Explore · Finder</p>
          <h1 id="explore-title">Chart a promising system.</h1>
        </div>
      </header>

      <nav class="shortlist-nav" aria-label="Your saved systems">
        <button
          bind:this={savedTrigger}
          type="button"
          class="quiet-button"
          data-inspect-popout-trigger
          aria-haspopup="dialog"
          aria-expanded={savedOpen}
          aria-controls={savedOpen ? 'explore-saved-systems' : undefined}
          onclick={() => (savedOpen = !savedOpen)}
          >Saved systems ({$pins.value.length} pinned)</button
        >
        <button
          bind:this={compareTrigger}
          type="button"
          class="quiet-button"
          data-inspect-popout-trigger
          aria-haspopup="dialog"
          aria-expanded={compareOpen}
          aria-controls={compareOpen ? 'explore-compare-systems' : undefined}
          onclick={() => (compareOpen = !compareOpen)}
          >Compare ({$compare.value.length})</button
        >
      </nav>
      <InspectPopout
        id="explore-saved-systems"
        title="Saved systems"
        kind="saved"
        open={savedOpen}
        trigger={savedTrigger}
        beside={finderPanel}
        onclose={() => (savedOpen = false)}
      >
        <WatchlistPanel inPopout />
      </InspectPopout>
      <InspectPopout
        id="explore-compare-systems"
        title="Compare systems"
        kind="compare"
        open={compareOpen}
        trigger={compareTrigger}
        beside={finderPanel}
        onclose={() => (compareOpen = false)}
      >
        <ComparePanel inPopout />
      </InspectPopout>

      <section class="finder-bar" aria-labelledby="finder-title">
        <div>
          <p class="eyebrow">Discovery anchor</p>
          <h2 id="finder-title">Find systems near a known star</h2>
        </div>
        <SystemSearchBox
          bind:this={searchBox}
          bind:query={viewState.query}
          onchoose={chooseSuggestion}
          onemptied={() => {
            if (anchor) void clearAnchor();
          }}
          clearLabel={anchor ? `Stop searching near ${anchor.name}` : null}
          onclear={clearAnchor}
        />
      </section>

      {#snippet bodyFilterTools()}
        <BodyFilters
          value={viewState.bodyFilters}
          onapply={(value) => void commitBodyFilters(value)}
          onremove={removeBodyFilter}
          onclear={() => void commitBodyFilters({})}
        />
      {/snippet}

      <EconomyPicker
        chosen={viewState.economyState}
        near={anchor !== null}
        onchange={commitEconomy}
        rankingTools={bodyFilterTools}
      />

      {#if viewState.rankingNotice}
        <p role="status" class="ranking-status">{viewState.rankingNotice}</p>
      {/if}

      <div class="search-distance">
        <label class="search-radius" for="search-radius">
          Within
          <select
            id="search-radius"
            value={effectiveRadius}
            disabled={radiusDisabled}
            aria-describedby={radiusDisabled
              ? 'search-radius-disabled'
              : 'search-radius-capped'}
            onchange={(event) =>
              commitRadius(Number(event.currentTarget.value))}
          >
            {#each SEARCH_RADIUS_OPTIONS as option (option)}
              <option
                value={option}
                disabled={!radiusDisabled &&
                  option > ECONOMY_SEARCH_RADIUS_CAP_LY}
                >{option.toLocaleString('en-US')} LY</option
              >
            {/each}
          </select>
        </label>
        {#if radiusDisabled}
          <p id="search-radius-disabled" class="radius-hint">
            Search radius works when you search near a system.
          </p>
        {:else}
          <p id="search-radius-capped" class="radius-hint">
            Find looks up to {ECONOMY_SEARCH_RADIUS_CAP_LY} LY from a system. With
            no system chosen it looks everywhere in reach.
          </p>
        {/if}
        <label class="search-radius" for="search-reach">
          Up to
          <select
            id="search-reach"
            data-search-reach
            aria-label="Distance from inhabited space"
            value={viewState.reach}
            aria-describedby="search-reach-hint"
            onchange={(event) => commitReach(Number(event.currentTarget.value))}
          >
            {#each REACH_OPTIONS as option (option)}
              <option value={option}>{option.toLocaleString('en-US')} LY</option
              >
            {/each}
          </select>
          from inhabited space
        </label>
        <p id="search-reach-hint" class="radius-hint">
          Every search keeps to systems this close to an inhabited system.
        </p>
      </div>
    </section>

    <section
      id="explore-results"
      class="results-panel"
      bind:this={resultsSection}
      aria-labelledby="results-title"
      aria-busy={viewState.hasResultsIntent && updatingResults}
    >
      {#if !viewState.hasResultsIntent}
        <div class="state-card before-search">
          <h2 id="results-title">Your results show here</h2>
          <p>
            Choose an economy, or search for a system to see what is near it.
          </p>
          <button
            type="button"
            class="secondary-button pill-action"
            data-most-room
            onclick={showMostRoom}>Show the systems with the most room</button
          >
        </div>
      {:else}
        <div class="panel-heading">
          <div>
            <p class="eyebrow">Catalogue results</p>
            <h2 id="results-title">
              {economyHeading(economyAsked, anchor?.name ?? null)}
            </h2>
          </div>
          {#if displayedResults}
            <ResultsSummary
              page={shownPage ?? displayedResults.page}
              counting={countingMatches}
            />
          {/if}
        </div>

        <div class="search-scope">
          <p id="results-scope">{economyScope}</p>
          {#if systems.some((system) => chosenFromFind(system) !== null)}
            <!-- eslint-disable svelte/no-navigation-without-resolve -- mapHref resolves the Map route -->
            <a
              class="secondary-button pill-action how-to-read"
              href={mapHref()}
              data-results-map-open
              onclick={(event) => void showOnMap(event, null)}
              ><MapPin aria-hidden="true" size={15} /> Show all on map</a
            >
            <!-- eslint-enable svelte/no-navigation-without-resolve -->
          {/if}
          {#if economyAnswer && systems.length > 0}
            <button
              type="button"
              class="secondary-button pill-action how-to-read"
              data-economy-key
              aria-haspopup="dialog"
              onclick={() => (guideOpen = true)}
              ><CircleHelp aria-hidden="true" size={15} /> How to read a result</button
            >
          {/if}
        </div>
        {#if guideOpen && economyAnswer}
          <FindGuide
            intro={keyWords(economyAnswer.economy)}
            onclose={closeGuide}
          />
        {/if}

        <div role="status" aria-live="polite" class="ranking-status">
          {#if updatingResults}
            <p>
              {displayedResults ? 'Updating… ' : ''}Searching systems…
            </p>
          {:else if currentResponse && displayedResults && !results.isError}
            <span
              >{displayedResults.page.count}
              {displayedResults.page.count === 1 ? 'result' : 'results'} on this page.</span
            >
          {/if}
        </div>
        {#if results.isError}
          <div class="state-card error" role="alert">
            <h3>
              {economyNotReady
                ? 'Find cannot answer just now'
                : 'Find did not answer'}
            </h3>
            <p>
              {economyNotReady ??
                'The results could not be loaded. Try again shortly.'}
            </p>
            <button type="button" onclick={() => results.refetch()}
              >Retry</button
            >
          </div>
        {:else if currentResponse && !results.isFetching && results.data?.page.total === 0}
          <div class="state-card" data-economy-empty>
            <p>{economyEmptyWords}</p>
            {#if Object.keys(viewState.bodyFilters).length}
              <button type="button" onclick={() => void commitBodyFilters({})}
                >Clear the body filters</button
              >
            {/if}
          </div>
        {/if}

        <ul
          class="result-list"
          bind:this={resultList}
          onscroll={captureResultScroll}
          aria-label="System results"
          aria-describedby="results-scope"
        >
          {#each systems as system (system.id64)}
            <li
              class="economy-result"
              class:selected={$selectedSystem.value === system.id64}
              data-system-result={system.id64}
            >
              <button
                class="result-select"
                type="button"
                data-result-select
                data-inspect-popout-trigger
                aria-haspopup="dialog"
                aria-pressed={$selectedSystem.value === system.id64}
                onclick={(event) => openResult(event, system)}
                onkeydown={(event) => handleResultKeydown(event, system)}
              >
                <span class="result-title"
                  ><strong id={`finder-result-heading-${system.id64}`}
                    >{system.name ?? `System ${system.id64}`}</strong
                  >
                  <span class="result-subline"
                    >{#if system.main_star_type}<span
                        >{starClassLabel(system.main_star_type)}</span
                      >{/if}{#if system.claim_status === 'claim_ended_unknown'}<span
                        class="claim-chip">Claim ended?</span
                      >{/if}</span
                  ></span
                >
                <span class="result-distance"
                  >{#if system.distance != null}{`${system.distance.toFixed(2)} LY`}{/if}</span
                >
                {#if economyAnswer}
                  <span class="result-facts"
                    ><EconomySummary
                      {system}
                      context={economyAnswer.economy}
                    /></span
                  >
                {/if}
              </button>
              <div class="result-actions">
                <button
                  type="button"
                  class="details-toggle secondary-button"
                  data-details-toggle
                  aria-expanded={openDetails.has(system.id64)}
                  aria-controls={`economy-details-${system.id64}`}
                  aria-label={`Details of ${system.name ?? system.id64}`}
                  onclick={() => toggleDetails(system.id64)}
                  >Details <ChevronDown
                    aria-hidden="true"
                    size={14}
                    class="details-chevron"
                  /></button
                >
                <button
                  type="button"
                  class="why-here secondary-button"
                  data-why-here
                  data-inspect-popout-trigger
                  aria-haspopup="dialog"
                  aria-label={`Why here? ${system.name ?? system.id64}`}
                  onclick={(event) => openResult(event, system)}
                  >Why here?</button
                >
                <!-- eslint-disable svelte/no-navigation-without-resolve -- inspectHref resolves the Inspect route -->
                <a
                  class="inspect-link secondary-button"
                  href={inspectHref(system.id64, page.url)}
                  onclick={(event) => followInspect(event, system.id64)}
                  aria-label={`Inspect ${system.name ?? system.id64}`}
                >
                  Inspect <ArrowRight aria-hidden="true" size={16} />
                </a>
                {#if chosenFromFind(system)}
                  <a
                    class="map-link secondary-button"
                    href={mapHref(system.id64)}
                    data-result-map-open
                    onclick={(event) => void showOnMap(event, system)}
                    aria-label={`Show on map: ${system.name ?? system.id64}`}
                  >
                    <MapPin aria-hidden="true" size={14} /> Show on map
                  </a>
                {/if}
                <!-- eslint-enable svelte/no-navigation-without-resolve -->
              </div>
              {#if economyAnswer}
                <!-- A result's details, when opened. -->
                <div
                  class="economy-details"
                  id={`economy-details-${system.id64}`}
                  hidden={!openDetails.has(system.id64)}
                >
                  {#if openDetails.has(system.id64)}
                    <EconomyResultCard
                      {system}
                      context={economyAnswer.economy}
                    />
                    <div class="economy-details-actions">
                      <SystemActions {system} />
                    </div>
                  {/if}
                </div>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
      <!-- The chosen result's details: a pop-out over the end of the
           results' lines. Choosing another line shows that one instead. -->
      <InspectPopout
        id="explore-result-details"
        title={`Why here? ${detailsSystem?.name ?? `System ${detailsSystem?.id64 ?? ''}`}`}
        kind="result"
        open={detailsSystem !== undefined}
        trigger={detailsTrigger}
        inside={resultsSection}
        onclose={() => (detailsFor = null)}
      >
        {#if detailsSystem}
          {@const system = detailsSystem}
          <div class="result-popout" data-result-details={system.id64}>
            <p class="result-popout-where">{resultWhere(system)}</p>
            {#if economyAnswer}
              {@const claimNote = claimNoteWords(system)}
              {#if claimNote}
                <p class="claim-note">{claimNote}</p>
              {/if}
              <EconomyWhy {system} context={economyAnswer.economy} />
            {/if}
            <div class="result-detail-actions">
              <!-- eslint-disable svelte/no-navigation-without-resolve -- mapHref and inspectHref resolve their routes -->
              {#if chosenFromFind(system)}
                <a
                  class="map-link secondary-button"
                  href={mapHref(system.id64)}
                  onclick={(event) => void showOnMap(event, system)}
                  ><MapPin aria-hidden="true" size={14} /> Show on map</a
                >
              {/if}
              <a
                class="inspect-link secondary-button"
                href={inspectHref(system.id64, page.url)}
                onclick={(event) => followInspect(event, system.id64)}
              >
                Inspect <ArrowRight aria-hidden="true" size={16} />
              </a>
              <!-- eslint-enable svelte/no-navigation-without-resolve -->
            </div>
            <!-- The line's own Pin, Compare and Watch are under the pop-out. -->
            <SystemActions {system} />
          </div>
        {/if}
      </InspectPopout>
      {#if displayedResults}
        <nav class="result-paging" aria-label="Result pages">
          <button
            type="button"
            class="quiet-button"
            disabled={!currentResponse ||
              updatingResults ||
              displayedResults.page.offset === 0}
            onclick={() =>
              commitRanking(
                {
                  offset: Math.max(
                    0,
                    displayedResults!.page.offset -
                      displayedResults!.page.page_size,
                  ),
                },
                false,
              )}>Previous</button
          >
          <button
            type="button"
            class="quiet-button"
            disabled={!currentResponse ||
              updatingResults ||
              displayedResults.page.offset + displayedResults.page.page_size >=
                (shownPage ?? displayedResults.page).navigable_total}
            onclick={() =>
              commitRanking(
                {
                  offset:
                    displayedResults!.page.offset +
                    displayedResults!.page.page_size,
                },
                false,
              )}>Next</button
          >
          <label class="page-size"
            >Results per page
            <input
              type="number"
              min="1"
              max="50"
              step="1"
              value={viewState.rankingState.pageSize}
              onchange={(event) =>
                commitRanking({ pageSize: event.currentTarget.valueAsNumber })}
            />
          </label>
        </nav>
      {/if}
    </section>
  </div>
</main>

<style>
  /* The search on the left and its results beside it, filling the window
     below the site header. */
  .explore-page {
    width: calc(100% - 1rem);
    padding: 0.5rem 0 3rem;
  }
  .explore-stage {
    --finder-panel-width: clamp(21rem, 26vw, 27rem);
    position: relative;
    display: grid;
    grid-template-columns: var(--finder-panel-width) minmax(0, 1fr);
    gap: 0.5rem;
    height: calc(100dvh - var(--explore-stage-top, 7rem) - 0.5rem);
    min-height: 30rem;
  }
  .finder-panel {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    min-width: 0;
    min-height: 0;
    padding: 0.6rem;
    overflow-y: auto;
    overscroll-behavior: contain;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--panel-gloss), var(--bg-deep);
  }
  .finder-panel > :global(*) {
    flex-shrink: 0;
  }
  .finder-panel .product-intro {
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
    gap: 0.5rem;
    margin: 0;
  }
  .finder-panel .product-intro h1 {
    margin-top: 0.2rem;
    font-size: clamp(1rem, 1.35vw, 1.35rem);
    line-height: 1.1;
  }
  .finder-panel .shortlist-nav {
    gap: 0.4rem 0.6rem;
    margin: 0;
    font-size: 0.78rem;
  }
  .finder-panel .shortlist-nav button {
    padding: 0.25rem 0.7rem;
    font: inherit;
  }
  .finder-panel .finder-bar {
    grid-template-columns: minmax(0, 1fr);
    gap: 0.35rem;
    margin: 0;
    padding: 0.5rem 0.65rem 0.6rem;
  }
  .finder-panel .finder-bar .eyebrow {
    display: none;
  }
  .finder-panel .finder-bar :global(h2) {
    margin: 0;
    font-size: 0.85rem;
  }
  .finder-panel .finder-bar :global(.combobox-wrap > label) {
    margin-bottom: 0.25rem;
    font-size: 0.78rem;
  }
  .finder-panel :global(.panel-heading) {
    min-height: 0;
    padding: 0.6rem 0.75rem;
  }
  /* How far to search, under the other search controls. */
  .search-distance {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 1rem;
    color: var(--text-muted);
    font-size: 0.8rem;
    line-height: 1.5;
  }
  .search-distance .radius-hint {
    margin: 0;
  }
  .explore-stage > .results-panel {
    grid-column: 2;
    grid-row: 1;
    min-height: 0;
  }
  .before-search {
    flex: 1;
    min-height: 14rem;
  }
  .before-search > * {
    margin: 0;
  }
  .before-search h2 {
    font-size: 1.3rem;
  }
  /* The results fill their place and scroll on their own, so their heading
     and the page buttons stay in view. */
  .explore-stage > .results-panel {
    z-index: 1;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .results-panel .result-list {
    flex: 1 1 0;
    min-height: 0;
    max-height: none;
  }
  @media (max-width: 900px) {
    .explore-page {
      width: calc(100% - 0.5rem);
      padding-top: 0.25rem;
    }
    /* Phone: the page scrolls (no nested panel scroll). */
    .explore-stage {
      display: block;
      height: auto;
      min-height: 0;
    }
    .finder-panel {
      overflow: visible;
    }
    /* The results follow the Finder's controls down the page. */
    .explore-stage > .results-panel {
      margin-top: 0.5rem;
      overflow: visible;
    }
    .results-panel .result-list {
      flex: none;
      max-height: 70dvh;
    }
  }
  .result-paging {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem;
  }
  /* Results per page, at the end of the Previous / Next line. */
  .page-size {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    margin-left: auto;
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  .page-size input {
    width: 4.5rem;
    padding: 0.35rem 0.5rem;
  }
  .results-panel .panel-heading {
    flex-wrap: wrap;
    align-items: center;
    gap: 0.65rem 1.5rem;
  }
  /* One result per line. The line is the result's select button, laid out
     in the same columns as the headings above the list; its actions follow
     at the end of the line, and the selected result's details span the
     whole width under it. Narrow, the line stacks. */
  .results-panel {
    container-type: inline-size;
  }
  .result-list li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) var(--result-actions-width);
    align-items: center;
    gap: 0 0.5rem;
  }
  .result-select {
    display: grid;
    grid-template-columns:
      minmax(9rem, 2.2fr) 5.5rem 8.5rem minmax(8rem, 2fr)
      minmax(8rem, 2fr);
    align-items: center;
    gap: 0.25rem 1rem;
    min-width: 0;
    padding: 0.55rem 0.25rem 0.55rem 1rem;
  }
  .result-select {
    width: 100%;
  }
  .results-panel {
    --result-actions-width: 29rem;
  }
  /* Room for the list: a compact heading and scope line above it. */
  .results-panel .panel-heading {
    min-height: 0;
    padding: 0.6rem 1rem;
  }
  .results-panel .search-scope {
    padding: 0.4rem 1rem;
  }
  .results-panel .ranking-status {
    margin: 0;
    padding-block: 0.3rem;
    font-size: 0.8rem;
  }
  .results-panel .ranking-status :global(p) {
    margin: 0;
  }
  .results-panel .result-list {
    scrollbar-gutter: stable;
  }
  .result-title {
    gap: 0.1rem;
    min-width: 0;
  }
  .result-title strong {
    font-size: 0.95rem;
  }
  .result-subline {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.15rem 0.5rem;
    color: var(--text-muted);
    font-size: 0.78rem;
  }
  .claim-chip {
    padding: 0 0.4rem;
    border: 1px solid currentColor;
    border-radius: var(--radius-pill);
    color: var(--warn);
    font-size: 0.72rem;
    white-space: nowrap;
  }
  .result-distance {
    font-size: 0.88rem;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .result-facts {
    grid-column: 3 / -1;
    margin: 0;
    font-size: 0.85rem;
  }
  .result-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 0.35rem;
    padding: 0.35rem 0.75rem 0.35rem 0;
  }
  .result-list .inspect-link,
  .result-list .map-link,
  .result-list .details-toggle,
  .result-list .why-here {
    min-width: 0;
    height: auto;
    margin: 0;
    padding: 0.3rem 0.7rem;
    font-size: 0.8rem;
  }
  .details-toggle {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
  }
  .details-toggle :global(.details-chevron) {
    transition: transform 0.15s ease;
  }
  .details-toggle[aria-expanded='true'] :global(.details-chevron) {
    transform: rotate(180deg);
  }
  .result-detail-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 0.5rem;
  }
  /* A result's details, in their pop-out. */
  .result-popout {
    display: grid;
    gap: 0.75rem;
  }
  .result-popout :global(.ranking-facts) {
    margin: 0;
  }
  .map-link,
  .result-popout .inspect-link {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
  }
  .result-popout-where {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  /* Not wide enough for the buttons at the end of the line: they go under
     it, on the right, and the columns keep their line. */
  @container (max-width: 66rem) {
    .result-list li {
      grid-template-columns: minmax(0, 1fr);
    }
    .result-select {
      padding-bottom: 0.15rem;
    }
    .result-actions {
      padding: 0 0.75rem 0.45rem 1rem;
    }
  }
  /* Narrow: the line stacks. */
  @container (max-width: 44rem) {
    .result-select {
      grid-template-columns: minmax(0, 1fr) auto;
      padding-right: 1rem;
    }
    .result-select > :global(.line-types),
    .result-select > :global(.line-bodies),
    .result-facts {
      grid-column: 1 / -1;
    }
    .result-actions {
      justify-content: flex-start;
      padding: 0 0.6rem 0.6rem;
    }
    /* All four on one line of a phone. */
    .result-list .result-actions > :global(*) {
      padding: 0.3rem 0.45rem;
      font-size: 0.75rem;
    }
    .result-actions .map-link :global(svg) {
      display: none;
    }
  }
  .search-scope {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.6rem 1rem;
    padding: 0.75rem 1.15rem;
    background: var(--panel-sunken);
    color: var(--text-muted);
    font-size: 0.85rem;
    line-height: 1.5;
    border-bottom: 1px solid var(--line);
  }
  .search-scope p {
    margin: 0;
  }
  .how-to-read {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
  }
  /* A result of Find by economy: its line, then its card under the whole
     line. The line's third part is the system's room in brief. */
  .result-list li.economy-result {
    align-items: start;
  }
  .result-list li.economy-result > .economy-details {
    grid-column: 1 / -1;
  }
  /* Unless the list is narrow, a result of Find by economy is one line:
     the system, its line in brief, and its buttons beside them. */
  @container (min-width: 62rem) {
    .result-list li.economy-result {
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: center;
    }
    .result-list li.economy-result .result-select {
      grid-template-columns: minmax(15rem, 1fr) auto minmax(12rem, 1.6fr);
    }
    .result-list li.economy-result .result-actions {
      flex-wrap: nowrap;
      padding: 0.35rem 0.75rem 0.35rem 0;
    }
  }
  .economy-details-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    padding: 0 0.75rem 0.7rem 1rem;
  }
  .result-popout .claim-note {
    margin: 0;
    color: var(--warn);
    font-size: 0.85rem;
  }
  .search-radius {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
  }
  .search-radius select {
    padding: 0.35rem 0.5rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--panel-raised);
    color: inherit;
    font: inherit;
  }
  .search-radius select:disabled {
    cursor: not-allowed;
    opacity: 0.65;
  }
  .search-radius select:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .radius-hint {
    flex-basis: 100%;
  }
  .ranking-status,
  .result-paging {
    padding-inline: 1.15rem;
  }
  .ranking-status {
    color: var(--text-muted);
  }
  .result-paging {
    margin-top: 1rem;
    padding-bottom: 1rem;
  }
  .shortlist-nav {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem 1.5rem;
    margin-block: 1rem;
  }
</style>
