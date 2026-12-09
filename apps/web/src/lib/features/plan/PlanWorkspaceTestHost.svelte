<script lang="ts">
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import { queryClient } from '$lib/api/query';
  import { parseId64 } from '$lib/domain/id64';
  import PlanWorkspace from './PlanWorkspace.svelte';
  import type { PlanTab } from './tabs';

  let {
    systemId = '42',
    activeTab = 'system-layout',
    ontabchange,
  }: {
    systemId?: string;
    activeTab?: PlanTab;
    ontabchange?: (tab: PlanTab) => void;
  } = $props();
</script>

<QueryClientProvider client={queryClient}>
  <PlanWorkspace systemId={parseId64(systemId)} {activeTab} {ontabchange} />
</QueryClientProvider>
