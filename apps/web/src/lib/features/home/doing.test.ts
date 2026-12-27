import { describe, expect, it } from 'vitest';
import type { HaulAnswer, HaulBuild } from '$lib/api/client';
import type { Seen } from '$lib/features/last-seen/last-seen';
import haul from '../../../../cypress/fixtures/journeys/haul/haul.json';
import { hauledAt, leadOf } from './doing';

const NOW = new Date('2026-12-15T20:00:00Z');
const ago = (minutes: number) =>
  new Date(NOW.valueOf() - minutes * 60_000).toISOString();
const HAUL = haul as unknown as HaulAnswer;
/** A build of this commander, read so many minutes ago. */
const buildOf = (
  journal_fid: string | null,
  minutes: number,
  more: Partial<HaulBuild> = {},
): HaulBuild => ({
  ...HAUL.builds[0],
  journal_fid,
  read_at: ago(minutes),
  ...more,
});
/** One of the member's commanders: whether they play, when they were seen, and
 * when they explored last. */
const one = (
  fid: string | null,
  now: boolean | null,
  seen = 1,
  explored: number | null = null,
): Seen => ({
  system: { id64: '10477373803', name: 'Sol' },
  place: null,
  seen_at: ago(seen),
  source: 'plugin',
  longest_jump: null,
  commander: fid && `Commander ${fid}`,
  fid,
  plays: now === null ? null : { now, since: ago(60), pc: null },
  explored: explored === null ? 0 : Date.parse(ago(explored)),
});
const lead = (
  build: HaulBuild | null,
  who: Seen | null,
  more: Partial<Parameters<typeof leadOf>[0]> = {},
) =>
  leadOf({
    build,
    who,
    each: who ? [who] : [],
    haul: { builds: build ? [build] : [] },
    list: null,
    was: null,
    now: NOW,
    ...more,
  });

describe('what the large card is about', () => {
  it('is what the one who plays did last', () => {
    const build = buildOf('F1', 40);
    expect(lead(build, one('F1', true, 1, 5))).toBe('flight');
    expect(lead(build, one('F1', true, 1, 90))).toBe('build');
    // The same for a member with one commander, who is never named.
    expect(lead(buildOf(null, 40), one(null, true, 1, 5))).toBe('flight');
    expect(lead(buildOf(null, 40), one(null, true, 1))).toBe('build');
    expect(lead(null, one('F1', true))).toBe('flight');
  });

  it('does not go over for one planet between two loads', () => {
    const who = one('F1', true, 1, 2);
    expect(lead(buildOf('F1', 10), who, { was: 'build' })).toBe('build');
    expect(lead(buildOf('F1', 20), who, { was: 'build' })).toBe('flight');
    // Nor back for a look at the site.
    expect(
      lead(buildOf('F1', 1), one('F1', true, 1, 12), { was: 'flight' }),
    ).toBe('flight');
    // Opened anew, it is the later of the two.
    expect(lead(buildOf('F1', 10), who)).toBe('flight');
  });

  const list = (
    kind: 'trip' | 'buying',
    sent = 2000,
    { done = 0, to = '1' } = {},
  ) => ({
    kind,
    done,
    sent_at: ago(sent),
    stops: [{ system_id64: to, system: 'Sol' }],
  });

  it('goes by the list in EDMC where nothing was done lately, and then by whose build it is', () => {
    const who = one('F1', true, 1, 400);
    const old = buildOf('F2', 2000);
    expect(lead(old, who, { list: list('buying', 390) })).toBe('build');
    // Left unfinished for planets, as in EDMC: it says nothing any more.
    expect(lead(old, who, { list: list('buying') })).toBe('flight');
    expect(lead(buildOf('F1', 2000), who, { list: list('buying') })).toBe(
      'build',
    );
    expect(lead(old, who, { list: list('trip') })).toBe('flight');
    expect(lead(old, who, { list: list('buying', 5, { done: 1 }) })).toBe(
      'flight',
    );
    expect(lead(buildOf('F1', 2000), who)).toBe('build');
    expect(lead(buildOf(null, 2000), who)).toBe('build');
  });

  it('is the build while a list for one has just been sent, until they have surely gone exploring', () => {
    const who = one('F1', true, 1, 5);
    const old = buildOf('F2', 2000);
    expect(lead(old, who, { list: list('buying', 15) })).toBe('build');
    // Left unfinished: they have mapped planets since.
    expect(lead(old, who, { list: list('buying', 60) })).toBe('flight');
    const shops = one('F1', true, 1, 170);
    expect(lead(old, shops, { list: list('buying', 160) })).toBe('build');
    // "Load there, then bring it": a trip to the site.
    const to = old.system_id64!;
    expect(lead(old, who, { list: list('trip', 15, { to }) })).toBe('build');
    expect(lead(old, who, { list: list('trip', 15) })).toBe('flight');
  });

  it('is the flight at the start of a game and before a carrier’s jump, though the site has just read the carrier', () => {
    const who = one('F1', true, 1, null);
    const old = buildOf('F2', 6 * 1440);
    const haul = {
      builds: [old],
      carriers: [
        {
          carrier_id: '1',
          counted_t: 0,
          goods: {},
          commander_name: 'Commander F1',
          read_at: ago(1),
        },
      ],
    };
    expect(lead(old, who, { haul })).toBe('flight');
    const mapped = one('F1', true, 1, 20);
    expect(lead(old, mapped, { haul, was: 'flight' })).toBe('flight');
    expect(lead(old, mapped, { haul })).toBe('flight');
  });

  it('takes another commander’s docking for theirs only while that one is not in the game', () => {
    const who = one('F1', true, 1, 60);
    const theirs = buildOf('F2', 10);
    const away = one('F2', false, 3000);
    const plays = one('F2', true, 2);
    expect(lead(theirs, who, { each: [who, away] })).toBe('build');
    expect(lead(theirs, who, { each: [who, plays] })).toBe('flight');
    // A friend's docking is not theirs.
    expect(
      hauledAt({ builds: [buildOf('F1', 5, { read_by: 'A friend' })] }, who, [
        who,
      ]),
    ).toBe(0);
  });

  it('is, with nobody in the game, what was done last, for a fortnight', () => {
    // Read shortly before they were last seen: they stopped after that.
    expect(lead(buildOf('F1', 900), one('F1', false, 860))).toBe('build');
    expect(lead(buildOf('F1', 9000), one('F1', false, 860))).toBe('flight');
    expect(lead(null, one('F1', false, 860))).toBe('flight');
    const long = 15 * 1440;
    expect(lead(buildOf('F1', 20 * 1440), one('F1', false, long))).toBe(
      'build',
    );
    expect(lead(null, one('F1', false, long))).toBeNull();
    // It is not known who plays, as after a start of the site.
    expect(lead(buildOf('F1', 9000), one('F1', null, 860))).toBe('build');
    expect(lead(null, null)).toBeNull();
  });
});
