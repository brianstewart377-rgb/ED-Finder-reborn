<script lang="ts">
  // What Find's "Saved systems" panel holds: the bookmarks and notes on the
  // member's account, each with whether it can be claimed now. Pins, which one
  // browser kept for itself, are only read here, to be offered to the account.
  import { resolve } from '$app/paths';
  import { auth } from '$lib/auth/auth';
  import type { Id64 } from '$lib/domain/id64';
  import { createCanClaim } from '$lib/features/claims/can-claim.svelte';
  import { createSavedFree } from '$lib/features/claims/saved-free.svelte';
  import { snapshotCapturedAt } from '$lib/features/explore/compare-metrics';
  import { usePersistenceContext } from '$lib/persistence/context';
  import { createMyNotes } from './my-notes.svelte';
  import MySavedSystems from './MySavedSystems.svelte';

  const { pins } = usePersistenceContext();
  const notes = createMyNotes();

  // By number: whether each can be claimed is asked for all of them together.
  const everySaved = $derived(
    notes.notes.map((one) => one.system_id64).toSorted(),
  );
  const claims = createCanClaim(() => everySaved, { mine: true });
  const freeOn = createSavedFree(
    () => (notes.state === 'ready' ? everySaved : null),
    claims.state,
  );
  // A pin has the system as Find had it that day, free or not.
  const pinnedFree = (id64: Id64): string | null => {
    const pin = $pins.value.find((entry) => entry.id64 === id64);
    return pin?.claim_status === 'free' ? snapshotCapturedAt(pin) : null;
  };
  const claimOf = (id64: Id64) =>
    claims.line(id64, freeOn(id64) ?? pinnedFree(id64));
</script>

{#if notes.onAccount}
  <MySavedSystems {notes} pinned={$pins.value} claim={claimOf} />
{:else if notes.state === 'not-ready'}
  <p>Bookmarks and notes on your account are not ready on this site yet.</p>
{:else if $auth.loading}
  <p role="status">Reading your saved systems…</p>
{:else if $auth.error}
  <p role="alert">
    Your sign-in could not be read just now, and your saved systems with it.
  </p>
{:else}
  <p>
    <a href={resolve('/account')}>Sign in</a> to keep bookmarks and notes on
    your account.
    {#if $pins.value.length > 0}
      What you pinned in this browser is offered to it then.
    {/if}
  </p>
{/if}

<style>
  p {
    margin: 0;
    color: var(--muted);
  }
  a {
    color: var(--neon-hi);
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
</style>
