<script lang="ts">
  // The galaxy from above, cut into its 42 regions: each tinted by how much has
  // been found there, and with the figure on it. A region is a button; the arrow
  // keys go from one to the next, the way they point.
  import { onMount } from 'svelte';
  import { look } from '$lib/persistence/stores';
  import { drawGalaxy, SIZE } from './galaxy-picture';
  import { placed } from './map-words';
  import drawn from './galaxy-regions.json';

  let {
    label,
    depth,
    figures,
    words,
    selected = null,
    here = null,
    place = null,
    onpick,
  }: {
    /** What the picture is, for a screen reader. */
    label: string;
    /** For each region, how deep its tint is: 1 to 4. */
    depth: ReadonlyMap<number, number>;
    /** What stands on a region. */
    figures?: ReadonlyMap<number, string>;
    /** What a region has, beside its name. */
    words?: (region: number) => string;
    selected?: number | null;
    /** The region they are in. */
    here?: number | null;
    /** Where they are, in light years from Sol. */
    place?: { x: number; z: number } | null;
    /** Without it the regions are only shown. */
    onpick?: (region: number | null) => void;
  } = $props();

  type Point = [x: number, y: number];
  const SOL = drawn.sol as Point;
  const REGIONS = drawn.regions.map((one) => ({
    ...one,
    spots: one.spots as Point[],
  }));
  const percent = (value: number) => `${(100 * value) / SIZE}%`;
  let canvas = $state<HTMLCanvasElement>();
  let svg = $state<SVGSVGElement>();
  let over = $state<number | null>(null);
  const you = $derived(
    place && {
      x: SOL[0] + place.x / 100,
      y: SOL[1] - place.z / 100,
    },
  );
  /** How many of the outlines' units one line of text takes. */
  let rem = $state(29);
  const places = $derived(
    placed(
      REGIONS.flatMap(({ id, spots }) => {
        const letters = figures?.get(id)?.length;
        return letters ? [{ id, spots, letters }] : [];
      }),
      SOL,
      you && [you.x, you.y],
      rem,
    ),
  );
  const spoken = $derived(over ?? selected);
  /** One of them is reached with Tab; the arrows do the rest. */
  let current = $state<number | null>(null);
  const reached = $derived(current ?? selected ?? here ?? 18);

  onMount(() => {
    const paint = () => {
      const width = canvas?.clientWidth ?? 0;
      if (!canvas || !width) return;
      const token = getComputedStyle(document.documentElement);
      rem = ((parseFloat(token.fontSize) || 16) * SIZE) / width;
      const colour = (name: string) =>
        token.getPropertyValue(`--galaxy-${name}`).trim();
      drawGalaxy(
        canvas,
        Math.round(Math.min(1400, width * Math.min(2, devicePixelRatio || 1))),
        { core: colour('core'), arm: colour('arm'), star: colour('star') },
      );
    };
    // After the look has put its colours on the page.
    const stop = look.subscribe(() => requestAnimationFrame(paint));
    const watch =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(paint);
    if (canvas) watch?.observe(canvas);
    return () => {
      stop();
      watch?.disconnect();
    };
  });

  const WAYS: Record<string, readonly [number, number]> = {
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
  };
  function keydown(event: KeyboardEvent, region: number): void {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      pick(region);
      return;
    }
    const way = WAYS[event.key];
    if (!way) return;
    event.preventDefault();
    const [x, y] = REGIONS.find(({ id }) => id === region)!.spots[0];
    // The nearest one that lies more that way than aside.
    const next = REGIONS.map(({ id, spots }) => {
      const [dx, dy] = [spots[0][0] - x, spots[0][1] - y];
      const ahead = dx * way[0] + dy * way[1];
      const aside = Math.abs(dx * way[1] + dy * way[0]);
      return { id, ahead, far: ahead + aside * 2 };
    })
      .filter(({ id, ahead }) => id !== region && ahead > 0)
      .toSorted((one, other) => one.far - other.far)[0];
    if (!next) return;
    current = next.id;
    svg?.querySelector<SVGPathElement>(`[data-region="${next.id}"]`)?.focus();
  }
  function pick(region: number): void {
    current = region;
    onpick?.(region === selected ? null : region);
  }
</script>

