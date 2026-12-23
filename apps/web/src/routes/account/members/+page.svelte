<script lang="ts">
  import { auth } from '$lib/auth/auth';
  import WorkspaceHeader from '$lib/components/WorkspaceHeader.svelte';
  import MembersBoard from '$lib/features/members/MembersBoard.svelte';
  import OwnerOnly from '$lib/features/members/OwnerOnly.svelte';
</script>

<svelte:head><title>Members · ED-Finder</title></svelte:head>
<WorkspaceHeader />
<main class="product-page">
  {#if $auth.loading && !$auth.user}
    <p role="status">Loading your account…</p>
  {:else if $auth.user?.is_owner}
    <MembersBoard />
  {:else}
    <OwnerOnly />
  {/if}
</main>
