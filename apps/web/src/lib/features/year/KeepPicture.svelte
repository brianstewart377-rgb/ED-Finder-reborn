<script lang="ts">
  // "A picture to keep": what it looks like, whether their name is on it, and
  // the key that saves it. It is drawn here and goes nowhere by itself.
  import type { JournalYear } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import SidePanel from '$lib/components/SidePanel.svelte';
  import { look } from '$lib/persistence/stores';
  import { periodName } from './year';
  import { coloursNow, type Mark } from './year-map';
  import { drawPicture, fileName, PICTURE } from './year-picture';

  let {
    told,
    marks,
    open,
    onclose,
  }: {
    told: JournalYear;
    marks: readonly Mark[];
    open: boolean;
    onclose: () => void;
  } = $props();

  let canvas = $state<HTMLCanvasElement>();
  let named = $state(false);
  let trouble = $state(false);
  const who = $derived(
    told.commanders
      .filter(
        ({ commander_id: id }) =>
          !told.commander_id || told.commander_id === id,
      )
      .map(({ name }) => name)
      .join(' and '),
  );

  $effect(() => {
    void $look;
    if (!open || !canvas) return;
    const [picture, whose] = [canvas, named ? who : null];
    const [year, spots] = [told, marks];
    const paint = () => drawPicture(picture, year, coloursNow(), spots, whose);
    const frame = requestAnimationFrame(paint);
    // With the site's own letters, once they are there.
    void document.fonts?.ready.then(paint);
    return () => cancelAnimationFrame(frame);
  });

  async function save(): Promise<void> {
    const file = await new Promise<Blob | null>((resolve) =>
      canvas ? canvas.toBlob(resolve, 'image/png') : resolve(null),
    );
    trouble = !file;
    if (!file) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = fileName(told);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  }
</script>

<SidePanel
  id="year-picture"
  heading="A picture to keep"
  width="wide"
  {open}
  {onclose}
>
  <div
    role="img"
    aria-label={`Your ${periodName(told.period)}: the map and the figures of this page, without what was paid`}
  >
    <canvas bind:this={canvas} width={PICTURE.width} height={PICTURE.height}
    ></canvas>
  </div>
  <label>
    <input type="checkbox" bind:checked={named} />
    <span>With the name: {who}</span>
  </label>
  <p>
    Saved on this device only, in the look you have on. What you were paid is
    not on it.
  </p>
  <Key kind="main" onclick={() => void save()}>Save picture</Key>
  {#if trouble}<p role="alert">This browser could not make the picture.</p>{/if}
</SidePanel>

<style>
  canvas {
    display: block;
    width: 100%;
    height: auto;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
  }
  label {
    display: flex;
    align-items: baseline;
    gap: 0.6rem;
    margin: 0.9rem 0 0;
  }
  p {
    margin: 0.7rem 0 0.9rem;
    color: var(--text-muted);
    font-size: 0.85rem;
  }
</style>