<div class={['galaxy', { still: !onpick }]}>
  <canvas bind:this={canvas} aria-hidden="true"></canvas>
  <svg
    bind:this={svg}
    viewBox={`0 0 ${SIZE} ${SIZE}`}
    role={onpick ? 'group' : 'img'}
    aria-label={label}
  >
    {#each REGIONS as { id, name, path } (id)}
      {#if onpick}
        <path
          d={path}
          data-region={id}
          class={`depth-${depth.get(id) ?? 0}`}
          role="button"
          tabindex={id === reached ? 0 : -1}
          aria-pressed={id === selected}
          aria-label={[name, words?.(id)].filter(Boolean).join(': ')}
          onclick={() => pick(id)}
          onkeydown={(event) => keydown(event, id)}
          onpointerenter={() => (over = id)}
          onpointerleave={() => (over = null)}
          onfocus={() => (over = id)}
          onblur={() => (over = null)}
        />
      {:else}
        <path d={path} class={`depth-${depth.get(id) ?? 0}`} />
      {/if}
    {/each}
    <!-- Over the others, so that no neighbour's line lies on it. -->
    {#each [selected, over] as id, at (at)}
      {@const shape = REGIONS.find((one) => one.id === id)}
      {#if shape && onpick}
        <path d={shape.path} class={['edge', { lit: at === 1 }]} />
      {/if}
    {/each}
  </svg>
  {#if figures}
    {#each places.figures as [id, [x, y]] (id)}
      <span
        class="figure"
        aria-hidden="true"
        style:left={percent(x)}
        style:top={percent(y)}>{figures.get(id)}</span
      >
    {/each}
  {/if}
  <span
    class={`sol ${places.sol}`}
    aria-hidden="true"
    style:left={percent(SOL[0])}
    style:top={percent(SOL[1])}><i></i><b>Sol</b></span
  >
  {#if you && you.x > 0 && you.x < SIZE && you.y > 0 && you.y < SIZE}
    <span
      class={`you ${places.you}`}
      aria-hidden="true"
      style:left={percent(you.x)}
      style:top={percent(you.y)}><i></i><b>You</b></span
    >
  {/if}
  {#if onpick}
    <p class="named" aria-hidden="true">
      {#if spoken !== null}
        <strong>{REGIONS.find(({ id }) => id === spoken)?.name}</strong>
        {words?.(spoken) ?? ''}
      {/if}
    </p>
  {/if}
</div>

<style>
  .galaxy {
    position: relative;
    width: 100%;
    aspect-ratio: 1;
    overflow: hidden;
    border-radius: var(--radius-screen);
    background: radial-gradient(
      circle at 50% 50%,
      var(--bg-deep),
      var(--bg-void) 72%
    );
  }
  canvas,
  svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
  path {
    fill: var(--accent);
    fill-opacity: 0;
    stroke: var(--line-strong);
    stroke-opacity: 0.55;
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
    transition: fill-opacity 160ms var(--ease);
  }
  [role='button'] {
    cursor: pointer;
    outline: none;
  }
  .depth-1 {
    fill-opacity: 0.2;
  }
  .depth-2 {
    fill-opacity: 0.34;
  }
  .depth-3 {
    fill-opacity: 0.5;
  }
  .depth-4 {
    fill-opacity: 0.68;
  }
  .edge {
    fill: none;
    stroke: var(--neon-hi);
    stroke-opacity: 1;
    stroke-width: 2.5;
    pointer-events: none;
  }
  .edge.lit {
    fill: var(--neon-hi);
    fill-opacity: 0.12;
    stroke-width: 1.5;
  }
  .still path {
    stroke-opacity: 0.35;
  }
  .figure,
  .sol,
  .you {
    position: absolute;
    pointer-events: none;
    font-family: var(--font-hud);
    line-height: 1;
  }
  .figure,
  b,
  .named {
    text-shadow:
      0 0 4px var(--bg-void),
      0 0 8px var(--bg-void);
  }
  .figure {
    color: var(--name);
    font-size: 0.95rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    transform: translate(-50%, -50%);
  }
  /* The mark is on the place itself, and its word beside it. */
  .sol i,
  .you i {
    position: absolute;
    border-radius: 50%;
    transform: translate(-50%, -50%);
  }
  .sol i {
    width: 0.4rem;
    height: 0.4rem;
    background: var(--text);
    box-shadow: 0 0 6px var(--text);
  }
  .you i {
    width: 1.1rem;
    height: 1.1rem;
    border: 2px solid var(--ok);
    box-shadow: 0 0 8px var(--ok);
  }
  .you i::after {
    content: '';
    position: absolute;
    inset: 0.24rem;
    border-radius: 50%;
    background: var(--ok);
  }
  /* The words stand where map-words.ts finds room for them. */
  b {
    position: absolute;
    top: 0;
    left: var(--from);
    font-size: 0.75rem;
    font-weight: 600;
    transform: translateY(-50%);
  }
  .left b {
    right: var(--from);
    left: auto;
  }
  :is(.above, .below) b {
    left: 0;
    transform: translate(-50%, calc(-50% + var(--from) + 0.5rem));
  }
  .above b {
    transform: translate(-50%, calc(-50% - var(--from) - 0.5rem));
  }
  .sol {
    --from: 0.4rem;
  }
  .sol b {
    color: var(--text);
  }
  .you {
    --from: 0.75rem;
  }
  .you b {
    color: var(--ok);
  }
  .named {
    text-shadow:
      0 0 4px var(--bg-void),
      0 0 8px var(--bg-void);
  }
  .figure {
    color: var(--name);
    font-size: 0.95rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    transform: translate(-50%, -50%);
  }
  /* The mark is on the place itself, and its word beside it. */
  .sol i,
  .you i {
    position: absolute;
    border-radius: 50%;
    transform: translate(-50%, -50%);
  }
  .sol i {
    width: 0.4rem;
    height: 0.4rem;
    background: var(--text);
    box-shadow: 0 0 6px var(--text);
  }
  .you i {
    width: 1.1rem;
    height: 1.1rem;
    border: 2px solid var(--ok);
    box-shadow: 0 0 8px var(--ok);
  }
  .you i::after {
    content: '';
    position: absolute;
    inset: 0.24rem;
    border-radius: 50%;
    background: var(--ok);
  }
  b {
    position: absolute;
    left: 0.45rem;
    font-size: 0.75rem;
    font-weight: 600;
    transform: translateY(-50%);
  }
  .sol b {
    color: var(--text);
  }
  .you b {
    left: 0.8rem;
    color: var(--ok);
  }
  .you.left b {
    right: 0.8rem;
    left: auto;
  }
  .you:is(.above, .below) b {
    left: 0;
    transform: translate(-50%, -50%);
  }
  .you.above b {
    top: -1.15rem;
  }
  .you.below b {
    top: 1.15rem;
  }
  .named {
    position: absolute;
    right: 0.6rem;
    bottom: 0.5rem;
    left: 0.7rem;
    margin: 0;
    color: var(--text-muted);
    font-size: 0.78rem;
    line-height: 1.3;
    pointer-events: none;
  }
  .named strong {
    display: block;
    color: var(--heading);
    font-family: var(--font-hud);
    font-size: 1.05rem;
  }
</style>
