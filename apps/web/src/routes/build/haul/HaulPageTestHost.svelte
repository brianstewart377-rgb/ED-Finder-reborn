<script lang="ts" module>
  // The page as it is once it has settled: the parts that a press opens are
  // here. How they come is HaulBoard.late.test.ts.
  import { lateParts } from '$lib/features/haul/late-parts';
  await lateParts.fetch();
</script>

<script lang="ts">
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import { untrack } from 'svelte';
  import { queryClient } from '$lib/api/query';
  import HaulPage from './+page.svelte';

  type TestPage = { url: URL; state: App.PageState };
  let { initialPage, installPage } = $props<{
    initialPage: TestPage;
    installPage: (page: TestPage) => void;
  }>();
  const reactivePage = $state(untrack(() => initialPage));
  untrack(() => installPage(reactivePage));
</script>

<QueryClientProvider client={queryClient}><HaulPage /></QueryClientProvider>
