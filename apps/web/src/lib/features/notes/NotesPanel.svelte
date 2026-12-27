<script lang="ts">
  // "Your notes" on a system's page: the bookmark, and a text that saves by
  // itself. Only the member sees it. A text changed in another tab or on
  // another device is never written over: both are shown, and they choose.
  import { counted } from '$lib/words/figures';
  import { untrack } from 'svelte';
  import { NOTE_MAX } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import type { Id64 } from '$lib/domain/id64';
  import BookmarkKey from './BookmarkKey.svelte';
  import { createMyNotes, noteTrouble } from './my-notes.svelte';
  import { noteEditor } from './note-editor.svelte';
  import { whenInWords } from './note-words';

  let { id64, name }: { id64: Id64; name: string } = $props();

  const uid = $props.id();
  const notes = createMyNotes();
  const row = $derived(notes.of(id64));
  const open = $derived(notes.state === 'ready');
  // Another system, or another member, is another editor.
  const key = $derived(open ? `${notes.accountId}:${id64}` : null);
  const editor = $derived.by(() => {
    const whose = key;
    if (whose === null) return null;
    // One editor for as long as the panel shows this note: what the site says
    // of it later is told to it below.
    return untrack(() =>
      noteEditor(whose, row?.note ?? '', notes.saver(id64), noteTrouble),
    );
  });
  $effect(() => {
    const kept = row?.note ?? '';
    untrack(() => editor?.heard(kept));
  });
  $effect(() => {
    // Leaving the page, or for another system: what was typed goes now.
    const leaving = editor;
    return () => void leaving?.save();
  });

  const near = $derived(editor !== null && editor.text.length > NOTE_MAX - 200);
  const status = $derived.by((): string => {
    if (!editor || editor.other !== null) return '';
    if (editor.saving) return 'Saving…';
    if (editor.unsaved)
      return editor.trouble ? `Not saved. ${editor.trouble}` : 'Not saved yet';
    if (editor.savedAt) return `Saved ${whenInWords(editor.savedAt)}`;
    return row ? `Last changed ${whenInWords(row.changed_at)}` : '';
  });

  function leavingTheSite(event: BeforeUnloadEvent): void {
    if (!editor) return;
    if (editor.wouldBeLost) event.preventDefault();
    else void editor.save();
  }
  const hidden = (): void => {
    if (document.visibilityState === 'hidden') void editor?.save();
  };
</script>

<svelte:window onbeforeunload={leavingTheSite} />
<svelte:document onvisibilitychange={hidden} />

{#if notes.state !== 'signed-out'}
  <section class="kit-panel your-notes" aria-labelledby={uid} data-your-notes>
    <header>
      <h2 id={uid}>Your notes</h2>
      {#if notes.onAccount}<BookmarkKey {id64} {name} {notes} />{/if}
    </header>
    {#if notes.state === 'not-ready'}
      <p>Notes and bookmarks are not ready on this site yet.</p>
    {:else if notes.state === 'error'}
      <p role="alert">Your notes could not be read just now.</p>
      <Key onclick={() => void notes.retry()}>Try again</Key>
    {:else}
      <!-- The same words, unseen behind the box, make it as tall as they are:
           not every browser does that for a box by itself. -->
      <div class="box" data-words={`${editor?.text ?? ''} `}>
        <textarea
          aria-labelledby={uid}
          aria-describedby={`${uid}-about`}
          rows="3"
          maxlength={NOTE_MAX}
          placeholder={open
            ? 'What do you want to remember about this system?'
            : 'Reading your notes…'}
          disabled={!open}
          value={editor?.text ?? ''}
          oninput={(event) => editor?.type(event.currentTarget.value)}
          onblur={() => void editor?.save()}></textarea>
      </div>
      {#if editor && editor.other !== null}
        <div class="changed" role="alert" data-note-changed>
          <p>
            <strong
              >{editor.other
                ? 'This note was changed in another tab or on another device.'
                : 'This note was removed in another tab or on another device.'}</strong
            >
            Yours above is not saved yet.{editor.other
              ? ' The other one says:'
              : ''}
          </p>
          {#if editor.other}<blockquote>{editor.other}</blockquote>{/if}
          <div class="choose">
            {#if editor.other}
              <Key
                kind="main"
                disabled={editor.both.length > NOTE_MAX}
                title={editor.both.length > NOTE_MAX
                  ? 'Together they are too long for one note.'
                  : undefined}
                onclick={() => void editor.keepBoth()}>Keep both</Key
              >
            {/if}
            <Key onclick={() => void editor.keepMine()}>Keep mine</Key>
            <Key onclick={() => editor.keepOther()}
              >{editor.other ? 'Keep the other' : 'Leave it removed'}</Key
            >
          </div>
        </div>
      {/if}
      <p class="under">
        <span id={`${uid}-about`}>Only you see this. It saves by itself.</span>
        {#if near && editor}
          <span>{counted(NOTE_MAX - editor.text.length, 'character')} left</span
          >
        {/if}
        <span class="status" role="status" data-note-status
          >{status}{#if editor?.trouble && editor.unsaved && !editor.saving}
            <button type="button" onclick={() => void editor.save()}
              >Try again</button
            >{/if}</span
        >
      </p>
    {/if}
    {#if notes.error}<p role="alert">
        The bookmark was not changed. {notes.error}
      </p>{/if}
  </section>
{/if}

<style>
  .your-notes {
    display: grid;
    gap: 0.55rem;
    min-width: 0;
    padding: 0.8rem 1rem 0.9rem;
    font-size: 0.9rem;
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem 1rem;
  }
  h2,
  p {
    margin: 0;
  }
  h2 {
    font-size: 1.25rem;
    line-height: 1.15;
  }
  /* As tall as what is in it, up to a point. */
  .box {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }
  .box::after,
  textarea {
    grid-area: 1 / 1;
    min-height: 6rem;
    max-height: 22rem;
    padding: 0.6rem 0.75rem;
    font: inherit;
    font-size: 0.95rem;
    line-height: 1.5;
    overflow-wrap: anywhere;
  }
  .box::after {
    content: attr(data-words);
    overflow: hidden;
    border: 1.5px solid transparent;
    white-space: pre-wrap;
    visibility: hidden;
  }
  textarea {
    width: 100%;
    resize: vertical;
  }
  .under {
    display: flex;
    flex-wrap: wrap;
    gap: 0.2rem 1rem;
    min-height: 1.2rem;
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  .status {
    margin-left: auto;
  }
  .status button {
    padding: 0;
    border: 0;
    background: none;
    color: var(--neon-hi);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 0.2em;
    cursor: pointer;
  }
  .changed {
    display: grid;
    gap: 0.55rem;
    padding: 0.7rem 0.8rem 0.8rem;
    border: 1.5px solid var(--warn);
    border-radius: var(--radius);
    background: var(--well-face);
  }
  /* A question to answer, not a failure: only its first line stands out. */
  .changed :is(p, blockquote) {
    color: var(--text);
  }
  .changed p > strong {
    color: var(--warn);
  }
  blockquote {
    max-height: 12rem;
    margin: 0;
    padding-left: 0.75rem;
    border-left: 3px solid var(--line);
    overflow-y: auto;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
  .choose {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
</style>
