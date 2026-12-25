<script lang="ts">
  // A player's picture of an entry, with the photographer's name beside it. A
  // press shows it as large as there is. It is asked of our own site, by the
  // cookie of the sign-in. One that does not come leaves nothing behind.
  import type { CodexPicture } from '$lib/api/client';
  import { registerPopout } from '$lib/components/popout-stack';

  let {
    picture,
    alt,
    note,
    onmissing,
  }: {
    picture: CodexPicture;
    /** The species and the colour that are on it. */
    alt: string;
    /** That it shows another colour than the one that is open. */
    note?: string;
    onmissing: () => void;
  } = $props();

  let dialog = $state<HTMLDialogElement>();
  let large = $state(false);
  $effect(() => {
    if (!large || !dialog) return;
    dialog.showModal();
    // It is on top of the panel now, for whoever asks what is.
    return registerPopout(dialog);
  });
</script>

<!-- The credit has a name in it that a stranger chose: only ever as text. -->
<figure data-testid="codex-picture">
  <button
    type="button"
    aria-haspopup="dialog"
    aria-label={`Larger picture: ${alt}${note ? `. ${note}` : ''}`}
    onclick={() => (large = true)}
  >
    <img
      src={picture.url}
      {alt}
      width="640"
      height="360"
      loading="lazy"
      decoding="async"
      onerror={onmissing}
    />
    {#if note}<span class="note">{note}</span>{/if}
  </button>
  <figcaption>{picture.credit}</figcaption>
</figure>

{#if large}
  <dialog
    bind:this={dialog}
    aria-label={alt}
    data-testid="codex-picture-large"
    onclose={() => (large = false)}
    onkeydown={(event) => {
      if (event.key !== 'Escape') return;
      // This one only, and not the panel under it too.
      event.preventDefault();
      dialog?.close();
    }}
    onclick={(event) => {
      // Beside the picture.
      if (event.target === dialog) dialog?.close();
    }}
  >
    <div>
      <img src={picture.url} {alt} width="640" height="360" />
      <p>
        <span>{alt}<small>{picture.credit}</small></span>
        <button
          type="button"
          class="secondary-button"
          onclick={() => dialog?.close()}>Close</button
        >
      </p>
    </div>
  </dialog>
{/if}

<style>
  figure {
    margin: 0 0 0.9rem;
  }
  figure button {
    position: relative;
    display: block;
    width: 100%;
    min-height: 0;
    padding: 0;
    overflow: hidden;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--panel-sunken);
    box-shadow: var(--shadow-screen-flat);
    cursor: zoom-in;
  }
  figure button:hover {
    border-color: var(--neon);
    box-shadow: var(--line-glow);
  }
  figure button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  img {
    display: block;
    width: 100%;
    height: auto;
    aspect-ratio: 16 / 9;
    object-fit: contain;
  }
  .note {
    position: absolute;
    right: 0.5rem;
    bottom: 0.5rem;
    padding: 0.2rem 0.6rem;
    border: 1px solid var(--badge-line);
    border-radius: var(--radius-sm);
    background: var(--badge-face);
    color: var(--badge-text);
    font-size: 0.78rem;
    font-weight: 600;
  }
  figcaption {
    margin-top: 0.3rem;
    color: var(--text-muted);
    font-size: 0.76rem;
    overflow-wrap: anywhere;
  }
  dialog {
    max-width: none;
    margin: auto;
    padding: 0;
    border: 1.5px solid var(--float-line);
    border-radius: var(--radius-main);
    background: var(--float-face);
    box-shadow: var(--shadow-panel);
    color: var(--text);
  }
  dialog::backdrop {
    background: color-mix(in srgb, var(--bg-void) 82%, transparent);
  }
  dialog div {
    /* The copy is 640 wide: not much larger than that. */
    width: min(44rem, calc(100vw - 2rem));
    padding: 0.7rem;
  }
  dialog img {
    max-height: calc(100vh - 9rem);
    border-radius: var(--radius-sm);
    background: var(--panel-sunken);
  }
  dialog p {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    margin: 0.6rem 0 0;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  dialog p button {
    flex: none;
  }
  dialog p span {
    min-width: 0;
  }
  small {
    display: block;
    color: var(--text-muted);
    font-size: 0.78rem;
    font-weight: 450;
  }
</style>
