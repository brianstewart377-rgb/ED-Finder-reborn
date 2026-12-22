<script lang="ts">
  import WorkspaceHeader from '$lib/components/WorkspaceHeader.svelte';
  import ExobiologyViews from '$lib/features/exobiology/ExobiologyViews.svelte';
</script>

<svelte:head><title>Exobiology — ED-Finder</title></svelte:head>
<WorkspaceHeader />
<main class="product-page">
  <div class="product-intro">
    <div>
      <p class="eyebrow">Life worth landing for</p>
      <h1>Exobiology</h1>
    </div>
    <p>The best planets to sample near you, and the samples you carry.</p>
  </div>
  <ExobiologyViews />
</main>
