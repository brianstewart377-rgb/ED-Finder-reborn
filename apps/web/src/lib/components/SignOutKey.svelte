<script lang="ts">
  // "Sign out", at the top of Account. It is not in the header: a side panel's
  // Close lay over it there, and a second press on Close signed the member out.
  import { LogOut } from '@lucide/svelte';
  import { signOutHere } from '$lib/auth/sign-out';
  import Key from './kit/Key.svelte';

  let signingOut = $state(false);
  async function signOut(): Promise<void> {
    signingOut = true;
    await signOutHere();
    signingOut = false;
  }
</script>

<Key
  disabled={signingOut}
  onclick={() => void signOut()}
  data-testid="sign-out"
>
  {#snippet icon()}<LogOut size={16} aria-hidden="true" />{/snippet}
  {signingOut ? 'Signing out…' : 'Sign out'}
</Key>
