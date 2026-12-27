<script lang="ts">
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import { queryClient } from '$lib/api/query';
  import type { EconomyName, ExploreSystem } from '$lib/api/client';
  import type { Id64 } from '$lib/domain/id64';
  import { providePersistenceContext } from '$lib/persistence/context';
  import ComparePanel from './ComparePanel.svelte';

  let {
    asked,
    offer,
    onOpenDetail,
  }: {
    asked?: readonly EconomyName[];
    offer?: readonly ExploreSystem[];
    onOpenDetail?: (id64: Id64) => void;
  } = $props();
  providePersistenceContext();
</script>

<QueryClientProvider client={queryClient}>
  <ComparePanel {asked} {offer} {onOpenDetail} />
</QueryClientProvider>
