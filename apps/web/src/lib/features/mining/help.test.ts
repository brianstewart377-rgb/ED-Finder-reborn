// Where a hold helps the power most, over real systems: what is held within 25 ly of Tau
// Bootis, and the free one there, as Spansh had them on the night of 1 January 2027.
import { describe, expect, it } from 'vitest';
import type { MiningPlaces } from '$lib/api/client';
import laserAnswer from '../../../../cypress/fixtures/journeys/mining/near-tau-bootis-laser.json';
import shortAnswer from '../../../../cypress/fixtures/journeys/mining/short-of-its-level.json';
import weakenAnswer from '../../../../cypress/fixtures/journeys/mining/near-tau-bootis-weaken.json';
import { helpOrder, holdsFor, needOf, pointsOf } from './help';
import {
  firstLabel,
  helpLines,
  helpRanOut,
  helpShort,
  helpTile,
  kindWords,
} from './help-words';
import { everyTrip, type Trip } from './order';
import { CREDITS_A_MERIT, SLIDE, STRENGTHENING } from './rates';

const laser = laserAnswer as MiningPlaces;
const weaken = weakenAnswer as MiningPlaces;
const NOW = Date.parse('2027-01-02T00:30:00Z');
const HOLD = 192;
const trips = everyTrip(laser, HOLD, 'laser', NOW);
const hold = helpOrder(trips, 'hold', NOW);
const take = helpOrder(trips, 'take', NOW);
const theirs = helpOrder(everyTrip(weaken, HOLD, 'laser', NOW), 'weaken', NOW);
const names = (list: readonly Trip[]) =>
  list.map(({ mine, free }) => (free ?? mine).system.name);
const named = (name: string, among: readonly Trip[] = hold) =>
  among.find((trip) => names([trip])[0] === name)!;

/** A real one that is short of its level, as Spansh had it that night. */
const [short] = helpOrder(
  everyTrip(shortAnswer as MiningPlaces, HOLD, 'laser', NOW),
  'hold',
  NOW,
);
/** As it stands once the powers' week has turned. */
const TURNED = Date.parse('2027-01-07T07:05:00Z');

/** One that is held, with other figures; its hold is worth `worth` points. */
function held(
  state: string,
  progress: number | null,
  [reinforcement, undermining]: [number | null, number | null] = [0, 0],
  more: Partial<Trip> = {},
  worth = 1_000,
): Trip {
  const one = named('Belobog');
  return {
    ...one,
    load: { ...one.load, credits: worth * 8_600 },
    mine: {
      ...one.mine,
      state: state as Trip['mine']['state'],
      control_progress: progress,
      reinforcement,
      undermining,
      power_seen_at: '2027-01-01T22:00:00Z',
    },
    ...more,
  };
}
const kindOf = (trip: Trip) => needOf(trip, 'hold', NOW).kind;
const said = (trip: Trip, goal: 'hold' | 'take' | 'weaken' = 'hold') =>
  helpLines(trip, goal, NOW).map(({ text }) => text);
/** The free one, with other figures. */
function free(progress: number | null, others: Record<string, number> = {}) {
  const [one] = take;
  return {
    ...one,
    old: false,
    reachOpen: false,
    load: { ...one.load, holds: true, credits: 8_600_000 },
    free: {
      ...one.free!,
      power_seen_at: '2027-01-01T22:00:00Z',
      progress,
      others: Object.entries(others).map(([power, far]) => ({
        power,
        progress: far,
      })),
    },
  };
}
const race = (trip: Trip) => needOf(trip, 'take', NOW);

