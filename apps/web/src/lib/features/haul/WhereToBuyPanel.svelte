<script lang="ts">
  // The Where to buy panel: the shared slide-out, headed "Where to buy" and
  // named for the build (or the builds) it is about.
  import type { Snippet } from 'svelte';
  import HaulSidePanel from './HaulSidePanel.svelte';

  let {
    title,
    onclose,
    children,
  }: { title: string; onclose: () => void; children: Snippet } = $props();
</script>

<HaulSidePanel
  heading="Where to buy"
  subtitle={title}
  label={`Where to buy for ${title}`}
  closeLabel="Close where to buy"
  testid="haul-where-panel"
  closeTestid="haul-where-close"
  {onclose}
>
  {@render children()}
</HaulSidePanel>
