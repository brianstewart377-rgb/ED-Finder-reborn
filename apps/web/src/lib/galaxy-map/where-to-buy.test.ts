import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { HaulSellersAnswer } from '$lib/api/client';
import told from '../../../cypress/fixtures/journeys/haul/where-to-buy.json';
import { mapContent } from './map-content';
import {
  buyingOnCard,
  goodFor,
  marketAge,
  othersOf,
  outOfDate,
  stopsAt,
  stopsOf,
  systemsToSee,
  whereItIs,
  whereToBuyDrawing,
  whereToBuyFrom,
  type StationToBuyAt,
  type WhereToBuy,
} from './where-to-buy';

// The site's own answers for a real depot list, looked for around Sol among
// real stations (tests/test_haul_sellers.py holds the file to the code).
const FAR = told.within_150 as HaulSellersAnswer;
const NEAR = told.within_50 as HaulSellersAnswer;
const SOL = '10477373803';
const ASKED = '2026-09-20T12:00:00Z';
const take = (answer: HaulSellersAnswer, changed = false): WhereToBuy =>
  whereToBuyFrom(answer, ASKED, changed)!;
const buying = take(FAR);

const recordOf = (what: WhereToBuy, id64: string) =>
  mapContent([whereToBuyDrawing(what)]).records.find(
    (one) => one.id64 === id64,
  )!;
/** The files of the pictures over a system, from the top down. */
const pictures = (what: WhereToBuy, id64: string) =>
  (recordOf(what, id64).icons ?? [])
    .map((icon) => (icon as { url: string }).url)
    .toReversed();
/** The numbers written in them. */
const numbers = (what: WhereToBuy, id64: string) =>
  pictures(what, id64).map((url) => {
    // A file of ours, and in the colour of the stops' markers.
    const file = readFileSync(resolve(process.cwd(), `static${url}`), 'utf8');
    expect(file).toContain('fill="#ccf040"');
    return />([\d-]+)<\/text>/u.exec(file)![1];
  });

describe('Haul’s answer, as the map takes it', () => {
  it('has the stops first, numbered in Haul’s order, and every other station once', () => {
    expect(stopsOf(buying).map((one) => [one.stop, one.market])).toEqual(
      FAR.stops.map((stop, at) => [at + 1, stop.station.market_id]),
    );
    expect(othersOf(buying)).toHaveLength(
      FAR.stations.length - FAR.stops.length,
    );
    expect(new Set(buying.stations.map((one) => one.market)).size).toBe(
      buying.stations.length,
    );
    // At a stop, what the stop is for; elsewhere, what the station has.
    expect(stopsOf(buying)[0].goods).toEqual([
      { name: 'Power Generators', tonnes: 20, short: false },
    ]);
  });

  it('keeps the stations further out that have the rest of a good', () => {
    const near = take(NEAR);
    const further = NEAR.elsewhere!.flatMap((one) => one.sellers);
    expect(further.length).toBeGreaterThan(1);
    const only = near.stations.filter((one) => one.enoughOf === null);
    expect(new Set(only.map((one) => one.market))).toEqual(
      new Set(further.map((one) => one.station.market_id)),
    );
    expect(only[0].stop).toBeNull();
    expect(goodFor(only[0], near)).toMatch(/^For .+ t$/u);
    expect(near.left.map((one) => one.tonnes)).toEqual(
      NEAR.not_covered.map((one) => one.tonnes),
    );
  });

  it('is nothing for an answer from before the places came with it, or with no station', () => {
    expect(
      whereToBuyFrom({ ...FAR, places: undefined }, ASKED, false),
    ).toBeNull();
    expect(
      whereToBuyFrom(
        { ...FAR, stops: [], stations: [], elsewhere: [] },
        ASKED,
        false,
      ),
    ).toBeNull();
  });
});

