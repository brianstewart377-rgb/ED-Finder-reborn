<script lang="ts">
  // The member's front page as the app renders it: inside the page's main
  // part and the app's query client, with the beat that says what has changed.
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
  import Beat from '$lib/components/Beat.svelte';
  import HomeNow from './HomeNow.svelte';

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
</script>

<QueryClientProvider {client}
  ><Beat />
  <main><HomeNow /></main></QueryClientProvider
>