describe('the points of a hold', () => {
  it('are the same wherever it is sold: what is taken off is the member’s', () => {
    expect(pointsOf(8_600_000)).toBe(1_000);
    // Players counted 2.6 merits a point where 35% was off, and 4.2 with 5% on.
    for (const how of ['attacked', 'quiet'] as const) {
      const merits = 8_600_000 / CREDITS_A_MERIT[how];
      const cut = (1 + STRENGTHENING) * (1 + SLIDE[how]);
      expect(merits / cut / 1_000).toBeCloseTo(4, 0);
    }
  });
  it('are counted in full holds, and never less than one', () => {
    const one = held('Fortified', 0.5);
    expect([1, 1_000, 1_001].map((points) => holdsFor(points, one))).toEqual([
      1, 1, 2,
    ]);
  });
});

describe('one of ours', () => {
  it('stands in its level by the points that the level has', () => {
    const at = (state: string) => needOf(held(state, 0.1), 'hold', NOW);
    expect(at('Exploited')).toMatchObject({ points: 35_000, short: 315_000 });
    expect(at('Fortified')).toMatchObject({ points: 65_000, short: 585_000 });
    expect(at('Stronghold')).toMatchObject({ points: 100_000, short: null });
  });
  it('is short of its level, or close to the next, or keeps it by little', () => {
    expect(kindOf(held('Fortified', -0.001))).toBe('falling');
    expect(kindOf(held('Fortified', 0.9924))).toBe('near');
    expect(kindOf(held('Fortified', 0.9922))).toBe('rising');
    expect(kindOf(held('Stronghold', 0.999))).toBe('safe');
    expect(kindOf(held('Stronghold', 0.0399))).toBe('thin');
    expect(kindOf(held('Stronghold', 0.04))).toBe('safe');
    expect(kindOf(held('Exploited', 1.001))).toBe('there');
  });
  it('is behindhand from 10,000 more against it than for it', () => {
    expect(kindOf(held('Stronghold', 0.5, [1_000, 11_000]))).toBe('behindhand');
    expect(kindOf(held('Stronghold', 0.5, [1_001, 11_000]))).toBe('safe');
    expect(kindOf(held('Fortified', 0.5, [90_000, 80_000]))).toBe('rising');
  });
  it('is not known without figures, or with one that cannot be', () => {
    const none = [
      held('Fortified', null),
      held('Fortified', 0.5, [null, null]),
      // The huge number that the game writes for one below 0, not put right.
      held('Exploited', 12_271.297),
      held('Exploited', 100.1),
      held('Exploited', -1.001),
    ];
    for (const trip of none) {
      expect(kindOf(trip)).toBe('unknown');
      expect(firstLabel(trip, 'hold', NOW)).toBe(
        'How strongly it is held is not known',
      );
    }
    for (const trip of none.slice(2)) {
      expect(said(trip)[0]).toBe('How strongly it is held is not known');
      expect(said(trip).join()).not.toMatch(/Thursday|keep it/u);
      expect(helpShort(trip, 'hold', NOW)).toContain('not known');
    }
    // Strongholds of 3 to 5 are real, and so is one a little below 0.
    expect(kindOf(held('Stronghold', 5.06))).toBe('safe');
    expect(kindOf(held('Exploited', -1))).toBe('falling');
  });
  it('is short of its level where Spansh has it below 0: a real one', () => {
    expect(short.mine.control_progress).toBeCloseTo(-0.0069, 4);
    expect(kindOf(short)).toBe('falling');
    expect(firstLabel(short, 'hold', NOW)).toBe(
      'First for your power: short of keeping its level, and likely pays best',
    );
    expect(said(short)).toEqual([
      '2,419 points short of keeping its level: likely free again on Thursday if nothing is done for it',
      '2 full holds to keep it, if no more is done against it',
      'This week 0 points for it and 65,673 against',
    ]);
    expect(helpShort(short, 'hold', NOW)).toBe(
      '2 full holds to keep it Exploited, if no more is done against it.',
    );
  });
  it('says nothing of a Thursday that is over', () => {
    for (const trip of [short, held('Fortified', 1.1), ...hold, ...theirs])
      for (const goal of ['hold', 'weaken'] as const) {
        const lines = helpLines(trip, goal, TURNED);
        expect(lines[0].text).toBe(
          "Seen before this week's change: how strongly it is held now is not known",
        );
        expect(
          lines.slice(1).filter(({ text }) => !text.includes('Carrier')),
        ).toEqual([]);
        expect(helpTile(trip, goal, TURNED)).toMatchObject({
          week: null,
          way: null,
          short: "Seen before this week's change.",
        });
      }
    for (const [trip, goal] of [
      [short, 'hold'],
      [theirs[0], 'weaken'],
    ] as const)
      expect(firstLabel(trip, goal, TURNED)).toBe(
        "Not seen since this week's change",
      );
  });
  it('comes by what it is short of, and not by the credits', () => {
    const list = [
      held('Stronghold', 0.5, [0, 50_000], { id: 'behindhand' }, 9_000),
      held('Fortified', 0.5, [0, 0], { id: 'rising' }, 9_000),
      held('Stronghold', 0.5, [0, 0], { id: 'safe' }, 9_000),
      held('Exploited', 0.05, [0, 0], { id: 'thin' }),
      held('Exploited', 0.01, [0, 0], { id: 'thinner, old price', old: true }),
      held('Exploited', 0.02, [0, 0], { id: 'thinner' }),
      held('Fortified', 0.995, [0, 0], { id: 'near' }),
      held('Exploited', -0.01, [0, 0], { id: 'falling' }, 100),
      held('Exploited', -0.5, [0, 0], { id: 'left out', out: 'settlement' }),
    ];
    expect(helpOrder(list, 'hold', NOW).map(({ id }) => id)).toEqual([
      'falling',
      'near',
      'thinner',
      'thin',
      'thinner, old price',
      'behindhand',
      'rising',
      'safe',
      'left out',
    ]);
  });
  it('is in that order round Tau Bootis', () => {
    expect(names(hold).slice(0, 5)).toEqual([
      '59 Virginis',
      'CN Bootis',
      'Eta Coronae Borealis',
      'Bolg',
      'LHS 2661',
    ]);
    // Nobody works against it: no word of danger, and what a hold does for it.
    expect(hold[0].mine.undermining).toBe(0);
    expect(firstLabel(hold[0], 'hold', NOW)).toBe(
      'Nothing against it this week, but little in reserve',
    );
    expect(said(hold[0])[1]).toMatch(/^Your hold adds about [\d,]+ points$/u);
    const pressed = {
      ...hold[0],
      mine: { ...hold[0].mine, undermining: 900 },
    };
    expect(firstLabel(pressed, 'hold', NOW)).toBe(
      'First for your power: little in reserve',
    );
    expect(firstLabel(named('LHS 2661'), 'hold', NOW)).toBe(
      'First for your power: less was done for it than against it, and likely pays best',
    );
    expect(firstLabel(named('Meliae'), 'hold', NOW)).toBe(
      'None of these is in need: a Stronghold, well held',
    );
  });
  it('says what was done, and never by whom', () => {
    expect(said(named('LHS 2661'))).toEqual([
      '721,253 points in reserve: without them it is only Fortified',
      'This week 27,385 points for it and 119,532 against',
      '38 full holds of yours make up for that',
    ]);
    const why = helpLines(named('LHS 2661'), 'hold', NOW)[1].words;
    expect(why).toContain('the game’s own charge');
    for (const trip of [...hold, ...theirs])
      expect(JSON.stringify(helpLines(trip, 'hold', NOW))).not.toMatch(
        /attack|rival|enem/iu,
      );
  });
  it('says what it takes to keep it, or to lift it', () => {
    expect(said(held('Exploited', -0.01))).toEqual([
      '3,500 points short of keeping its level: likely free again on Thursday if nothing is done for it',
      '4 full holds to keep it, if no more is done against it',
      'Nobody has touched it this week',
    ]);
    expect(said(held('Fortified', 0.995)).at(-1)).toBe(
      '4 full holds to Stronghold: then it reaches 30 ly',
    );
    expect(said(held('Fortified', 1.1)).at(-1)).toBe(
      'It is Stronghold on Thursday, if it stays so',
    );
    // Less than a hold either way is not worth a line of its own.
    expect(said(held('Stronghold', 0.5, [0, 999])).join()).not.toContain(
      'make',
    );
    expect(said(held('Stronghold', 0.5, [0, 1_000])).at(-1)).toBe(
      '1 full hold of yours makes up for that',
    );
  });
  it('has one line for a small tile', () => {
    const short = (trip: Trip) => helpShort(trip, 'hold', NOW);
    expect(short(held('Exploited', -0.01))).toBe(
      '4 full holds to keep it Exploited, if no more is done against it.',
    );
    expect(short(held('Fortified', 0.995))).toBe('4 full holds to Stronghold.');
    expect(short(named('LHS 2661'))).toBe(
      '38 full holds of yours make up for that.',
    );
    expect(short(held('Stronghold', 0.02))).toMatch(
      /^20,000 points in reserve/u,
    );
    expect(short(held('Fortified', null))).toContain('not known');
  });
});

