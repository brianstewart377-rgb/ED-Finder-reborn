<script lang="ts">
  // The page the owner's invite link opens: two lines on what this is, and the
  // way in.
  import { resolve } from '$app/paths';
  import { afterNavigate, replaceState } from '$app/navigation';
  import { auth } from '$lib/auth/auth';
  import { inviteIn, keepInvite, keptInvite } from '$lib/auth/invite';
  import Key from '$lib/components/kit/Key.svelte';
  import PlainPage from '$lib/components/PlainPage.svelte';

  let whole = $state(false);
  let leaving = $state(false);

  // The secret comes off the address bar at once, so that it is in no
  // screenshot, bookmark or address that is copied.
  afterNavigate(() => {
    const secret = inviteIn(location.hash);
    if (secret) keepInvite(secret);
    if (location.hash) replaceState(resolve('/invite'), {});
    whole = keptInvite() !== null;
  });

  function signIn(): void {
    leaving = true;
    auth.signIn();
  }
</script>

{#if $auth.authenticated}
  <PlainPage title="You are in already">
    <p>
      You are signed in and need no invite. The link is still good for somebody
      else.
    </p>
    {#snippet ways()}
      <Key kind="main" href={resolve('/')}>Home</Key>
    {/snippet}
  </PlainPage>
{:else if whole}
  <PlainPage title="You are invited to ED-Finder">
    <p>
      ED-Finder helps Elite Dangerous players find systems, plan colonies and
      haul for them.
    </p>
    <p>
      Sign in with the Frontier account you play with. ED-Finder keeps your
      commander’s name and Frontier number, and never sees your password.
    </p>
    {#snippet ways()}
      <Key kind="main" disabled={leaving} onclick={signIn}
        >{leaving ? 'Opening Frontier…' : 'Sign in with Frontier'}</Key
      >
      <Key href={resolve('/')}>Look around first</Key>
    {/snippet}
  </PlainPage>
{:else}
  <PlainPage title="This invite link is not whole">
    <p>
      Open the link you were sent once more, all of it, or ask for a new one.
    </p>
    {#snippet ways()}
      <Key kind="main" href={resolve('/')}>Home</Key>
    {/snippet}
  </PlainPage>
{/if}
