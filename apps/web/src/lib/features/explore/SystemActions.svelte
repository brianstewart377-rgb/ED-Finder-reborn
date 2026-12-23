<script lang="ts">
  import type { ExploreSystem } from '$lib/api/client';
  import BookmarkKey from '$lib/features/notes/BookmarkKey.svelte';
  import { createMyNotes } from '$lib/features/notes/my-notes.svelte';
  import AddToTrip from '$lib/features/trips-ahead/AddToTrip.svelte';
  import { usePersistenceContext } from '$lib/persistence/context';
  import { snapshotFromExplore, toggleComparison } from './shortlist';

  let { system } = $props<{ system: ExploreSystem }>();
  const { compare } = usePersistenceContext();
  const notes = createMyNotes();
  const snapshot = $derived(snapshotFromExplore(system));
  const compared = $derived(
    $compare.value.some((entry) => entry.id64 === system.id64),
  );
  let localError = $state<string | null>(null);
</script>

<div class="system-actions" role="group" aria-label={`Save ${snapshot.name}`}>
  {#if notes.onAccount}
    <BookmarkKey id64={system.id64} name={snapshot.name} {notes} />
  {/if}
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
  <AddToTrip stops={[{ system_id64: system.id64, system: snapshot.name }]} />
  {#if notes.state === 'error'}
    <button
      type="button"
      class="quiet-button"
      onclick={() => void notes.retry()}
      >Your bookmarks could not be read. Retry</button
    >
  {/if}
  {#if localError || notes.error}<p role="alert">
      {localError ?? notes.error}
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
