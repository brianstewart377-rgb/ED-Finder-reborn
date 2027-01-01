<script lang="ts" module>
  /** Seen in the game, worked out from what was seen, or a guess. */
  export type HowSure = 'seen' | 'worked' | 'guess';
</script>

<script lang="ts">
  // How sure a figure is: a full, a half or an empty disc. The shape says it, and not
  // a colour. With `words` of its own it says why, also to the keyboard.
  let {
    how,
    words,
    after = '',
  }: {
    how: HowSure;
    words?: string;
    /** The word it follows: the two stay together. */
    after?: string;
  } = $props();
  const WORDS = {
    seen: 'Seen in the game',
    worked: 'Worked out',
    guess: 'A guess',
  } as const;
</script>

{#snippet disc()}<svg viewBox="0 0 12 12" aria-hidden="true">
    <circle cx="6" cy="6" r="4.7" />
    {#if how === 'seen'}<circle class="in" cx="6" cy="6" r="4.7" />
    {:else if how === 'worked'}<path
        class="in"
        d="M6 1.3a4.7 4.7 0 0 0 0 9.4Z"
      />{/if}
  </svg>{/snippet}
{#snippet mark()}{#if words}<!-- Its words are shown where the keyboard gets to it (kit/Hints.svelte). --><!-- svelte-ignore a11y_no_noninteractive_tabindex --><span
      class="sure"
      role="img"
      tabindex="0"
      title={`${WORDS[how]}. ${words}`}
      aria-label={`${WORDS[how]}. ${words}`}>{@render disc()}</span
    >{:else}<span
      class="sure"
      role="img"
      title={WORDS[how]}
      aria-label={WORDS[how]}>{@render disc()}</span
    >{/if}{/snippet}{#if after}<span class="both">{after} {@render mark()}</span
  >{:else}{@render mark()}{/if}

<style>
  .both {
    white-space: nowrap;
  }
  .sure {
    display: inline-block;
    width: 0.72em;
    min-width: 0.66rem;
    max-width: 0.85rem;
    border-radius: 50%;
    vertical-align: 0.02em;
    color: var(--cool);
  }
  .sure:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  svg {
    display: block;
    width: 100%;
  }
  circle {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
  }
  .in {
    fill: currentColor;
  }
</style>
