import { describe, expect, it } from 'vitest';
import type { JournalBodyFirsts } from '$lib/api/client';
import {
  doneInWords,
  doneMark,
  firstsInWords,
  firstsMark,
  firstsOf,
} from './journal-firsts';

// As the API answers for the real scan in tests/fixtures/eddn_bodies (the
// answer is checked there: tests/test_journal_fields.py). That line is from
// before the game wrote who had walked on a body.
const scanned_at = '2023-03-25T15:50:57+00:00';
const real: JournalBodyFirsts = {
  frontier_body_id: '13',
  body_name: 'Flyae Drye HT-X b48-1 A 4',
  discovered: { state: 'already', scanned_at },
  mapped: { state: 'nobody_yet', scanned_at },
  walked: null,
  done: { scanned: true, mapped: false, landed: false, sampled: [] },
};
const first = { state: 'first', scanned_at } as const;
const already = { state: 'already', scanned_at } as const;

describe('what you did at a body, by your own journals', () => {
  const all = {
    scanned: true,
    mapped: true,
    landed: true,
    // Two species real scans name (tests/fixtures/eddn_bodies).
    sampled: ['Ostrinum Brain Tree', 'Frutexa Fera'],
  };

  it('marks what was done, and never says what was not', () => {
    expect(doneMark(real.done)).toBe('You: scanned');
    expect(doneMark(all)).toBe('You: scanned, mapped, landed on, sampled');
    expect(
      doneMark({ scanned: false, mapped: false, landed: false, sampled: [] }),
    ).toBeNull();
  });

  it('names the species in full', () => {
    expect(doneInWords(all)).toEqual([
      'You scanned, mapped and landed on it.',
      'Samples finished: Ostrinum Brain Tree and Frutexa Fera.',
    ]);
    expect(doneInWords({ ...all, sampled: [] })).toHaveLength(1);
  });
});

describe('who was first, by your own journals', () => {
  it('finds the body by the game’s number, or by its full name without one', () => {
    expect(firstsOf([real], { id: 13, name: 'anything' })).toBe(real);
    expect(firstsOf([real], { id: 4, name: real.body_name! })).toBeNull();
    expect(firstsOf([real], { id: null, name: real.body_name! })).toBe(real);
    expect(firstsOf([real], { id: null, name: 'A 4' })).toBeNull();
  });

  it('marks what was done before you and what you were first to do, and nothing else', () => {
    expect(firstsMark(real)).toBe('Before you: discovered');
    expect(firstsMark({ ...real, mapped: first, walked: already })).toBe(
      'First: mapped · Before you: discovered, walked on',
    );
    expect(firstsMark({ ...real, discovered: null })).toBeNull();
  });

  it('says it in full with the day, and "not known" where the journal does not say', () => {
    expect(firstsInWords(real, true)).toEqual([
      'Already discovered when you scanned it (25 Mar 2023).',
      'Not yet mapped when you scanned it (25 Mar 2023).',
      'Not known: whether anyone had walked on it before you.',
    ]);
    // Nobody walks on a body that cannot be landed on.
    expect(firstsInWords(real, false)).toHaveLength(2);
    expect(
      firstsInWords({ ...real, mapped: first, walked: first }, true),
    ).toEqual([
      'You were first to map and walk on it (scanned 25 Mar 2023).',
      'Already discovered when you scanned it (25 Mar 2023).',
    ]);
    expect(
      firstsInWords({ ...real, mapped: already, walked: already }, true),
    ).toEqual([
      'Already discovered, mapped and walked on when you scanned it (25 Mar 2023).',
    ]);
  });

  it('gives each day its own sentence', () => {
    const later = { state: 'nobody_yet', scanned_at: '2026-12-03T23:30:00Z' };
    expect(
      firstsInWords(
        { ...real, walked: later as JournalBodyFirsts['walked'] },
        true,
      ),
    ).toEqual([
      'Already discovered when you scanned it (25 Mar 2023).',
      'Not yet mapped when you scanned it (25 Mar 2023).',
      'Not yet walked on when you scanned it (3 Dec 2026).',
    ]);
  });

  it('says so when a body was visited but nothing is known of it', () => {
    expect(
      firstsInWords({ ...real, discovered: null, mapped: null }, null),
    ).toEqual(['Not known: who was here first.']);
  });
});
