<script lang="ts">
  import { figure } from '$lib/words/figures';
  import { createQuery } from '@tanstack/svelte-query';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { resolve } from '$app/paths';
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { MapPin, Search } from '@lucide/svelte';
  import {
    ApiError,
    getSystemPlace,
    type AutocompleteSystem,
    type EconomyName,
    type EconomySystem,
    type ExploreSystem,
  } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';
  import { queryClient, queryKeys } from '$lib/api/query';
  import type { Id64 } from '$lib/domain/id64';
  import {
    hasRankingSearchParams,
    normalizeRankingState,
    serializeRankingSearchParams,
    stripRankingSearchParams,
    type FinderRankingState,
  } from './ranking-state';
  import {
    ECONOMY_NAMES,
    ECONOMY_SEARCH_RADIUS_CAP_LY,
    economySearchRadius,
    selectEconomyRequest,
    serializeEconomySearchParams,
    type EconomyOrder,
  } from './economy-state';
  import {
    economiesLabel,
    economyHeading,
    economyLabel,
    emptyWords,
    keyWords,
    scopeWords,
  } from './economy-words';
  import { CLAIM_REACH_LY } from '$lib/features/claims/can-claim';
  import { createCanClaim } from '$lib/features/claims/can-claim.svelte';
  import { asksWhatItOpens } from '$lib/features/opens/opens';
  import { createOpens } from '$lib/features/opens/opens.svelte';
  import Opens from '$lib/features/opens/Opens.svelte';
  import CanClaim from '$lib/features/claims/CanClaim.svelte';
  import { ago } from '$lib/words/ago';
  import EconomyPicker from './EconomyPicker.svelte';
  import FindGuide from './FindGuide.svelte';
  import EconomyWhy from './EconomyWhy.svelte';
  import {
    inspectHref,
    navigateWithAnchor,
    readExploreAnchor,
  } from './navigation';
  import ResultCard from './ResultCard.svelte';
  import { leaders, pageFigures } from './result-figures';
  import { MAKES } from './what-it-makes';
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
    type ExploreSearchState,
  } from './search-state';
  import type { ExploreResultCache } from './explore-result-cache';
  import type { ExploreViewState } from './explore-view-state.svelte.ts';
  import { chosenFromFind, type MapSystem } from '$lib/galaxy-map/map-content';
  import { beenTagInFull } from '$lib/galaxy-map/my-systems';
  import { createBeenHere } from '$lib/features/map/been-here.svelte';
  import {
    LAYERS_VIEW,
    leftToBrowser,
    mapHref,
  } from '$lib/features/map/map-href';
  import { createMyNotes } from '$lib/features/notes/my-notes.svelte';
  import SavedSystems from '$lib/features/notes/SavedSystems.svelte';
  import { createMapLayerPreferences } from '$lib/persistence/map-layers';
  import { askForOnMap, keepPlace, keepResults } from './kept-results';
  import Key from '$lib/components/kit/Key.svelte';
  import { createOnPhone } from '$lib/components/kit/on-phone.svelte';
  import Nothing from '$lib/components/kit/Nothing.svelte';
  import PageHeader from '$lib/components/kit/PageHeader.svelte';
  import Panel from '$lib/components/kit/Panel.svelte';
  import WorkspaceHeader from '$lib/components/WorkspaceHeader.svelte';
  import { economyColour } from '$lib/features/plan/economy-presentation';
  import AmongThese from './AmongThese.svelte';
  import FoundList from './FoundList.svelte';
  import { findHome } from './find-link';
  import { chooseStart, findStart } from './find-start';
  import { keepLastSearch, lastSearch } from './last-search';
  import { searchedFor } from './searched-for';
  import SearchStage from './SearchStage.svelte';
  import WhyHead from './WhyHead.svelte';
  import SystemActions from './SystemActions.svelte';
  import ByMyCounts from './ByMyCounts.svelte';
  import ComparePanel from './ComparePanel.svelte';
  import { COMPARE_MAX } from './compare-metrics';
  import { snapshotFromExplore, toggleComparison } from './shortlist';
  import InspectPopout from '$lib/components/InspectPopout.svelte';
  import SidePanel from '$lib/components/SidePanel.svelte';
  import Term from './Term.svelte';
  import { countChangesWords } from '$lib/features/plan/counted-slots';
  import { planHereQuery } from '$lib/features/plan/find-advice';
  import type { CompareEntry } from '$lib/persistence/storage';
  import { createCountedCards } from './system-economies.svelte';
  import SystemSearchBox from './SystemSearchBox.svelte';
  import { thisMinute } from '$lib/words/this-minute';
  import { createFinderResults } from './finder-results.svelte';
  import { inItsWords } from '$lib/api/in-its-words';

  let { viewState, resultCache } = $props<{
    viewState: ExploreViewState;
    resultCache: ExploreResultCache;
  }>();
  const { selectedSystem, compare } = untrack(() => viewState);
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
        if (!id64) throw new Error('No system chosen');
        return getSystemPlace(id64, signal);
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
  // The bookmarks open in the side panel, over the end of the results'
  // lines. Compare sets up to six systems side by side, which needs more
  // width than the panel has, so it is a pop-out.
  // `?open=saved` opens it at once, and `?open=compare` the other.
  const toOpen = untrack(() => page.url.searchParams.get('open'));
  let savedOpen = $state(toOpen === 'saved');
  let compareOpen = $state(false);
  onMount(() => {
    if (toOpen !== 'compare') return;
    // It stands beside the key that opens it.
    compareTrigger =
      document.querySelector<HTMLButtonElement>('[data-compare-open]') ??
      undefined;
    compareOpen = true;
  });
  let savedTrigger = $state<HTMLButtonElement>();
  // All there is to know of a result opens in the side panel when it is
  // chosen, and the results move over, so that they stand beside it.
  let detailsFor = $state<Id64 | null>(null);
  let detailsTrigger = $state<HTMLButtonElement>();
  let finderPanel = $state<HTMLElement>();
  let compareTrigger = $state<HTMLButtonElement>();
  const pressed = (event: MouseEvent) =>
    event.currentTarget as HTMLButtonElement;
  let resultList = $state<HTMLUListElement>();
  $effect(() => {
    // Back from the map: the page is put back where it was, once its rows are
    // in (after a reload they are asked for again).
    const list = resultList;
    const back = viewState.comingBack;
    if (!list || !back || (systems.length === 0 && !results.isError)) return;
    untrack(() => {
      viewState.comingBack = null;
      const again = () => window.scrollTo?.(0, back.page);
      again();
      // The browser may have scrolled the new page to its top since.
      requestAnimationFrame(() => void tick().then(again));
      // The keyboard goes back to where the map was opened from.
      const card = viewState.urlSelection
        ? list.querySelector(
            `[data-system-result="${viewState.urlSelection}"] [data-result-map-open]`,
          )
        : null;
      const opener = card ?? document.querySelector('[data-results-map-open]');
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    });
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
  // What the API said where Find by economy could not answer: its own
  // words say why (the facts are still being worked out, and how far).
  const economyNotReady = $derived.by(() => {
    const error = results.error;
    return error instanceof ApiError && error.status === 503
      ? inItsWords(error) || null
      : null;
  });
  // "Only what I can claim now" while its list is not there yet: the systems
  // from before it was switched on are not what is asked for, and go.
  const claimableNotReady = $derived(
    economyNotReady !== null &&
      viewState.claimable &&
      !finder.displayedResults?.economy.claimable,
  );
  const displayedResults = $derived(
    claimableNotReady ? undefined : finder.displayedResults,
  );
  const currentResponse = $derived(finder.currentResponse);
  const pageCorrection = $derived(finder.pageCorrection);
  const updatingResults = $derived(finder.updatingResults);
  const shownPage = $derived(finder.shownPage);
  const countingMatches = $derived(finder.countingMatches);
  // The answer on screen: its rows carry their cards.
  const economyAnswer = $derived(displayedResults ?? null);
  // "How to read a result": only from its button.
  let guideOpen = $state(false);
  let guideTrigger = $state<HTMLButtonElement>();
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
      claimable: viewState.claimable,
    }),
  );
  // Why a search by economy found nothing, as far as the page can tell.
  const economyEmptyWords = $derived(
    emptyWords({
      economies: viewState.economyState.economies,
      near: anchor ? { name: anchor.name, radius: effectiveRadius } : null,
      reach: viewState.reach,
      filtered: Object.keys(viewState.bodyFilters).length > 0,
      claimable: viewState.claimable,
    }),
  );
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
        viewState.rankingNotice =
          'A part of this link was not understood, and is left out.';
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
      'The system you searched from could not be looked up. Choose it again.';
    // A link's pagination belonged to the nearby search; dropping the anchor
    // must leave no results intent behind, or the page would run a search
    // across the band the user never asked for. A named economy is a search
    // across the band in its own right and keeps its parameters.
    let params = serializeExploreSearchParams(
      { ...viewState.searchInputs, near: null },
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

  /** "Not sure yet": no economy, no system. */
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

  function commitSelection(id64: Id64): Promise<void> {
    const params = new URLSearchParams(page.url.searchParams);
    params.set('selected', id64);
    return navigateWithAnchor(
      exploreDestination(
        serializeRankingSearchParams(viewState.rankingState, params),
      ),
      // Not a step of its own: Back leads out of the list, not through every
      // result that was looked at.
      { replaceState: true },
    );
  }

  async function clearAnchor(): Promise<void> {
    searchBox?.close();
    viewState.query = '';
    const params = serializeRankingSearchParams(
      { ...viewState.rankingState, offset: 0 },
      serializeExploreSearchParams(
        { ...viewState.searchInputs, near: null },
        page.url.searchParams,
      ),
    );
    await navigateWithAnchor(exploreDestination(params), {
      state: { anchor: null, finderRequested: false },
    });
    viewState.rankingNotice = viewState.hasResultsIntent
      ? 'No system is chosen to search from: these are the best anywhere.'
      : '';
    searchBox?.focus();
  }

  function commitBodyFilters(value: BodyFilterValues): Promise<void> {
    return commitSearchInputs({ bodyFilters: value });
  }

  function commitRadius(value: number): void {
    const nextRadius = normalizeSearchRadius(value);
    if (radiusDisabled || nextRadius === viewState.radius) return;
    void commitSearchInputs({ radius: nextRadius });
  }

  function commitReach(value: number): void {
    const nextReach = normalizeReach(value);
    if (nextReach === viewState.reach) return;
    void commitSearchInputs({ reach: nextReach });
  }

  /** "Only what I can claim now", on or off. */
  function commitClaimable(claimable: boolean): void {
    claimsNotKnown = false;
    if (claimable === viewState.claimable) return;
    viewState.rankingNotice = '';
    void commitSearchInputs({ claimable });
  }
  /** Which can be claimed could not be said: every system is shown instead. */
  let claimsNotKnown = $state(false);
  $effect(() => {
    if (!claimableNotReady || results.isFetching) return;
    untrack(() => {
      claimsNotKnown = true;
      void commitSearchInputs({ claimable: false }, true);
    });
  });

  // Each of these applies to the search, so any change starts the results
  // again from the first page.
  async function commitSearchInputs(
    change: Partial<Omit<ExploreSearchState, 'near'>>,
    /** In the place of this step: Back does not come to it again. */
    instead = false,
  ): Promise<void> {
    viewState.focusedAnchorRevision = viewState.anchorSelectionRevision;
    const next = { ...viewState.searchInputs, ...change };
    next.bodyFilters = normalizeBodyFilters(next.bodyFilters);
    const params = serializeExploreSearchParams(next, page.url.searchParams);
    params.delete('offset');
    const firstPage = { ...viewState.rankingState, offset: 0 };
    const destination = exploreDestination(
      serializeRankingSearchParams(firstPage, params),
    );
    // Applying the same draft still means one refresh. A changed query is
    // fetched by its observer exactly once after URL hydration.
    if (
      destination === `${page.url.pathname}${page.url.search}${page.url.hash}`
    ) {
      if (resultsEnabled) await results.refetch();
      return;
    }
    const asked = selectEconomyRequest(
      viewState.economyState,
      firstPage,
      anchor,
      next,
    );
    await queryClient.invalidateQueries({
      queryKey: queryKeys.findByEconomy(
        asked.request,
        anchorReference,
        asked.pageSize,
      ),
      exact: true,
      refetchType: 'none',
    });
    await navigateWithAnchor(
      destination,
      instead ? { replaceState: true } : {},
    );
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
  /** Whether each can be claimed, and from where: one question a page. */
  const claims = createCanClaim(() => systems.map((one) => one.id64));
  // Nothing on this page can be claimed today: the switch is offered beside it.
  const noneNow = $derived.by(() => {
    if (
      viewState.claimable ||
      claimsNotKnown ||
      !currentResponse ||
      !systems.length
    )
      return false;
    const lines = systems.map((one) => claims.ofIt(one.id64));
    return (
      lines.every((line) => line !== null && line.tone !== 'yes') &&
      lines.some((line) => line?.tone === 'not-yet')
    );
  });
  // Whether that has to be said is on its way. Across the band it nearly always
  // has: its room is kept, so that the list does not sink when the answer comes.
  const noneNowMaybe = $derived(
    !viewState.claimable &&
      !claimsNotKnown &&
      !anchor &&
      currentResponse &&
      systems.some((one) => claims.ofIt(one.id64) === null),
  );
  // How old the list behind the switch is: the night it was written.
  const workedOut = $derived.by(() => {
    const at = economyAnswer?.economy.claimable?.worked_out_at;
    return at ? ago(at, thisMinute().valueOf()) : null;
  });
  /** Which of them the member's own journals mention: one question a page. */
  const beenHere = createBeenHere(() => systems.map((one) => one.id64));
  /** What stands side by side in Compare, for the key on each result. */
  const compared = $derived(
    new Set<string>($compare.value.map((one: CompareEntry) => one.id64)),
  );
  /** The member's own bookmarks and notes, for the marks and the button. */
  const myNotes = createMyNotes();
  // What each result's figures are set against, and which lead the rest.
  const figures = $derived(
    economyAnswer ? pageFigures(systems, economyAnswer.economy) : null,
  );
  const gaugeNote = $derived(
    figures?.level
      ? `All ${systems.length} here can reach the same, ${figures.level}. So look at the flight in, the claim and the room.`
      : null,
  );
  /** There the first system is to be on the first screen: what stands over it
   * is short, and what that leaves out is in "How to read a result". */
  const phone = createOnPhone();
  const lead = $derived(
    economyAnswer
      ? leaders(systems, economyAnswer.economy, anchor?.name ?? null)
      : [],
  );
  const title = $derived(
    viewState.hasResultsIntent
      ? economyHeading(economyAsked, anchor?.name ?? null)
      : 'Find a system to build in',
  );
  // On a phone the search is one line as soon as there are results, and again
  // when a system was chosen to search near. Opened by its own key, it stays
  // open while one thing after another is changed.
  const searched = $derived(
    viewState.hasResultsIntent
      ? searchedFor({
          near: anchor ? { name: anchor.name, radius: effectiveRadius } : null,
          reach: viewState.reach,
          what: viewState.economyState.economies.length
            ? economiesLabel(viewState.economyState.economies)
            : 'any economy',
          filters: Object.keys(viewState.bodyFilters).length,
          claimable: viewState.claimable,
        })
      : null,
  );
  // The last search that found something is offered on the empty page.
  const account = $derived($auth.user?.account_id ?? '');
  const last = $derived(
    viewState.hasResultsIntent ? null : lastSearch(account),
  );
  $effect(() => {
    if (
      searched &&
      currentResponse &&
      systems.length > 0 &&
      (viewState.nearId !== null || !viewState.nearOnly)
    )
      keepLastSearch(account, {
        search: page.url.search,
        words: searched,
        claimable: viewState.claimable,
      });
  });
  // Opened with no search, it starts with what every search starts with.
  $effect(() => {
    if (
      !viewState.rankingUrlReady ||
      viewState.hasResultsIntent ||
      page.url.search !== findHome().slice('/find'.length) ||
      !findStart().claimable
    )
      return;
    void navigateWithAnchor(
      exploreDestination(
        serializeExploreSearchParams(
          { ...viewState.searchInputs, claimable: true },
          page.url.searchParams,
        ),
      ),
      { replaceState: true },
    );
  });
  let searchedBefore = untrack(() => viewState.hasResultsIntent);
  let searchFolded = $state(
    untrack(() => searchedBefore && !viewState.comingBack?.searchOpen),
  );
  $effect(() => {
    if (viewState.hasResultsIntent === searchedBefore) return;
    searchedBefore = viewState.hasResultsIntent;
    searchFolded = searchedBefore;
  });
  const selectedId = $derived(viewState.urlSelection);
  // The result whose details are shown, while its line is on the page.
  const detailsSystem = $derived(
    detailsFor === null
      ? undefined
      : systems.find((system) => system.id64 === detailsFor),
  );
  // Where the member counted ground slots, what they come to there: beside Find's
  // own on its card, and in "Why here?" in its place.
  const byMyCounts = createCountedCards(
    () => systems,
    () => ({
      economies: economyAnswer?.economy.economies ?? [],
      order: economyAnswer?.economy.order === 'purest' ? 'purest' : 'strongest',
    }),
  );
  /** What their counts change in what Find says of it. */
  const changed = (system: EconomySystem): string | null => {
    const mine = byMyCounts(system.id64)?.card;
    return mine && system.card
      ? countChangesWords(system.card.picks, mine.picks, system.name)
      : null;
  };
  // Of the one whose "Why here?" is open, and of no other.
  const opens = createOpens(() =>
    detailsSystem && asksWhatItOpens(claims.line(detailsSystem.id64))
      ? [detailsSystem.id64]
      : [],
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
  // How far down the page was as the map was asked for. By the time this page
  // is taken down the map may stand in its place, too short to be scrolled.
  let leftAt: number | null = null;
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
      },
      { key, data: answer, at: results.dataUpdatedAt },
    );
    onScreenIsKept = true;
  });
  onDestroy(() => {
    if (onScreenIsKept)
      keepPlace({
        page: leftAt ?? window.scrollY,
        ...(!searchFolded && { searchOpen: true }),
      });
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
    searchFolded = true;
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
      // Where it is may not have come with its name: Find looks it up.
      { ...viewState.searchInputs, near: hit.id64 },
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

  /** "M (Red dwarf) Star · 42.94 ly from Sol": what a result is and where. */
  function resultWhere(system: ExploreSystem): string {
    const reference = system.distance_reference;
    const from = reference?.kind === 'sol' ? 'Sol' : (reference?.name ?? null);
    return [
      system.main_star_type ? starClassLabel(system.main_star_type) : null,
      system.distance != null
        ? `${system.distance.toFixed(2)} ly${from ? ` from ${from}` : ''}`
        : null,
    ]
      .filter((part) => part !== null)
      .join(' · ');
  }

  const cardOf = (id64: string | null) =>
    resultList?.querySelector<HTMLElement>(`[data-system-result="${id64}"]`);
  /** The card is brought into view where the results have moved over. */
  function keepInView(id64: Id64): void {
    void tick().then(() =>
      cardOf(id64)?.scrollIntoView?.({ block: 'nearest' }),
    );
  }
  /** A result was chosen: select it and open the panel about it. */
  async function openResult(
    system: ExploreSystem,
    trigger: HTMLButtonElement,
  ): Promise<void> {
    // The address first: on a phone the panel then has a step of its own in the
    // history, above the page's (back-closes.ts).
    await commitSelection(system.id64);
    detailsTrigger = trigger;
    detailsFor = system.id64;
    keepInView(system.id64);
  }
  function closeResult(): void {
    const id64 = detailsFor;
    detailsFor = null;
    if (id64) keepInView(id64);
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
    leftAt = window.scrollY;
    const href = system
      ? mapHref(system.id64)
      : mapHref(null, null, null, LAYERS_VIEW);
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- mapHref resolves the Map route
    void goto(href);
  }
</script>

<svelte:head>
  <title>Find · ED-Finder</title>
  <meta
    name="description"
    content="Discover and inspect Elite Dangerous systems"
  />
</svelte:head>

<WorkspaceHeader />
<main class="product-page">
  <PageHeader {title} factsId="results-scope">
    {#snippet facts()}
      <!-- On a phone the search says it, in the line right below. -->
      <span class:sr-only={phone.current && searched !== null}
        >{viewState.hasResultsIntent
          ? economyScope
          : 'Choose an economy, or search for a system to see what is near it.'}</span
      >
    {/snippet}
    {#snippet actions()}
      <Key
        aria-haspopup="dialog"
        aria-expanded={savedOpen}
        aria-controls={savedOpen ? 'explore-saved-systems' : undefined}
        onclick={(event) => {
          savedTrigger = pressed(event);
          savedOpen = !savedOpen;
        }}
        >Bookmarks{myNotes.onAccount
          ? ` (${myNotes.notes.filter(({ bookmarked }) => bookmarked).length})`
          : ''}</Key
      >
      <Key
        data-inspect-popout-trigger
        aria-haspopup="dialog"
        data-compare-open
        aria-expanded={compareOpen}
        aria-controls={compareOpen ? 'explore-compare-systems' : undefined}
        onclick={(event) => {
          compareTrigger = pressed(event);
          compareOpen = !compareOpen;
        }}>Compare ({$compare.value.length})</Key
      >
      {#if systems.some((system) => chosenFromFind(system) !== null)}
        <Key
          href={mapHref(null, null, null, LAYERS_VIEW)}
          data-results-map-open
          onclick={(event) => void showOnMap(event, null)}
        >
          {#snippet icon()}<MapPin aria-hidden="true" size={15} />{/snippet}
          {phone.current ? 'All on map' : 'Show all on map'}
        </Key>
      {/if}
    {/snippet}
  </PageHeader>
  <InspectPopout
    id="explore-compare-systems"
    title="Compare systems"
    kind="compare"
    open={compareOpen}
    trigger={compareTrigger}
    beside={finderPanel}
    onclose={() => (compareOpen = false)}
  >
    <ComparePanel inPopout asked={viewState.economyState} offer={systems} />
  </InspectPopout>

  <SearchStage
    asked={searched}
    bind:folded={searchFolded}
    beside={detailsSystem !== undefined}
    bind:element={finderPanel}
  >
    {#snippet search()}
      <Panel title="Search" id="finder-panel">
        <div class="search-fields">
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
          <EconomyPicker
            chosen={viewState.economyState}
            near={anchor !== null}
            startOrder={findStart().order}
            onchange={commitEconomy}
            onorder={(order) => chooseStart({ order })}
          />
          <div class="distances">
            <div class="distance">
              <Term
                label="Within"
                help={`How far to look from the system you chose: up to ${ECONOMY_SEARCH_RADIUS_CAP_LY} ly. With none chosen, Find looks everywhere.`}
              />
              <select
                id="search-radius"
                aria-label="Within"
                value={effectiveRadius}
                disabled={radiusDisabled}
                aria-describedby={radiusDisabled
                  ? 'search-radius-disabled'
                  : undefined}
                onchange={(event) =>
                  commitRadius(Number(event.currentTarget.value))}
              >
                {#each SEARCH_RADIUS_OPTIONS as option (option)}
                  <option
                    value={option}
                    disabled={!radiusDisabled &&
                      option > ECONOMY_SEARCH_RADIUS_CAP_LY}
                    >{figure(option)} ly</option
                  >
                {/each}
              </select>
              {#if radiusDisabled}
                <small id="search-radius-disabled"
                  >Only with a system name above.</small
                >
              {/if}
            </div>
            <div class="distance">
              <Term of="near-people" label="People live within" />
              <select
                id="search-reach"
                data-search-reach
                aria-label="How near to where people live"
                value={viewState.reach}
                onchange={(event) =>
                  commitReach(Number(event.currentTarget.value))}
              >
                {#each REACH_OPTIONS as option (option)}
                  <option value={option}>{figure(option)} ly</option>
                {/each}
              </select>
            </div>
          </div>
          <div class="only-now" class:on={viewState.claimable}>
            <label>
              <input
                type="checkbox"
                data-claimable-switch
                checked={viewState.claimable}
                aria-describedby="search-claimable-note"
                onchange={(event) => {
                  const claimable = event.currentTarget.checked;
                  chooseStart({ claimable });
                  commitClaimable(claimable);
                }}
              />
              Only what I can claim now
            </label>
            <small id="search-claimable-note"
              >Within {CLAIM_REACH_LY} ly of a place that sells claims.</small
            >
          </div>
          <BodyFilters
            value={viewState.bodyFilters}
            onapply={(value) => void commitBodyFilters(value)}
            onremove={removeBodyFilter}
            onclear={() => void commitBodyFilters({})}
          />
          {#if viewState.rankingNotice}
            <p role="status" class="notice">{viewState.rankingNotice}</p>
          {/if}
        </div>
      </Panel>
      <AmongThese
        picks={lead}
        onpick={(id, event) => {
          const system = systems.find((one) => one.id64 === id);
          if (system) void openResult(system, pressed(event));
        }}
      />
    {/snippet}

    <section
      id="explore-results"
      class="results"
      aria-label={title}
      aria-busy={viewState.hasResultsIntent && updatingResults}
    >
      {#if !viewState.hasResultsIntent}
        <Panel title="What will you build?">
          {#if last}
            <Key
              class="last-search"
              href={`${resolve('/find')}?${last.search}`}
              data-last-search
              >{#snippet icon()}<Search
                  size={17}
                  aria-hidden="true"
                />{/snippet}<span
                ><strong>Your last search:</strong> {last.words}</span
              ></Key
            >
          {/if}
          <div class="first-choice">
            {#each ECONOMY_NAMES as name (name)}
              <Key
                style={`--economy: ${economyColour(name)}`}
                onclick={() =>
                  commitEconomy({
                    economies: [name],
                    order: findStart().order,
                  })}
                ><i aria-hidden="true"></i><span class="what"
                  >{economyLabel(name)}<small>{MAKES[name]}</small></span
                ></Key
              >
            {/each}
            <Key data-most-room class="room" onclick={showMostRoom}
              ><span class="what"
                >Not sure yet<small
                  >Systems with the most ground to build on</small
                ></span
              ></Key
            >
          </div>
        </Panel>
      {:else}
        <div class="results-bar">
          {#if displayedResults}
            <ResultsSummary
              page={shownPage ?? displayedResults.page}
              counting={countingMatches}
              short={phone.current}
            />
          {/if}
          {#if economyAnswer && systems.length > 0}
            <button
              type="button"
              class="as-link"
              data-economy-key
              data-inspect-popout-trigger
              aria-haspopup="dialog"
              aria-expanded={guideOpen}
              aria-controls={guideOpen ? 'find-guide' : undefined}
              onclick={(event) => {
                guideTrigger = pressed(event);
                guideOpen = !guideOpen;
              }}>How to read a result</button
            >
          {/if}
          {#if gaugeNote && !phone.current && !updatingResults}
            <span data-gauge-note>{gaugeNote}</span>
          {/if}
          {#if workedOut && !updatingResults}
            <span data-claimable-age
              >What can be claimed was worked out {workedOut}.</span
            >
          {/if}
          <div role="status" aria-live="polite" class="ranking-status">
            {#if updatingResults}
              <p>
                {displayedResults ? 'Updating… ' : ''}Searching systems…
              </p>
            {:else if currentResponse && displayedResults && !results.isError}
              <!-- How many there are is beside it, for the eye. -->
              <span class="sr-only"
                >{displayedResults.page.count}
                {displayedResults.page.count === 1 ? 'result' : 'results'} on this
                page.</span
              >
            {/if}
          </div>
        </div>
        <!-- Each system says so of itself, too: here is the way on. -->
        {#if (noneNow || noneNowMaybe) && !results.isError}
          <p
            class="none-now"
            data-none-now={noneNow ? '' : 'waiting'}
            style:visibility={noneNow ? undefined : 'hidden'}
          >
            <span
              >{phone.current
                ? 'None to claim today.'
                : systems.length === 1
                  ? 'You cannot claim this one today.'
                  : `You can claim none of these ${systems.length} today.`}</span
            >
            <Key onclick={() => commitClaimable(true)}
              >Show the ones I can claim</Key
            >
          </p>
        {/if}
        {#if claimsNotKnown && systems.length > 0}
          <p class="none-now" role="status" data-claims-not-known>
            Which ones can be claimed is not known just now, so these are all of
            them.
          </p>
        {/if}
        {#if results.isError && !claimableNotReady}
          <Nothing
            trouble
            role="alert"
            title={economyNotReady
              ? 'Find cannot answer just now'
              : 'Find did not answer'}
          >
            {economyNotReady ??
              'The results could not be loaded. Try again shortly.'}
            {#snippet keys()}
              <Key kind="main" onclick={() => results.refetch()}>Try again</Key>
            {/snippet}
          </Nothing>
        {:else if currentResponse && !results.isFetching && results.data?.page.total === 0}
          {@const filtered = Object.keys(viewState.bodyFilters).length > 0}
          {#snippet wider()}
            {#if filtered}
              <Key kind="main" onclick={() => void commitBodyFilters({})}
                >Clear the body filters</Key
              >
            {/if}
            {#if viewState.claimable}
              <Key
                kind={filtered ? 'quiet' : 'main'}
                onclick={() => commitClaimable(false)}
                >Show those further away</Key
              >
            {/if}
          {/snippet}
          <Nothing
            title="None found"
            keys={filtered || viewState.claimable ? wider : undefined}
            data-economy-empty
          >
            {economyEmptyWords}
          </Nothing>
        {/if}

        <FoundList
          class="result-list"
          bind:element={resultList}
          aria-label="System results"
          aria-describedby="results-scope"
        >
          {#if economyAnswer && figures}
            {#each systems as system, at (system.id64)}
              {@const been = beenHere.here?.been.get(system.id64)}
              <ResultCard
                system={system as EconomySystem}
                counted={changed(system as EconomySystem)}
                context={economyAnswer.economy}
                page={figures}
                number={(displayedResults?.page.offset ?? 0) + at + 1}
                best={at === 0 && economyAnswer.economy.order !== 'nearest'}
                picked={$selectedSystem.value === system.id64}
                been={been ? beenTagInFull(been) : null}
                claim={claims.line(system.id64)}
                note={myNotes.of(system.id64)}
                compared={compared.has(system.id64)}
                compareFull={compared.size >= COMPARE_MAX}
                systemHref={inspectHref(system.id64, page.url)}
                mapHref={chosenFromFind(system) ? mapHref(system.id64) : null}
                onopen={(event) => void openResult(system, pressed(event))}
                onsystem={(event) => followInspect(event, system.id64)}
                onmap={(event) => void showOnMap(event, system)}
                oncompare={() =>
                  void toggleComparison(compare, snapshotFromExplore(system))}
              />
            {/each}
          {/if}
        </FoundList>
      {/if}
      {#if displayedResults}
        <nav class="result-paging" aria-label="Result pages">
          <Key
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
              )}>Previous</Key
          >
          <Key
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
              )}>Next</Key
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
  </SearchStage>
  <InspectPopout
    id="find-guide"
    title="How to read a result"
    kind="guide"
    open={guideOpen && economyAnswer !== null}
    trigger={guideTrigger}
    onclose={() => (guideOpen = false)}
  >
    {#if economyAnswer}
      <FindGuide
        intro={keyWords(economyAnswer.economy)}
        list={phone.current ? economyScope : null}
        gauges={phone.current ? gaugeNote : null}
      />
    {/if}
  </InspectPopout>
  <SidePanel
    id="explore-saved-systems"
    heading="Bookmarks and notes"
    width="wide"
    open={savedOpen}
    trigger={savedTrigger}
    onclose={() => (savedOpen = false)}
  >
    <SavedSystems />
  </SidePanel>
  <!-- All about the chosen result. Choosing another line shows that one
       instead, from its top. -->
  {#if detailsSystem}
    {@const predicted = detailsSystem as EconomySystem}
    {@const counts = byMyCounts(predicted.id64)}
    {@const system = counts?.card
      ? { ...predicted, card: counts.card }
      : predicted}
    {@const name = system.name ?? `System ${system.id64}`}
    {#key system.id64}
      <SidePanel
        id="explore-result"
        heading={`Why here? ${name}`}
        subtitle={resultWhere(system)}
        open
        trigger={detailsTrigger}
        onclose={closeResult}
      >
        <div class="result-panel" data-result-details={system.id64}>
          <CanClaim line={claims.line(system.id64)} {name} whole />
          {#if asksWhatItOpens(claims.line(system.id64))}
            <Opens answer={opens(system.id64)} {name} />
          {/if}
          {#if economyAnswer}
            <WhyHead {system} context={economyAnswer.economy} />
          {/if}
          {#if counts}<ByMyCounts system={predicted} {...counts} />{/if}
          <div class="result-panel-actions">
            <nav aria-label={`Where to go from ${name}`}>
              <Key
                kind="main"
                href={resolve(`/build/plan?${planHereQuery(system)}`)}
                >Plan here</Key
              >
              <Key
                href={inspectHref(system.id64, page.url)}
                onclick={(event) => followInspect(event, system.id64)}
                >System page</Key
              >
              {#if chosenFromFind(system)}
                <Key
                  href={mapHref(system.id64)}
                  onclick={(event) => void showOnMap(event, system)}
                  >Show on map</Key
                >
              {/if}
            </nav>
            <SystemActions {system} />
          </div>
          {#if economyAnswer}
            <EconomyWhy {system} context={economyAnswer.economy} />
          {/if}
        </div>
      </SidePanel>
    {/key}
  {/if}
</main>

<style>
  .search-fields {
    display: grid;
    gap: 0.8rem;
  }
  .search-fields :global(.combobox-wrap > label) {
    margin-bottom: 0.3rem;
    color: var(--text-muted);
    font-size: 0.78rem;
  }
  .search-fields :global(.search-control input) {
    min-height: 2.6rem;
  }
  /* Three rows for both: a name that takes two lines leaves the boxes side by
     side. */
  .distances {
    display: grid;
    grid-template-rows: auto auto auto;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.3rem 0.6rem;
  }
  .distance {
    display: grid;
    grid-row: span 3;
    grid-template-rows: subgrid;
    justify-items: start;
    color: var(--text-muted);
    font-size: 0.78rem;
  }
  .distance > :global(:first-child) {
    align-self: end;
  }
  .distance small {
    font-size: 0.75rem;
  }
  .distance select {
    width: 100%;
    min-height: 2.6rem;
    padding: 0 0.6rem;
    font-size: 0.9rem;
    cursor: pointer;
  }
  .distance select:disabled {
    cursor: not-allowed;
    opacity: 0.65;
  }
  .only-now {
    display: grid;
    gap: 0.15rem;
    padding: 0.55rem 0.7rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
  }
  /* Lit while it is on: it leaves systems out. */
  .only-now.on {
    border-color: var(--accent);
  }
  .only-now label {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    min-height: 1.75rem;
    font-size: 0.92rem;
    cursor: pointer;
  }
  .only-now small {
    color: var(--text-muted);
  }
  .notice {
    margin: 0;
    font-size: 0.82rem;
    line-height: 1.45;
  }
  .results {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.8rem;
  }
  /* Three keys in one row, unless the letters are too large for it. */
  @media (max-width: 40rem) {
    main :global(.kit-page-header > .actions) {
      gap: 0.35rem;
    }
    main :global(.kit-page-header > .actions > .kit-key) {
      flex: 1 1 auto;
      padding-inline: 0.4rem;
    }
  }
  .results-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem 1rem;
    min-height: 2.25rem;
    padding-inline: 0.35rem;
    color: var(--text-muted);
    font-size: 0.82rem;
  }
  .as-link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--neon-hi);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 0.2em;
    cursor: pointer;
  }
  @media (pointer: coarse) {
    .as-link {
      padding-block: 0.4rem;
      margin-block: -0.4rem;
    }
  }
  .as-link:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  /* Words, and no key: what opens a window has a key's shadow by itself. */
  .results-bar .as-link:not(:focus-visible) {
    box-shadow: none;
  }
  @media (max-width: 40rem) {
    .results-bar {
      min-height: 0;
    }
  }
  .none-now {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 0.9rem;
    margin: 0;
    padding-inline: 0.35rem;
  }
  /* One line, and no taller than its words: the first system comes after it. */
  @media (max-width: 40rem) {
    .none-now {
      flex-wrap: nowrap;
      gap: 0.6rem;
      font-size: 0.85rem;
      line-height: 1.2;
    }
    .none-now > :global(.kit-key) {
      min-height: 1.75rem;
      padding: 0 0.6rem;
      font-size: 0.78rem;
    }
  }
  .ranking-status p {
    margin: 0;
  }
  .first-choice {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 0.7rem;
  }
  .first-choice > :global(*) {
    justify-content: flex-start;
    min-height: 5rem;
    padding-inline: 1.1rem;
    font-family: var(--font-hud);
    font-size: 1.2rem;
  }
  .first-choice .what {
    display: grid;
    gap: 0.15rem;
    text-align: left;
    white-space: normal;
  }
  .first-choice small {
    color: var(--text-muted);
    font-family: var(--font-sans);
    font-size: 0.8rem;
    font-weight: 400;
    line-height: 1.35;
  }
  .results :global(.last-search) {
    justify-content: start;
    width: 100%;
    margin-bottom: 0.7rem;
    padding-block: 0.5rem;
    line-height: 1.35;
    text-align: left;
    white-space: normal;
  }
  .first-choice i {
    flex: none;
    width: 0.9rem;
    height: 0.9rem;
    border-radius: 50%;
    background: var(--economy);
    box-shadow: 0 0 0.7rem var(--economy);
  }
  .result-paging {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.6rem;
    padding: 0.35rem;
  }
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
    min-height: 2.25rem;
    padding: 0 0.5rem;
  }
  /* The panel about the chosen result. */
  .result-panel {
    display: grid;
    gap: 1rem;
  }
  .result-panel-actions,
  .result-panel-actions nav {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  @container found (max-width: 45rem) {
    .first-choice {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0.5rem;
    }
    .first-choice > :global(*) {
      min-height: 3.9rem;
      padding-inline: 0.8rem;
      font-size: 1.05rem;
    }
    .first-choice small {
      font-size: 0.75rem;
    }
  }
</style>
