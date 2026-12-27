<script lang="ts">
  import { page } from '$app/state';
  import WorkspaceHeader from '$lib/components/WorkspaceHeader.svelte';
  import YourYear from '$lib/features/year/YourYear.svelte';
</script>

<svelte:head><title>Your year · ED-Finder</title></svelte:head>
<WorkspaceHeader />
<main class="product-page">
  <YourYear asked={page.url.searchParams.get('of')} />
</main>
