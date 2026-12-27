<script lang="ts">
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import AppShell from '$lib/components/AppShell.svelte';
  import Hints from '$lib/components/kit/Hints.svelte';
  import { keepFocus } from '$lib/components/kit/keep-focus';
  import { queryClient } from '$lib/api/query';
  import { noticeTheWindow } from '$lib/api/while-open';
  import { providePersistenceContext } from '$lib/persistence/context';
  import '../app.css';

  let { children } = $props();
  providePersistenceContext();
  noticeTheWindow();
  $effect(keepFocus);
</script>

<QueryClientProvider client={queryClient}>
  <AppShell>{@render children()}</AppShell>
</QueryClientProvider>
<Hints />
