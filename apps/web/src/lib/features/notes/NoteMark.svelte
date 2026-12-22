<script lang="ts">
  // A quiet mark beside a system that the member has bookmarked or written
  // about: a ribbon, and "Your note" with the note itself on hover or press.
  // Nothing at all for any other system.
  import { Bookmark } from '@lucide/svelte';
  import type { SystemNote } from '$lib/api/client';
  import Term from '$lib/features/explore/Term.svelte';
  import { noteInShort } from './note-words';

  let { note }: { note: SystemNote | undefined } = $props();
</script>

{#if note}
  <span class="note-mark" data-note-mark={note.system_id64}>
    {#if note.bookmarked}<span
        class="ribbon"
        role="img"
        aria-label="Bookmarked"
        title="Bookmarked"
        ><Bookmark aria-hidden="true" size={14} fill="currentColor" /></span
      >{/if}
    {#if note.note}<Term label="Your note" help={noteInShort(note.note)} />{/if}
  </span>
{/if}

<style>
  .note-mark {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    font-weight: 600;
    white-space: nowrap;
  }
  .ribbon {
    display: inline-flex;
  }
</style>
