<script lang="ts">
  // Where the plans on this page are kept, and whether the last change is
  // there yet: "Kept on your account", or "Kept in this browser".
  import Badge from '$lib/components/kit/Badge.svelte';
  import { auth } from '$lib/auth/auth';
  import Term from '$lib/features/explore/Term.svelte';
  import { planAccount } from './plan-account.svelte';

  const words = $derived(planAccount.trouble?.words ?? '');
  /** Something of the member's is in this browser and nowhere else. */
  const notSaved = $derived(
    planAccount.onAccount && !planAccount.saved && planAccount.trouble !== null,
  );
</script>

<span class="plan-kept" data-plan-kept>
  {#if !planAccount.onAccount}
    <Term
      label="Kept in this browser"
      help={`Not in your other browsers or on your phone, and gone when this browser's data is cleared. ${
        $auth.authenticated
          ? 'Export plan, in More, makes a file to keep.'
          : 'Sign in to keep your plans on your account.'
      }`}
    />
  {:else if notSaved}
    <Badge tone="bad"
      ><Term
        label="Not saved to your account yet"
        help={`${words} Until then your changes are safe in this browser.`}
      /></Badge
    >
  {:else}
    <Term
      label={planAccount.saved ? 'Kept on your account' : 'Saving…'}
      help={`On ED-Finder’s own server, so your plans are the same on every PC and phone you sign in on. Only you can see them. ${
        planAccount.signedOut
          ? 'You are signed out: sign in to see what is new.'
          : 'A change is saved a moment after you make it.'
      }`}
    />
  {/if}
</span>
<!-- Said once when it goes wrong, not at every change. -->
<span class="plan-kept-said" role="status"
  >{notSaved ? `Not saved to your account yet. ${words}` : ''}</span
>

<style>
  .plan-kept {
    display: inline-flex;
    align-items: center;
  }
  .plan-kept-said {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