describe('a free one', () => {
  it('is won by 120,000 points, and by more than any other power has', () => {
    expect(race(free(0.5))).toMatchObject({
      kind: 'ahead',
      points: 60_000,
      short: 60_000,
    });
    expect(race(free(0.5, { 'Jerome Archer': 0.6 }))).toMatchObject({
      kind: 'behind',
      short: 60_000,
    });
    expect(race(free(1.1, { 'Jerome Archer': 1.2 }))).toMatchObject({
      kind: 'behind',
      short: 12_001,
    });
    expect(race(free(1.1, { 'Jerome Archer': 0.5 })).kind).toBe('won');
    expect(race(free(1.1, { 'Jerome Archer': 0.9 })).kind).toBe('ahead');
    expect(race(free(null)).kind).toBe('unknown');
  });
  it('was decided on the Thursday that is over, where somebody had enough', () => {
    for (const trip of [
      free(1.2),
      free(1.1, { 'Jerome Archer': 1.3 }),
      free(0.5, { 'Jerome Archer': 1 }),
    ]) {
      expect(needOf(trip, 'take', TURNED).kind).toBe('old');
      expect(said(trip, 'take').join()).toMatch(/needs no more|to win it/u);
      const lines = helpLines(trip, 'take', TURNED).map(({ text }) => text);
      expect(lines.at(-1)).toBe(
        'That was enough to be won on Thursday: whose it is now is not known',
      );
      expect(lines.join()).not.toMatch(/needs no more|to win it/u);
      expect(helpShort(trip, 'take', TURNED)).toContain('not known');
      expect(firstLabel(trip, 'take', TURNED)).toContain('Decided since');
    }
    // Points that were not enough stay where they are.
    expect(needOf(free(0.5), 'take', TURNED).kind).toBe('ahead');
    expect(helpShort(free(0.5), 'take', TURNED)).toBe(
      "60,000 of 120,000 points before this week's change, 60 full holds to win it.",
    );
  });
  it('comes by the holds that are left, those we lead in first', () => {
    const list = [
      { ...free(0.9, { 'Jerome Archer': 0.95 }), id: 'behind' },
      { ...free(1.2), id: 'won' },
      { ...free(null), id: 'unknown' },
      { ...free(0.2), id: 'far' },
      { ...free(0.8), id: 'near' },
      held('Exploited', -0.1, [0, 0], { id: 'ours' }),
    ];
    expect(helpOrder(list, 'take', NOW).map(({ id }) => id)).toEqual([
      'near',
      'far',
      'behind',
      'won',
      'unknown',
    ]);
  });
  it('says how far we are, who else is, and what is left', () => {
    expect(names(take)).toEqual(['Ross 1047']);
    // Seen on the morning of the change, before it.
    expect(said(take[0], 'take')).toEqual([
      "14,389 of 120,000 points: 12% of the way, before this week's change",
      'Jerome Archer had 9,019',
      '97 full holds to win it, if nothing was done since',
    ]);
    expect(firstLabel(take[0], 'take', NOW)).toBe(
      'Nearest of those we lead in: Ross 1047',
    );
    expect(said(free(0.5, { 'Jerome Archer': 0.6 }), 'take')[1]).toBe(
      'Jerome Archer has 72,000, and the most gets it',
    );
    expect(said(free(0.5), 'take')[1]).toBe('No other power has begun');
    expect(said(free(1.2), 'take')[2]).toMatch(/^It needs no more/u);
    expect(said(free(null), 'take')).toHaveLength(1);
    expect(helpTile(free(null), 'take', NOW)).toMatchObject({
      week: null,
      way: null,
    });
    expect(helpTile(free(0.5), 'take', NOW).way).toBe(50);
    expect(helpShort(free(0.5), 'take', NOW)).toBe(
      '60,000 of 120,000 points, 60 full holds to win it.',
    );
  });
});

