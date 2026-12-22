<script lang="ts">
  // One line to compare by: its name, how full its bar is, and the figure. The
  // bar is only for the eye.
  let {
    label,
    value,
    max,
    text,
    cool = false,
  }: {
    label: string;
    value: number;
    /** The value that fills the bar: the largest of those compared. */
    max: number;
    text: string;
    /** For a figure that is better small, such as a distance. */
    cool?: boolean;
  } = $props();

  const share = $derived(max > 0 ? Math.max(0, Math.min(1, value / max)) : 0);
</script>

<div class={['kit-stat-bar', { cool }]} style:--v={share}>
  <span>{label}</span>
  <i aria-hidden="true"><b></b></i>
  <strong>{text}</strong>
</div>

<style>
  .kit-stat-bar {
    --fill: var(--bar-face);
    display: grid;
    grid-template-columns: var(--stat-bar-name, 5rem) minmax(2rem, 1fr) auto;
    align-items: center;
    gap: 0.6rem;
    font-size: 0.8rem;
  }
  .cool {
    --fill: var(--bar-cool-face);
  }
  span {
    color: var(--text-muted);
  }
  i {
    display: block;
    height: 0.55rem;
    overflow: hidden;
    border-radius: var(--bar-radius);
    background: var(--bar-rest);
    mask-image: var(--bar-cut);
  }
  b {
    display: block;
    height: 100%;
    background: var(--fill);
    transform: scaleX(var(--v));
    transform-origin: 0 0;
    transition: transform 0.45s var(--ease);
  }
  strong {
    min-width: 2rem;
    font-variant-numeric: tabular-nums;
    font-weight: 650;
    text-align: right;
  }
  @media (prefers-reduced-motion: reduce) {
    b {
      transition: none;
    }
  }
</style>