describe('Where to buy, drawn', () => {
  it('numbers the stops, two in one system over one another, the first on top', () => {
    const ids = stopsOf(buying).map((one) => one.id64);
    expect(ids.slice(0, 2)).toEqual([SOL, SOL]);
    expect(numbers(buying, SOL)).toEqual(['1', '2']);
    expect(numbers(buying, ids[2])).toEqual(['3']);
    expect(numbers(buying, ids[3])).toEqual(['4']);
    expect(recordOf(buying, SOL).categories[0]).toBe('Stops');
  });

  it('gives five stops in one system one picture, as the map takes four', () => {
    const inSol = FAR.stations
      .filter((row) => row.station.system_id64 === SOL)
      .slice(0, 5)
      .map(({ station }) => ({ station, tonnes: 0, goods: [] }));
    expect(inSol).toHaveLength(5);
    expect(numbers(take({ ...FAR, stops: inSol }), SOL)).toEqual(['1-5']);
  });

  it('has the other stations as systems of their own, with no number', () => {
    const quiet = othersOf(buying).filter(
      (one) => !stopsOf(buying).some((stop) => stop.id64 === one.id64),
    );
    expect(quiet.length).toBeGreaterThan(0);
    for (const { id64 } of quiet) {
      expect(recordOf(buying, id64).categories).toEqual(['Other stations']);
      expect(recordOf(buying, id64).icons).toBeUndefined();
    }
  });

  it('marks the build’s system, and looks at the stops and what they were looked for around', () => {
    expect(recordOf(buying, FAR.system_id64!).categories).toEqual([
      'The build',
    ]);
    // The search was around Sol: the build, far off, is not to be framed.
    expect(systemsToSee(buying).map((one) => one.id64)).not.toContain(
      FAR.system_id64,
    );
    const around = take({ ...FAR, near_id64: null, near_name: null });
    expect(systemsToSee(around).at(-1)!.id64).toBe(FAR.system_id64);
  });

  it('never puts a system that nobody can place at Sol', () => {
    const [, , third] = FAR.stops;
    const id64 = third.station.system_id64;
    const lost = take({
      ...FAR,
      places: { ...FAR.places, [id64]: { x: 0, y: 0, z: 0 } },
    });
    expect(recordOf(lost, id64)).toBeUndefined();
    // Still in the list, with its number.
    expect(stopsOf(lost)[2].id64).toBe(id64);
  });
});

describe('Where to buy, in words', () => {
  const now = new Date('2026-09-20T13:00:00Z');

  it('always says how old a market is', () => {
    const [first, , , old] = stopsOf(buying);
    expect(marketAge(first, now)).toMatch(/^Market \d+ days old$/u);
    expect(marketAge(old, now)).toMatch(
      /^Market [\d,]+ days old, may be out of date$/u,
    );
    expect(marketAge({ updatedAt: ASKED, old: false }, now)).toBe(
      'Market reported today',
    );
    // Yesterday evening is not today, the next morning.
    expect(
      marketAge(
        { updatedAt: new Date(2026, 8, 19, 21, 30).toISOString(), old: false },
        new Date(2026, 8, 20, 9),
      ),
    ).toBe('Market reported yesterday');
  });

  it('says to the minute what a player saw since, and keeps that with the station', () => {
    const [stop] = FAR.stops;
    const station = {
      ...stop.station,
      live: true,
      market_updated_at: '2026-09-20T12:48:00Z',
    };
    const [first, second] = stopsOf(
      take({ ...FAR, stops: [{ ...stop, station }, ...FAR.stops.slice(1)] }),
    );
    expect(marketAge(first, now)).toBe('Seen 12 minutes ago');
    expect(second.live).toBeUndefined();
  });

  it('says on the card which stops are there, and that there are others', () => {
    expect(stopsAt(buying, SOL).map((one) => one.stop)).toEqual([1, 2]);
    const lines = buyingOnCard(buying, SOL, now);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^\d+ other stations here/u);
    expect(stopsAt(buying, FAR.system_id64!)).toEqual([]);
    expect(buyingOnCard(buying, FAR.system_id64!, now)).toEqual([
      'What you are buying is for here',
    ]);
  });

  it('says of a station on its own how far it is from its star, and when that is a long flight', () => {
    const far = stopsOf(buying)[3];
    expect(far.arrivalLs).toBe(124_809);
    const alone = (one: StationToBuyAt): string =>
      buyingOnCard(
        { ...buying, stations: [{ ...one, stop: null }] },
        one.id64,
        now,
      )[0];
    expect(alone(far)).toContain(
      '124,809 ls from the star, a long flight in · Market',
    );
    expect(alone(stopsOf(buying)[0])).not.toContain('long flight');
    // Not known is said, and is not a short flight.
    expect(whereItIs({ ...far, arrivalLs: null }, buying)).toContain(
      'distance from the star not known',
    );
    // A stop is so far from the one before it; any other from where it was looked.
    expect(
      whereItIs({ ...far, leg: { ly: 92.1, from: 'stop 3' } }, buying),
    ).toBe('92.1 ly from stop 3 · 124,809 ls · large pad');
    expect(whereItIs({ ...far, leg: undefined }, buying)).toMatch(
      /^83\.6 ly from Sol · /u,
    );
  });

  it('is out of date once the need has changed, or a night has passed', () => {
    expect(outOfDate(buying, now)).toBeNull();
    expect(outOfDate(take(FAR, true), now)).toContain('has changed');
    expect(outOfDate(buying, new Date('2026-09-21T13:00:00Z'))).toContain(
      'read again',
    );
  });
});
