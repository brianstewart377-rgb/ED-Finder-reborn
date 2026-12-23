<script lang="ts">
  // Find's pop-up about one system holds the whole System page. Its code is
  // fetched on Find alone, a little after the page itself, so that no other
  // page waits for it and the first press here does not either.
  import { updated } from '$app/state';
  import type { Id64 } from '$lib/domain/id64';
  import LateNotice from './LateNotice.svelte';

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
      <LateNotice words="This system could not be opened." {reload} />
    {/await}
  {/await}
{/if}
