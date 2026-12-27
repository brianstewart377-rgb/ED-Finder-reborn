<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import WorkspaceHeader from '$lib/components/WorkspaceHeader.svelte';
  import ExobiologyViews from '$lib/features/exobiology/ExobiologyViews.svelte';

  /** The address says which view is open: Back and F5 come to that one. */
  const keep = (view: string) =>
    void goto(
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved, with the view behind it
      resolve('/exobiology') + (view === 'targets' ? '' : `?view=${view}`),
      { replaceState: true, keepFocus: true, noScroll: true },
    );
</script>

<svelte:head><title>Exobiology · ED-Finder</title></svelte:head>
<WorkspaceHeader />
<main class="product-page">
  <ExobiologyViews
    first={page.url.searchParams.get('view')}
    at={page.url}
    onview={keep}
  />
</main>
