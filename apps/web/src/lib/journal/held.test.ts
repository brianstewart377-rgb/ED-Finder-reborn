import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HELD_WORDS, heldInAll } from './held';

describe('why a journal was left out', () => {
  it('has words for every reason the server gives', () => {
    const api = resolve(process.cwd(), '../api/src/edfinder_api');
    const given = ['journal/ownership.py', 'routers/v3_journal.py'].flatMap(
      (name) => {
        const source = readFileSync(resolve(api, name), 'utf8');
        return [
          ...source.matchAll(
            /(?:\breason ?= ?(?:reason or )?|FileOwnership\(name, None, )'(\w+)'/gu,
          ),
        ].map(([, reason]) => reason);
      },
    );
    expect(new Set(given).size).toBeGreaterThanOrEqual(8);
    expect(given.filter((reason) => !(reason in HELD_WORDS))).toEqual([]);
  });

  it('counts them by reason', () => {
    expect(
      heldInAll([
        ...Array.from({ length: 1200 }, () => ({ reason: 'too_many_files' })),
        { reason: 'too_big' },
      ]),
    ).toBe(
      '1,200 files: only 2,000 files go in one import. 1 file: it is too big.',
    );
  });
});
