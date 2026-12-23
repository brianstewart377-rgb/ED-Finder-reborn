<script lang="ts">
  // What the game has just moved on in the plan that is open, with the way
  // back: the plan is often on a second screen while the member builds.
  import Key from '$lib/components/kit/Key.svelte';

  let {
    moved,
    onundo,
    onclose,
  }: {
    /** "Step 4, Refinery hub, is now finished", for each. */
    moved: readonly string[];
    onundo: () => void;
    onclose: () => void;
  } = $props();
</script>

<section
  class="kit-panel moved"
  aria-label="From the game"
  data-testid="plan-moved"
>
  <p role="status">
    <strong>From the game:</strong>
    {moved.join('. ')}.
  </p>
  <div class="keys">
    <Key
      title="Puts the plan back, and leaves it so"
      onclick={onundo}
      data-testid="plan-moved-undo">Undo</Key
    >
    <Key onclick={onclose}>Got it</Key>
  </div>
</section>

<style>
  .moved {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.6rem 1.25rem;
    margin-bottom: 1rem;
    padding: 0.8rem 1.1rem;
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
