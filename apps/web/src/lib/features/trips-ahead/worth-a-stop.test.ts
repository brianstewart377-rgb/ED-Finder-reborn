// "What is worth a stop on the way?". The answers are the site's own code's for
// a trip from Eta Carinae by a stop 46 ly off to a station 3,155 ly further
// (tests/test_on_the_way.py holds the file to the code).
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@ed-finder/api-client/core';
import * as api from '$lib/api/client';
import type { ExobiologyOnTheWay, TripAheadStop } from '$lib/api/client';
import { PERSISTENCE_KEYS } from '$lib/persistence/storage';
import { exobiology } from '$lib/persistence/stores';
import near from '../../../../cypress/fixtures/journeys/exobiology-near-eta-carinae.json';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-on-the-way.json';
import { wholeWay } from './trip-order';
import {
  allOf,
  foundInWords,
  leftOutOfIt,
  littleIsKnown,
  longerInWords,
  whereInTrip,
} from './worth-a-stop';
import WorthAStop from './WorthAStop.svelte';

vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  getExobiologyOnTheWay: vi.fn(),
}));

const [FIRST, SECOND] = recorded as unknown as ExobiologyOnTheWay[];
const PLACES: Record<string, { x: number; y: number; z: number }> = near.places;
const HERE = near.start.id64;
const CORNER = '371145512098';
const SELLING = '2957217181161';
const STOPS: TripAheadStop[] = [
  { system_id64: CORNER, system: 'NGC 3324 Sector WU-F c11-1' },
  { system_id64: SELLING, system: 'NGC 5315 Sector PD-S b4-1' },
];
const places = {
  [CORNER]: PLACES[CORNER],
  [SELLING]: { x: 6497.40625, y: -638.625, z: 5278.8125 },
};
const [TOP] = FIRST.stops;
/** 186 M, 16 ly from the line; the member flew past one of its planets. */
const BEST = FIRST.stops.find(
  ({ system }) => system.name === 'Bleia Eork XR-U c19-6',
)!;
const asked = vi.mocked(api.getExobiologyOnTheWay);

describe('where a new stop goes', () => {
  const systems = Object.keys(PLACES);
  const stops = systems
    .slice(1, 7)
    .map((id64) => ({ system_id64: id64, system: id64 }));

  it('is where it makes the way longer by the least, of all places', () => {
    const start = PLACES[HERE];
    const length = (list: readonly string[]) =>
      wholeWay(
        start,
        list.map((id64) => PLACES[id64]),
        25,
      );
    const before = stops.map((one) => one.system_id64);
    const were = new Set<number>();
    for (const id64 of systems.slice(7))
      for (const endsThere of [false, true]) {
        const found = whereInTrip(stops, PLACES[id64], {
          places: PLACES,
          start,
          rangeLy: 25,
          endsThere,
        })!;
        const ways = [...before.keys(), ...(endsThere ? [] : [before.length])]
          .map((at) => length(before.toSpliced(at, 0, id64)))
          .map(({ ly }) => ly - length(before).ly);
        expect(found.ly).toBeCloseTo(Math.min(...ways), 6);
        expect(found.at).toBe(ways.indexOf(Math.min(...ways)));
        expect(found.jumps).toBe(
          length(before.toSpliced(found.at, 0, id64)).jumps -
            length(before).jumps,
        );
        were.add(found.at);
      }
    expect(were.size).toBeGreaterThan(2);
  });

  it('is never behind them, before the first where the trip begins there, or by a stop nobody can place', () => {
    const to = PLACES[HERE];
    const where = (change: object) =>
      whereInTrip(stops, to, {
        places: PLACES,
        start: null,
        rangeLy: null,
        endsThere: false,
        ...change,
      });
    expect(where({})!.at).toBeGreaterThan(0);
    expect(where({ start: to })).toMatchObject({ at: 0, ly: 0 });
    expect(where({ start: to, from: 4 })!.at).toBeGreaterThanOrEqual(4);
    const [first, second] = stops;
    const known = { [second.system_id64]: PLACES[second.system_id64] };
    expect(where({ places: known })!.at).toBe(2);
    expect(where({ places: known, start: to })!.at).toBe(1);
    expect(where({ places: {} })).toBeNull();
    // One that ends at a place nobody knows still ends there.
    expect(
      whereInTrip([first, second], to, {
        places: { [first.system_id64]: PLACES[first.system_id64] },
        start: null,
        rangeLy: null,
        endsThere: true,
      })!.at,
    ).toBe(1);
  });

  it('is said with an "about", and in light years', () => {
    const words = (jumps: number, ly: number, range: number | null = 30) =>
      longerInWords({ at: 0, jumps, ly }, range).replaceAll('\u00a0', ' ');
    expect(words(1, 2.34)).toBe('About 1 jump more, 2.3 ly');
    expect(words(3, 40)).toBe('About 3 jumps more, 40 ly');
    expect(words(0, 2.34)).toBe('About 2.3 ly more');
    expect(words(1, 2.34, null)).toBe('About 2.3 ly more');
  });
});

