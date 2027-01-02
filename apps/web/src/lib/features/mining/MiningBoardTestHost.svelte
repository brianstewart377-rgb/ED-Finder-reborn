<script lang="ts">
  // The Mining page as the app renders it: inside the page's main part and the app's
  // query client.
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
  import MiningViews from './MiningViews.svelte';

  let { asked = null }: { asked?: string | null } = $props();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
</script>

<QueryClientProvider {client}>
  <main><MiningViews {asked} /></main>
</QueryClientProvider>
