<script lang="ts">
  import { page } from '$app/state';
  import WorkspaceHeader from '$lib/components/WorkspaceHeader.svelte';
  import ExobiologyViews from '$lib/features/exobiology/ExobiologyViews.svelte';
</script>

<svelte:head><title>Exobiology · ED-Finder</title></svelte:head>
<WorkspaceHeader />
<main class="product-page">
  <ExobiologyViews first={page.url.searchParams.get('view')} at={page.url} />
</main>
