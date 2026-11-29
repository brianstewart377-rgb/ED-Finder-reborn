<script lang="ts">
  import WorkspaceHeader from '$lib/components/WorkspaceHeader.svelte';
  import HaulBoard from '$lib/features/haul/HaulBoard.svelte';
</script>

<svelte:head><title>Haul — ED-Finder</title></svelte:head>
<WorkspaceHeader />
<main class="product-page haul-page">
  <div class="product-intro">
    <div>
      <p class="eyebrow">Your builds</p>
      <h1>Haul</h1>
    </div>
    <p>What your construction sites still need.</p>
  </div>
  <HaulBoard />
</main>
