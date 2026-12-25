<script lang="ts">
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
  import type { MyRoute, RouteStop } from '$lib/api/client';
  import ToEdmcTestPage from './ToEdmcTestPage.svelte';

  let props: {
    stops: RouteStop[];
    kind?: MyRoute['kind'];
    again?: (route: MyRoute) => { stops: RouteStop[]; done: number } | null;
    part?: (route: MyRoute) => MyRoute;
  } = $props();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
</script>

<QueryClientProvider {client}><ToEdmcTestPage {...props} /></QueryClientProvider
>
