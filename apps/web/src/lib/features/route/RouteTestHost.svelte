<script lang="ts">
  // The stops as the app shows them: inside the app's query client.
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
  import RouteBox from './RouteBox.svelte';

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
</script>

<QueryClientProvider {client}><RouteBox /></QueryClientProvider>
