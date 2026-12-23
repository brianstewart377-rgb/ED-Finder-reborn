// Which saved system has been claimed or settled since it was saved. The site
// knows how a system stands now and not how it stood before, so each browser
// keeps the day it last saw each saved one free.
import { untrack } from 'svelte';
import { fromStore } from 'svelte/store';
import type { SystemClaimState } from '$lib/api/client';
import type { Id64 } from '$lib/domain/id64';
import { savedFree } from '$lib/persistence/saved-free';

export function createSavedFree(
  /** Every saved system; null while the list is on its way. */
  saved: () => readonly Id64[] | null,
  state: (id64: string) => SystemClaimState | null | undefined,
  now: () => number = Date.now,
) {
  savedFree.hydrate();
  const kept = fromStore(savedFree);
  $effect(() => {
    const systems = saved();
    if (!systems) return;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- read once, never changed
    const today = new Date(now()).toISOString().slice(0, 10);
    const free = systems.filter((id) => state(id)?.status === 'free');
    untrack(() => {
      // Read again, as another tab may have added to it.
      const before = savedFree.read().value;
      const next: Record<string, string> = {};
      // One that is saved no more is forgotten: saved again, it starts afresh.
      for (const id of systems) if (before[id]) next[id] = before[id];
      for (const id of free) next[id] = today;
      if (JSON.stringify(next) !== JSON.stringify(before)) savedFree.set(next);
    });
  });
  /** The day it was last seen free, or null when it never was. */
  return (id64: string): string | null => kept.current.value[id64] ?? null;
}
