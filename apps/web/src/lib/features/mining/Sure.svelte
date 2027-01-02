<script lang="ts" module>
  /** Seen in the game, worked out from what was seen, or a guess. */
  export type HowSure = 'seen' | 'worked' | 'guess';
</script>

<script lang="ts">
  // How sure a figure is. Only a guess is marked, and in words: six small discs on
  // one card, with their key at its foot, read as if the page knew nothing. With
  // `words` it says why, for who wants to know.
  import Term from '$lib/features/explore/Term.svelte';

  let {
    how,
    words,
    after = '',
  }: {
    how: HowSure;
    words?: string;
    /** What it is about: the word before it. */
    after?: string;
  } = $props();
</script>

{#if how === 'guess'}{after}{after ? ' ' : ''}<span class="guess"
    >({#if words}<Term label="our guess" help={words} />{:else}our guess{/if})</span
  >{:else if words}<Term
    label={after || 'worked out'}
    help={words}
  />{:else}{after}{/if}

<style>
  .guess {
    color: var(--text-muted);
    font-size: 0.9em;
    font-weight: 400;
    white-space: nowrap;
  }
</style>