describe('what was found', () => {
  it('is put together from the pieces, each system once and the best paid first', () => {
    const cut = { ...FIRST, stops: [{ ...TOP, targets: [TOP.targets[0]] }] };
    const more = {
      ...FIRST,
      stops: [
        { ...FIRST.stops[2], evidence: 'possible' as const, pay_cr: 1e9 },
        FIRST.stops[1],
        TOP,
      ],
    };
    const found = allOf([cut, more], {});
    expect(found.map(({ stop }) => stop.rank)).toEqual([1, 2, 3]);
    expect(found[0].open).toHaveLength(TOP.targets.length);
    expect(found[0].place).toEqual(FIRST.places[TOP.system.id64]);
  });

  it('says how far from the nearer pass, of a trip that comes back past a system', () => {
    const far = (ly: number) => ({
      ...FIRST,
      stops: [{ ...TOP, distance_ly: ly }],
    });
    for (const [out, back] of [
      [3.2, 12.4],
      [12.4, 3.2],
    ])
      expect(
        allOf([far(out), far(back)], {}).map(({ stop }) => stop.distance_ly),
      ).toEqual([3.2]);
  });

  it('is without what they marked, and what they sampled', () => {
    const [a, b, ...rest] = BEST.targets;
    const sampled = {
      ...FIRST,
      total_stops: 1,
      stops: [
        {
          ...BEST,
          targets: [a, { ...b, sampled_at: '2026-12-01T00:00:00Z' }, ...rest],
        },
      ],
    };
    const marks = { [a.body_id]: 'skip' } as const;
    expect(allOf([sampled], marks)[0].open).toEqual(rest);
    const all = Object.fromEntries(
      BEST.targets.map((one) => [one.body_id, 'done' as const]),
    );
    expect(allOf([sampled], all)).toEqual([]);
    expect(leftOutOfIt([sampled], marks)).toBe(
      'Left out: 1 planet you marked in Exobiology.',
    );
    expect(leftOutOfIt([sampled], {})).toBeNull();
    expect(
      leftOutOfIt([{ ...FIRST, complete: false, total_stops: 80 }], {}),
    ).toBe(
      'There is so much in one place that not all of it was looked at. There is more: these are the best of each part.',
    );
  });

  it('is said in a line, and where players have hardly been', () => {
    const found = allOf([FIRST], {});
    expect(foundInWords(found, false)).toBe('19 planets in 11 systems so far');
    expect(foundInWords(found.slice(-1), true)).toBe(
      '1 planet in 1 system near the way',
    );
    expect(foundInWords([], true)).toBe('Nothing worth a stop near the way');
    expect(littleIsKnown([])).toBeNull();
    expect(littleIsKnown([FIRST, SECOND])).toBe(
      'Players have reported only 14 systems near this much of the way. What nobody has reported is not known here.',
    );
    expect(littleIsKnown([SECOND])).toMatch(/^Nobody has reported a system/u);
    expect(littleIsKnown([{ ...FIRST, systems_looked_at: 1_600 }])).toBeNull();
  });
});

