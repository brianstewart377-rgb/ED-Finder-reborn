<script lang="ts">
  // The Exobiology page as the app renders it: inside the page's main
  // part and the app's query client, which the system search box needs.
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
  import ExobiologyViews from './ExobiologyViews.svelte';

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
</script>

<QueryClientProvider {client}>
  <main>
    <h1>Exobiology</h1>
    <ExobiologyViews />
  </main>
</QueryClientProvider>
