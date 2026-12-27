<script lang="ts">
  // Where a sign-in that went wrong lands: what happened in one sentence, and
  // what to do next.
  import { ApiError } from '@ed-finder/api-client/core';
  import { page } from '$app/state';
  import { startBringingCommander } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';
  import { forgetInvite, keptInvite } from '$lib/auth/invite';
  import {
    SIGN_IN_WORDS,
    wayBack,
    whyFrom,
    type SignInWords,
  } from '$lib/auth/sign-in-words';
  import Key from '$lib/components/kit/Key.svelte';
  import PlainPage from '$lib/components/PlainPage.svelte';

  const why = $derived(whyFrom(page.url.searchParams.get('why')));
  const words = $derived<SignInWords>(SIGN_IN_WORDS[why]);
  const to = $derived(wayBack(page.url.searchParams.get('to')));
  const signedIn = $derived($auth.authenticated);
  // Read again when the sign-in page is met for another reason.
  const invited = $derived(why !== 'invite-gone' && keptInvite() !== null);

  function signIn(): void {
    // Without the invite that no longer works, which would only end here again.
    if (why === 'invite-gone') forgetInvite();
    auth.signIn(to);
  }

  let bringing = $state(false);
  let problem = $state<string | null>(null);

  async function bring(): Promise<void> {
    bringing = true;
    problem = null;
    try {
      location.assign(await startBringingCommander(to));
    } catch (cause) {
      bringing = false;
      problem =
        cause instanceof ApiError && cause.status === 403
          ? 'This needs a fresh sign-in. Sign out, sign in as your first commander, and link this one again.'
          : 'That did not work just now. Try again in a minute.';
    }
  }
</script>

<PlainPage title={words.title}>
  <p>{words.said}</p>
  {#if words.also}<p class="also">{words.also}</p>{/if}
  {#if signedIn && why !== 'own-account'}
    <p class="also">You are still signed in.</p>
  {/if}
  {#if problem}<p role="alert">{problem}</p>{/if}
  {#snippet ways()}
    {#if $auth.loading}
      <p role="status">Checking who is signed in…</p>
    {:else}
      {#if signedIn && why === 'own-account-empty'}
        <Key kind="main" disabled={bringing} onclick={() => void bring()}
          >{bringing ? 'Opening Frontier…' : 'Bring the commander here'}</Key
        >
      {:else if !signedIn && invited}
        <Key kind="main" onclick={() => auth.signIn(to)}>Use your invite</Key>
      {:else if !signedIn && words.again}
        <Key kind="main" onclick={signIn}>{words.again}</Key>
      {/if}
      <Key
        kind={signedIn && why !== 'own-account-empty' ? 'main' : 'quiet'}
        href={to}>{to === '/' ? 'Home' : 'Back to where you were'}</Key
      >
    {/if}
  {/snippet}
</PlainPage>
