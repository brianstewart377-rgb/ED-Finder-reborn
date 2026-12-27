<script lang="ts">
  // "Go to" as the shell has it: the key in a header, a field on the page, and
  // the one box.
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import { queryClient } from '$lib/api/query';
  import GoTo from './GoTo.svelte';
  import GoToKey from './GoToKey.svelte';
</script>

<QueryClientProvider client={queryClient}>
  <header><GoToKey /></header>
  <main>
    <h1>A page</h1>
    <input aria-label="A field" />
  </main>
  <GoTo />
</QueryClientProvider>
