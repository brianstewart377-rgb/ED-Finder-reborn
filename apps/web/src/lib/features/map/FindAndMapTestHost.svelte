<script lang="ts">
  // Find and the Map tab as the site runs them: the real pages, one shown at
  // a time by the address, inside the site's own frame.
  import { page } from '$app/state';
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import { untrack } from 'svelte';
  import { queryClient } from '$lib/api/query';
  import AppShell from '$lib/components/AppShell.svelte';
  import { providePersistenceContext } from '$lib/persistence/context';
  import FindPage from '../../../routes/explore/+page.svelte';
  import MapPage from '../../../routes/map/+page.svelte';

  type TestPage = { url: URL; state: App.PageState };
  let { path, installPage } = $props<{
    path: string;
    installPage: (page: TestPage) => void;
  }>();
  const reactivePage = $state<TestPage>(
    untrack(() => ({ url: new URL(path, 'http://localhost'), state: {} })),
  );
  untrack(() => installPage(reactivePage));
  providePersistenceContext();
</script>

<QueryClientProvider client={queryClient}>
  <AppShell>
    {#if page.url.pathname === '/map'}<MapPage
      />{:else if page.url.pathname === '/explore'}<FindPage />{/if}
  </AppShell>
</QueryClientProvider>
