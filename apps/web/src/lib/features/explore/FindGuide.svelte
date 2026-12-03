<script lang="ts">
  import {
    isTopmostPopout,
    registerPopout,
  } from '$lib/components/popout-stack';
  import { HOW_TO_READ } from './economy-words';

  // "How to read a result", over the page. It opens by itself the first
  // time someone uses Find by economy, and after that from its button. Shut
  // by its button, by Escape or by a click beside it; the keyboard stays
  // inside it while it is open, and goes back where it was when it shuts.
  let {
    intro,
    onclose,
  }: {
    /** What each result names, for the search on screen. */
    intro: string;
    onclose: () => void;
  } = $props();

  const id = $props.id();
  let dialog = $state<HTMLDivElement>();
  let returnFocus: HTMLElement | null = null;

  function close(): void {
    onclose();
    const target = returnFocus;
    returnFocus = null;
    if (target?.isConnected) target.focus({ preventScroll: true });
  }

  function keydown(event: KeyboardEvent): void {
    if (!dialog || !isTopmostPopout(dialog)) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
      return;
    }
    if (event.key !== 'Tab') return;
    // Its one button is the only place for the keyboard to go.
    event.preventDefault();
    dialog.querySelector<HTMLElement>('button')?.focus();
  }

  $effect(() => {
    returnFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    // Its button has the keyboard, but the guide stays at its top: on a
    // phone, moving to the button would scroll its first lines away.
    queueMicrotask(() =>
      dialog
        ?.querySelector<HTMLElement>('button')
        ?.focus({ preventScroll: true }),
    );
    return () => {
      const target = returnFocus;
      returnFocus = null;
      if (target?.isConnected) target.focus({ preventScroll: true });
    };
  });

  $effect(() => {
    if (!dialog) return;
    return registerPopout(dialog);
  });
</script>

<svelte:window onkeydown={keydown} />

<div
  class="guide-backdrop"
  role="presentation"
  onclick={(event) => {
    if (event.target === event.currentTarget) close();
  }}
>
  <div
    bind:this={dialog}
    class="guide"
    role="dialog"
    aria-modal="true"
    aria-labelledby={`${id}-title`}
    tabindex="-1"
    data-find-guide
  >
    <h2 id={`${id}-title`}>How to read a result</h2>
    <p class="intro">{intro}</p>
    <ul>
      {#each HOW_TO_READ as point (point.lead)}
        <li><strong>{point.lead}</strong> {point.words}</li>
      {/each}
    </ul>
    <p class="again">
      It can be opened again from "How to read a result" above the list.
    </p>
    <button type="button" class="primary-button" onclick={close}>Got it</button>
  </div>
</div>

<style>
  .guide-backdrop {
    position: fixed;
    z-index: 90;
    inset: 0;
    display: grid;
    place-items: center;
    padding: 1rem;
    background: color-mix(in srgb, var(--bg-void) 65%, transparent);
  }
  .guide {
    display: grid;
    gap: 0.75rem;
    width: min(36rem, 100%);
    max-height: calc(100dvh - 2rem);
    overflow-y: auto;
    padding: 1.25rem 1.4rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--panel);
    background-image: var(--panel-gloss);
    box-shadow: var(--shadow-panel), var(--line-glow);
    font-size: 0.9rem;
    line-height: 1.5;
  }
  .guide:focus {
    outline: none;
  }
  h2 {
    margin: 0;
    font-size: 1.2rem;
  }
  p,
  ul {
    margin: 0;
  }
  ul {
    display: grid;
    gap: 0.5rem;
    padding-left: 1.1rem;
  }
  strong {
    color: var(--neon-hi);
  }
  .intro,
  .again {
    color: var(--text-muted);
  }
  .again {
    font-size: 0.8rem;
  }
  button {
    justify-self: end;
  }
</style>
