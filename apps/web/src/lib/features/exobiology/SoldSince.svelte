<script lang="ts">
  // Under a figure that is not today's: one line, and the way to a newer one.
  import type { AsOf } from './as-of';
  import { whoseEnd } from './as-of';
  import BringButton from './BringButton.svelte';

  let {
    asOf,
    now,
    nothing = false,
    short = false,
    onbring,
  }: {
    asOf: AsOf;
    now: Date;
    /** There was nothing on board. */
    nothing?: boolean;
    /** Beside other things: the half of it. */
    short?: boolean;
    /** Opens what this member has to do. */
    onbring: () => void;
  } = $props();

  /** Known for certain: more is said than a question. */
  const notSent = $derived(asOf.how === 'tick');
</script>

<p class="sold-since" data-testid="sold-since">
  {whoseEnd(asOf, now) ?? ''}
  {#if notSent}
    {short
      ? 'EDMC does not send your samples and sales.'
      : `EDMC runs, but does not send your samples and sales, so ${nothing ? 'new ones do not show here' : 'this figure stands still'}.`}
  {:else}
    {nothing ? 'Played since?' : 'Sold or lost since?'}
  {/if}
  <BringButton
    words={notSent ? 'Turn it on' : 'Bring it up to date'}
    onpress={onbring}
  />
</p>

<style>
  .sold-since {
    margin: 0;
    font-size: 0.95rem;
    line-height: 1.5;
  }
</style>
