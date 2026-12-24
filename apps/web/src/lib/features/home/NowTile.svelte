<script lang="ts">
  // One thing on the front page, on a metal tile: its name leads to its page,
  // and so does a press anywhere on the tile that is not a button of its own.
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';

  let {
    title,
    href,
    dial,
    children,
    ...rest
  }: {
    title: string;
    /** Resolved by the page. */
    href: string;
    /** What stands at the left: a gauge. */
    dial?: Snippet;
    children: Snippet;
  } & Omit<HTMLAttributes<HTMLElement>, 'title'> = $props();

  const uid = $props.id();
</script>

<section
  aria-labelledby={`${uid}-name`}
  {...rest}
  class={['kit-tile', 'now-tile', rest.class]}
>
  <h2 id={`${uid}-name`}>
    <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved by the page -->
    <a {href}>{title}<span aria-hidden="true">›</span></a>
  </h2>
  <div class="inside">
    {#if dial}<div class="dial">{@render dial()}</div>{/if}
    <div class="words">{@render children()}</div>
  </div>
</section>

<style>
  .now-tile {
    position: relative;
    min-width: 0;
    padding: 0.8rem 1rem 0.95rem;
    transition: box-shadow 0.18s var(--ease);
  }
  .now-tile:has(h2 a:is(:hover, :focus-visible)) {
    box-shadow: var(--shadow-tile), var(--line-glow);
  }
  h2 {
    margin: 0 0 0.45rem;
    font-size: 1.05rem;
    line-height: 1.2;
  }
  h2 a {
    display: flex;
    justify-content: space-between;
    color: var(--heading-on-plate);
    text-decoration: none;
  }
  h2 a span {
    font-size: 1.4rem;
    line-height: 0.85;
    transition: transform 0.18s var(--ease);
  }
  h2 a:is(:hover, :focus-visible) span {
    transform: translateX(3px);
  }
  h2 a::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: var(--radius);
  }
  h2 a:focus-visible {
    outline: none;
  }
  h2 a:focus-visible::after {
    outline: 3px solid var(--focus);
  }
  .inside {
    display: flex;
    align-items: center;
    gap: 0.9rem;
  }
  .dial {
    --gauge-size: 6.2rem;
    flex: none;
  }
  .words {
    display: grid;
    flex: 1 1 auto;
    gap: 0.35rem;
    min-width: 0;
    color: var(--text-on-plate);
    font-size: 0.88rem;
    line-height: 1.45;
  }
  /* A button or a link on the tile is pressed itself, not the tile. */
  .words :global(:is(button, a, summary, .term, .copy-text)) {
    position: relative;
    z-index: 1;
  }
  .words :global(p) {
    margin: 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .now-tile,
    h2 a span {
      transition: none;
    }
  }
</style>
