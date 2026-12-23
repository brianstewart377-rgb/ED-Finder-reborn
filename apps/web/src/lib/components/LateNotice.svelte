<script lang="ts">
  // Said at the foot of the window when a part of a page could not be fetched
  // (late-part.svelte.ts, LateSystemOverlay.svelte).
  import Key from './kit/Key.svelte';
  import { loadPageAgain } from './load-page-again';

  let {
    words,
    reload = loadPageAgain,
  }: { words: string; reload?: () => void } = $props();
</script>

<!-- "overlay" gives the key its look; the rest of it is undone below. -->
<div class="overlay late" role="alert">
  <p>{words}</p>
  <Key kind="main" onclick={reload}>Load the page again</Key>
</div>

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
