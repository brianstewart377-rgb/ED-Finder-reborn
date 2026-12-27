<script lang="ts">
  // The page as the app renders it: in its main part, with the app's query client.
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
  import YourYear from './YourYear.svelte';

  let {
    asked = null,
    client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    }),
  }: { asked?: string | null; client?: QueryClient } = $props();
</script>

<QueryClientProvider {client}>
  <main><YourYear {asked} /></main>
</QueryClientProvider>
