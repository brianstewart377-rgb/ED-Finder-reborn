<script lang="ts">
  import { onDestroy } from 'svelte';
  import { queryClient } from '$lib/api/query';
  import { page } from '$app/state';
  import { usePersistenceContext } from '$lib/persistence/context';
  import { ExploreResultCache } from '$lib/features/explore/explore-result-cache';
  import { ExploreViewState } from '$lib/features/explore/explore-view-state.svelte';
  import { takeBackResults } from '$lib/features/explore/take-back-results';
  import ExploreWorkspace from '$lib/features/explore/ExploreWorkspace.svelte';
  const viewState = new ExploreViewState(() => page, usePersistenceContext());
  // Back from the Map tab to the search it was opened from: the same rows, in
  // the same place, with nothing asked for again.
  takeBackResults(viewState, page, queryClient);
  const resultCache = new ExploreResultCache(queryClient);
  onDestroy(() => resultCache.dispose());
</script>

<ExploreWorkspace {viewState} {resultCache} />
