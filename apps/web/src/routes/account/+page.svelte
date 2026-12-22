<script lang="ts">
  import { auth } from '$lib/auth/auth';
  import WorkspaceHeader from '$lib/components/WorkspaceHeader.svelte';
  import AccountIdentityPanel from '$lib/components/AccountIdentityPanel.svelte';
  import JournalAccountPanel from '$lib/components/JournalAccountPanel.svelte';
  import PageHeader from '$lib/components/kit/PageHeader.svelte';
  import PluginKeysPanel from '$lib/components/PluginKeysPanel.svelte';
</script>

<svelte:head><title>Commander account · ED-Finder</title></svelte:head>
<WorkspaceHeader />
<main class="product-page account-page">
  <PageHeader
    title="Account"
    facts="The plugin, your journals, and who you sign in as"
  />
  {#if $auth.loading}
    <p role="status">Loading your account…</p>
  {:else if $auth.authenticated}
    {#key $auth.user?.account_id}
      <JournalAccountPanel>
        {#snippet first()}<PluginKeysPanel />{/snippet}
        {#snippet beside()}<AccountIdentityPanel />{/snippet}
      </JournalAccountPanel>
    {/key}
  {:else if $auth.error}
    <p role="status">
      We couldn’t check your session. Use Retry above to try again.
    </p>
  {:else}
    <section class="identity-panel">
      <h2>Sign in to manage your account</h2>
      <p class="state-copy">
        Use the button above. You can use Find, Map, System and Plan without
        signing in.
      </p>
    </section>
  {/if}
</main>
