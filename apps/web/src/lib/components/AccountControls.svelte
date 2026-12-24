<script lang="ts">
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { LogIn, LogOut, UserRound } from '@lucide/svelte';
  import { auth } from '$lib/auth/auth';
  import { planAccount } from '$lib/features/plan/account/plan-account.svelte';

  let signingOut = $state(false);

  // Every commander the account holds, so nobody has to guess which one is
  // signed in; an older answer with only one name still shows that name.
  const names = $derived.by(() => {
    const user = $auth.user;
    if (user?.commander_names?.length) return user.commander_names;
    return user?.commander_name ? [user.commander_name] : [];
  });

  async function signOut() {
    signingOut = true;
    try {
      await planAccount.beforeSignOut();
      await auth.signOut();
      planAccount.putAway();
    } catch {
      // The auth store exposes the failure so the account controls can retry.
    } finally {
      signingOut = false;
    }
  }
</script>

<section class="account-controls" aria-label="Commander account">
  {#if $auth.loading}
    <span class="account-status" role="status">Checking session…</span>
  {:else if $auth.error}
    <span class="account-status" role="status">Account unavailable</span>
    <button
      class="quiet-button"
      type="button"
      onclick={() => void auth.bootstrap()}>Retry</button
    >
  {:else if $auth.authenticated}
    <a
      class="commander-link"
      href={resolve('/account')}
      aria-current={page.url.pathname === '/account' ? 'page' : undefined}
    >
      <!-- In a narrow window only the picture is there, and says who. -->
      <span
        class="commander-person"
        title={names.join(' · ')}
        aria-hidden="true"><UserRound size={17} /></span
      >
      <span class="commander-names" title={names.join(' · ')}>
        {#each names as name, index (index)}
          <span>{name}</span>
        {:else}
          <span>Commander account</span>
        {/each}
      </span>
    </a>
    <button
      class="quiet-button sign-out-button"
      type="button"
      onclick={() => void signOut()}
      disabled={signingOut}
    >
      <LogOut size={16} aria-hidden="true" />
      <span class="sign-out-word"
        >{signingOut ? 'Signing out…' : 'Sign out'}</span
      >
    </button>
  {:else}
    <button
      class="primary-button sign-in-button"
      type="button"
      onclick={() => auth.signIn()}
    >
      <LogIn size={17} aria-hidden="true" />
      <span>Sign in <span class="sign-in-rest">with Frontier</span></span>
    </button>
  {/if}
</section>
