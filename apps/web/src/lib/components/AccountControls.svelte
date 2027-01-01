<script lang="ts">
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { LogIn, UserRound } from '@lucide/svelte';
  import { auth } from '$lib/auth/auth';
  import { signInHere } from './sign-in-here.svelte';

  // Every commander the account holds, so nobody has to guess which one is
  // signed in; an older answer with only one name still shows that name.
  const names = $derived.by(() => {
    const user = $auth.user;
    if (user?.commander_names?.length) return user.commander_names;
    return user?.commander_name ? [user.commander_name] : [];
  });
</script>

<section class="account-controls" aria-label="Commander account">
  {#if $auth.loading}
    <!-- As high and, in a narrow window, as wide as what comes in its place, so
         that the page under the header does not jump. -->
    <span class="account-status account-checking" role="status">
      <span class="commander-person" aria-hidden="true"
        ><UserRound size={17} /></span
      >
      <span class="commander-names">Checking your sign-in…</span>
    </span>
  {:else if $auth.error}
    <span class="account-status" role="status">Sign-in not checked</span>
    <button
      class="quiet-button"
      type="button"
      onclick={() => void auth.bootstrap()}>Try again</button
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
  {:else}
    <button
      class={[
        signInHere.isOnPage ? 'quiet-button' : 'primary-button',
        'sign-in-button',
      ]}
      type="button"
      onclick={() => auth.signIn()}
    >
      <LogIn size={17} aria-hidden="true" />
      <span>Sign in <span class="sign-in-rest">with Frontier</span></span>
    </button>
  {/if}
</section>
