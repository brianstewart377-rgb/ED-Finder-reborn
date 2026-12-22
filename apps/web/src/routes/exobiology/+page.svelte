<script lang="ts">
  import WorkspaceHeader from '$lib/components/WorkspaceHeader.svelte';
  import ExobiologyBoard from '$lib/features/exobiology/ExobiologyBoard.svelte';
</script>

<svelte:head><title>Exobiology — ED-Finder</title></svelte:head>
<WorkspaceHeader />
<main class="product-page">
  <div class="product-intro">
    <div>
      <p class="eyebrow">Life worth landing for</p>
      <h1>Exobiology</h1>
    </div>
    <p>The best planets to sample near where you are.</p>
  </div>
  <ExobiologyBoard />
</main>
