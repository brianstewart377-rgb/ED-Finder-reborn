// Find on the Explore page (Find by economy): the request the page's
// settings add up to, its results, the rows kept on screen while the next page loads, and the count
// of matches that comes later where counting is slow.
//
// The page creates this once and reads what it needs through it. The page's
// own values (its view state, the star searched near, the radius in force)
// are passed in as functions so that they stay live.
import {
  type DistanceAnchor,
  type EconomyFindResponse,
  type FinderPageEnvelope,
  findByEconomy,
  pageIsUncounted,
} from '$lib/api/client';
import { queryClient, queryKeys } from '$lib/api/query';
import { createQuery } from '@tanstack/svelte-query';
import { untrack } from 'svelte';
import { selectEconomyRequest } from './economy-state';
import { type FinderRankingState, lastPageCorrection } from './ranking-state';
import { type SearchRadius } from './search-state';
import type { ExploreResultCache } from './explore-result-cache';
import type { ExploreViewState } from './explore-view-state.svelte.ts';
import type { ExploreAnchor } from './navigation';

/** One answer from Find, with what it was asked for kept beside it. Each
 *  of its rows carries its card. */
export type FinderResponse = EconomyFindResponse & {
  finderState?: FinderRankingState;
  finderIdentity?: string;
  /** Keep retained rows labelled with the radius that produced them. */
  searchRadius?: SearchRadius | null;
};

