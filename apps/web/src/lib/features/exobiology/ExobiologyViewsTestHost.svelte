<script lang="ts">
  // The Exobiology page as the app renders it: inside the page's main
  // part and the app's query client, which the system search box needs.
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
  import ExobiologyViews from './ExobiologyViews.svelte';

  let { first = null }: { first?: string | null } = $props();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
</script>

<QueryClientProvider {client}>
  <main>
    <ExobiologyViews {first} />
  </main>
</QueryClientProvider>
