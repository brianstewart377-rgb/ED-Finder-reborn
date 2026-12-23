<script lang="ts">
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import type { AutocompleteSystem } from '$lib/api/client';
  import { queryClient } from '$lib/api/query';
  import SystemSearchBox from '$lib/features/explore/SystemSearchBox.svelte';
  import ReferenceSystemCombobox from '$lib/features/home/ReferenceSystemCombobox.svelte';

  // Both of the site's name boxes, each as its pages use it.
  let {
    which,
    onchoose,
    onsubmit,
  }: {
    which: 'reference' | 'search';
    onchoose: (system: AutocompleteSystem) => void;
    onsubmit?: () => void;
  } = $props();
  let selected = $state<AutocompleteSystem | null>(null);
  $effect(() => {
    if (selected) onchoose(selected);
  });
</script>

<QueryClientProvider client={queryClient}>
  <main>
    <h1>A page</h1>
    <form
      onsubmit={(event) => {
        event.preventDefault();
        onsubmit?.();
      }}
    >
      {#if which === 'reference'}
        <ReferenceSystemCombobox bind:selected label="System name" />
      {:else}
        <SystemSearchBox {onchoose} onemptied={() => {}} />
      {/if}
      <button>Go</button>
    </form>
  </main>
</QueryClientProvider>