export function createFinderResults(source: {
  viewState: () => ExploreViewState;
  resultCache: () => ExploreResultCache;
  /** Whether the page is being shown again without having been left. */
  remount: boolean;
  /** The star searched near, if there is one. */
  anchor: () => ExploreAnchor | null;
  /** The search radius in force, after any cap. */
  effectiveRadius: () => SearchRadius;
}) {
  const { remount } = source;
  const viewState = $derived(source.viewState());
  const resultCache = $derived(source.resultCache());
  const anchor = $derived(source.anchor());
  const effectiveRadius = $derived(source.effectiveRadius());

  const resultsEnabled = $derived(
    viewState.rankingUrlReady &&
      viewState.hasResultsIntent &&
      (!viewState.nearId || anchor !== null),
  );
  const finderRequest = $derived.by(() =>
    selectEconomyRequest(
      viewState.economyState,
      viewState.rankingState,
      anchor ? { x: anchor.x, y: anchor.y, z: anchor.z } : null,
      {
        radius: viewState.radius,
        reach: viewState.reach,
        bodyFilters: viewState.bodyFilters,
        claimable: viewState.claimable,
      },
    ),
  );
  const anchorReference = $derived<DistanceAnchor | null>(
    anchor ? { id64: anchor.id64, name: anchor.name } : null,
  );
  const finderQueryKey = $derived(
    queryKeys.findByEconomy(
      finderRequest.request,
      anchorReference,
      finderRequest.pageSize,
    ),
  );
  const finderIdentity = $derived(JSON.stringify(finderQueryKey));
  const results = createQuery<FinderResponse>(() => {
    // Capture the complete request identity with its envelope. Placeholder rows
    // keep their old search and offset until the replacement arrives.
    const request = finderRequest;
    const reference = anchorReference;
    const state = viewState.rankingState;
    const identity = finderIdentity;
    const searchRadius = reference ? effectiveRadius : null;
    return {
      queryKey: finderQueryKey,
      gcTime: resultCache.gcTime(finderQueryKey),
      queryFn: async ({ signal }: { signal: AbortSignal }) => ({
        ...(await findByEconomy(
          request.request,
          signal,
          reference,
          request.pageSize,
        )),
        finderState: state,
        finderIdentity: identity,
        searchRadius,
      }),
      enabled: resultsEnabled,
      staleTime: 0,
      refetchOnMount: !remount,
      retryOnMount: !remount,
      placeholderData: (previous: FinderResponse | undefined) => previous,
      retry: 0,
    };
  });
  // Query data is immutable and structurally shared. A deep $state proxy here
  // would give retained rows a different identity and rebuild their map layer.
  let retainedResults = $state.raw<FinderResponse | undefined>(
    untrack(() =>
      viewState.displayedResultsKey
        ? queryClient.getQueryData<FinderResponse>(
            viewState.displayedResultsKey,
          )
        : undefined,
    ),
  );
  $effect(() => {
    if (!viewState.hasResultsIntent) {
      retainedResults = undefined;
      viewState.displayedResultsKey = null;
    } else if (results.data && !results.isPlaceholderData) {
      retainedResults = results.data;
      // The envelope carries the identity that produced these rows, even
      // while the observer is switching to another request.
      if (results.data.finderIdentity)
        viewState.displayedResultsKey = JSON.parse(results.data.finderIdentity);
    }
  });
  $effect(() => {
    resultCache.retain([
      finderQueryKey,
      ...(viewState.displayedResultsKey ? [viewState.displayedResultsKey] : []),
    ]);
  });
  const displayedResults = $derived.by(() => {
    if (!viewState.hasResultsIntent) return undefined;
    return results.data ?? retainedResults;
  });
  // Previous rows are kept while a new query loads, labelled with the
  // radius that produced them.
  const displayedSearchRadius = $derived(displayedResults?.searchRadius);
  const currentResponse = $derived(
    resultsEnabled &&
      !results.isPlaceholderData &&
      results.data?.finderIdentity === finderIdentity &&
      results.data.page.page_size === viewState.rankingState.pageSize &&
      results.data.page.offset === viewState.rankingState.offset,
  );
  const pageCorrection = $derived(
    currentResponse && !results.isFetching && results.data
      ? lastPageCorrection(results.data.page)
      : null,
  );
  const updatingResults = $derived(
    viewState.hasResultsIntent &&
      !results.isError &&
      (results.isFetching || !currentResponse || pageCorrection !== null),
  );
  // The API answers a page before its matches are counted where counting
  // them is slow, so that the rows do not wait for it (and a count that runs
  // out of time cannot fail them). The count is then asked for on its own:
  // the same search, told to wait for the count.
  const pageToCount = $derived(
    currentResponse &&
      !results.isFetching &&
      results.data !== undefined &&
      pageIsUncounted(results.data.page)
      ? finderRequest
      : null,
  );
  const laterCount = createQuery(askForTheCountLater);
  function askForTheCountLater() {
    const request = pageToCount;
    const reference = anchorReference;
    // The same search, told to wait.
    const asked = request ? { ...request.request, wait_for_count: true } : null;
    return {
      queryKey: asked
        ? queryKeys.findByEconomy(asked, reference, request!.pageSize)
        : ([...queryKeys.all, 'explore', 'count', null] as const),
      queryFn: ({
        signal,
      }: {
        signal: AbortSignal;
      }): Promise<{ page: FinderPageEnvelope }> => {
        if (!request || !asked) throw new Error('No count is asked for');
        return findByEconomy(asked, signal, reference, request.pageSize);
      },
      enabled: asked !== null,
      // A count that is in does not change until the search does.
      staleTime: Infinity,
      retry: 0,
    };
  }
  // The page as the list's summary and its Next button read it: with the
  // count that came later, once it is in.
  const shownPage = $derived.by((): FinderPageEnvelope | undefined => {
    const shown = displayedResults?.page;
    if (!shown || pageToCount === null || shown !== results.data?.page)
      return shown;
    const counted = laterCount.data?.page;
    return counted &&
      !pageIsUncounted(counted) &&
      counted.offset === shown.offset &&
      counted.page_size === shown.page_size
      ? counted
      : shown;
  });
  const countingMatches = $derived(
    pageToCount !== null &&
      shownPage !== undefined &&
      pageIsUncounted(shownPage) &&
      !laterCount.isError &&
      !laterCount.isSuccess,
  );

  return {
    /** The request for the page of results itself. */
    results,
    /** Whether there is anything to search for yet. */
    get resultsEnabled() {
      return resultsEnabled;
    },
    /** The star distances are measured from, as the API is told it. */
    get anchorReference() {
      return anchorReference;
    },
    /** The rows on screen: the current answer, or the last one while the next loads. */
    get displayedResults() {
      return displayedResults;
    },
    get displayedSearchRadius() {
      return displayedSearchRadius;
    },
    /** Whether the answer in hand is the one for what is asked for now. */
    get currentResponse() {
      return currentResponse;
    },
    /** A page beyond the last one, to be put right. */
    get pageCorrection() {
      return pageCorrection;
    },
    get updatingResults() {
      return updatingResults;
    },
    /** The page as the summary and the Next button read it, with the later count once it is in. */
    get shownPage() {
      return shownPage;
    },
    /** Whether the count is still being waited for. */
    get countingMatches() {
      return countingMatches;
    },
  };
}
