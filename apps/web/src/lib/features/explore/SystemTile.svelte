<script lang="ts">
  // One system that was found, on Find and on Exobiology: its star, its name to
  // copy, one figure on a gauge, what makes it good, and what can be done with
  // it. The best one is large, in a frame of its own; the rest are metal cards.
  import { asset } from '$app/paths';
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import SystemName from '$lib/components/kit/SystemName.svelte';
  import { starColour } from './star-colour';
  import StarBall from './StarBall.svelte';

  // The picture behind every page, which is there already.
  const SKY = `url('${asset('/assets/home-hero-black-hole-960.webp')}')`;

  let {
    name,
    star,
    best = false,
    level = best ? 2 : 3,
    picked = false,
    faded = false,
    number,
    above,
    under,
    dial,
    children,
    actions,
    ...rest
  }: {
    name: string;
    /** The galaxy data's words for its star, or its letter. */
    star: string | null | undefined;
    best?: boolean;
    /** Of its heading: 2 where no large one stands over the cards. */
    level?: 2 | 3;
    /** The one that is open beside the list. */
    picked?: boolean;
    /** Done with, and only shown because it was asked for. */
    faded?: boolean;
    /** Its place in the list. */
    number?: number;
    /** A word above the name. */
    above?: Snippet;
    /** The line under the name. */
    under?: Snippet;
    dial?: Snippet;
    children?: Snippet;
    actions?: Snippet;
  } & HTMLAttributes<HTMLElement> = $props();
</script>

<div
  {...rest}
  class={[
    'system-tile',
    best ? 'best kit-panel' : 'kit-tile',
    { picked, faded },
    rest.class,
  ]}
  style:--star={starColour(star)}
