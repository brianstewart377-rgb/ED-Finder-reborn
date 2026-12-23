<script lang="ts">
  // One press copies a name, a system's above all, so it can be pasted into
  // the game's galaxy map: to plot a route, or to set a carrier's destination.
  // The icon turns to a tick for a moment so the press is seen to have worked.
  //
  // It can sit inside a label or a row that is itself pressed: its press only
  // copies, and does nothing else.
  import { onDestroy } from 'svelte';
  import { Check, Copy, X } from '@lucide/svelte';

  /** How long the tick shows. */
  const SHOWN_MS = 1600;

  let {
    text,
    what = 'system name',
  }: {
    /** Exactly what is copied. */
    text: string;
    /** What it is, for the hint: "Copy the system name". */
    what?: string;
  } = $props();

  let outcome = $state<'idle' | 'copied' | 'failed'>('idle');
  let timer: ReturnType<typeof setTimeout> | null = null;

  async function copy(event: MouseEvent): Promise<void> {
    event.preventDefault();
    event.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
      outcome = 'copied';
    } catch {
      outcome = 'failed';
    }
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      outcome = 'idle';
      timer = null;
    }, SHOWN_MS);
  }

  onDestroy(() => {
    if (timer !== null) clearTimeout(timer);
  });
</script>

<button
  type="button"
  class="copy-text"
  class:copied={outcome === 'copied'}
  class:failed={outcome === 'failed'}
  aria-label={`Copy ${text}`}
  title={outcome === 'copied'
    ? 'Copied'
    : outcome === 'failed'
      ? `Copying did not work here: select the ${what} and copy it by hand`
      : `Copy the ${what}`}
  onclick={(event) => void copy(event)}
  data-testid="copy-text"
>
  {#if outcome === 'copied'}
    <Check size={16} aria-hidden="true" />
  {:else if outcome === 'failed'}
    <X size={16} aria-hidden="true" />
  {:else}
    <Copy size={16} aria-hidden="true" />
  {/if}
</button><span class="copy-said" role="status"
  >{outcome === 'copied'
    ? `Copied ${text}`
    : outcome === 'failed'
      ? 'Copying did not work here'
      : ''}</span
>

<style>
  .copy-text {
    position: relative;
    display: inline-grid;
    place-items: center;
    width: 1.5rem;
    height: 1.5rem;
    margin-left: 0.25rem;
    padding: 0;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text-muted);
    vertical-align: middle;
    cursor: pointer;
  }
  /* What can be pressed is 36 px each way, for a thumb: an edge that is not
     seen and moves nothing. */
  .copy-text::after {
    content: '';
    position: absolute;
    inset: -7px;
  }
  .copy-text:hover,
  .copy-text:focus-visible {
    border-color: var(--accent);
    color: var(--accent);
  }
  .copy-text.copied {
    color: var(--ok);
  }
  .copy-text.failed {
    color: var(--danger);
  }
  /* Said to a screen reader, not shown. */
  .copy-said {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
