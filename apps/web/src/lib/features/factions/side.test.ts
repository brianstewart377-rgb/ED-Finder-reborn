// A system from the side of a faction the member follows, on what was read of
// real systems in December 2026. Each change that a test says it makes is made
// up; so is whose systems they are.
import { describe, expect, it } from 'vitest';
import type { MySystemFactions } from '$lib/api/client';
import followedAnswer from '../../../../cypress/fixtures/journeys/factions/my-factions-followed.json';
import recorded from '../../../../cypress/fixtures/journeys/factions/my-factions.json';
import { reasonsToLook, signed, sorted, standing } from './factions';
import {
  gapChange,
  reasonsFor,
  reasonsToMember,
  sideOf,
  sideTaken,
  standsText,
} from './side';

const FACTION = 'Partnership of HIP 67086';
const NOW = new Date('2026-12-23T19:00:00Z');
const its = followedAnswer.systems as unknown as MySystemFactions[];
const others = recorded.systems as unknown as MySystemFactions[];
const named = (name: string): MySystemFactions =>
  structuredClone([...its, ...others].find((one) => one.system_name === name)!);
const why = (one: MySystemFactions, name = FACTION, now = NOW) =>
  reasonsFor(name, one, now).map(
    ({ badge, text, tone }) => `${tone}: ${badge}: ${text}`,
  );
function withShares(one: MySystemFactions, shares: Record<string, number>) {
  for (const faction of one.factions)
    faction.influence = shares[faction.name] ?? faction.influence;
  return one;
}

describe('how it stands', () => {
  it('says its place, the gap and which way it goes, in each of its systems', () => {
    expect(
      Object.fromEntries(
        its.map((one) => [one.system_name, standsText(one, FACTION)]),
      ),
    ).toEqual({
      'HIP 68165': 'Runs it, 10.8 points ahead, and gaining',
      '78 o Virginis': 'First, level, and gaining',
      'HIP 67882': 'Runs it, 12.4 points ahead, and gaining',
      'Col 285 Sector JZ-S b19-3': 'Runs it, 1.7 points ahead, and losing',
      'Col 285 Sector KZ-S b19-3': 'Runs it, 6.6 points ahead, and gaining',
      'Col 285 Sector HT-U b18-3': 'Runs it, 13.6 points ahead, and losing',
      'Col 285 Sector MP-R b20-0': 'First, 4.8 points ahead, and losing',
      'HIP 67120': 'Second, 10.1 points behind, and losing',
      'Col 285 Sector KZ-S b19-2': 'Second, 22.4 points behind, and losing',
    });
  });

  it('is measured against the one in control, or the strongest other when that is itself', () => {
    const lyncis = named('32 Lyncis').factions;
    expect(sideOf(lyncis, 'The Fatherhood')).toMatchObject({
      runs: false,
      place: 2,
      rival: { name: 'The Armory Coalition' },
    });
    const ruler = sideOf(lyncis, 'The Armory Coalition')!;
    expect(ruler).toMatchObject({ runs: true, place: 1 });
    expect(ruler.gap).toBe(standing(lyncis).lead);
    // Third: still against the one in control, not the one between them.
    expect(signed(sideOf(lyncis, 'HIP 43296 Labour')!.gap!)).toBe('−40.9');
    expect(sideOf(lyncis, FACTION)).toBeNull();
  });

  it('has no change to tell of without an earlier reading of it', () => {
    const one = named('32 Lyncis');
    expect(signed(gapChange(one, 'The Fatherhood')!.lead)).toBe('+22.7');
    delete one.before!.shares['The Fatherhood'];
    expect(gapChange(one, 'The Fatherhood')).toBeNull();
    expect(gapChange({ ...one, before: null }, 'The Fatherhood')).toBeNull();
    expect(standsText({ ...one, before: null }, 'The Fatherhood')).toBe(
      'Second, 3.8 points behind',
    );
  });
});

