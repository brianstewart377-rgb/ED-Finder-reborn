<script lang="ts">
  import type { ExploreSystem } from '$lib/api/client';
  import BookmarkKey from '$lib/features/notes/BookmarkKey.svelte';
  import { createMyNotes } from '$lib/features/notes/my-notes.svelte';
  import AddToTrip from '$lib/features/trips-ahead/AddToTrip.svelte';
  import { usePersistenceContext } from '$lib/persistence/context';
  import {
    snapshotFromExplore,
    toggleComparison,
    togglePin,
  } from './shortlist';
  import { createWatchlistQuery } from './watchlist-query.svelte';

  let { system } = $props<{ system: ExploreSystem }>();
  const { pins, compare } = usePersistenceContext();
  const watches = createWatchlistQuery();
  // Signed in, a bookmark on the account stands in for the browser's pin and
  // watch: one way to save a system, not three.
  const notes = createMyNotes();
  const snapshot = $derived(snapshotFromExplore(system));
  const pinned = $derived(
    $pins.value.some((entry) => entry.id64 === system.id64),
  );
  const compared = $derived(
    $compare.value.some((entry) => entry.id64 === system.id64),
  );
  const watched = $derived(
    watches.query.data?.watchlist.some(
      (entry) => entry.system_id64 === system.id64,
    ) ?? false,
  );
  let localError = $state<string | null>(null);
</script>

<div class="system-actions" role="group" aria-label={`Save ${snapshot.name}`}>
  {#if notes.onAccount}
    <BookmarkKey id64={system.id64} name={snapshot.name} {notes} />
  {:else}<button
      type="button"
      class="quiet-button"
      aria-label={`${pinned ? 'Unpin' : 'Pin'} ${snapshot.name}`}
      aria-pressed={pinned}
      disabled={!$pins.hydrated}
      onclick={() => {
        localError = togglePin(pins, snapshot).error;
      }}
    >
      {pinned ? 'Pinned' : 'Pin'}
    </button>{/if}
  <button
    type="button"
    class="quiet-button"
    aria-label={compared
      ? `Remove ${snapshot.name} from comparison`
      : `Compare ${snapshot.name}`}
    aria-pressed={compared}
    disabled={!$compare.hydrated}
    onclick={() => {
      localError = toggleComparison(compare, snapshot).error;
    }}
  >
    {compared ? 'Comparing' : 'Compare'}
  </button>
  {#if !notes.onAccount}<button
      type="button"
      class="quiet-button"
      aria-label={watched
        ? `Stop watching ${snapshot.name}`
        : `Watch ${snapshot.name}`}
      aria-pressed={watched}
      disabled={!watches.ready || watches.pending || !watches.query.data}
      onclick={() =>
        watched ? watches.remove(system.id64) : watches.add(system.id64)}
    >
      {watched ? 'Watching' : 'Watch'}
    </button>{/if}
  <AddToTrip stops={[{ system_id64: system.id64, system: snapshot.name }]} />
  {#if notes.state === 'error'}
    <button
      type="button"
      class="quiet-button"
      onclick={() => void notes.retry()}
      >Your bookmarks could not be read. Retry</button
    >
  {/if}
  {#if localError || notes.error || (!notes.onAccount && watches.error)}<p
      role="alert"
    >
      {localError ?? notes.error ?? watches.error}
    </p>{/if}
</div>

<style>
  .system-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    align-items: center;
  }
  .quiet-button {
    padding: 0.35rem 0.65rem;
    font-size: 0.8rem;
  }
  button[aria-pressed='true'] {
    border-color: currentColor;
    font-weight: 700;
  }
  p {
    flex-basis: 100%;
    margin: 0.25rem 0;
    font-size: 0.8rem;
  }
</style>
