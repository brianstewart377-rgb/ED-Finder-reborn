import { describe, expect, it } from 'vitest';
import type { CarrierLink } from '$lib/api/client';
import {
  CONSENT_LINE,
  ago,
  needsYou,
  returnedNote,
  shortStatus,
  statusLine,
} from './carrier-link';

const NOW = Date.parse('2026-12-13T15:00:00Z');
const minutesBefore = (minutes: number): string =>
  new Date(NOW - minutes * 60_000).toISOString();

function link(more: Partial<CarrierLink> = {}): CarrierLink {
  return {
    journal_fid: 'F1234567',
    commander_name: 'Test Commander',
    state: 'ready',
    agreed_at: minutesBefore(120),
    last_read_at: null,
    last_problem: null,
    ...more,
  };
}

describe('how long ago', () => {
  it.each([
    [0, 'less than a minute ago'],
    [1, '1 minute ago'],
    [14, '14 minutes ago'],
    [59, '59 minutes ago'],
    [60, '1 hour ago'],
    [125, '2 hours ago'],
    [47 * 60, '47 hours ago'],
    [48 * 60, '2 days ago'],
    [10 * 24 * 60, '10 days ago'],
  ])('%i minutes is "%s"', (minutes, said) => {
    expect(ago(minutesBefore(minutes), NOW)).toBe(said);
  });

  it('never says a time in the future, and copes with a date it cannot read', () => {
    expect(ago(minutesBefore(-5), NOW)).toBe('less than a minute ago');
    expect(ago('not a date', NOW)).toBe('a while ago');
  });
});

describe('the line about each commander', () => {
  it('says when the last list arrived', () => {
    expect(statusLine(link({ last_read_at: minutesBefore(14) }), NOW)).toBe(
      'Last list 14 minutes ago.',
    );
  });

  it('says it is waiting for a first list', () => {
    expect(statusLine(link(), NOW)).toBe(
      'Waiting for the first list from Frontier.',
    );
  });

  it('says to sign in again when Frontier no longer accepts the key', () => {
    expect(
      statusLine(
        link({ state: 'sign_in_needed', last_problem: 'key_refused' }),
        NOW,
      ),
    ).toBe('Sign in with Frontier again: it no longer accepts the key.');
  });

  it('says when Frontier says the commander has no carrier', () => {
    expect(statusLine(link({ state: 'no_carrier' }), NOW)).toBe(
      'Frontier says this commander has no fleet carrier.',
    );
  });

  it('says when Frontier is not answering, even if a list arrived before', () => {
    expect(
      statusLine(
        link({
          last_read_at: minutesBefore(300),
          last_problem: 'frontier_down',
        }),
        NOW,
      ),
    ).toBe('Frontier is not answering. ED-Finder will try again later.');
  });

  it('says when Frontier’s list could not be read', () => {
    expect(
      statusLine(
        link({ last_read_at: null, last_problem: 'list_unreadable' }),
        NOW,
      ),
    ).toBe(
      'Frontier’s list could not be read. ED-Finder will try again later.',
    );
  });

  it('says what to do when a list came for a carrier the site has not seen yet', () => {
    expect(
      statusLine(
        link({
          last_read_at: minutesBefore(40),
          last_problem: 'carrier_unknown',
        }),
        NOW,
      ),
    ).toBe(
      'Frontier’s list came, but ED-Finder has not seen your carrier in the game yet. Open Carrier Management in the game once.',
    );
  });

  it('shows no code or text from Frontier for a problem it has no words for', () => {
    expect(
      statusLine(
        link({ last_read_at: minutesBefore(2), last_problem: 'odd_code' }),
        NOW,
      ),
    ).toBe('Last list 2 minutes ago.');
  });
});

describe('what a member who is back from Frontier is told', () => {
  it('says it was kept, if a link shows', () => {
    expect(returnedNote('?carrier=kept', 1)?.kind).toBe('done');
    expect(returnedNote('?carrier=kept', 1)?.text).toMatch(/^Kept\./);
  });

  it('says nothing about a kept key when no link shows (a reload after removing)', () => {
    expect(returnedNote('?carrier=kept', 0)).toBeNull();
  });

  it.each(['not_switched_on', 'no_key', 'no_commander', 'failed'])(
    'says plainly that nothing was kept for %s',
    (word) => {
      const note = returnedNote(`?carrier=${word}`, 0);
      expect(note?.kind).toBe('problem');
      expect(note?.text).toMatch(/nothing was kept/);
    },
  );

  it('says so when the member said no at Frontier', () => {
    expect(returnedNote('?auth=denied', 0)).toEqual({
      kind: 'problem',
      text: 'You did not say yes at Frontier, so nothing was kept.',
    });
  });

  it('ignores a word it does not know, so the address cannot make the page say anything', () => {
    for (const search of [
      '',
      '?carrier=',
      '?carrier=hacked',
      '?carrier=__proto__',
      '?carrier=constructor',
      '?carrier=toString',
      '?other=1',
    ]) {
      expect(returnedNote(search, 1)).toBeNull();
    }
  });
});

describe('the consent line', () => {
  it('says what is kept, how often it is used, what else a key can reach, how long it lasts and how to remove it', () => {
    for (const part of [
      'keep a locked sign-in key from Frontier for this commander',
      'at most once every 15 minutes',
      'only after your EDMC plugin has just reported carrier activity',
      "reads your commander's name and Frontier ID",
      'can reach more of your Frontier data than the carrier list',
      'at most about 25 days',
      'remove the key at any time and ED-Finder deletes it at once',
    ]) {
      expect(CONSENT_LINE).toContain(part);
    }
  });
});

describe('the one line about each commander, and when the box opens by itself', () => {
  it('says the list time in short for a commander that is fine', () => {
    expect(shortStatus(link({ last_read_at: minutesBefore(14) }), NOW)).toBe(
      'list 14 minutes ago',
    );
    expect(shortStatus(link(), NOW)).toBe('waiting for the first list');
  });

  it('says the short form of every way a link can need words', () => {
    expect(shortStatus(link({ state: 'sign_in_needed' }), NOW)).toBe(
      'sign in with Frontier again',
    );
    expect(shortStatus(link({ state: 'no_carrier' }), NOW)).toBe(
      'no fleet carrier',
    );
    expect(shortStatus(link({ last_problem: 'frontier_down' }), NOW)).toBe(
      'Frontier not answering',
    );
    expect(shortStatus(link({ last_problem: 'list_unreadable' }), NOW)).toBe(
      'list unreadable',
    );
    expect(shortStatus(link({ last_problem: 'carrier_unknown' }), NOW)).toBe(
      'open Carrier Management in the game',
    );
  });

  it('shows no code or text from Frontier for a problem it has no words for', () => {
    expect(
      shortStatus(
        link({ last_problem: 'whatever Frontier said', last_read_at: null }),
        NOW,
      ),
    ).toBe('waiting for the first list');
  });

  it('needs the member only for a sign-in or a carrier the site has not seen', () => {
    expect(needsYou(link({ state: 'sign_in_needed' }))).toBe(true);
    expect(needsYou(link({ last_problem: 'carrier_unknown' }))).toBe(true);
    expect(needsYou(link())).toBe(false);
    expect(needsYou(link({ state: 'no_carrier' }))).toBe(false);
    expect(needsYou(link({ last_problem: 'frontier_down' }))).toBe(false);
    expect(needsYou(link({ last_problem: 'list_unreadable' }))).toBe(false);
  });
});
