<script lang="ts">
  // The one "Go to" box of the site, and the keys that open it. Its code comes
  // once the page is there and has nothing else to do.
  import LateNotice from '$lib/components/LateNotice.svelte';
  import { asksToGo, goTo } from './go-to.svelte';

  goTo.comesFrom(() => import('./GoToBox.svelte').then((part) => part.default));
  $effect(() => goTo.inAdvance());

  function key(event: KeyboardEvent): void {
    if (!asksToGo(event)) return;
    // Firefox looks for words on the page with "/", and Ctrl+K is its search.
    event.preventDefault();
    void goTo.show();
  }
</script>

<svelte:window onkeydown={key} />
{#if goTo.open && goTo.box}
  <goTo.box onclose={goTo.shut} />
{:else if goTo.missing}
  <LateNotice words="“Go to” could not be opened." />
{/if}
