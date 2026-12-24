// The site that says what has changed, for the tests of pages that are left open.
// With the beat on the page, `getChanges` answers with `fakeChanges.answer`;
// without it, `say` is what the next beat would bring.
import type { Changes } from './changes';
import { begin, forget, hear, type Kind } from './pulse';

let now: Changes = { start: 'the first start', counts: {} };
let account = '';

export const fakeChanges = {
  /** For each test: this member has just opened the page. */
  begin(whose = 'the member'): void {
    account = whose;
    now = { start: 'the first start', counts: {} };
    forget();
    begin(account, now);
  },
  answer: async (): Promise<Changes> => now,
  /** Something of these kinds has been written. */
  tell(...kinds: readonly Kind[]): void {
    const counts = { ...now.counts };
    for (const kind of kinds) counts[kind] = (counts[kind] ?? 0) + 1;
    now = { ...now, counts };
  },
  /** And the page hears of it. */
  say(...kinds: readonly Kind[]): void {
    this.tell(...kinds);
    hear(account, now);
  },
  /** The API is started anew: its counters begin at nothing. */
  startAnew(start: string): void {
    now = { start, counts: {} };
  },
};