>
  {#if best}
    <span class="sky cut-frame" aria-hidden="true" style:--sky={SKY}
      ><StarBall {star} /></span
    >
  {:else}
    <div class="star"><StarBall {star} {number} ring /></div>
  {/if}
  <div class="about">
    {@render above?.()}
    <SystemName {name} {level} />
    <div class="under">{@render under?.()}</div>
  </div>
  <div class="dial">{@render dial?.()}</div>
  <div class="facts">{@render children?.()}</div>
  {#if actions}<div class="acts">{@render actions()}</div>{/if}
</div>

<style>
  .system-tile {
    position: relative;
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    grid-template-rows: auto minmax(0, 1fr) auto;
    column-gap: 0.7rem;
    height: 100%;
    padding: 0.7rem 0.75rem 0.75rem;
    background:
      radial-gradient(
        5.4rem 5.4rem at 2.7rem 2.7rem,
        color-mix(in srgb, var(--star) 50%, transparent),
        transparent 76%
      ),
      var(--tile-face);
    background-origin: border-box;
    transition:
      border-color 180ms var(--ease),
      box-shadow 220ms var(--ease);
  }
  .star {
    --ball: 2.75rem;
  }
  .about {
    --name-size: 1.15rem;
    min-width: 0;
    padding-top: 0.15rem;
  }
  .under {
    margin-top: 0.15rem;
    color: var(--text-on-plate);
    font-size: 0.8rem;
    line-height: 1.4;
  }
  .dial {
    --gauge-size: 5.9rem;
    display: flex;
    gap: 0.25rem;
  }
  .facts {
    display: grid;
    grid-column: 1 / -1;
    gap: 0.55rem;
    min-width: 0;
    margin-top: 0.5rem;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    grid-column: 1 / -1;
    gap: 0.45rem;
    margin-top: 0.7rem;
  }
  .kit-tile .facts {
    grid-template-rows: 1fr;
  }
  .kit-tile .acts > :global(*) {
    flex: 1 1 auto;
    padding-inline: 0.5rem;
  }
  /* A key in a box of its own (NextInEdmc) is as wide as the others. */
  .kit-tile .acts > :global(.next-in-edmc) {
    padding: 0;
  }
  .kit-tile .acts > :global(.next-in-edmc > .kit-key) {
    flex: 1 1 auto;
    padding-inline: 0.5rem;
  }
  .kit-tile.picked {
    border-color: var(--accent);
    box-shadow: var(--shadow-tile), var(--line-glow);
  }
  /* Flat, not metal: every word on it can still be read. */
  .faded {
    background: var(--row-face);
    box-shadow: none;
  }

  /* On a narrow card the name has the whole width beside the star, and the
     gauge stands under it at the right. */
  @container found-tile (max-width: 21.5rem) {
    .kit-tile {
      grid-template-rows: auto auto minmax(0, 1fr) auto;
    }
    .kit-tile .star {
      grid-row: 1 / 3;
    }
    .kit-tile .about {
      display: contents;
    }
    .kit-tile .about > :global(.kit-system-name) {
      grid-column: 2 / -1;
      padding-top: 0.15rem;
    }
    .kit-tile .under {
      grid-row: 2;
      grid-column: 2;
    }
    .kit-tile .dial {
      --gauge-size: 5.2rem;
      grid-row: 2;
      grid-column: 3;
      margin-top: 0.2rem;
    }
    .kit-tile .facts {
      grid-row: 3;
    }
  }

  /* The best one: its star stands behind the words, cut off by the frame. */
  .best {
    isolation: isolate;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-rows: 1fr auto auto auto 1fr;
    column-gap: 1.5rem;
    min-height: 18rem;
    padding: 1.1rem 1.75rem 1.1rem 16rem;
    background: var(--frame-face);
  }
  .sky {
    /* The star's light, which has faded where the words begin. */
    --light: 28rem 26rem at 5rem 50%;
    --dark-from: 12rem;
    --dark-to: 18rem;
    --ball: 13rem;
    position: absolute;
    z-index: -1;
    inset: 0;
    display: grid;
    align-content: center;
    overflow: hidden;
    border-radius: var(--radius-screen);
    background:
      radial-gradient(
        var(--light),
        color-mix(in srgb, var(--star) 62%, transparent),
        transparent 74%
      ),
      linear-gradient(
        90deg,
        color-mix(in srgb, var(--bg-void) 45%, transparent) var(--dark-from),
        color-mix(in srgb, var(--bg-void) 88%, transparent) var(--dark-to) 62%,
        color-mix(in srgb, var(--bg-void) 62%, transparent)
      ),
      var(--sky) 60% 45% / cover;
  }
  .sky > :global(.star-ball) {
    margin-left: -1.5rem;
  }
  /* The screen's lit edge lies over the star too. */
  .sky::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
    box-shadow: var(--shadow-screen);
  }
  .best .about {
    --name-size: clamp(1.7rem, 2.6vw, 2.6rem);
    grid-row: 2;
    grid-column: 1;
  }
  .best .under {
    color: var(--text);
    font-size: 0.95rem;
  }
  .best .facts {
    grid-row: 3;
    grid-column: 1;
    gap: 0.75rem;
    font-size: 1.05rem;
  }
  .best .acts {
    grid-row: 4;
    grid-column: 1;
    align-items: center;
    margin-top: 1rem;
  }
  .best .dial {
    --gauge-size: 14rem;
    grid-row: 1 / -1;
    grid-column: 2;
    align-self: center;
  }
  @container found (max-width: 60rem) {
    .best {
      column-gap: 1rem;
      min-height: 15rem;
      padding-right: 1.1rem;
      padding-left: 9rem;
    }
    .sky {
      --light: 14rem 18rem at 2.5rem 50%;
      --dark-from: 5rem;
      --dark-to: 9rem;
      --ball: 9rem;
    }
    .sky > :global(.star-ball) {
      margin-left: -2.5rem;
    }
    .best .dial {
      --gauge-size: 9.5rem;
    }
  }
  @container found (max-width: 40rem) {
    .best {
      grid-template-rows: auto auto auto;
      column-gap: 0.5rem;
      min-height: 0;
      padding: 0.9rem 0.8rem 1rem;
    }
    .sky {
      --ball: 5.5rem;
      align-content: start;
      background:
        radial-gradient(
          8.5rem 9rem at 1.6rem 3.2rem,
          color-mix(in srgb, var(--star) 60%, transparent),
          transparent 76%
        ),
        linear-gradient(
          color-mix(in srgb, var(--bg-void) 84%, transparent),
          color-mix(in srgb, var(--bg-void) 84%, transparent)
        ),
        var(--sky) 60% 45% / cover;
    }
    .sky > :global(.star-ball) {
      margin: 0.7rem 0 0 -1.6rem;
    }
    .best .about {
      --name-size: 1.4rem;
      grid-row: 1;
      padding-left: 3.9rem;
    }
    .best .dial {
      --gauge-size: 6.4rem;
      grid-row: 1;
    }
    .best .facts {
      grid-row: 2;
      grid-column: 1 / -1;
      font-size: 0.95rem;
    }
    .best .acts {
      grid-row: 3;
      grid-column: 1 / -1;
    }
    .best .acts > :global(*) {
      flex: 1 1 auto;
    }
  }
  /* No room for the name beside the gauge: the gauge stands under it. */
  @container found (max-width: 17rem) {
    .best {
      grid-template-rows: auto auto auto auto;
    }
    .best .about,
    .best .dial {
      grid-column: 1 / -1;
    }
    .best .dial {
      grid-row: 2;
      justify-self: center;
    }
    .best .facts {
      grid-row: 3;
    }
    .best .acts {
      grid-row: 4;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .system-tile {
      transition: none;
    }
  }
</style>
