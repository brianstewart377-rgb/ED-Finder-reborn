<script lang="ts">
  // "Sign in with Frontier", for a card that asks for a sign-in: the key stands
  // in the card he is reading, not only in the header above it. It comes back
  // to the page it was pressed on.
  import { LogIn } from '@lucide/svelte';
  import { untrack } from 'svelte';
  import { auth } from '$lib/auth/auth';
  import { keptInvite } from '$lib/auth/invite';
  import Key from './kit/Key.svelte';
  import { signInHere } from './sign-in-here.svelte';

  // Somebody who came with an invite link: every sign-in key of the tab uses
  // it, so the key says so, as the sign-in page does.
  const invited = keptInvite() !== null;
  // The header's key is quiet beside it.
  $effect(() => untrack(signInHere.put));
</script>

<Key kind="main" onclick={() => auth.signIn()} data-testid="sign-in-here">
  {#snippet icon()}<LogIn size={17} aria-hidden="true" />{/snippet}
  {invited ? 'Use your invite' : 'Sign in with Frontier'}
</Key>
