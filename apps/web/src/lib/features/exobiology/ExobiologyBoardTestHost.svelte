<script lang="ts">
  // The Exobiology page's board as the app renders it: inside the page's main
  // part and the app's query client, which the system search box needs.
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
  import type { ComponentProps } from 'svelte';
  import { follows } from '$lib/api/pulse';
  import ExobiologyBoard from './ExobiologyBoard.svelte';

  const board: ComponentProps<typeof ExobiologyBoard> = $props();
  let shown = $state<ExobiologyBoard>();
  /** The key on My codex. */
  export const newNearMe: ExobiologyBoard['newNearMe'] = (whose) =>
    shown?.newNearMe(whose);

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  // A test says itself what has changed (fakeChanges.say).
  $effect(() => follows(client, async () => {}));
</script>

<QueryClientProvider {client}>
  <main>
    <h1>Exobiology</h1>
    <ExobiologyBoard bind:this={shown} {...board} />
  </main>
</QueryClientProvider>