describe('one of another power’s', () => {
  it('comes by the points it has left, a Stronghold last', () => {
    const on = theirs.filter(({ out }) => out === null);
    expect(names(on)).toEqual([
      'CE Bootis',
      'Wolf 433',
      'Ross 486',
      'LHS 2995',
      'G 14-6',
      'Beta Comae Berenices',
    ]);
    expect(kindWords(on[0], 'weaken', NOW)).toBe('169,714 points to take off');
    expect(helpShort(on[0], 'weaken', NOW)).toBe(
      'Without them it is only Exploited.',
    );
    expect(kindWords(on.at(-1)!, 'weaken', NOW)).toContain('may be there');
    expect(said(on.at(-1)!, 'weaken').at(-1)).toMatch(/^A .* may be here/u);
    expect(said(on[0], 'weaken').join()).not.toContain('Carrier');
  });
  it('is left out where a Stronghold Carrier of theirs was seen', () => {
    const out = theirs.filter((trip) => trip.out === 'carrier');
    expect(names(out)).toEqual(['Shoujeman']);
    expect(said(out[0], 'weaken').at(-1)).toBe(
      'A Stronghold Carrier of theirs was seen here 7 days ago: it pays no merits',
    );
  });
  it('says nothing of what the other way of mining would pay', () => {
    const [one] = theirs;
    const other = (core: boolean) =>
      helpOrder(
        [
          {
            ...one,
            orElse: { load: { ...one.load, core }, merits: [9_000, 9_000] },
          },
        ],
        'weaken',
        NOW,
      )[0].orElse;
    expect(other(false)).toBeNull();
    expect(other(true)).not.toBeNull();
  });
  it('promises nothing for a hold: no holds are counted there', () => {
    for (const trip of theirs)
      expect(said(trip, 'weaken').join()).not.toMatch(/full hold|merits for/u);
  });
});

it('says where the search ran out, for each goal', () => {
  const none = (answer: MiningPlaces, goal: 'hold' | 'take' | 'weaken') =>
    helpRanOut(answer, [], goal, HOLD, 'laser').map((step) => step.join(' '));
  const counts = { ...laser.counts, free_with_mine: 0, with_ring: 0 };
  expect(none({ ...laser, counts }, 'take')).toEqual([
    '8 free systems here that Edmund Mahon works on.',
    '1 of them have a port that buys mined goods.',
    "0 of those are near enough to a ring of your power's: 20 ly from a Fortified system, 30 from a Stronghold.",
  ]);
  expect(none({ ...weaken, counts }, 'weaken')[0]).toBe(
    '31 systems here belong to another power.',
  );
  expect(none({ ...laser, counts }, 'hold')[0]).toContain('Edmund Mahon');
  expect(none(weaken, 'weaken').at(-1)).toMatch(/^0 of those have something/u);
});
