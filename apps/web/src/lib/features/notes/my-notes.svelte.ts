// The signed-in member's own notes and bookmarks on systems, for every page
// that shows or changes them: one answer from the site, asked for once and
// kept in step here. Signed out, nothing is asked.
//
// Keyed by the account, so a sign-out or a switch of account never shows
// another's.
import { ApiError } from '@ed-finder/api-client/core';
import { createQuery, useQueryClient } from '@tanstack/svelte-query';
import { fromStore } from 'svelte/store';
import {
  addSystemBookmarks,
  getSystemNotes,
  NOTED_SYSTEMS_MAX,
  saveSystemNote,
  setSystemBookmark,
  type SystemNote,
} from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import { whileOpen } from '$lib/api/while-open';
import { auth } from '$lib/auth/auth';
import type { Id64 } from '$lib/domain/id64';
import type { Saved } from './note-editor.svelte';
import { inItsWords } from '$lib/api/in-its-words';

/** What went wrong, in words; `again` when trying once more may help. */
export function noteTrouble(error: unknown): { words: string; again: boolean } {
  const status = error instanceof ApiError ? error.status : 0;
  if (status === 401)
    return { words: 'You are no longer signed in.', again: false };
  if (status === 403 || status === 409 || status === 503) {
    const said = inItsWords(error);
    if (said) return { words: said, again: status === 503 };
  }
  return {
    words: 'The site did not answer.',
    again: status === 0 || status === 429 || status >= 500,
  };
}

export function createMyNotes(
  /** Whether they are needed: nothing is asked for before. */
  wanted: () => boolean = () => true,
) {
  const client = useQueryClient();
  const session = fromStore(auth);
  const accountId = $derived(
    session.current.loading ? null : (session.current.user?.account_id ?? null),
  );
  const answer = createQuery(() => ({
    queryKey: queryKeys.systemNotes(accountId ?? ''),
    queryFn: ({ signal }: { signal: AbortSignal }) => getSystemNotes(signal),
    enabled: accountId !== null && wanted(),
    // The same note may be changed in another tab, or on the phone.
    ...whileOpen({ notes: 0 }),
    retry: 0,
  }));
  // Never what was read before, once the sign-in has ended.
  const signedOutSince = $derived(
    answer.error instanceof ApiError && answer.error.status === 401,
  );
  const notes = $derived(
    accountId === null || signedOutSince ? null : (answer.data ?? null),
  );
  const bySystem = $derived(
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- made anew from the list, never changed
    new Map((notes ?? []).map((note) => [note.system_id64, note])),
  );
  const state = $derived.by(
    (): 'signed-out' | 'loading' | 'error' | 'not-ready' | 'ready' => {
      if (accountId === null) return 'signed-out';
      if (notes) return 'ready';
      if (answer.isError) return 'error';
      return answer.data === null ? 'not-ready' : 'loading';
    },
  );
  let busy = $state(false);
  let error = $state<string | null>(null);

  /** What the site says is there now for one system, put in the list. */
  async function heard(
    account: string,
    id64: Id64,
    now: SystemNote | null,
  ): Promise<void> {
    const queryKey = queryKeys.systemNotes(account);
    // An answer already on its way was asked for before this change.
    await client.cancelQueries({ queryKey });
    client.setQueryData<readonly SystemNote[] | null>(queryKey, (before) =>
      before
        ? [
            ...(now ? [now] : []),
            ...before.filter((one) => one.system_id64 !== id64),
          ]
        : before,
    );
  }

  /** Do one thing at a time, and say when it did not work. */
  async function change(work: (account: string) => Promise<void>) {
    if (busy || accountId === null) return false;
    busy = true;
    error = null;
    try {
      await work(accountId);
      return true;
    } catch (caught) {
      error = noteTrouble(caught).words;
      return false;
    } finally {
      busy = false;
    }
  }

  return {
    get state() {
      return state;
    },
    /** Whether bookmarks are kept on the account here: signed in, and the site
     *  has a place for them. True while the list is still on its way. */
    get onAccount() {
      return state === 'ready' || state === 'loading' || state === 'error';
    },
    /** The last changed first. */
    get notes(): readonly SystemNote[] {
      return notes ?? [];
    },
    of: (id64: string): SystemNote | undefined => bySystem.get(id64 as Id64),
    get accountId() {
      return accountId;
    },
    get busy() {
      return busy;
    },
    /** Why the last bookmark could not be changed. */
    get error() {
      return error;
    },
    retry: () => answer.refetch(),
    bookmark: (id64: Id64, bookmarked: boolean) =>
      change(async (account) =>
        heard(account, id64, await setSystemBookmark(id64, bookmarked)),
      ),
    /** Bookmark many at once; the ones there was no room for, or null when it
     *  did not work. */
    async bring(systems: readonly Id64[]): Promise<Id64[] | null> {
      const now = systems.slice(0, NOTED_SYSTEMS_MAX);
      let leftOut: Id64[] = [];
      const done = await change(async (account) => {
        leftOut = (await addSystemBookmarks(now)).leftOut;
        await client.invalidateQueries({
          queryKey: queryKeys.systemNotes(account),
        });
      });
      return done ? [...leftOut, ...systems.slice(NOTED_SYSTEMS_MAX)] : null;
    },
    /** How the note editor saves one system's note. */
    saver(id64: Id64): (text: string, was: string) => Promise<Saved> {
      const account = accountId ?? '';
      return async (text, was) => {
        const { saved, now } = await saveSystemNote(account, id64, text, was);
        await heard(account, id64, now);
        return { saved, kept: now?.note ?? '', at: now?.changed_at ?? null };
      };
    },
  };
}