describe('what needs a look from its side', () => {
  it('is a chance where it catches up, where the page used to warn', () => {
    const lyncis = named('32 Lyncis');
    const then = new Date('2026-12-22T09:00:00Z');
    expect(reasonsToLook(lyncis, then).map(({ badge }) => badge)).toEqual([
      'Lead shrinking',
    ]);
    expect(why(lyncis, 'The Fatherhood', then)).toEqual([
      'good: Catching up: 3.8 points behind, was 26.5 points behind on 17 Dec',
    ]);
    // For the one in control nothing is different.
    expect(reasonsFor('The Armory Coalition', lyncis, then)).toEqual(
      reasonsToLook(lyncis, then),
    );
  });

  it('is these of its nine systems, and nothing in the others', () => {
    expect(
      Object.fromEntries(
        its
          .map((one) => [one.system_name, why(one)] as const)
          .filter(([, reasons]) => reasons.length > 0),
      ),
    ).toEqual({
      '78 o Virginis': [
        'good: Election coming: For control, against Union of Igbonii Values Party',
      ],
      'Col 285 Sector JZ-S b19-3': [
        'plain: Lead shrinking: 1.7 points, was 5.4 on 16 Dec',
      ],
      'Col 285 Sector MP-R b20-0': [
        'good: Ahead: 4.8 points more than HIP 67470 Ltd, in control',
      ],
      'Col 285 Sector KZ-S b19-2': [
        'plain: Losing ground: 22.4 points behind, was 6.0 points ahead on 5 Dec',
      ],
    });
  });

  it('is good news when it took over, and bad when it lost control', () => {
    const took = named('HIP 67882');
    took.before!.controlling = 'Workers of HIP 67882 Democrats';
    expect(why(took)[0]).toBe(
      `good: Now in control: ${FACTION} took over from Workers of HIP 67882 Democrats`,
    );
    const lost = named('HIP 67120');
    lost.before!.controlling = FACTION;
    expect(why(lost)[0]).toBe(
      `bad: Lost control: Workers of HIP 67882 Democrats took over from ${FACTION}`,
    );
  });

  it('is a danger when it fights for a system it runs, and leaves the fights of others alone', () => {
    const then = new Date('2026-12-22T09:00:00Z');
    const war = named('HR 5295');
    expect(why(war, 'Mako Militia', then)).toEqual([
      'bad: War: For control, against Constitution Party of Daii',
    ]);
    expect(why(war, 'Constitution Party of Daii', then)).toEqual([
      'good: War: For control, against Mako Militia',
    ]);
    expect(why(war, 'Noblemen of LHS 475', then)).toEqual([]);
    expect(
      why(named('Pi Pavonis'), 'League of Pi Pavonis Party', then),
    ).toEqual(['plain: Civil War: against Pi Pavonis Transport Corp.']);
    // Two readings on one day: a day's change, not the pace of an hour.
    expect(standsText(named('Pi Pavonis'), 'League of Pi Pavonis Party')).toBe(
      'Third, 54.2 points behind, and gaining',
    );
    // Over by now.
    expect(
      why(war, 'Mako Militia', new Date('2027-01-20T09:00:00Z')),
    ).not.toContain(expect.stringContaining('War'));
  });

  it('is a danger when it may have to leave', () => {
    const one = named('HIP 67120');
    one.factions.find(({ name }) => name === FACTION)!.coming = ['Retreat'];
    expect(why(one)).toEqual([
      `bad: Retreat coming: ${FACTION} may have to leave`,
    ]);
  });

  it('is not a chance under the share a conflict needs', () => {
    const one = withShares(named('HIP 67120'), {
      'Workers of HIP 67882 Democrats': 0.069,
      [FACTION]: 0.06,
    });
    expect(why(one).join()).not.toMatch(/Ahead|Catching|Level/u);
  });
});

describe('with all their systems', () => {
  it('takes the side of the one they follow where it is, and of the ruler elsewhere', () => {
    const then = new Date('2026-12-22T09:00:00Z');
    const lyncis = named('32 Lyncis');
    expect(reasonsToMember(lyncis, [], then)).toEqual(
      reasonsToLook(lyncis, then),
    );
    expect(reasonsToMember(lyncis, ['The Fatherhood'], then)[0]).toMatchObject({
      key: 'closing',
      tone: 'good',
    });
    expect(reasonsToMember(lyncis, [FACTION], then)).toEqual(
      reasonsToLook(lyncis, then),
    );
    // Two of theirs in one system: the one that runs it.
    expect(
      sideTaken(lyncis.factions, ['The Fatherhood', 'The Armory Coalition']),
    ).toBe('The Armory Coalition');
  });

  it('puts a danger before a chance, and a chance before the rest', () => {
    const lost = named('HIP 67120');
    lost.before!.controlling = FACTION;
    const { look } = sorted(
      [...its.filter((one) => one.system_name !== 'HIP 67120'), lost],
      NOW,
      (one) => ({ reasons: reasonsFor(FACTION, one, NOW), gap: 0 }),
    );
    expect(look.map(({ reasons }) => reasons[0].tone)).toEqual([
      'bad',
      'good',
      'good',
      'plain',
      'plain',
    ]);
  });
});
