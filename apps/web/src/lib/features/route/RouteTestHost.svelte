<script lang="ts">
  // The stops as the app shows them: inside the app's query client.
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
  import { follows } from '$lib/api/pulse';
  import RouteBox from './RouteBox.svelte';

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  // A test says itself what has changed (fakeChanges.say).
  $effect(() => follows(client, async () => {}));
</script>

<QueryClientProvider {client}><RouteBox /></QueryClientProvider>
