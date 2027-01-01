<script lang="ts" module>
  // The page as it is once it has settled: the parts that a press opens are
  // here. How they come is HaulBoard.late.test.ts.
  import { lateParts } from './late-parts';
  await lateParts.fetch();
</script>

<script lang="ts">
  // The Haul page's board as the app renders it: inside the app's query
  // client, which the system picker in Where to buy needs, with the beat that says
  // what has changed.
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query';
  import Beat from '$lib/components/Beat.svelte';
  import HaulBoard from './HaulBoard.svelte';

  let {
    system = null,
    step = null,
    buy = null,
    build = null,
    ticked = null,
    onpick,
  }: {
    system?: string | null;
    step?: string | null;
    buy?: string | null;
    build?: string | null;
    ticked?: string | null;
    onpick?: (system: string, side: 'here' | 'all') => void;
  } = $props();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
</script>

<QueryClientProvider {client}
  ><Beat /><HaulBoard
    {system}
    {step}
    {buy}
    {build}
    {ticked}
    {onpick}
  /></QueryClientProvider
>
