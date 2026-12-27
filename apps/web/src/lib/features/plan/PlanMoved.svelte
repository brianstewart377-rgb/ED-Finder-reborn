<script lang="ts">
  // What the game has just moved on in the plan that is open, with the way
  // back: the plan is often on a second screen while the member builds. The
  // first line of the box with the news from the game.
  import Key from '$lib/components/kit/Key.svelte';
  import ShopLink from './ShopLink.svelte';

  let {
    lead,
    moved,
    next = null,
    onundo,
    onclose,
  }: {
    /** What the box begins with. */
    lead: string;
    /** "Step 4, Refinery hub, is now finished", for each. */
    moved: readonly string[];
    /** What comes next in the plan, once something is finished: "step 5, Refinery hub
     * on body 2". */
    next?: {
      system: string;
      step: string;
      words: string;
      /** What it has to wait for, if anything. */
      once: string | null;
    } | null;
    onundo: () => void;
    onclose: () => void;
  } = $props();
</script>

<section class="news-line" aria-label="Moved on" data-testid="plan-moved">
  <p role="status">
    <strong class="lead">{lead}</strong>
    {moved.join('. ')}.{next
      ? ` Next in your plan: ${[next.words, next.once].filter(Boolean).join(', ')}.`
      : ''}
  </p>
  <div class="keys">
    {#if next}
      <ShopLink system={next.system} step={next.step} about={next.words} />
    {/if}
    <Key
      title="Puts the plan back, and leaves it so"
      onclick={onundo}
      data-testid="plan-moved-undo">Undo</Key
    >
    <Key onclick={onclose}>Got it</Key>
  </div>
</section>

<style>
  .news-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 1.25rem;
    padding-block: 0.5rem;
  }
  .lead {
    color: var(--heading);
  }
  p {
    flex: 1 1 20rem;
    min-width: 0;
    margin: 0;
    overflow-wrap: anywhere;
  }
  .keys {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
  }
</style>
