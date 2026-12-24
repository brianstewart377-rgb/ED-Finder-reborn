<script lang="ts">
  // The Exobiology page as the app renders it: inside the page's main
  // part and the app's query client, with the beat that says what has changed.
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
  import Beat from '$lib/components/Beat.svelte';
  import ExobiologyViews from './ExobiologyViews.svelte';

  let { first = null }: { first?: string | null } = $props();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
</script>

<QueryClientProvider {client}>
  <Beat />
  <main>
    <ExobiologyViews {first} />
  </main>
</QueryClientProvider>
