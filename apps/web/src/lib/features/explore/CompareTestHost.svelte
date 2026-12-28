<script lang="ts">
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import { queryClient } from '$lib/api/query';
  import type { ExploreSystem } from '$lib/api/client';
  import type { Id64 } from '$lib/domain/id64';
  import { providePersistenceContext } from '$lib/persistence/context';
  import ComparePanel from './ComparePanel.svelte';
  import type { LookedFor } from './looked-for';

  let {
    asked,
    offer,
    onOpenDetail,
  }: {
    asked?: LookedFor;
    offer?: readonly ExploreSystem[];
    onOpenDetail?: (id64: Id64) => void;
  } = $props();
  providePersistenceContext();
</script>

<QueryClientProvider client={queryClient}>
  <ComparePanel {asked} {offer} {onOpenDetail} />
</QueryClientProvider>
