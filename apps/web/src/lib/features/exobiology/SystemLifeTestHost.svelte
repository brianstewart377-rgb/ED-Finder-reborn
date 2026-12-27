<script lang="ts">
  // The panel as the System page has it: the answer is asked for by the page, and
  // the panel shows it.
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
  import SystemLifeOfTestHost from './SystemLifeOfTestHost.svelte';

  const { id64, onbody }: { id64: string; onbody?: (id: string) => void } =
    $props();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
</script>

<QueryClientProvider {client}>
  <main>
    <h1>System</h1>
    <SystemLifeOfTestHost {id64} {onbody} />
  </main>
</QueryClientProvider>
