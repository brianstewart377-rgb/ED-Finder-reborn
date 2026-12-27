import { figure } from '$lib/words/figures';

/**
 * Why a journal file, or part of one, was left out of an import, in words. The
 * reasons are the importer's own (import-worker.ts, uploader.ts) and the
 * server's (apps/api/src/edfinder_api/journal/ownership.py). They stand after
 * the file's name.
 */
const NO_COMMANDER = 'it does not say which commander it is from';

export const HELD_WORDS = {
  too_many_files: 'only 2,000 files go in one import',
  too_big: 'it is too big',
  unclear_commander: NO_COMMANDER,
  nothing_to_keep: 'there is nothing in it that ED-Finder keeps',
  not_readable: 'it could not be read',
  not_arrived: 'it did not arrive, so import it again',
  commander_not_linked: 'it is from a commander you have not linked',
  mixed_commanders: 'two commanders are in it',
  duplicate_file_name: 'another file with this name is in the same import',
  missing_commander_header: NO_COMMANDER,
  missing_commander_identity: NO_COMMANDER,
  ambiguous_record_order: 'its lines are not in the game’s order',
  previous_import_needs_ownership_review:
    'it came in earlier, and whose it is was not certain then',
  validation_failed: 'it could not be taken in',
} as const;
export type HeldReason = keyof typeof HELD_WORDS;

/** Of a file that came in all but some lines: those that are not whole. */
export const linesNotRead = (lines: number): string =>
  `${lines === 1 ? '1 line' : `${figure(lines)} lines`} of it could not be read. The rest is in.`;

export const heldWords = (reason: string): string =>
  HELD_WORDS[reason as HeldReason] ??
  (reason.includes(' ') ? reason : HELD_WORDS.validation_failed);

/** Every file was left out: how many for each reason. */
export function heldInAll(held: readonly { reason: string }[]): string {
  if (held.length === 0) return 'None of these is a journal of the game.';
  const counts = new Map<string, number>();
  for (const { reason } of held)
    counts.set(heldWords(reason), (counts.get(heldWords(reason)) ?? 0) + 1);
  return [...counts]
    .map(
      ([words, count]) =>
        `${count === 1 ? '1 file' : `${figure(count)} files`}: ${words}.`,
    )
    .join(' ');
}
