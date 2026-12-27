// The Haul page's carrier panel, for what it does about each of the member's
// carriers: figures typed for one of two, and a carrier they no longer have.
// The rest of it is tested with the page (HaulBoard.test.ts).
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@ed-finder/api-client/core';
import type {
  HaulCarriersAnswer,
  HaulGood,
  HaulMyCarrier,
} from '$lib/api/client';
import * as api from '$lib/api/client';
import {
  ONE as FIRST,
  theRoutes,
  TWO as SECOND,
} from '$lib/features/route/__fixtures__/the-routes';
import CarrierPanel from './CarrierPanelTestHost.svelte';

vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  ...(await import('$lib/features/route/__fixtures__/the-routes')).routesApi,
  getCarrierLink: vi.fn(),
  putCarrierStock: vi.fn(),
  setCarrierMine: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: writable({ user: { account_id: 'account-a' } }) };
});

const ONE: HaulMyCarrier = {
  carrier_id: '3700000007',
  callsign: 'AAA-000',
  commander_name: 'Test Commander One',
};
const TWO: HaulMyCarrier = {
  carrier_id: '3700000009',
  callsign: 'BBB-111',
  commander_name: 'Test Commander Two',
};
// 300 t on One's and 200 t on Two's: the page's own table shows 500.
const steel: HaulGood = {
  symbol: 'steel',
  name: 'Steel',
  required: 5000,
  provided: 0,
  left: 5000,
  carrier: 500,
  to_buy: 4500,
  by_carrier: { [ONE.carrier_id]: 300, [TWO.carrier_id]: 200 },
};
const whereabouts = (...mine: HaulMyCarrier[]): HaulCarriersAnswer => ({
  ready: true,
  carriers: mine,
});

const oncarriers = vi.fn();
const onsaved = vi.fn();
const panel = (mine: HaulMyCarrier[], more = {}) => ({
  goods: [steel],
  mine,
  seen: true,
  carriers: whereabouts(...mine),
  carriersFailed: false,
  haulingTo: null,
  oncarriers,
  onreturned: () => {},
  onsaved,
  ...more,
});

