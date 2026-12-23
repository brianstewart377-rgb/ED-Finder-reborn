// The signed-in member's own notes and bookmarks on systems. Offered to the
// app through ./client, like everything in this folder.
import { parseId64, type Id64 } from '@ed-finder/api-client/id64';
import type { SystemNote as SystemNoteAnswer } from './generated/types.gen';
import {
  addSystemBookmarks as addBookmarks,
  getSystemNotes as getNotes,
  putSystemBookmark,
  putSystemNote,
} from './generated/sdk.gen';
import { SHOWN_FOR } from './shown-for';

/** The longest note, and the most systems at once: the API's own limits. */
export const NOTE_MAX = 4000;
export const NOTED_SYSTEMS_MAX = 2000;

export type SystemNote = Omit<SystemNoteAnswer, 'system_id64'> & {
  system_id64: Id64;
};
export interface SystemNoteSaved {
  /** False: another text has been kept since, and nothing was written. */
  saved: boolean;
  /** What is kept now; null for neither a note nor a bookmark. */
  now: SystemNote | null;
}

const noteFrom = (answer: SystemNoteAnswer): SystemNote => ({
  ...answer,
  system_id64: parseId64(answer.system_id64),
});
const at = (id64: Id64) => ({
  system_id64: parseId64(id64) as unknown as number,
});

/** All of them, the last changed first; null when the site has no place for
 *  them yet. */
export const getSystemNotes = async (
  signal?: AbortSignal,
): Promise<readonly SystemNote[] | null> => {
  const { data } = await getNotes({ throwOnError: true, signal });
  return data.ready ? data.notes.map(noteFrom) : null;
};

/** Keep a note that was changed from `was`, on the account of the member who
 *  wrote it: a note not saved yet can be tried again when somebody else has
 *  signed in in this browser, and is refused then. It still goes when the page
 *  is being closed. */
export const saveSystemNote = async (
  account: string,
  id64: Id64,
  note: string,
  was: string,
): Promise<SystemNoteSaved> => {
  const { data } = await putSystemNote({
    path: at(id64),
    body: { note, was },
    headers: { [SHOWN_FOR]: account },
    throwOnError: true,
    keepalive: true,
  });
  return { saved: data.saved, now: data.now ? noteFrom(data.now) : null };
};

export const setSystemBookmark = async (
  id64: Id64,
  bookmarked: boolean,
): Promise<SystemNote | null> => {
  const { data } = await putSystemBookmark({
    path: at(id64),
    body: { bookmarked },
    throwOnError: true,
  });
  return data.now ? noteFrom(data.now) : null;
};

/** Bookmark many at once. The ones there was no room for are given back. */
export const addSystemBookmarks = async (
  systems: readonly Id64[],
): Promise<{ leftOut: Id64[] }> => {
  const { data } = await addBookmarks({
    body: { systems: [...systems] },
    throwOnError: true,
  });
  return { leftOut: data.left_out.map((one) => parseId64(one)) };
};
