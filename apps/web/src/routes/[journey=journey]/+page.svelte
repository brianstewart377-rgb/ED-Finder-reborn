<script lang="ts">
  // The one old address with no page of its own any more: reviewing and
  // exporting a plan is done on the plan itself.
  import { resolve } from '$app/paths';
  import Key from '$lib/components/kit/Key.svelte';
  import PageHeader from '$lib/components/kit/PageHeader.svelte';
  import WorkspaceHeader from '$lib/components/WorkspaceHeader.svelte';
</script>

<svelte:head><title>Review and export · ED-Finder</title></svelte:head>
<WorkspaceHeader />
<main class="product-page">
  <PageHeader
    title="Review and export"
    facts="This is part of the plan now: open one of your plans and press Review & export."
  >
    {#snippet actions()}
      <Key kind="main" href={resolve('/build')}>Your plans</Key>
    {/snippet}
  </PageHeader>
</main>
