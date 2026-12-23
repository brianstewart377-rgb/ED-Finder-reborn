// The news a member has put away, on their account: a finished build, which
// Haul and the front page both tell of, and the front page's own box. Put away
// in one place or on one device, it is gone from all of them.
import { derived } from 'svelte/store';
import { PERSISTENCE_KEYS } from '$lib/persistence/storage';
import { createAccountMarks } from './account-marks';

const FINISHED = 'finished.';

export const newsMarks = createAccountMarks({
  kinds: ['news'],
  key: PERSISTENCE_KEYS.newsMarks,
  // Only a member is told any: there is nothing to keep without an account.
  before: { read: () => ({}), write: () => {} },
});

/** What has been put away. */
export const newsPutAway = derived(
  newsMarks,
  ({ marks }): ReadonlySet<string> => new Set(Object.keys(marks.news ?? {})),
);
/** The finished builds among it, by market number. */
export const finishedPutAway = derived(
  newsPutAway,
  (all): ReadonlySet<number> =>
    new Set(
      [...all]
        .filter((thing) => thing.startsWith(FINISHED))
        .map((thing) => Number(thing.slice(FINISHED.length))),
    ),
);

export const finishedNews = (market: number): string => `${FINISHED}${market}`;

const mark = (things: readonly string[], away: boolean): Promise<void> =>
  newsMarks.mark(
    things.map((thing) => ({
      kind: 'news',
      thing,
      mark: away ? 'seen' : null,
    })),
  );
export const putNewsAway = (things: readonly string[]) => mark(things, true);
/** A finished build that is not finished after all: it is news again when it
 * is. */
export const tellAgain = (markets: readonly number[]) =>
  mark(markets.map(finishedNews), false);
