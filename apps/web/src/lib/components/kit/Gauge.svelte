<script lang="ts">
  // One figure on an instrument: a dial with a needle in Steel, a scale with
  // marks in HUD. The needle or the bar sweeps to a new value. Both drawings
  // stand in the same box, so changing the look moves nothing; the number and
  // its name are text, and the drawing is only for the eye.
  //
  // A level runs from nothing to `max`. A balance runs both ways from the
  // middle, from -max to +max: below is red, above is green.
  import Term from '$lib/features/explore/Term.svelte';
  import type { WordId } from '$lib/words/glossary';

  let {
    value,
    max,
    text,
    label,
    means,
    kind = 'level',
    tone = 'plain',
  }: {
    value: number;
    max: number;
    /** The figure as it is written: "980%", "42+", "24%", "+133". */
    text: string;
    label?: string;
    /** The glossary's entry that says what the label means. Not where the
     * gauge stands on something that is pressed itself. */
    means?: WordId;
    kind?: 'level' | 'balance';
    tone?: 'plain' | 'good';
  } = $props();

  const share = $derived(
    max > 0
      ? Math.max(kind === 'balance' ? -1 : 0, Math.min(1, value / max))
      : 0,
  );
  const elevenths = Array.from({ length: 11 }, (_, at) => at);
</script>

<figure
  class={['kit-gauge', kind, tone, { below: share < 0, long: text.length > 3 }]}
  style:--v={share}
>
  <div class="face">
    {#if kind === 'level'}
      <svg class="dial" viewBox="0 0 120 101" aria-hidden="true">
        <path class="glass" d="M6 70A54 54 0 0 1 114 70Z" />
        <path class="rest" d="M14 68A46 46 0 0 1 106 68" />
        <path class="arc" pathLength="100" d="M14 68A46 46 0 0 1 106 68" />
        {#each elevenths as at (at)}
          <path
            class="tick"
            stroke-width={at % 5 ? 1.5 : 3}
            d={`M60 30V${at % 5 ? 26 : 23}`}
            transform={`rotate(${-90 + at * 18} 60 68)`}
          />
        {/each}
        <path class="needle" d="M58.3 68L60 27L61.7 68Z" />
        <circle class="hub" cx="60" cy="68" r="4" />
      </svg>
      <svg class="scale" viewBox="0 0 120 101" aria-hidden="true">
        <path
          class="marks"
          pathLength="120"
          d="M17.6 92A54 54 0 1 1 102.4 92"
        />
        <path class="rest" d="M25.5 86A44 44 0 1 1 94.5 86" />
        <path class="arc" pathLength="100" d="M25.5 86A44 44 0 1 1 94.5 86" />
      </svg>
    {:else}
      <svg class="dial" viewBox="0 0 120 92" aria-hidden="true">
        <path class="glass" d="M9 62A51 51 0 0 1 111 62Z" />
        <path class="low" d="M19 60A41 41 0 0 1 60 21" />
        <path class="high" d="M60 21A41 41 0 0 1 101 60" />
        {#each [-84, -42, 0, 42, 84] as turn (turn)}
          <path
            class="tick"
            stroke-width="1.5"
            d="M60 30V24"
            transform={`rotate(${turn} 60 62)`}
          />
        {/each}
        <path class="needle" d="M58.3 62L60 25L61.7 62Z" />
        <circle class="hub" cx="60" cy="62" r="4" />
      </svg>
      <svg class="scale" viewBox="0 0 120 92" aria-hidden="true">
        <path class="rest bar" d="M4 34H116" />
        <path class="fill" d="M60 34H116" />
        {#each elevenths as at (at)}
          <path
            class="tick"
            stroke-width={at % 5 ? 1 : 2}
            d={`M${4 + at * 11.2} 42V${at % 5 ? 48 : 52}`}
          />
        {/each}
        <path class="pointer" d="M54 18H66L60 28Z" />
      </svg>
    {/if}
    <strong>{text}</strong>
  </div>
  {#if label}<figcaption>
      {#if means}<Term of={means} {label} />{:else}{label}{/if}
    </figcaption>{/if}
</figure>

<style>
  .kit-gauge {
    --lit: var(--accent);
    display: grid;
    justify-items: center;
    flex: none;
    width: var(--gauge-size, 7rem);
    margin: 0;
    text-align: center;
  }
  .kit-gauge.good {
    --lit: var(--ok);
  }
  .face {
    position: relative;
    container-type: inline-size;
    width: 100%;
    aspect-ratio: 120 / 101;
  }
  .balance .face {
    aspect-ratio: 120 / 92;
  }
  svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
  }
  .dial {
    display: var(--gauge-dial);
  }
  .scale {
    display: var(--gauge-scale);
  }
  path {
    fill: none;
  }
  .glass {
    fill: var(--gauge-face);
    stroke: var(--gauge-rim);
    stroke-width: 1.2;
  }
  .rest,
  .arc {
    stroke: var(--gauge-rest);
    stroke-width: 8.5;
  }
  .arc {
    stroke: var(--lit);
    /* In px, which here are parts of the path's length: Firefox takes no sum
       without a unit, and drew every gauge full. */
    stroke-dasharray: calc(var(--v) * 100px) 200px;
    transition: stroke-dasharray 0.45s var(--ease);
  }
  .tick {
    stroke: var(--gauge-tick);
  }
  .marks {
    stroke: var(--gauge-tick);
    stroke-width: 5;
    stroke-dasharray: 0.7 5.3;
  }
  .low {
    stroke: var(--gauge-low);
    stroke-width: 5;
  }
  .high {
    stroke: var(--gauge-high);
    stroke-width: 5;
  }
  .needle {
    fill: var(--text);
    transform: rotate(calc(var(--v) * 180deg - 90deg));
    transform-origin: 60px 68px;
    transition: transform 0.45s cubic-bezier(0.3, 1.2, 0.4, 1);
  }
  .balance .needle {
    transform: rotate(calc(var(--v) * 84deg));
    transform-origin: 60px 62px;
  }
  /* Small enough to stay clear of the figure under it. */
  .hub {
    fill: var(--accent);
    stroke: var(--accent-text);
    stroke-width: 1.5;
  }
  .fill {
    stroke: var(--gauge-high);
    stroke-width: 8.5;
    transform: scaleX(var(--v));
    transform-origin: 60px 0;
    transition: transform 0.45s var(--ease);
  }
  .below .fill {
    stroke: var(--gauge-low);
  }
  .pointer {
    fill: var(--text);
    transform: translateX(calc(var(--v) * 56px));
    transition: transform 0.45s var(--ease);
  }
  strong {
    position: absolute;
    inset: var(--gauge-number-top) 0 auto;
    color: var(--gauge-number);
    font-family: var(--font-hud);
    font-size: max(27cqi, 0.75rem);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    text-shadow: var(--number-glow);
  }
  /* "980%" and "152+" stand clear of HUD's ring. */
  .level.long strong {
    font-size: max(21cqi, 0.75rem);
  }
  /* On the panel, not inside a ring: it keeps the look's lit colour. */
  .balance strong {
    top: 74%;
    color: var(--neon);
    font-size: max(21cqi, 0.75rem);
  }
  figcaption {
    color: var(--text-muted);
    font-size: 0.75rem;
    line-height: 1.2;
  }
  @media (prefers-reduced-motion: reduce) {
    .arc,
    .needle,
    .fill,
    .pointer {
      transition: none;
    }
  }
</style>
