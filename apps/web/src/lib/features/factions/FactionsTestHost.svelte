<script lang="ts">
  // The Factions page, or the Factions tab of one system, as the app renders
  // them: inside the page's main part and the app's query client.
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
  import type { Id64 } from '$lib/domain/id64';
  import MyFactions from './MyFactions.svelte';
  import SystemFactions from './SystemFactions.svelte';

  let { system = null, now }: { system?: Id64 | null; now: Date } = $props();

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
</script>

<QueryClientProvider {client}>
  {#if system}
    <main>
      <h1>A system</h1>
      <SystemFactions id64={system} active {now} />
    </main>
  {:else}
    <MyFactions {now} />
  {/if}
</QueryClientProvider>
