<script lang="ts">
  // A star as a lit ball in its own colour. Only for the eye: what star it is
  // stands beside it in words. Its size is the page's, --ball.
  import { isBlackHole, starColour } from './star-colour';

  let {
    star,
    ring = false,
    number,
  }: {
    /** The galaxy data's words for it, or its letter. */
    star: string | null | undefined;
    /** Set in a ring, as a porthole. */
    ring?: boolean;
    /** The place in a list, written on it. */
    number?: number;
  } = $props();
</script>

<span
  class="star-ball"
  class:ring
  class:dark={isBlackHole(star)}
  style:--star={starColour(star)}
  aria-hidden="true"
>
  <i>{number ?? ''}</i>
</span>

<style>
  .star-ball {
    display: grid;
    flex: none;
    place-items: center;
    width: var(--ball, 3rem);
    aspect-ratio: 1;
    border-radius: 50%;
  }
  .ring {
    width: calc(var(--ball, 3rem) + 1rem);
    border: 3px solid var(--line-strong);
    background: var(--bg-void);
  }
  i {
    display: grid;
    place-items: center;
    width: var(--ball, 3rem);
    aspect-ratio: 1;
    border-radius: 50%;
    background: radial-gradient(
      circle,
      var(--text) 0 18%,
      color-mix(in srgb, var(--star) 45%, var(--text)) 42%,
      var(--star) 72%,
      color-mix(in srgb, var(--star) 72%, var(--accent))
    );
    box-shadow:
      0 0 calc(var(--ball, 3rem) * 0.14) var(--star),
      0 0 calc(var(--ball, 3rem) * 0.5)
        color-mix(in srgb, var(--star) 60%, transparent);
    color: var(--accent-text);
    font-family: var(--font-hud);
    font-size: 1.25rem;
    font-style: normal;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    line-height: 1;
  }
  .dark i {
    border: 3px solid var(--star);
    background: var(--bg-void);
    color: var(--text);
  }
</style>