describe('the panel', () => {
  const onstops = vi.fn();
  const props = (change: object = {}) => ({
    stops: STOPS,
    done: 0,
    places,
    start: HERE,
    startAt: PLACES[HERE],
    rangeLy: 60,
    endsThere: true,
    noted: (stop: TripAheadStop) => ({ ...stop, words: `${stop.words}. Mine` }),
    onstops,
    ...change,
  });
  const key = () => screen.getByRole('button', { name: 'Worth a stop?' });
  const panel = () => screen.getByTestId('worth-a-stop');
  const rows = () => [
    ...panel().querySelectorAll<HTMLElement>('[data-way-stop]'),
  ];
  const rowOfBest = () =>
    rows().find((row) => row.textContent?.includes(BEST.system.name))!;
  const press = (name: string) =>
    fireEvent.click(screen.getByRole('button', { name }));
  async function open(change: object = {}) {
    const page = render(WorthAStop, props(change));
    expect(asked).not.toHaveBeenCalled();
    await fireEvent.click(key());
    await waitFor(() => expect(rows().length).toBeGreaterThan(0));
    return page;
  }

  beforeEach(() => {
    localStorage.clear();
    exobiology.hydrate();
    onstops.mockReset();
    asked
      .mockReset()
      .mockImplementation(async (_, from) => (from < 500 ? FIRST : SECOND));
  });
  afterEach(cleanup);

  it('asks for the first piece when it is opened, and lists why each is worth it', async () => {
    await open();
    expect(asked).toHaveBeenCalledExactlyOnceWith(
      [HERE, CORNER, SELLING],
      0,
      expect.any(AbortSignal),
    );
    expect(panel()).toHaveTextContent('500 of 3,201 ly');
    // The one that is a stop already is not one more to add.
    expect(panel()).toHaveTextContent('16 planets in 10 systems so far');
    expect(panel()).toHaveTextContent(
      'Your own stops have some too: NGC 3324 Sector WU-F c11-1.',
    );
    expect(rows()).toHaveLength(10);
    expect(rows()[0]).toHaveTextContent(FIRST.stops[0].system.name);
    const best = rowOfBest();
    expect(best).toHaveTextContent('Stratum Tectonicas');
    expect(best).toHaveTextContent('186 M on average');
    expect(best).toHaveTextContent(/About 1 jump more, 1.9\sly/u);
    expect(best).toHaveTextContent(
      'You flew past on 19 December 2026 and never sampled it',
    );
    await fireEvent.click(best.querySelectorAll('.term-word')[1]);
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'ED-Finder has no record of who has walked here.',
    );
    const found = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(found.violations.map((one) => one.id)).toEqual([]);
  });

  it('shows ten, and the rest when asked', async () => {
    await open({
      stops: STOPS.filter(
        (stop) => stop.system !== 'NGC 3324 Sector WU-F c11-1',
      ),
    });
    expect(rows()).toHaveLength(10);
    await press('Show all 11 systems');
    expect(rows()).toHaveLength(11);
  });

  it('puts one in where it belongs, with what to do there, and takes it off again', async () => {
    const { rerender } = await open();
    const { id64, name } = BEST.system;
    await press(`Add ${name}`);
    const added = {
      system_id64: id64,
      system: name,
      words:
        'Stratum Tectonicas on A 5, B 6, B 7 and B 8, 186 M on average, 512 M with the bonus if all of it is there. Mine',
    };
    const [first, last] = STOPS;
    expect(onstops).toHaveBeenLastCalledWith(
      [first, added, last],
      `${name} is stop 2.`,
    );
    await rerender(props({ stops: [first, added, last] }));
    expect(rowOfBest()).toHaveTextContent('Stop 2 of your trip');
    // It is the same way as before, once the site has said where it is too.
    await rerender(
      props({
        stops: [first, added, last],
        places: { ...places, [id64]: FIRST.places[id64] },
      }),
    );
    expect(panel()).not.toHaveTextContent('The way has changed');
    await press(`Take off ${name}`);
    expect(onstops).toHaveBeenLastCalledWith(
      [first, last],
      `${name} is off the trip.`,
    );
  });

  it('goes on to the next piece when asked, and keeps what it has if that fails', async () => {
    await open();
    asked.mockRejectedValueOnce(
      new ApiError(503, 'Unavailable', { detail: 'That took too long.' }),
    );
    await press('Look at the next 500 ly');
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'That took too long.',
      ),
    );
    expect(rows()).toHaveLength(10);
    await press('Try again');
    await waitFor(() => expect(panel()).toHaveTextContent('1,000 of 3,201 ly'));
    expect(asked.mock.calls.map(([, from]) => from)).toEqual([0, 500, 500]);
    expect(rows()).toHaveLength(10);
  });

  it('says when it is all of the way', async () => {
    asked.mockResolvedValue({ ...FIRST, to_ly: FIRST.way_ly });
    await open();
    expect(panel()).toHaveTextContent('16 planets in 10 systems near the way');
    expect(screen.queryByRole('button', { name: /^Look/u })).toBeNull();
  });

  it('looks afresh when the way is another one', async () => {
    const { rerender } = await open();
    await rerender(props({ stops: STOPS.toReversed() }));
    expect(panel()).toHaveTextContent('The way has changed since.');
    await press('Look along it again');
    await waitFor(() =>
      expect(asked).toHaveBeenLastCalledWith(
        [HERE, SELLING, CORNER],
        0,
        expect.any(AbortSignal),
      ),
    );
    await waitFor(() =>
      expect(panel()).not.toHaveTextContent('The way has changed'),
    );
  });

  it('leaves out what is marked Done or Skip in Exobiology', async () => {
    localStorage.setItem(
      PERSISTENCE_KEYS.exobiology,
      JSON.stringify({
        jumpRange: '',
        distance: 50,
        marks: Object.fromEntries(
          BEST.targets.map((one) => [one.body_id, 'skip']),
        ),
      }),
    );
    exobiology.hydrate();
    await open();
    await waitFor(() =>
      expect(panel()).toHaveTextContent(
        'Left out: 4 planets you marked in Exobiology.',
      ),
    );
    expect(rowOfBest()).toBeUndefined();
  });

  it('begins at the last stop behind them, or the first, and needs a way', async () => {
    const { unmount } = await open({ start: null, startAt: null });
    expect(asked.mock.lastCall![0]).toEqual([CORNER, SELLING]);
    unmount();
    asked.mockClear();
    const again = await open({ start: null, startAt: places[CORNER], done: 1 });
    expect(asked.mock.lastCall![0]).toEqual([CORNER, SELLING]);
    again.unmount();
    render(WorthAStop, props({ start: null, places: {} }));
    expect(key()).toBeDisabled();
  });
});
