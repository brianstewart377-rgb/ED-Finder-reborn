<script lang="ts" module>
  // The page as it is once it has settled: the parts that a press opens are
  // here. How they come is PlanWorkspace.late.test.ts.
  import { lateParts } from './late-parts';
  await lateParts.fetch();
</script>

<script lang="ts">
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import { queryClient } from '$lib/api/query';
  import { parseId64 } from '$lib/domain/id64';
  import PlanWorkspace from './PlanWorkspace.svelte';
  import type { FindAdvice } from './find-advice';
  import type { PlanTab } from './tabs';

  let {
    systemId = '42',
    activeTab = 'system-layout',
    ontabchange,
    advice = null,
    onadviceaway,
  }: {
    systemId?: string;
    activeTab?: PlanTab;
    ontabchange?: (tab: PlanTab) => void;
    advice?: FindAdvice | null;
    onadviceaway?: () => void;
  } = $props();
</script>

<QueryClientProvider client={queryClient}>
  <PlanWorkspace
    systemId={parseId64(systemId)}
    {activeTab}
    {ontabchange}
    {advice}
    {onadviceaway}
  />
</QueryClientProvider>
