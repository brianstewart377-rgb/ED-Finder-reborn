<script lang="ts">
  // The beat with an app's query client, and what a test puts beside it.
  import {
    QueryClientProvider,
    type QueryClient,
  } from '@tanstack/svelte-query';
  import Beat from '$lib/components/Beat.svelte';

  let { client }: { client: QueryClient } = $props();
</script>

<QueryClientProvider {client}><Beat /></QueryClientProvider>
