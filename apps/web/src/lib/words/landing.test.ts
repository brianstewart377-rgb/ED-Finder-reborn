import { describe, expect, it } from 'vitest';
import { landingWords, oldScanWords } from './landing';

describe('whether a body can be landed on, in words', () => {
  it('says how it knows where the last scan is too old to say yes', () => {
    const old = {
      landable: true,
      byTodaysRules: true,
      scannedAt: '2021-08-31T17:21:19+00:00',
    };
    expect(landingWords(old)).toBe(
      'Yes, by today’s rules. Last scanned in 2021.',
    );
    expect(oldScanWords(old)).toBe(
      'Landable by today’s rules. Its last scan, from 2021, is too old to say so: look before you build.',
    );
    // The year is the game's own, whatever the reader's clock says.
    expect(
      landingWords({ ...old, scannedAt: '2020-12-31T23:30:00-05:00' }),
    ).toBe('Yes, by today’s rules. Last scanned in 2021.');
    expect(landingWords({ ...old, scannedAt: null })).toBe(
      'Yes, by today’s rules.',
    );
  });

  it('says no more than yes, no or not known of every other body', () => {
    const scannedAt = '2024-07-07T09:19:14+00:00';
    expect(landingWords({ landable: true, scannedAt })).toBe('Yes');
    expect(landingWords({ landable: false, scannedAt })).toBe('No');
    expect(landingWords({ landable: null })).toBe('Not known');
    expect(oldScanWords({ landable: true, scannedAt })).toBeNull();
  });
});
