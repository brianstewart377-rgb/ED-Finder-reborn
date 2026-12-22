import type { QueryClient } from '@tanstack/svelte-query';
import type { ExploreViewState } from './explore-view-state.svelte.ts';
import { comingBackTo } from './kept-results';

/**
 * Where Find is opened again from the Map tab on the search the map was
 * opened from, put its rows, its opened details and its place back. The rows
 * are in memory, except after the Map page was reloaded: then the search is
 * asked again, and the place is put back when its rows are in.
 */
export function takeBackResults(
  viewState: ExploreViewState,
  { url, state }: { url: URL; state: App.PageState },
  client: QueryClient,
): boolean {
  const back = comingBackTo(url, state.finderRequested === true);
  if (!back) return false;
  viewState.comingBack = back.place;
  viewState.captureResultScroll(back.place.list);
  viewState.openDetails = back.openDetails;
  if (back.answer) {
    const { key, data, at } = back.answer;
    if (client.getQueryData(key) === undefined)
      client.setQueryData(key, data, { updatedAt: at });
    viewState.displayedResultsKey = key;
    // As when the page's layout is made again: no second request.
    viewState.hasMounted = true;
  }
  return true;
}
