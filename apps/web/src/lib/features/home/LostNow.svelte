<script lang="ts">
  // The evening a commander died with samples on board: one line that says
  // what went, and leads to My samples, which names the planets and has the
  // keys back to them. Nothing here once a day has passed, or once all of it is
  // sampled again.
  import { ChevronRight, TriangleAlert } from '@lucide/svelte';
  import { resolve } from '$app/paths';
  import type { ExobiologyTaken } from '$lib/api/client';
  import { lostInShort, type Earlier } from '$lib/features/exobiology/lost';

  let {
    taken,
    earlier,
    now,
  }: {
    taken: ExobiologyTaken;
    /** What their deaths before it took, and is still to be taken again. */
    earlier: Earlier;
    now: Date;
  } = $props();
</script>

<a
  class="kit-tile lost"
  href={resolve('/exobiology?view=mine' as '/exobiology')}
  data-testid="now-lost"
>
  <TriangleAlert aria-hidden="true" size={22} />
  <span
    >{lostInShort(taken, now, earlier)}
    <strong>See what and where</strong></span
  >
  <ChevronRight aria-hidden="true" size={18} />
</a>

<style>
  .lost {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    min-height: 2.9rem;
    margin-bottom: 0.9rem;
    padding: 0.55rem 1rem;
    color: var(--text-on-plate);
    line-height: 1.4;
    text-decoration: none;
  }
  .lost:is(:hover, :focus-visible) {
    transform: var(--key-lift);
  }
  .lost > :global(svg) {
    flex: none;
    color: var(--warn);
  }
  span {
    flex: 1 1 auto;
    min-width: 0;
  }
  strong {
    color: var(--name);
    font-weight: 650;
    text-decoration: underline;
    text-underline-offset: 0.2rem;
    white-space: nowrap;
  }
</style>
