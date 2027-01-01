import { describe, expect, it } from 'vitest';
import type { SystemNote } from '$lib/api/client';
import { parseId64 } from '$lib/domain/id64';
import {
  PLAN_SYSTEM,
  planRecord,
  STEPS,
  untouched,
} from '$lib/features/haul/__fixtures__/plans';
import { claimLine } from './can-claim';
import { CLAIM_STATES } from './fixtures';
import {
  candidates,
  claimableNow,
  findTheNextOne,
  nextToLast,
} from './next-colony';
import { ANYBODY } from './who-may-claim';

/** The second has signals the game refuses: no claim to count on. */
const [IN_REACH, REFUSED, FAR] = CLAIM_STATES.map((one) => one.system_id64);
const projects = (...records: ReturnType<typeof planRecord>[]) =>
  Object.fromEntries(records.map((one) => [one.id, one]));
const bookmark = (id: string, more: Partial<SystemNote> = {}): SystemNote => ({
  system_id64: parseId64(id),
  system_name: `Saved ${id}`,
  place: null,
  bookmarked: true,
  note: '',
  changed_at: '2026-12-01T12:00:00Z',
  ...more,
});
const line = (id64: string) =>
  claimLine(
    CLAIM_STATES.find((one) => one.system_id64 === id64) ?? null,
    Date.UTC(2026, 11, 15),
  );

describe('where the next colony could be', () => {
  it('is what is planned and not theirs, then what they saved, the last changed first', () => {
    const found = candidates(
      projects(planRecord(untouched(), IN_REACH, 'LHS 1047')),
      [
        bookmark('5'),
        bookmark('6', { changed_at: '2026-12-02T12:00:00Z' }),
        // A note alone is no bookmark; one that is planned stands there once.
        bookmark('7', { bookmarked: false, note: 'Sold samples here' }),
        bookmark(IN_REACH),
        bookmark('8'),
      ],
      [{ system_id64: '8' }],
    );
    expect(found).toEqual([
      { id64: IN_REACH, name: 'LHS 1047', planned: STEPS.length },
      { id64: '6', name: 'Saved 6', planned: 0 },
      { id64: '5', name: 'Saved 5', planned: 0 },
    ]);
  });

  it('leaves out a plan for a system that is theirs, or has something built', () => {
    // The real plan: many of its steps are finished.
    expect(candidates(projects(planRecord()), [], [])).toEqual([]);
    expect(
      candidates(
        projects(planRecord(untouched())),
        [],
        [{ system_id64: PLAN_SYSTEM }],
      ),
    ).toEqual([]);
  });

  it('names only what a claim can be bought for today, and what is saved only where nothing is planned', () => {
    const one = (id64: string, planned: number) => ({
      id64: parseId64(id64),
      name: id64,
      planned,
    });
    const saved = one(IN_REACH, 0);
    expect(claimableNow([one(IN_REACH, 3), saved], line)).toEqual([
      one(IN_REACH, 3),
    ]);
    expect(claimableNow([one(FAR, 3), one(REFUSED, 2), saved], line)).toEqual([
      saved,
    ]);
    expect(claimableNow([saved], () => null)).toEqual([]);
  });

  it('looks for another near the colony that was claimed last', () => {
    expect(
      nextToLast([
        { system_id64: '1', claimed_at: '2026-11-01T12:00:00Z' },
        { system_id64: '2', claimed_at: '2026-12-01T12:00:00Z' },
        { system_id64: '3', claimed_at: null },
      ]),
    ).toBe('/find?by=economy&claimable=now&near=2');
    expect(nextToLast([])).toBe('/find?by=economy&claimable=now');
  });

  describe("Build's key to the next one", () => {
    const ONE = {
      journal_fid: 'F1000001',
      commander_name: 'Test Commander One',
    };
    const TWO = {
      journal_fid: 'F1000002',
      commander_name: 'Test Commander Two',
    };
    const claims = [
      {
        system_id64: '1',
        claimed_at: '2026-10-01T12:00:00Z',
        journal_fid: ONE.journal_fid,
      },
      {
        system_id64: '2',
        claimed_at: '2026-11-01T12:00:00Z',
        journal_fid: TWO.journal_fid,
      },
      {
        system_id64: '3',
        claimed_at: '2026-12-01T12:00:00Z',
        journal_fid: ONE.journal_fid,
      },
    ];

    it('is for everybody where nobody has a first port to finish', () => {
      expect(findTheNextOne(ANYBODY, claims, [ONE, TWO])).toEqual({
        label: 'Find the next one',
        title: 'What you can claim now, near the colony you claimed last',
        href: '/find?by=economy&claimable=now&near=3',
      });
    });

    it('is for nobody while nobody may claim, or before that is known', () => {
      expect(
        findTheNextOne({ who: null, waits: [] }, claims, [ONE]),
      ).toBeNull();
      expect(findTheNextOne(null, claims, [ONE, TWO])).toBeNull();
    });

    it("names the one of two who may, and looks near that commander's last colony", () => {
      expect(
        findTheNextOne({ who: TWO, waits: [] }, claims, [ONE, TWO]),
      ).toEqual({
        label: 'Find the next one for Test Commander Two',
        title:
          'What can be claimed now, near the colony Test Commander Two claimed last',
        href: '/find?by=economy&claimable=now&near=2',
      });
      // One who has claimed nothing yet starts near the newest of them all.
      expect(
        findTheNextOne(
          { who: TWO, waits: [] },
          claims.filter((one) => one.journal_fid !== TWO.journal_fid),
          [ONE, TWO],
        ),
      ).toEqual({
        label: 'Find the next one for Test Commander Two',
        title: 'What can be claimed now, near the colony you claimed last',
        href: '/find?by=economy&claimable=now&near=3',
      });
    });

    it('names nobody where the member has one commander', () => {
      expect(
        findTheNextOne({ who: ONE, waits: [] }, claims, [ONE])?.label,
      ).toBe('Find the next one');
    });
  });
});
