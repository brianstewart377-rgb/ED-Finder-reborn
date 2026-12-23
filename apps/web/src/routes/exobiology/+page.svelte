<script lang="ts">
  import { page } from '$app/state';
  import WorkspaceHeader from '$lib/components/WorkspaceHeader.svelte';
  import ExobiologyViews from '$lib/features/exobiology/ExobiologyViews.svelte';
</script>

<svelte:head><title>Exobiology · ED-Finder</title></svelte:head>
<WorkspaceHeader />
<main class="product-page exo-page">
  <ExobiologyViews first={page.url.searchParams.get('view')} />
</main>

<style>
  .exo-page {
    padding-top: 0;
  }
  @media (max-width: 700px) {
    .exo-page {
      width: calc(100% - 1rem);
    }
  }
</style>
