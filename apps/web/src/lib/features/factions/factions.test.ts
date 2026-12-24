// The rules of "Needs a look", on what was read of real systems in December
// 2026 (Spansh for the newest reading, EDSM for the ones before). Which member
// has which system is made up; so is each change that a test says it makes.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type {
  FactionReading,
  MySystemFactions,
  SystemFaction,
} from '$lib/api/client';
import recorded from '../../../../cypress/fixtures/journeys/factions/my-factions.json';
import {
  change,
  conflicts,
  LOOK,
  readAgo,
  reasonsToLook,
  signed,
  sorted,
  standing,
  stateChips,
} from './factions';

const NOW = new Date('2026-12-22T09:00:00Z');
const mine = recorded.systems as unknown as MySystemFactions[];
const named = (name: string): MySystemFactions =>
  structuredClone(mine.find((one) => one.system_name === name)!);
const why = (one: MySystemFactions, now = NOW) =>
  reasonsToLook(one, now).map(({ badge, text }) => `${badge}: ${text}`);
/** The system with other shares, by faction, all else as it was. */
function withShares(name: string, shares: Record<string, number>) {
  const one = named(name);
  for (const faction of one.factions)
    faction.influence = shares[faction.name] ?? faction.influence;
  return one;
}

describe('how a system stands', () => {
  it('takes the lead over the strongest other, whoever that is', () => {
    const { controlling, next, lead } = standing(named('32 Lyncis').factions);
    expect([controlling?.name, next?.name]).toEqual([
      'The Armory Coalition',
      'The Fatherhood',
    ]);
    expect(signed(lead!)).toBe('+3.8');
  });

  it('is behind when another faction has more, and has no lead alone', () => {
    const behind = withShares('32 Lyncis', { 'The Fatherhood': 0.6 });
    expect(signed(standing(behind.factions).lead!)).toBe('−11.8');
    const alone = named('32 Lyncis').factions.filter((one) => one.controlling);
    expect(standing(alone)).toMatchObject({ next: null, lead: null });
    expect(standing([])).toEqual({ controlling: null, next: null, lead: null });
  });

  it('measures a change from the reading before', () => {
    const { lead, leadThen, days } = change(named('32 Lyncis'))!;
    expect([signed(lead), signed(leadThen)]).toEqual(['−22.7', '+26.5']);
    expect(days).toBeCloseTo(3.8, 1);
    expect(change(named('Sol'))).toBeNull();
  });
});

describe('who is in conflict', () => {
  it('finds the two by their equal shares, and says when it is for control', () => {
    expect(conflicts(named('HR 5295').factions)).toEqual([
      {
        kind: 'War',
        coming: false,
        between: ['Mako Militia', 'Constitution Party of Daii'],
        forControl: true,
      },
    ]);
    expect(conflicts(named('Pi Pavonis').factions)).toMatchObject([
      { kind: 'Civil War', forControl: false },
    ]);
  });

  it('keeps two wars in one system apart', () => {
    const war = (name: string, influence: number): SystemFaction => ({
      ...named('HR 5295').factions[0],
      name,
      influence,
      controlling: false,
      active: ['War'],
    });
    const four = [war('A', 0.2), war('B', 0.1), war('C', 0.2), war('D', 0.1)];
    expect(conflicts(four).map(({ between }) => between)).toEqual([
      ['A', 'C'],
      ['B', 'D'],
    ]);
    // One whose opponent is not known stands alone.
    expect(
      conflicts([four[0], four[1], war('E', 0.1)]).map((one) => one.between),
    ).toEqual([['A'], ['B', 'E']]);
  });
});

