<script lang="ts">
  // The Exobiology page's board as the app renders it: inside the page's main
  // part and the app's query client, which the system search box needs.
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
  import type { ComponentProps } from 'svelte';
  import ExobiologyBoard from './ExobiologyBoard.svelte';

  const board: ComponentProps<typeof ExobiologyBoard> = $props();

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
</script>

<QueryClientProvider {client}>
  <main>
    <h1>Exobiology</h1>
    <ExobiologyBoard {...board} />
  </main>
</QueryClientProvider>
