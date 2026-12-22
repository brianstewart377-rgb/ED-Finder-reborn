<script lang="ts">
  // Bookmarks a system on the member's account, or takes the bookmark off. Its
  // sign is a ribbon: a star is what Build's cards use to come first there.
  import { Bookmark } from '@lucide/svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import type { Id64 } from '$lib/domain/id64';
  import type { createMyNotes } from './my-notes.svelte';

  let {
    id64,
    name,
    notes,
    class: more,
  }: {
    id64: Id64;
    name: string;
    notes: ReturnType<typeof createMyNotes>;
    class?: string;
  } = $props();
  const on = $derived(notes.of(id64)?.bookmarked === true);
</script>

<Key
  class={['bookmark-key', { on }, more]}
  aria-label={`${on ? 'Bookmarked' : 'Bookmark'} ${name}`}
  aria-pressed={on}
  title={on ? 'Take the bookmark off' : undefined}
  data-bookmark={id64}
  disabled={notes.state !== 'ready' || notes.busy}
  onclick={() => void notes.bookmark(id64, !on)}
>
  {#snippet icon()}<Bookmark
      aria-hidden="true"
      size={15}
      fill={on ? 'currentColor' : 'none'}
    />{/snippet}
  {on ? 'Bookmarked' : 'Bookmark'}
</Key>
