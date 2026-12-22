<script lang="ts">
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import { untrack } from 'svelte';
  import { queryClient } from '$lib/api/query';
  import { providePersistenceContext } from '$lib/persistence/context';
  import InspectPage from './+page.svelte';

  providePersistenceContext();
  type TestPage = { url: URL; state: App.PageState };
  let { initialPage, installPage } = $props<{
    initialPage?: TestPage;
    installPage?: (page: TestPage) => void;
  }>();
  const reactivePage = $state(
    untrack(
      () =>
        initialPage ?? { url: new URL('http://localhost/inspect'), state: {} },
    ),
  );
  untrack(() => installPage?.(reactivePage));
</script>

<QueryClientProvider client={queryClient}>
  <InspectPage />
</QueryClientProvider>