beforeEach(() => {
  vi.clearAllMocks();
  theRoutes.clear();
  theRoutes.ready = false;
  vi.mocked(api.getCarrierLink).mockReturnValue(new Promise(() => {}));
  vi.mocked(api.putCarrierStock).mockResolvedValue({ saved: 1, at: '' });
  vi.mocked(api.setCarrierMine).mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('typing what is on one of two carriers', () => {
  const box = () => screen.getByTestId('haul-carrier-type-steel');
  const type = (value: string) => fireEvent.input(box(), { target: { value } });

  it('asks which, shows what is on that one, and saves to it', async () => {
    render(CarrierPanel, panel([ONE, TWO]));
    const which = screen.getByLabelText('Which carrier');
    expect(
      within(which)
        .getAllByRole('option')
        .map((one) => one.textContent),
    ).toEqual(['AAA-000, Test Commander One', 'BBB-111, Test Commander Two']);
    expect(box()).toHaveAttribute('placeholder', '300 t');
    // What is on both added up is a figure like any other.
    await type('500');
    await fireEvent.click(
      screen.getByRole('button', { name: 'Save for AAA-000' }),
    );
    await waitFor(() =>
      expect(api.putCarrierStock).toHaveBeenLastCalledWith(
        [{ symbol: 'steel', tonnes: 500 }],
        ONE.carrier_id,
      ),
    );
    expect(
      await screen.findByTestId('haul-carrier-type-done'),
    ).toHaveTextContent('Kept 1 figure for AAA-000.');

    await fireEvent.change(which, { target: { value: TWO.carrier_id } });
    expect(box()).toHaveAttribute('placeholder', '200 t');
    expect(screen.queryByTestId('haul-carrier-type-done')).toBeNull();
    await type('300');
    await fireEvent.click(
      screen.getByRole('button', { name: 'Save for BBB-111' }),
    );
    await waitFor(() =>
      expect(api.putCarrierStock).toHaveBeenLastCalledWith(
        [{ symbol: 'steel', tonnes: 300 }],
        TWO.carrier_id,
      ),
    );
  });

  it('does not take figures read off one for the other', async () => {
    render(CarrierPanel, panel([ONE, TWO]));
    await type('1200');
    await fireEvent.change(screen.getByLabelText('Which carrier'), {
      target: { value: TWO.carrier_id },
    });
    expect(box()).toHaveValue('');
  });

  it('asks nothing of a member with one', async () => {
    render(CarrierPanel, panel([ONE]));
    expect(screen.queryByLabelText('Which carrier')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Save carrier figures' }),
    ).toBeVisible();
  });
});

describe('a carrier the member no longer has', () => {
  const ask = () =>
    fireEvent.click(screen.getByTestId(`haul-carrier-gone-${ONE.carrier_id}`));

  it('asks first, and one press changes nothing', async () => {
    const { container } = render(CarrierPanel, panel([ONE, TWO]));
    await ask();
    const asking = screen.getByRole('group', {
      name: 'Stop counting AAA-000, Test Commander One?',
    });
    // The safe answer has the focus, and Escape gives it too.
    expect(within(asking).getByTestId('haul-carrier-gone-no')).toHaveFocus();
    const found = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(found.violations).toEqual([]);
    await fireEvent.keyDown(asking, { key: 'Escape' });
    await waitFor(() =>
      expect(
        screen.getByTestId(`haul-carrier-gone-${ONE.carrier_id}`),
      ).toHaveFocus(),
    );
    expect(api.setCarrierMine).not.toHaveBeenCalled();
  });

  it('stops counting it, asks the site again, and can put it back', async () => {
    const page = render(CarrierPanel, panel([ONE, TWO]));
    await ask();
    await fireEvent.click(screen.getByTestId('haul-carrier-gone-yes'));
    const said = await screen.findByTestId('haul-carrier-gone');
    expect(api.setCarrierMine).toHaveBeenLastCalledWith(ONE.carrier_id, false);
    expect(said).toHaveTextContent(
      'AAA-000, Test Commander One no longer counts.',
    );
    expect(oncarriers).toHaveBeenCalledOnce();
    expect(onsaved).toHaveBeenCalledOnce();
    // It is off the list before the site has said the list again, the other
    // one is still there, and the way back has the focus.
    expect(screen.queryByRole('group', { name: /Stop counting/ })).toBeNull();
    expect(
      within(screen.getByTestId('haul-carrier-where')).queryByText(
        'AAA-000, Test Commander One',
      ),
    ).toBeNull();
    expect(
      screen.getByTestId(`haul-carrier-gone-${TWO.carrier_id}`),
    ).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Put it back' })).toHaveFocus(),
    );
    // The way back stays when the site's new answer has come without it.
    await page.rerender(panel([TWO]));
    await fireEvent.click(screen.getByRole('button', { name: 'Put it back' }));
    await waitFor(() =>
      expect(screen.queryByTestId('haul-carrier-gone')).toBeNull(),
    );
    expect(api.setCarrierMine).toHaveBeenLastCalledWith(ONE.carrier_id, true);
    expect(onsaved).toHaveBeenCalledTimes(2);
  });

  it('says so when the site could not do it, and goes on counting it', async () => {
    vi.mocked(api.setCarrierMine).mockRejectedValue(
      new ApiError(503, '', { detail: 'Haul is not ready on this site yet.' }),
    );
    render(CarrierPanel, panel([ONE]));
    await ask();
    await fireEvent.click(screen.getByTestId('haul-carrier-gone-yes'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Haul is not ready on this site yet.',
    );
    expect(screen.queryByTestId('haul-carrier-gone')).toBeNull();
    expect(onsaved).not.toHaveBeenCalled();
  });
});

describe('the fuel for the way to where the goods go', () => {
  const place = (more = {}): HaulCarriersAnswer => ({
    ready: true,
    carriers: [
      {
        ...ONE,
        system_id64: '1694121347427',
        system_name: 'HR 3635',
        seen_at: new Date().toISOString(),
        distance_ly: 1730,
        fuel_t: 290,
        fuel_at: new Date().toISOString(),
        tritium_t: 0,
        used_t: 23_297,
        tritium_near: {
          station_name: 'Test Port',
          system_id64: '10477373803',
          system_name: 'Sol',
          distance_ly: 12,
          largest_pad: 'L',
          supply: 9_400,
          market_updated_at: '2026-12-20T10:00:00Z',
          old: false,
        },
        ...more,
      },
    ],
  });
  const line = () =>
    screen
      .getByTestId('haul-carrier-fuel')
      .textContent!.replace(/\s+/gu, ' ')
      .trim();

  it('is one line, with who sells more where that is needed', async () => {
    render(
      CarrierPanel,
      panel([ONE], { carriers: place(), haulingTo: 'LP 634-1' }),
    );
    expect(line()).toMatch(
      /^1,730 ly from LP 634-1: 4 carrier jumps ?, about 440 t of tritium\. In the tank: 290 t\. Nearest seller: Test Port, Sol, 12 ly ?About the fuel/u,
    );
    expect(
      screen.getByRole('button', { name: 'Copy Sol' }),
    ).toBeInTheDocument();
    // Where it is to jump to, for its own map in the game.
    expect(
      screen.getByRole('button', { name: 'Copy LP 634-1' }),
    ).toBeInTheDocument();
    expect(
      (await axe.run(screen.getByTestId('haul-carrier-where'))).violations,
    ).toEqual([]);
  });

  it('sends the seller to whose carrier it is', async () => {
    theRoutes.ready = true;
    theRoutes.commanders = [FIRST, SECOND];
    render(
      CarrierPanel,
      panel([ONE], {
        carriers: place({ commander_name: SECOND.commander_name }),
        haulingTo: 'LP 634-1',
      }),
    );
    await fireEvent.click(
      await screen.findByRole('button', {
        name: 'Next stop in EDMC for Test Commander Two: Sol',
      }),
    );
    await waitFor(() =>
      expect(theRoutes.routes).toMatchObject([
        {
          commander: SECOND.journal_fid,
          stops: [{ system: 'Sol', words: 'Buy tritium at Test Port' }],
        },
      ]),
    );
  });

  it('says that there is enough, or only the jumps while nothing is known of it', () => {
    const { unmount } = render(
      CarrierPanel,
      panel([ONE], {
        carriers: place({ tritium_t: 500 }),
        haulingTo: 'LP 634-1',
      }),
    );
    expect(line()).toContain(
      'In the tank: 290 t, and 500 t in the hold. That is enough.',
    );
    expect(line()).not.toContain('seller');
    unmount();
    render(
      CarrierPanel,
      panel([ONE], {
        carriers: place({ fuel_t: null, used_t: null }),
        haulingTo: 'LP 634-1',
      }),
    );
    expect(line()).toMatch(/^1,730 ly from LP 634-1: 4 carrier jumps$/u);
  });
});
