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
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@ed-finder/api-client/core';
import * as api from '$lib/api/client';
import type { HaulSellersAnswer, MyRoute } from '$lib/api/client';
import { sameStops, stopsOf } from './my-route.svelte';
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
const at = (done: number): MyRoute => ({
  route_id: '00000000-0000-4000-8000-000000000056',
  kind: 'buying',
  stops,
  done,
  sent_at: '2026-12-23T14:00:00Z',
});

describe('the stops sent to EDMC', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(api.moveMyRoute).mockImplementation(async (_, __, done) =>
      at(done),
    );
  });
  afterEach(() => cleanup());

  it('shows nothing until some have been sent', async () => {
    vi.mocked(api.getMyRoute).mockResolvedValue(null);
    render(RouteTestHost);
    await waitFor(() => expect(api.getMyRoute).toHaveBeenCalled());
    expect(screen.queryByTestId('route-box')).toBeNull();
  });

  it('shows the one that is next, with what to buy, and moves on and back', async () => {
    vi.mocked(api.getMyRoute).mockResolvedValue(at(0));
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

  it('says when it is done, and is gone when it is taken off', async () => {
    vi.mocked(api.getMyRoute).mockResolvedValue(at(4));
    render(RouteTestHost);
    expect(await screen.findByTestId('route-place')).toHaveTextContent(
      'All 4 done',
    );
    expect(screen.queryByTestId('route-next')).toBeNull();
    await fireEvent.click(screen.getByTestId('route-off'));
    await waitFor(() => expect(screen.queryByTestId('route-box')).toBeNull());
    expect(api.takeOffMyRoute).toHaveBeenCalledWith('account-a');
  });

  it('stays where it is, and says so, when the site does not answer', async () => {
    vi.mocked(api.getMyRoute).mockResolvedValue(at(1));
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
