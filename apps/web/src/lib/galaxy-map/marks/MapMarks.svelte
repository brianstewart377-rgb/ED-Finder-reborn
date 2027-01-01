<script lang="ts">
  // Our own canvas over the map's (./draw.ts). It is drawn when the camera
  // moves or what it shows changes, and rests otherwise: nothing moves by itself.
  import { onMount } from 'svelte';
  import type { GalaxyMap } from '@elite-dangerous-almanac/galaxy-map';
  import { drawMarks, type Box, type Drawn, type Marks } from './draw';

  let {
    map,
    marks,
    picked,
    onpick,
  }: {
    map: GalaxyMap;
    marks: Marks;
    /** The system whose card is open. */
    picked: string | null;
    onpick: (id64: string) => void;
  } = $props();

  /** So far from a sign's middle it is pressed, in pixels. */
  const REACH = { mouse: 14, touch: 24 };
  let canvas = $state<HTMLCanvasElement>()!;
  let drawn: readonly Drawn[] = [];
  let hover: string | null = null;

  /** What the page lays over the map, as the canvas has it. */
  function covered(): Box[] {
    const own = canvas.getBoundingClientRect();
    return [
      ...(canvas.parentElement?.parentElement?.querySelectorAll(
        '[data-over-map]',
      ) ?? []),
    ].map((one) => {
      const { left, top, right, bottom } = one.getBoundingClientRect();
      return [
        left - own.left - 4,
        top - own.top - 4,
        right - own.left + 4,
        bottom - own.top + 4,
      ] as const;
    });
  }

  function draw(): void {
    const ctx = canvas?.getContext('2d');
    if (!ctx) return;
    const { clientWidth: width, clientHeight: height } = canvas;
    const sharp = Math.min(window.devicePixelRatio || 1, 2);
    const [across, down] = [
      Math.round(width * sharp),
      Math.round(height * sharp),
    ];
    if (canvas.width !== across) canvas.width = across;
    if (canvas.height !== down) canvas.height = down;
    ctx.setTransform(sharp, 0, 0, sharp, 0, 0);
    const style = getComputedStyle(canvas);
    const known = new Map<string, string>();
    drawn = drawMarks(ctx, { width, height }, map.getView(), marks, {
      picked,
      hover,
      over: covered(),
      token(name) {
        const held = known.get(name) ?? style.getPropertyValue(name).trim();
        known.set(name, held);
        return held;
      },
    });
  }

  let waits = 0;
  /** Once for each picture, however often something says that it moved. */
  function soon(): void {
    waits ||= requestAnimationFrame(() => {
      waits = 0;
      draw();
    });
  }
  $effect(() => {
    void marks;
    void picked;
    soon();
  });

  onMount(() => {
    const off = map.onViewChange(soon);
    const sized = new ResizeObserver(soon);
    sized.observe(canvas);
    // Steel and HUD have their own letters.
    const look = new MutationObserver(soon);
    look.observe(document.documentElement, { attributeFilter: ['data-look'] });
    void document.fonts?.ready.then(soon);

    // A sign is pressed as its star is: the map's own canvas takes the press, and
    // its stage hears of it.
    const stage = canvas.parentElement!;
    const under = (event: PointerEvent): string | null => {
      const own = canvas.getBoundingClientRect();
      const [x, y] = [event.clientX - own.left, event.clientY - own.top];
      const reach = event.pointerType === 'touch' ? REACH.touch : REACH.mouse;
      return (
        drawn
          .map((one) => ({ one, far: Math.hypot(one.x - x, one.y - y) }))
          .filter(({ far }) => far < reach)
          .toSorted((one, other) => one.far - other.far)[0]?.one.id64 ?? null
      );
    };
    let down = { x: 0, y: 0 };
    const press = (event: PointerEvent): void => {
      down = { x: event.clientX, y: event.clientY };
    };
    const lift = (event: PointerEvent): void => {
      // The map was turned by it.
      if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5)
        return;
      const hit = under(event);
      // After the map itself has taken the press for another star, or for none.
      if (hit) setTimeout(() => onpick(hit));
    };
    const over = (event: PointerEvent): void => {
      if (event.buttons || event.pointerType === 'touch') return;
      const now = under(event);
      if (now === hover) return;
      hover = now;
      soon();
    };
    stage.addEventListener('pointermove', over);
    stage.addEventListener('pointerdown', press);
    stage.addEventListener('pointerup', lift);
    return () => {
      off();
      if (waits) cancelAnimationFrame(waits);
      sized.disconnect();
      look.disconnect();
      stage.removeEventListener('pointermove', over);
      stage.removeEventListener('pointerdown', press);
      stage.removeEventListener('pointerup', lift);
    };
  });
</script>

<div class="calm" aria-hidden="true"></div>
<canvas bind:this={canvas} aria-hidden="true" data-map-marks></canvas>

<style>
  canvas,
  .calm {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  /* The picked system has our ring and our name. */
  :global(
    .galaxy-map-stage:has(.calm)
      :is(.gm-system-pin, .gm-system-label, .gm-system-ring)
  ) {
    display: none;
  }
  /* The sky a little darker towards its foot, so that the signs stand out. */
  .calm {
    background: var(--map-calm);
  }
</style>
