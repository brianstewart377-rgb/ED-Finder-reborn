<script lang="ts" module>
  export interface Question {
    /** The question itself, short: "Remove step 4?" */
    title: string;
    /** What comes of it, where that is not plain. */
    words?: string;
    /** What the key does, in words: never "OK" or "Yes". */
    yes: string;
    /** The way back. */
    no?: string;
    /** It takes something away that does not come back. */
    danger?: boolean;
  }
</script>

<script lang="ts">
  // A question that has to be answered before anything else, in the site's own
  // look. Opened by ask() (ask.ts), which waits for the answer. Escape, and a
  // press beside it, are "no", and the keyboard starts on that key.
  import { registerPopout } from '$lib/components/popout-stack';
  import Key from './Key.svelte';

  let {
    title,
    words,
    yes,
    no = 'Keep it',
    danger = false,
    onanswer,
  }: Question & { onanswer: (answer: boolean) => void } = $props();

  const uid = $props.id();
  let box = $state<HTMLDialogElement>();
  let agreed = false;
  $effect(() => {
    const dialog = box;
    if (!dialog) return;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-ask="no"]')?.focus();
    return registerPopout(dialog);
  });
  function answer(said: boolean): void {
    agreed = said;
    box?.close();
  }
</script>

<dialog
  bind:this={box}
  class="kit-ask cut-main"
  aria-labelledby={`${uid}-title`}
  aria-describedby={words ? `${uid}-words` : undefined}
  data-testid="ask"
  onclose={() => onanswer(agreed)}
  onkeydown={(event) => {
    // Escape shuts this, and not the panel under it; and no key of the page's
    // own, an Undo say, is heard while it asks.
    event.stopPropagation();
    if (event.key !== 'Escape') return;
    event.preventDefault();
    answer(false);
  }}
  onclick={(event) => {
    if (event.target === box) answer(false);
  }}
>
  <div>
    <h2 id={`${uid}-title`}>{title}</h2>
    {#if words}<p id={`${uid}-words`}>{words}</p>{/if}
    <div class="keys">
      <Key data-ask="no" onclick={() => answer(false)}>{no}</Key>
      <Key
        kind={danger ? 'danger' : 'main'}
        data-ask="yes"
        onclick={() => answer(true)}>{yes}</Key
      >
    </div>
  </div>
</dialog>

<style>
  .kit-ask {
    width: min(27rem, calc(100vw - 1.5rem));
    max-width: none;
    margin: auto;
    padding: 0;
    border: 1.5px solid var(--float-line);
    border-radius: var(--radius-float);
    background: var(--float-face);
    box-shadow: var(--shadow-panel);
    color: var(--text);
  }
  .kit-ask::backdrop {
    background: var(--bg-void);
    opacity: 0.6;
  }
  .kit-ask > div {
    padding: 1.1rem 1.25rem 1.2rem;
  }
  h2 {
    margin: 0;
    color: var(--heading);
    font-family: var(--font-hud);
    font-size: 1.25rem;
    line-height: 1.25;
    overflow-wrap: anywhere;
  }
  p {
    margin: 0.5rem 0 0;
    font-size: 0.92rem;
    line-height: 1.5;
    overflow-wrap: anywhere;
  }
  .keys {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.6rem;
    margin-top: 1.1rem;
  }
  .keys :global(.kit-key) {
    min-height: 2.65rem;
    font-size: 0.92rem;
  }
</style>
