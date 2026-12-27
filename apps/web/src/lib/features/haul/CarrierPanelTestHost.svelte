<script lang="ts">
  // The panel as the app renders it: inside the app's query client.
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
  import type { ComponentProps } from 'svelte';
  import CarrierPanel from './CarrierPanel.svelte';

  let props: ComponentProps<typeof CarrierPanel> = $props();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
</script>

<QueryClientProvider {client}><CarrierPanel {...props} /></QueryClientProvider>
