// What a port is from day one, over real answers of the live site (./economy-fixtures).
// That the sum is the planner's own: tests/test_find_port_start.py.
import { describe, expect, it } from 'vitest';
import type { EconomyCardPick } from '$lib/api/client';
import { recorded } from './economy-fixtures';
import { buildsToLead, nth, otherBody, portStart } from './port-from-day-one';

const pickOf = (answer: ReturnType<typeof recorded>, name: string) =>
  answer.results.find((row) => row.name === name)!.card!.picks[0];
const band = recorded('refinery-band');
const near = recorded('refinery-near-sol');
const farms = recorded('agriculture-near-sol');
const colonia = recorded('agriculture-near-colonia');
const pair = recorded('industrial-refinery-near-sol');

describe('a port from day one', () => {
  it('is what was asked for where nothing else is ahead at the start', () => {
    expect(portStart(pickOf(band, 'HD 52057'))).toEqual({
      good: true,
      words: 'A Refinery port from day one',
      clean: true,
    });
    expect(portStart(pickOf(farms, 'HIP 40136')).words).toMatch(
      /^An Agriculture port from day one, level with Extraction 140%/u,
    );
    expect(portStart(pickOf(farms, 'Pegasi Sector YJ-A c17'))).toEqual({
      good: true,
      words:
        'An Agriculture port from day one, with Extraction 100% and Terraforming 100% beside it',
      clean: false,
    });
  });

  it('says what it starts as, and from which build on it is', () => {
    // Refinery 0%, and two hubs of 120% to pass 180%.
    expect(portStart(pickOf(near, 'Col 285 Sector QA-J b11-2'))).toEqual({
      good: false,
      words:
        'Starts as Extraction 180% and Industrial 140%. Refinery leads from your second build there.',
    });
    expect(portStart(pickOf(colonia, 'Eol Prou BA-Q d5-82')).words).toMatch(
      /^Starts as Extraction 180%, Agriculture 140%, Industrial 140% and Terraforming 100%\. Agriculture leads from your first build there\.$/u,
    );
  });

  it('is it where it starts level with one other, as both have their goods on sale', () => {
    expect(portStart(pickOf(band, 'Graea Hypue OM-H b15-19'))).toEqual({
      good: true,
      words:
        'A Refinery port from day one, level with Industrial 140%. It leads from your first build there.',
    });
    // Of three that are level, one has its goods in doubt.
    const pick = pickOf(band, 'Graea Hypue OM-H b15-19');
    const [other] = pick.also_at_that_port;
    expect(
      portStart({
        ...pick,
        also_at_that_port: [other, { ...other, economy: 'Extraction' }],
      }).good,
    ).toBe(false);
  });

  it('of a pair says it of each', () => {
    expect(portStart(pickOf(pair, 'Pegasi Sector ZF-O b6-0'))).toEqual({
      good: true,
      words: 'An Industrial and Refinery port from day one',
      clean: true,
    });
    expect(portStart(pickOf(pair, 'Col 285 Sector OC-V d2-86')).words).toBe(
      'Starts as Industrial 140%. Refinery comes from your first Refinery build there.',
    );
  });
});

// What the planner answers for HD 52057: tests/test_where_to_build.py has the same.
describe("the body the system's own page names first", () => {
  const pick = pickOf(band, 'HD 52057');
  const said = (
    why: NonNullable<EconomyCardPick['system_page']>['why'],
    ground_slots = 7,
    ground_slots_at_limit = true,
  ) =>
    otherBody(
      {
        ...pick,
        system_page: {
          name: 'HD 52057 16 i',
          ground_slots,
          ground_slots_at_limit,
          why,
        },
      },
      'HD 52057',
    );

  it('is said with why it is another one, and how many builds it has room for', () => {
    expect(said('clean')).toBe(
      'No other economy at body 16 i, with room for 7+.',
    );
    expect(said('cleaner')).toBe(
      'Fewer other economies at body 16 i, with room for 7+.',
    );
    expect(said('each_build', 5, false)).toBe(
      'Each build adds more at body 16 i, with room for 5.',
    );
    expect(said('room', 5, false)).toBe(
      'More room at body 16 i: for 5 builds.',
    );
    expect(said('better_company')).toBe(
      'Less gets in the way at body 16 i, with room for 7+.',
    );
    expect(said('starts_with_it')).toBe(
      'A port at body 16 i starts with more Refinery.',
    );
  });

  it('has no room to speak of where all there is goes in orbit', () => {
    expect(said('clean', 0, false)).toBe('No other economy at body 16 i.');
  });

  it('is not said where it is the same one', () => {
    expect(otherBody({ ...pick, system_page: null }, 'HD 52057')).toBeNull();
    expect(otherBody(pick, 'HD 52057')).toBeNull();
  });
});

describe('the builds it takes', () => {
  const of = (
    starts: number,
    adds: number | null,
    slots: number,
    ...others: number[]
  ) =>
    buildsToLead(
      {
        economy: 'Refinery',
        port_starts_with: starts,
        ground_adds: adds,
        ground_slots_used: slots,
      },
      others.map((value) => ({ economy: 'Industrial', value })),
    );
  it('have to put it ahead, and not level', () => {
    expect([
      of(0, 1.2, 7, 2.4),
      of(0, 1.2, 7, 2.3),
      of(0, 1.2, 7, 2.5),
    ]).toEqual([3, 2, 3]);
    // 1.0 + 0.4 is level with 1.4, though not to a computer's sums.
    expect(of(1, 0.4, 7, 1.4)).toBe(2);
  });
  it('are none where the ground cannot do it', () => {
    expect([of(0, 1.2, 1, 1.8), of(0, null, 0, 1), of(0, 1.2, 0, 1)]).toEqual([
      null,
      null,
      null,
    ]);
    expect(
      portStart({
        ...pickOf(near, 'Col 285 Sector QA-J b11-2'),
        numbers: [
          {
            ...pickOf(near, 'Col 285 Sector QA-J b11-2').numbers[0],
            ground_slots_used: 1,
          },
        ],
      }).words,
    ).toBe(
      'Starts as Extraction 180% and Industrial 140%. Builds on the ground alone never put Refinery ahead.',
    );
  });
  it('are counted as one says them', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(nth).join(' ')).toBe(
      'first second third 4th 11th 12th 13th 21st 22nd',
    );
  });
});
