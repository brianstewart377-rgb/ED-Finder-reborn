<script lang="ts">
  // Find's pop-up about one system holds the whole System page. Its code is
  // fetched on Find alone, a little after the page itself, so that no other
  // page waits for it and the first press here does not either.
  import { updated } from '$app/state';
  import type { Id64 } from '$lib/domain/id64';
  import Key from './kit/Key.svelte';

  let {
    id64,
    reload = () => location.reload(),
  }: {
    /** The system the pop-up is about; none leaves it closed. */
    id64: Id64 | null;
    reload?: () => void;
  } = $props();

  const IN_ADVANCE_MS = 1500;

  const fetchOverlay = () =>
    import('./SystemOverlay.svelte').then((part) => part.default);
  let fetching: ReturnType<typeof fetchOverlay> | null = null;

  function overlay() {
    fetching ??= fetchOverlay().catch((error: unknown) => {
      // Not kept: the next press asks again.
      fetching = null;
      throw error;
    });
    return fetching;
  }

  $effect(() => {
    const timer = setTimeout(() => {
      // Only in advance: a press on a system tries again and says so.
      overlay().catch(() => undefined);
    }, IN_ADVANCE_MS);
    return () => clearTimeout(timer);
  });

  /**
   * A tab left open over a new build asks for a file that is no longer there.
   * The page is then loaded again, which opens the same system in the new
   * build. Anything else, no network say, is said, and the member chooses.
   */
  async function startAgainInNewBuild(): Promise<void> {
    if (await updated.check()) reload();
    else throw new Error('The pop-up could not be fetched.');
  }
</script>

{#if id64}
  {#await overlay() then SystemOverlay}
    <SystemOverlay {id64} />
  {:catch}
    {#await startAgainInNewBuild() catch}
      <!-- "overlay" gives the key its look; the rest of it is undone below. -->
      <div class="overlay late" role="alert">
        <p>This system could not be opened.</p>
        <Key kind="main" onclick={reload}>Load the page again</Key>
      </div>
    {/await}
  {/await}
{/if}

<style>
  .late {
    inset: auto 1rem 1rem;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    max-width: 34rem;
    margin-inline: auto;
    padding: 0.85rem 1rem;
    border: 1px solid var(--line-strong);
    border-radius: 0.5rem;
    background: var(--panel-raised);
  }
  .late p {
    margin: 0;
  }
</style>
