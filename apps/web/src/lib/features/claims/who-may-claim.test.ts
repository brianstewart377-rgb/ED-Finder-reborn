import { describe, expect, it } from 'vitest';
import type { HaulClaim } from '$lib/api/client';
import type { Clock } from '$lib/features/build/first-port';
import { claimLine } from './can-claim';
import { CLAIM_STATES } from './fixtures';
import { ANYBODY, mayClaim } from './who-may-claim';

const NOW = Date.parse('2026-12-23T00:00:00Z');
const ONE = { journal_fid: 'F1000001', commander_name: 'Test Commander One' };
const TWO = { journal_fid: 'F1000002', commander_name: 'Test Commander Two' };
const claim = (
  journal_fid: string | null,
  system_name = 'Achenar',
  daysLeft = 20,
): { claim: HaulClaim; clock: Clock } => ({
  claim: { system_id64: '164098653', system_name, journal_fid },
  clock: { day: new Date(NOW + daysLeft * 86_400_000), daysLeft, own: false },
});
const [NEAR, REFUSED, FAR] = CLAIM_STATES;

describe('one claim at a time', () => {
  it('is for the commander who has no first port to finish', () => {
    expect(mayClaim([], [ONE, TWO])).toBe(ANYBODY);
    expect(mayClaim([claim(ONE.journal_fid)], [ONE, TWO])).toEqual({
      who: TWO,
      waits: ['Test Commander One has a first port to finish in Achenar.'],
    });
    expect(
      mayClaim(
        [claim(ONE.journal_fid), claim(TWO.journal_fid, 'Sol')],
        [ONE, TWO],
      ),
    ).toEqual({
      who: null,
      waits: [
        'Test Commander One has a first port to finish in Achenar.',
        'Test Commander Two has a first port to finish in Sol.',
      ],
    });
    expect(mayClaim([claim(ONE.journal_fid)], [ONE])).toEqual({
      who: null,
      waits: ['You have a first port to finish in Achenar.'],
    });
    // Whose it is is not known: it may be anybody's.
    expect(mayClaim([claim(null)], [ONE, TWO])).toEqual({
      who: null,
      waits: ['You have a first port to finish in Achenar.'],
    });
  });

  it('keeps nobody from it once the day has passed: finished or lost, they may claim again', () => {
    expect(mayClaim([claim(null, 'Achenar', 0)], [ONE]).who).toBeNull();
    expect(mayClaim([claim(null, 'Achenar', -1)], [ONE])).toBe(ANYBODY);
  });

  it('says of a system in reach that it waits for the first port, and why', () => {
    const line = claimLine(NEAR, NOW, {
      may: mayClaim([claim(null)], [ONE]),
    });
    expect(line).toMatchObject({
      tone: 'not-yet',
      words: 'You can claim it after your first port',
      whole:
        'You can claim it after your first port: 4.8 ly from Wregoe ZN-X c28-28',
    });
    expect(line.why).toBe(
      'You have a first port to finish in Achenar. A commander has one claim at a time.',
    );
    expect(line.commander).toBeUndefined();
  });

  it('names the one of two who may, and whose way there it is', () => {
    const line = claimLine(NEAR, NOW, {
      may: mayClaim([claim(ONE.journal_fid)], [ONE, TWO]),
    });
    expect(line).toMatchObject({
      tone: 'yes',
      words: 'Test Commander Two can claim it now',
      commander: TWO.journal_fid,
    });
    expect(line.why).toBeUndefined();
    expect(line.behind[0]).toMatch(
      /^Test Commander One has a first port to finish in Achenar\./u,
    );
  });

  it('changes nothing of a system that nobody can claim now', () => {
    const may = mayClaim([claim(null)], [ONE]);
    for (const state of [REFUSED, FAR, null])
      expect(claimLine(state, NOW, { may })).toEqual(claimLine(state, NOW));
  });
});
