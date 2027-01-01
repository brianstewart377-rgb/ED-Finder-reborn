// The stops sent to EDMC, at the top of Haul. The stations and what is bought
// there are of the site's own answer for a real build among real stations
// (cypress/fixtures/journeys/haul/where-to-buy.json).
import { readFileSync } from 'node:fs';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@ed-finder/api-client/core';
import * as api from '$lib/api/client';
import { fakeChanges } from '$lib/api/fake-changes';
import type { HaulSellersAnswer, MyRoute, MyRoutes } from '$lib/api/client';
import { sameStops, stopsOf } from './my-route.svelte';
import { ONE, TWO } from './__fixtures__/the-routes';
import RouteTestHost from './RouteTestHost.svelte';
import { soldOutText } from './sold-out';

vi.mock('$lib/api/client', () => ({
  getMyRoute: vi.fn(),
  moveMyRoute: vi.fn(),
  sendMyRoute: vi.fn(),
  takeOffMyRoute: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: writable({ user: { account_id: 'account-a' } }) };
});

const answer = (
  JSON.parse(
    readFileSync('cypress/fixtures/journeys/haul/where-to-buy.json', 'utf8'),
  ) as { within_150: HaulSellersAnswer }
).within_150;
const stops = stopsOf(answer);
const at = (done: number, more: Partial<MyRoute> = {}): MyRoute => ({
  route_id: '00000000-0000-4000-8000-000000000056',
  kind: 'buying',
  stops,
  done,
  sent_at: '2026-12-23T14:00:00Z',
  ...more,
});
const only = (...routes: MyRoute[]): MyRoutes => ({ routes, commanders: [] });

