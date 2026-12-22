<script lang="ts">
  import { auth } from '$lib/auth/auth';
  import WorkspaceHeader from '$lib/components/WorkspaceHeader.svelte';
  import AccountIdentityPanel from '$lib/components/AccountIdentityPanel.svelte';
  import JournalAccountPanel from '$lib/components/JournalAccountPanel.svelte';
  import PluginKeysPanel from '$lib/components/PluginKeysPanel.svelte';
</script>

<svelte:head><title>Commander account — ED-Finder</title></svelte:head>
<WorkspaceHeader />
<main class="product-page account-page">
  <div class="product-intro">
    <div>
      <p class="eyebrow">Your commander</p>
      <h1>Account</h1>
    </div>
  </div>
  {#if $auth.loading}
    <p role="status">Loading your account…</p>
  {:else if $auth.authenticated}
    {#key $auth.user?.account_id}
      <AccountIdentityPanel />
      <PluginKeysPanel />
      <JournalAccountPanel />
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
