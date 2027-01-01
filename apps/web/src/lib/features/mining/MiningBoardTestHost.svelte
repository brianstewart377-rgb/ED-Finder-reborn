<script lang="ts">
  // The Mining page as the app renders it: inside the page's main part and the app's
  // query client.
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
  import MiningBoard from './MiningBoard.svelte';

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
</script>

<QueryClientProvider {client}>
  <main><MiningBoard /></main>
</QueryClientProvider>