describe('what needs a look', () => {
  it('is these of the member’s systems, the ones that may change hands first', () => {
    const { look, rest } = sorted(mine, NOW);
    expect(
      look.map(({ system, reasons }) => [
        system.system_name,
        ...reasons.map(({ badge, text }) => `${badge}: ${text}`),
      ]),
    ).toEqual([
      ['HR 5295', 'War: Mako Militia against Constitution Party of Daii'],
      [
        'Pegasi Sector MN-T c3-0',
        'War: Adlivun Allied Ltd against The Razor Whips',
      ],
      ['32 Lyncis', 'Lead shrinking: 3.8 points, was 26.5 on 17 Dec'],
      [
        'Pi Pavonis',
        'Civil War: League of Pi Pavonis Party against Pi Pavonis Transport Corp.',
      ],
    ]);
    // The others, the smallest lead first.
    expect(rest.map((one) => one.system_name)).toEqual([
      '78 o Virginis',
      'HR 5128',
      'Sol',
      'HIP 10570',
      'Achenar',
      'Homam',
    ]);
  });

  it('is a system that another faction took over, before anything else', () => {
    const taken = named('32 Lyncis');
    taken.before!.controlling = 'The Fatherhood';
    expect(why(taken)[0]).toBe(
      'New in control: The Armory Coalition took over from The Fatherhood',
    );
    expect(reasonsToLook(taken, NOW)[0].tone).toBe('bad');
  });

  it('is a conflict that is coming too, but not one read over a week ago', () => {
    const one = named('HR 5295');
    for (const faction of one.factions) {
      faction.coming = faction.active;
      faction.active = [];
    }
    expect(why(one)).toEqual([
      'War coming: Mako Militia against Constitution Party of Daii',
    ]);
    const later = new Date(
      Date.parse(one.read_at!) + LOOK.conflictDays * 86_400_000 + 1,
    );
    // The two still stand at the same share, and that is said instead.
    expect(why(one, later)).toEqual([
      'Level: Constitution Party of Daii has the same share',
    ]);
  });

  it('is not a lead that shrinks but would last, or one that grows', () => {
    // 6.9 points and 1.3 lost in five days: a month at that pace.
    expect(why(named('HIP 10570'))).toEqual([]);
    // The same loss with under 5 points left.
    expect(
      why(withShares('HIP 10570', { 'Koenpeiadal Energy Exchange': 0.26 })),
    ).toEqual(['Lead shrinking: 4.8 points, was 8.2 on 14 Dec']);
    // 1.3 points, but it was nothing on 10 December.
    expect(why(named('78 o Virginis'))).toEqual([]);
  });

  it('is not a lead over a faction too small to be in a conflict', () => {
    const small = withShares('32 Lyncis', {
      'The Armory Coalition': 0.1,
      'The Fatherhood': 0.069,
      'HIP 43296 Labour': 0.01,
    });
    expect(why(small)).toEqual([]);
    small.factions.find((one) => one.name === 'The Fatherhood')!.influence =
      0.071;
    expect(why(small)).toHaveLength(1);
  });

  it('is a system whose strongest faction is not the one in control', () => {
    expect(why(withShares('Homam', { 'Channel Zero': 0.2 }))).toEqual([
      'Behind: HIP 112932 Vision Industry has 8.3 points more',
    ]);
  });

  it('says nothing when it is not known who is in control, or when it was read', () => {
    const one = named('HR 5295');
    expect(why({ ...one, read_at: null })).toEqual([]);
    for (const faction of one.factions) faction.controlling = false;
    expect(why(one)).toEqual([]);
  });

  it('would have warned of a real conflict before the two met', () => {
    // 78 o Virginis, night by night: the two stood level from 8 December.
    const nights = (
      JSON.parse(
        readFileSync(
          resolve(
            process.cwd(),
            '../../tests/fixtures/factions/earlier-readings.json',
          ),
          'utf8',
        ),
      ) as Record<string, Omit<FactionReading, 'controlling'>[]>
    )['18490598588'];
    const template = named('78 o Virginis');
    const ruler = 'Union of Igbonii Values Party';
    const warned = nights.flatMap(({ read_at, shares }, at) => {
      const from = Date.parse(read_at) - 7 * 86_400_000;
      const earlier = nights.slice(0, at);
      const before =
        earlier.find((one) => Date.parse(one.read_at) >= from) ??
        earlier.at(-1);
      const reasons = reasonsToLook(
        {
          read_at,
          factions: Object.entries(shares).map(([name, influence]) => ({
            ...template.factions[0],
            name,
            influence,
            controlling: name === ruler,
            active: [],
            coming: [],
          })),
          before: before ? { ...before, controlling: ruler } : null,
        },
        new Date(read_at),
      );
      return reasons.map(({ key }) => `${read_at.slice(5, 10)} ${key}`);
    });
    expect(warned).toEqual([
      '11-30 shrinking',
      '12-01 shrinking',
      '12-02 shrinking',
      '12-04 shrinking',
      '12-06 shrinking',
      '12-07 shrinking',
      '12-08 behind',
      '12-10 behind',
    ]);
  });
});

describe('the words', () => {
  it('names the states, and lets a conflict stand out while it can be on', () => {
    const states = {
      active: ['Bust', 'War'],
      coming: ['Election'],
      ending: ['Outbreak'],
    };
    expect(stateChips(states, false)).toEqual([
      { text: 'Bust', tone: 'quiet' },
      { text: 'War', tone: 'bad' },
      { text: 'Election coming', tone: 'plain' },
      { text: 'Outbreak ending', tone: 'quiet' },
    ]);
    expect(new Set(stateChips(states, true).map(({ tone }) => tone))).toEqual(
      new Set(['quiet']),
    );
  });

  it.each([
    ['2026-12-21T21:45:31Z', '11 hours ago'],
    ['2026-12-22T08:00:00Z', '1 hour ago'],
    ['2026-12-22T08:01:00Z', '59 minutes ago'],
    ['2026-12-22T08:48:00Z', '12 minutes ago'],
    ['2026-12-22T08:58:30Z', 'just now'],
    ['2026-12-21T08:59:00Z', '1 day ago'],
    ['2026-11-22T09:00:00Z', '30 days ago'],
    ['2026-12-23T01:00:00Z', 'just now'],
    [null, 'not known when'],
    ['soon', 'not known when'],
  ])('says how long ago %s is', (when, text) => {
    expect(readAgo(when, NOW)).toBe(text);
  });
});
