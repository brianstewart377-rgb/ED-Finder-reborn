<script lang="ts">
  // The chooser as the app renders it: inside a query client.
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
  import { follows } from '$lib/api/pulse';
  import { providePersistenceContext } from '$lib/persistence/context';
  import PlanChooser from './PlanChooser.svelte';

  providePersistenceContext();
  let { problem = null }: { problem?: string | null } = $props();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  // A test says itself what has changed (fakeChanges.say).
  $effect(() => follows(client, async () => {}));
</script>

<QueryClientProvider {client}><PlanChooser {problem} /></QueryClientProvider>
