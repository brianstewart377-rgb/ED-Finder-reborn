<script lang="ts">
  // The picture of where they went (./year-map.ts), drawn again when the look or
  // the size of it changes.
  import { onMount } from 'svelte';
  import type { JournalYear } from '$lib/api/client';
  import { look } from '$lib/persistence/stores';
  import { figure } from '$lib/words/figures';
  import { leadOf } from './year';
  import { coloursNow, drawWay, viewOf, type Mark } from './year-map';

  let { told, marks }: { told: JournalYear; marks: readonly Mark[] } = $props();

  let canvas = $state<HTMLCanvasElement>();
  /** Whose way has which colour, where there are two. */
  const names = $derived(
    told.routes.length < 2
      ? []
      : told.routes.map(
          ({ commander_id: id }) =>
            told.commanders.find((one) => one.commander_id === id)?.name ?? '',
        ),
  );

  function paint(): void {
    const [width, height] = [
      canvas?.clientWidth ?? 0,
      canvas?.clientHeight ?? 0,
    ];
    if (!canvas || !width || !height) return;
    const fine = Math.min(2, devicePixelRatio || 1);
    [canvas.width, canvas.height] = [width * fine, height * fine];
    const pen = canvas.getContext('2d');
    const ways = told.routes.map(({ lines }) => lines);
    if (pen)
      drawWay(
        pen,
        { x: 0, y: 0, width: canvas.width, height: canvas.height },
        viewOf(ways.flat(), width / height),
        ways,
        coloursNow(),
        marks,
      );
  }
  $effect(paint);
  onMount(() => {
    // After the look has put its colours on the page, and its letters are there.
    const stop = look.subscribe(() => requestAnimationFrame(paint));
    void document.fonts?.ready.then(paint);
    const watch =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(paint);
    if (canvas) watch?.observe(canvas);
    return () => {
      stop();
      watch?.disconnect();
    };
  });
</script>

<figure>
  <div
    class="picture"
    role="img"
    aria-label={`Where you went, seen from above the galaxy: ${figure(leadOf(told).value)} ${leadOf(told).label.toLowerCase()}${marks.map(({ text }) => `, the farthest place ${text}`).join('')}`}
  >
    <canvas bind:this={canvas}></canvas>
  </div>
  {#if names.length}
    <figcaption>
      {#each names as name, whose (whose)}
        <span><i class:second={whose === 1}></i>{name}</span>
      {/each}
    </figcaption>
  {/if}
</figure>

<style>
  figure {
    display: flex;
    flex-direction: column;
    height: 100%;
    margin: 0;
  }
  .picture {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    aspect-ratio: 16 / 10;
    overflow: hidden;
    border-radius: var(--radius-screen);
  }
  /* Out of the way of the box, which it takes its size from. */
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
  figcaption {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem 1.2rem;
    padding-top: 0.6rem;
    font-size: 0.85rem;
  }
  span {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
  }
  i {
    width: 1.4rem;
    height: 3px;
    border-radius: 2px;
    background: var(--neon-hi);
  }
  .second {
    background: var(--ok);
  }
</style>
