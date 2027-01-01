<script lang="ts">
  import { resolve } from '$app/paths';
  import { auth } from '$lib/auth/auth';
  import SiteAway from '$lib/components/SiteAway.svelte';
  import AsAnApp from '$lib/as-an-app/AsAnApp.svelte';
  import { isTouch } from '$lib/as-an-app/install.svelte';
  import PhoneMessages from '$lib/phone-messages/PhoneMessages.svelte';
  import WorkspaceHeader from '$lib/components/WorkspaceHeader.svelte';
  import AccountIdentityPanel from '$lib/components/AccountIdentityPanel.svelte';
  import JournalAccountPanel from '$lib/components/JournalAccountPanel.svelte';
  import { createOnPhone } from '$lib/components/kit/on-phone.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import Nothing from '$lib/components/kit/Nothing.svelte';
  import MyData from '$lib/components/MyData.svelte';
  import PageHeader from '$lib/components/kit/PageHeader.svelte';
  import PluginKeysPanel from '$lib/components/PluginKeysPanel.svelte';
  import SignInKey from '$lib/components/SignInKey.svelte';
  import SignOutKey from '$lib/components/SignOutKey.svelte';
  import WhereSignedIn from '$lib/components/WhereSignedIn.svelte';

  // Messages on a phone are switched on there, so on one they come first. Chosen
  // once: turned on its side it keeps its place, and what a test has said.
  const phoneFirst = isTouch() && createOnPhone().current;
</script>

<svelte:head><title>Commander account · ED-Finder</title></svelte:head>
<WorkspaceHeader />
<main class="product-page account-page">
  <PageHeader
    title="Account"
    facts="The plugin, your journals, and who you sign in as"
  >
    {#snippet actions()}
      {#if $auth.user?.is_owner}
        <Key href={resolve('/account/members')}>Members and invites</Key>
      {:else if $auth.ownerClaimAvailable}
        <!-- Only until this ED-Finder has an owner. -->
        <Key href={resolve('/account/members')}>Set the owner</Key>
      {/if}
      {#if $auth.authenticated}<SignOutKey />{/if}
    {/snippet}
  </PageHeader>
  {#if $auth.loading}
    <p role="status">Loading your account…</p>
  {:else if $auth.authenticated}
    {#key $auth.user?.account_id}
      {#if phoneFirst}<div class="first"><PhoneMessages /></div>{/if}
      <JournalAccountPanel>
        {#snippet first()}<PluginKeysPanel />{/snippet}
        {#snippet beside()}{#if !phoneFirst}<PhoneMessages />{/if}<AsAnApp
          /><AccountIdentityPanel /><WhereSignedIn /><MyData />{/snippet}
      </JournalAccountPanel>
    {/key}
  {:else if $auth.error}
    <SiteAway />
  {:else}
    <Nothing title="Sign in to manage your account">
      You can use Find, Map, System and Plan without signing in.
      {#snippet keys()}<SignInKey />{/snippet}
    </Nothing>
  {/if}
</main>

<style>
  .first {
    margin-bottom: 1rem;
  }
</style>
