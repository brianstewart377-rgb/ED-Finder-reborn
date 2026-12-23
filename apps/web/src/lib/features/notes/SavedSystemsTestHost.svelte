<script lang="ts">
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import { queryClient } from '$lib/api/query';
  import { providePersistenceContext } from '$lib/persistence/context';
  import SavedSystems from './SavedSystems.svelte';

  providePersistenceContext();
</script>

<QueryClientProvider client={queryClient}><SavedSystems /></QueryClientProvider>