describe('the stops sent to EDMC', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(api.moveMyRoute).mockImplementation(async (_, __, done) =>
      only(at(done)),
    );
    vi.mocked(api.takeOffMyRoute).mockResolvedValue(only());
  });
  afterEach(() => cleanup());

  it('shows nothing until some have been sent', async () => {
    vi.mocked(api.getMyRoute).mockResolvedValue(only());
    render(RouteTestHost);
    await waitFor(() => expect(api.getMyRoute).toHaveBeenCalled());
    expect(screen.queryByTestId('route-box')).toBeNull();
  });

  it('shows the one that is next, with what to buy, and moves on and back', async () => {
    vi.mocked(api.getMyRoute).mockResolvedValue(only(at(0)));
    render(RouteTestHost);
    const box = await screen.findByTestId('route-box');
    expect(box).toHaveTextContent(stops[0].station!);
    expect(box).toHaveTextContent(stops[0].goods![0].name);
    expect(screen.getByTestId('route-place')).toHaveTextContent('Stop 1 of 4');
    expect(screen.queryByTestId('route-back')).toBeNull();
    await fireEvent.click(screen.getByTestId('route-next'));
    await waitFor(() =>
      expect(screen.getByTestId('route-place')).toHaveTextContent(
        'Stop 2 of 4',
      ),
    );
    expect(api.moveMyRoute).toHaveBeenLastCalledWith('account-a', at(0), 1);
    await fireEvent.click(screen.getByTestId('route-back'));
    await waitFor(() =>
      expect(api.moveMyRoute).toHaveBeenLastCalledWith('account-a', at(1), 0),
    );
  });

  it('shows each commander’s, by name, where there are two', async () => {
    const [one, two] = [
      at(1, { commander: ONE.journal_fid }),
      at(0, {
        commander: TWO.journal_fid,
        route_id: '00000000-0000-4000-8000-000000000060',
        stops: stops.slice(2),
      }),
    ];
    // A trip is shown where trips are.
    const trip = at(0, { commander: null, kind: 'trip', route_id: 'a-trip' });
    vi.mocked(api.getMyRoute).mockResolvedValue({
      routes: [two, trip, one],
      // In the order of their names, though the other one flew last.
      commanders: [TWO, ONE],
    });
    render(RouteTestHost);
    const boxes = await screen.findAllByTestId('route-box');
    expect(
      boxes.map((box) => within(box).getByRole('heading').textContent!.trim()),
    ).toEqual([
      'Your stops: Test Commander One',
      'Your stops: Test Commander Two',
    ]);
    expect(boxes[0]).toHaveTextContent('Stop 2 of 4');
    expect(boxes[1]).toHaveTextContent('Stop 1 of 2');
    // The page's one main key is Where to buy.
    expect(document.querySelectorAll('.kit-key.main')).toHaveLength(0);
    await fireEvent.click(
      screen.getByRole('button', { name: 'Next stop: Test Commander One' }),
    );
    expect(api.moveMyRoute).toHaveBeenCalledWith('account-a', one, 2);
  });

  it('ends at the site, where nothing is to buy', async () => {
    const site = {
      system_id64: '10477373803',
      system: 'Sol',
      market_id: 3963439106,
      station: 'Test Site',
      goods: [],
    };
    vi.mocked(api.getMyRoute).mockResolvedValue(
      only(at(stops.length, { stops: [...stops, site] })),
    );
    render(RouteTestHost);
    const box = await screen.findByTestId('route-box');
    expect(box).toHaveTextContent('Stop 5 of 5');
    expect(box).toHaveTextContent('Test Site');
    expect(box).toHaveTextContent('Bring what you bought here');
    expect(box).not.toHaveTextContent('Your carrier');
    expect(within(box).queryByRole('list', { name: /^Buy at/u })).toBeNull();
    cleanup();
    const carrier = { ...site, market_id: 3700000011, station: 'ABC-011' };
    vi.mocked(api.getMyRoute).mockResolvedValue(
      only(at(stops.length, { stops: [...stops, carrier] })),
    );
    render(RouteTestHost);
    expect(await screen.findByTestId('route-box')).toHaveTextContent(
      'Your carrier. Bring what you bought here',
    );
  });

  it.each([
    ['A week out', 'Your trip “A week out”'],
    // A claim sent by itself, say.
    [null, 'Your trip'],
  ])(
    'says that a trip waits, and brings it back by one press: %s',
    async (name, called) => {
      const waiting = [
        {
          commander: null,
          trip_id: name && '00000000-0000-4000-8000-000000000077',
          name,
          done: 5,
          stops: 9,
          behind: ['1', '2', '3', '4', '5'],
        },
      ];
      vi.mocked(api.getMyRoute).mockResolvedValue({ ...only(at(1)), waiting });
      vi.mocked(api.takeOffMyRoute).mockResolvedValue(
        only(at(5, { kind: 'trip', route_id: 'the-trip' })),
      );
      render(RouteTestHost);
      expect(await screen.findByTestId('trip-waits')).toHaveTextContent(
        `${called} waits at stop 6 of 9. It is back once these are done.`,
      );
      await fireEvent.click(screen.getByTestId('trip-back'));
      expect(await screen.findByTestId('trip-came-back')).toHaveTextContent(
        `${called} is back in EDMC, at stop 6 of 9.`,
      );
      expect(api.takeOffMyRoute).toHaveBeenCalledWith('account-a', at(1));
      await waitFor(() => expect(screen.queryByTestId('route-box')).toBeNull());
    },
  );

  it('keeps the shopping in view while it waits for a stop put before it, for whom it is', async () => {
    const errand = at(0, {
      kind: 'trip',
      commander: TWO.journal_fid,
      stops: [
        {
          system_id64: '10477373803',
          system: 'Sol',
          words: 'Sell samples at Test Port',
          put_in: true,
        },
      ],
    });
    vi.mocked(api.getMyRoute).mockResolvedValue({
      routes: [errand],
      commanders: [ONE, TWO],
      waiting: [
        {
          commander: TWO.journal_fid,
          kind: 'buying',
          done: 1,
          stops: 4,
          behind: [],
        },
      ],
    });
    vi.mocked(api.takeOffMyRoute).mockResolvedValue({
      routes: [at(1, { commander: TWO.journal_fid })],
      commanders: [ONE, TWO],
    });
    render(RouteTestHost);
    const box = await screen.findByRole('region', {
      name: 'Your stops: Test Commander Two',
    });
    expect(box).toHaveTextContent('Sell samples at Test Port');
    expect(box).toHaveTextContent(
      'Your shopping waits at stop 2 of 4. It is back once this is done.',
    );
    await fireEvent.click(
      within(box).getByRole('button', { name: 'Back to your shopping now' }),
    );
    expect(await screen.findByTestId('trip-came-back')).toHaveTextContent(
      'Your shopping is back in EDMC, at stop 2 of 4.',
    );
    expect(await screen.findByTestId('route-box')).toHaveTextContent(
      'Stop 2 of 4',
    );
    expect(screen.queryByTestId('route-waits')).toBeNull();
  });

  it('says nothing of a trip where none waited', async () => {
    vi.mocked(api.getMyRoute).mockResolvedValue(only(at(1)));
    render(RouteTestHost);
    await fireEvent.click(await screen.findByTestId('route-off'));
    await waitFor(() => expect(screen.queryByTestId('route-box')).toBeNull());
    expect(screen.queryByTestId('trip-came-back')).toBeNull();
  });

  it('says beside a stop still ahead what has sold out since, and goes on counting', async () => {
    vi.useFakeTimers({
      toFake: ['Date', 'setInterval', 'clearInterval'],
      now: new Date('2026-12-23T21:00:00Z'),
    });
    try {
      const [behind, next, later] = stops;
      const gone = (stop: typeof next, first: number, last: number) =>
        stop.goods!.slice(first, last).map((good) => ({
          market_id: stop.market_id!,
          symbol: good.symbol,
          seen_at: '2026-12-23T20:40:00Z',
        }));
      vi.mocked(api.getMyRoute).mockResolvedValue({
        ...only(at(1)),
        soldOut: [...gone(next, 0, 1), ...gone(later, 0, 1)],
      });
      render(RouteTestHost);
      const said = await screen.findAllByTestId('route-sold-out');
      expect(said.map((one) => one.textContent)).toEqual([
        `${next.goods![0].name} sold out 20 minutes ago`,
        `${later.goods![0].name} sold out 20 minutes ago`,
      ]);
      expect(said[1].closest('li')).toHaveTextContent(later.station!);
      expect(behind.goods!.length).toBeGreaterThan(0);
      // The page is left open.
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(screen.getAllByTestId('route-sold-out')[0]).toHaveTextContent(
        'sold out 25 minutes ago',
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the stops that were sent from the phone meanwhile', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    fakeChanges.begin();
    try {
      vi.mocked(api.getMyRoute).mockResolvedValue(only());
      render(RouteTestHost);
      await waitFor(() => expect(api.getMyRoute).toHaveBeenCalled());
      await vi.advanceTimersByTimeAsync(0);
      expect(screen.queryByTestId('route-box')).toBeNull();
      vi.mocked(api.getMyRoute).mockResolvedValue(only(at(0)));
      fakeChanges.say('stops');
      await vi.advanceTimersByTimeAsync(0);
      expect(screen.getByTestId('route-box')).toHaveTextContent('Stop 1 of 4');
      const inAnHour = async () => {
        vi.mocked(api.getMyRoute).mockClear();
        await vi.advanceTimersByTimeAsync(60 * 60_000);
        return vi.mocked(api.getMyRoute).mock.calls.length;
      };
      // What sells out on the way is not among what the site can tell.
      expect(await inAnHour()).toBe(30);
      vi.mocked(api.getMyRoute).mockResolvedValue(only(at(stops.length)));
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      expect(await inAnHour()).toBeLessThanOrEqual(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says when a list was sent, once that is long ago, as the front page does', async () => {
    const days = (count: number) =>
      new Date(Date.now() - count * 86_400_000).toISOString();
    vi.mocked(api.getMyRoute).mockResolvedValue(
      only(
        at(1, { sent_at: days(3) }),
        at(1, { route_id: 'old', sent_at: days(300) }),
      ),
    );
    render(RouteTestHost);
    const places = await screen.findAllByTestId('route-place');
    expect(places[0].textContent).toBe('Stop 2 of 4');
    expect(places[1].textContent).toMatch(
      /^Stop 2 of 4, sent on \d+ \w+ \d{4}$/u,
    );
  });

  it('names a few goods that sold out, and counts the rest', () => {
    const goods = ['Steel', 'Titanium', 'Copper', 'Polymers'].map((name) => ({
      symbol: name.toLowerCase(),
      name,
      tonnes: 5,
    }));
    const now = new Date('2026-12-23T21:00:00Z');
    const said = (count: number, market_id = 7) =>
      soldOutText(
        { market_id: 7, goods },
        goods.slice(0, count).map(({ symbol }) => ({
          market_id,
          symbol,
          seen_at: '2026-12-23T19:00:00Z',
        })),
        now,
      );
    expect([1, 2, 3, 4].map((count) => said(count))).toEqual([
      'Steel sold out 2 hours ago',
      'Steel and Titanium sold out 2 hours ago',
      'Steel, Titanium and Copper sold out 2 hours ago',
      'Steel, Titanium and 2 more sold out 2 hours ago',
    ]);
    expect([said(0), said(4, 8)]).toEqual([null, null]);
  });

  it('says in one line that it is done, and goes back or is taken off', async () => {
    vi.mocked(api.getMyRoute).mockResolvedValue(only(at(3)));
    render(RouteTestHost);
    await fireEvent.click(await screen.findByRole('button', { name: 'Done' }));
    const line = await screen.findByTestId('route-done');
    expect(line).toHaveTextContent(/^All 4 stops done/u);
    expect(screen.queryByTestId('route-box')).toBeNull();
    await fireEvent.click(within(line).getByRole('button', { name: 'Back' }));
    expect(await screen.findByTestId('route-place')).toHaveTextContent(
      'Stop 4 of 4',
    );
    expect(screen.queryByTestId('route-done')).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    const again = within(await screen.findByTestId('route-done'));
    await fireEvent.click(again.getByRole('button', { name: 'Take it off' }));
    await waitFor(() => expect(screen.queryByTestId('route-done')).toBeNull());
    expect(api.takeOffMyRoute).toHaveBeenCalledWith('account-a', at(4));
  });

  describe('of two commanders', () => {
    const id = (last: number) => `00000000-0000-4000-8000-0000000000${last}`;
    const of = (who: typeof ONE, done: number, route_id: string) =>
      at(done, { commander: who.journal_fid, route_id });
    /** What the site has, as EDMC or another page changes it. */
    let there: MyRoute[];
    const now = async (...routes: MyRoute[]) => {
      there = routes;
      fakeChanges.say('stops');
      await vi.advanceTimersByTimeAsync(0);
    };
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
      fakeChanges.begin();
      const said = () => ({ routes: there, commanders: [ONE, TWO] });
      vi.mocked(api.getMyRoute).mockImplementation(async () => said());
      vi.mocked(api.takeOffMyRoute).mockImplementation(async (_, route) => {
        there = there.filter((one) => one.route_id !== route.route_id);
        return said();
      });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('those that are done share one line and one key, and nothing goes that is not done', async () => {
      const [first, second] = [of(ONE, 3, id(61)), of(TWO, 3, id(62))];
      const ended = [first, second].map((one) => ({ ...one, done: 4 }));
      there = [first, second];
      render(RouteTestHost);
      await waitFor(() =>
        expect(screen.getAllByTestId('route-box')).toHaveLength(2),
      );
      // EDMC has moved one on.
      await now(first, ended[1]);
      expect(screen.getByTestId('route-done')).toHaveTextContent(
        /^Test Commander Two: all 4 stops done/u,
      );
      expect(screen.getByTestId('route-box')).toHaveTextContent('Stop 4 of 4');
      await now(...ended);
      const line = screen.getByTestId('route-done');
      expect(line).toHaveTextContent(
        /^Test Commander Two, Test Commander One: all stops done/u,
      );
      expect(screen.queryByTestId('route-box')).toBeNull();
      // Back is for the one that ended last.
      await fireEvent.click(
        within(line).getByRole('button', { name: 'Back: Test Commander One' }),
      );
      expect(api.moveMyRoute).toHaveBeenLastCalledWith(
        'account-a',
        ended[0],
        3,
      );
      await now(first, ended[1]);
      await fireEvent.click(
        screen.getByRole('button', { name: 'Take it off' }),
      );
      await waitFor(() =>
        expect(screen.queryByTestId('route-done')).toBeNull(),
      );
      expect(there).toEqual([first]);
      expect(screen.getByTestId('route-box')).toHaveTextContent('Stop 4 of 4');
    });

    it('go together with one press', async () => {
      const both = [of(ONE, 3, id(61)), of(TWO, 3, id(62))];
      there = both;
      render(RouteTestHost);
      await waitFor(() =>
        expect(screen.getAllByTestId('route-box')).toHaveLength(2),
      );
      await now(...both.map((one) => ({ ...one, done: 4 })));
      await fireEvent.click(
        screen.getByRole('button', { name: 'Take them off' }),
      );
      await waitFor(() =>
        expect(screen.queryByTestId('route-done')).toBeNull(),
      );
      expect(there).toEqual([]);
    });

    it('are not there when the page is opened after they are done', async () => {
      there = [of(ONE, 4, id(61)), of(TWO, 1, id(62))];
      render(RouteTestHost);
      expect(await screen.findByTestId('route-box')).toHaveTextContent(
        'Your stops: Test Commander Two',
      );
      expect(screen.queryByTestId('route-done')).toBeNull();
    });
  });

  it('stays where it is, and says so, when the site does not answer', async () => {
    vi.mocked(api.getMyRoute).mockResolvedValue(only(at(1)));
    vi.mocked(api.moveMyRoute).mockRejectedValue(
      new ApiError(503, '/api/v1/route/move', null),
    );
    render(RouteTestHost);
    await fireEvent.click(await screen.findByTestId('route-next'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again');
    expect(screen.getByTestId('route-place')).toHaveTextContent('Stop 2 of 4');
  });

  it('knows its own stops by the stations and the tonnes', () => {
    expect(sameStops(at(2), stops)).toBe(true);
    expect(sameStops(at(2), stops.slice(1))).toBe(false);
    expect(
      sameStops(at(2), [
        { ...stops[0], goods: stops[0].goods!.slice(1) },
        ...stops.slice(1),
      ]),
    ).toBe(false);
    expect(sameStops(null, stops)).toBe(false);
  });
});
