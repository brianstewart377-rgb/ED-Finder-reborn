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
import type { HaulSellersAnswer, MyRoute, MyRoutes } from '$lib/api/client';
import { sameStops, stopsOf } from './my-route.svelte';
import { ONE, TWO } from './__fixtures__/the-routes';
import RouteTestHost from './RouteTestHost.svelte';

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
      commanders: [ONE, TWO],
    });
    render(RouteTestHost);
    const boxes = await screen.findAllByTestId('route-box');
    expect(
      boxes.map((box) => within(box).getByRole('heading').textContent!.trim()),
    ).toEqual([
      'Your stops: Test Commander Two',
      'Your stops: Test Commander One',
    ]);
    expect(boxes[0]).toHaveTextContent('Stop 1 of 2');
    expect(boxes[1]).toHaveTextContent('Stop 2 of 4');
    // One key of the page is the main one.
    expect(document.querySelectorAll('.kit-key.main')).toHaveLength(1);
    await fireEvent.click(
      screen.getByRole('button', { name: 'Next stop: Test Commander One' }),
    );
    expect(api.moveMyRoute).toHaveBeenCalledWith('account-a', one, 2);
  });

  it('says when it is done, and is gone when it is taken off', async () => {
    vi.mocked(api.getMyRoute).mockResolvedValue(only(at(4)));
    render(RouteTestHost);
    expect(await screen.findByTestId('route-place')).toHaveTextContent(
      'All 4 done',
    );
    expect(screen.queryByTestId('route-next')).toBeNull();
    await fireEvent.click(screen.getByTestId('route-off'));
    await waitFor(() => expect(screen.queryByTestId('route-box')).toBeNull());
    expect(api.takeOffMyRoute).toHaveBeenCalledWith('account-a', at(4));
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
