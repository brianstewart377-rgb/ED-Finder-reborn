<script lang="ts">
  // The member's front page as the app renders it: inside the page's main
  // part and the app's query client.
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
  import HomeNow from './HomeNow.svelte';

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
</script>

<QueryClientProvider {client}><main><HomeNow /></main></QueryClientProvider>
