<script lang="ts">
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import { queryClient } from '$lib/api/query';
  import type { Id64 } from '$lib/domain/id64';
  import NotesPanel from './NotesPanel.svelte';

  let { id64, name }: { id64: Id64; name: string } = $props();
</script>

<QueryClientProvider client={queryClient}
  ><NotesPanel {id64} {name} /></QueryClientProvider
>
