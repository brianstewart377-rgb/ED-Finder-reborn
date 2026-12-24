// What is said of a note in a few words.
import { LANGUAGE } from '$lib/words/figures';
import { thisMinute } from '$lib/words/this-minute';

const DAY: Intl.DateTimeFormatOptions = {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
};

/** "14:02" today, "3 Dec 2026" before. */
export function whenInWords(stamp: string, now = thisMinute()): string {
  const when = new Date(stamp);
  if (Number.isNaN(when.getTime())) return 'before';
  return when.toDateString() === now.toDateString()
    ? when.toLocaleTimeString(LANGUAGE, { hour: '2-digit', minute: '2-digit' })
    : when.toLocaleDateString(LANGUAGE, DAY);
}

/** The start of a note on one line, for a mark's explanation. */
export function noteInShort(note: string, most = 280): string {
  const line = note
    .split('\n')
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' · ');
  const letters = [...line];
  return letters.length > most
    ? `${letters.slice(0, most).join('').trimEnd()}…`
    : line;
}
