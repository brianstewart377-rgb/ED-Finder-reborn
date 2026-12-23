// What the member's own journals say of a body, in words: what they did there,
// and who was there first.
import { LANGUAGE } from '$lib/words/figures';
import type {
  JournalBodyDone,
  JournalBodyFact,
  JournalBodyFirsts,
} from '$lib/api/client';

export const NOT_IN_JOURNALS = 'Not in the journals you have uploaded';

const FACTS = [
  { key: 'discovered', done: 'discovered', doing: 'discover' },
  { key: 'mapped', done: 'mapped', doing: 'map' },
  { key: 'walked', done: 'walked on', doing: 'walk on' },
] as const;

/** The body's own lines: by the game's number for it, else by its full name. */
export function firstsOf(
  bodies: readonly JournalBodyFirsts[],
  body: { id: number | null; name: string },
): JournalBodyFirsts | null {
  return (
    bodies.find((line) =>
      body.id === null
        ? line.body_name === body.name
        : line.frontier_body_id === String(body.id),
    ) ?? null
  );
}

/** The quiet mark in the list of bodies: `First: mapped · Before you:
 *  discovered`. Null when there is nothing to say of either. */
export function firstsMark(firsts: JournalBodyFirsts): string | null {
  const those = (state: JournalBodyFact['state']) =>
    FACTS.filter(({ key }) => firsts[key]?.state === state).map(
      ({ done }) => done,
    );
  const first = those('first');
  const already = those('already');
  const parts = [
    first.length ? `First: ${first.join(', ')}` : null,
    already.length ? `Before you: ${already.join(', ')}` : null,
  ].filter((part) => part !== null);
  return parts.length ? parts.join(' · ') : null;
}

/** What the member did there: `Scanned, mapped`. Null when the journals show
 *  none of it, which is never written as a "no". */
export function doneMark(done: JournalBodyDone): string | null {
  const words = [
    done.scanned && 'scanned',
    done.mapped && 'mapped',
    done.landed && 'landed on',
    done.sampled.length > 0 && 'sampled',
  ].filter((word) => word !== false);
  return words.length ? `You: ${words.join(', ')}` : null;
}

const day = new Intl.DateTimeFormat(LANGUAGE, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

const inARow = (words: string[]): string =>
  words.length < 2
    ? words.join('')
    : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;

/** What the member did there in full, for the chosen body. */
export function doneInWords(done: JournalBodyDone): string[] {
  const words = [
    done.scanned && 'scanned',
    done.mapped && 'mapped',
    done.landed && 'landed on',
  ].filter((word) => word !== false);
  return [
    ...(words.length ? [`You ${inARow(words)} it.`] : []),
    ...(done.sampled.length
      ? [`Samples finished: ${inARow(done.sampled)}.`]
      : []),
  ];
}

/** Who was first in full, for the chosen body, with the day of the scan that says
 *  so. What a scan does not say is never read as "no". */
export function firstsInWords(
  firsts: JournalBodyFirsts,
  landable: boolean | null,
): string[] {
  const sentences: string[] = [];
  for (const state of ['first', 'already', 'nobody_yet'] as const) {
    // One sentence for each day: nearly always one, for all come from one scan.
    const byDay = new Map<string, Array<(typeof FACTS)[number]>>();
    for (const fact of FACTS) {
      const said = firsts[fact.key];
      if (said?.state !== state) continue;
      const when = day.format(new Date(said.scanned_at));
      byDay.set(when, [...(byDay.get(when) ?? []), fact]);
    }
    for (const [when, facts] of byDay) {
      const done = facts.map((fact) => fact.done);
      if (state === 'first')
        sentences.push(
          `You were first to ${inARow(facts.map((fact) => fact.doing))} it (scanned ${when}).`,
        );
      else if (state === 'already')
        sentences.push(
          `Already ${inARow(done)} when you scanned it (${when}).`,
        );
      else
        sentences.push(
          `Not yet ${inARow(done)} when you scanned it (${when}).`,
        );
    }
  }
  if (!firsts.walked && landable)
    sentences.push('Not known: whether anyone had walked on it before you.');
  if (!sentences.length) sentences.push('Not known: who was here first.');
  return sentences;
}
