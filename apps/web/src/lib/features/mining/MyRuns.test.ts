// My runs, with the runs of a made-up member: what they sold and when is made up; the
// systems, stations and prices are real (Spansh, 1 January 2027).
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
import * as api from '$lib/api/client';
import type { MyMiningRates, MyMiningRuns } from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import { ask } from '$lib/components/kit/ask';
import { SEND_MINING } from '$lib/components/plugin-sent';
import ratesAnswer from '../../../../cypress/fixtures/journeys/mining/my-rates.json';
import olderAnswer from '../../../../cypress/fixtures/journeys/mining/my-runs-older.json';
import runsAnswer from '../../../../cypress/fixtures/journeys/mining/my-runs.json';
import Mining from './MiningBoardTestHost.svelte';
import { goodsOf, runMerits, stoodWords } from './runs';

vi.mock('$lib/api/client', async () => ({
  ...(await import('$lib/marks/__fixtures__/the-account')).marksApi,
  getMiningPlaces: vi.fn(),
  getMyMiningRates: vi.fn(),
  getMyMiningRuns: vi.fn(),
  deleteMyMiningRuns: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  autocompleteSystems: vi.fn(),
  getMyRoute: vi.fn(),
  sendMyRoute: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});
vi.mock('$lib/components/kit/ask', () => ({ ask: vi.fn() }));

const runs = runsAnswer as MyMiningRuns;
const older = olderAnswer as MyMiningRuns;
const rates = ratesAnswer as MyMiningRates;
const none: MyMiningRuns = {
  ready: true,
  all: { runs: 0, sales: 0, tons: 0, credits: 0, merits: 0 },
  runs: [],
  older: null,
};
const session = auth as unknown as { set: (state: Partial<AuthState>) => void };
const theRuns = vi.mocked(api.getMyMiningRuns);
const theRates = vi.mocked(api.getMyMiningRates);
const remove = vi.mocked(api.deleteMyMiningRuns);
const show = () => render(Mining, { asked: 'runs' });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-01T22:30:00Z'));
  localStorage.clear();
  session.set({
    loading: false,
    authenticated: true,
    user: { account_id: 'an-account' } as AuthState['user'],
  });
  theRuns.mockImplementation(async (before) => (before ? older : runs));
  theRates.mockResolvedValue(rates);
  remove.mockResolvedValue();
  vi.mocked(ask).mockResolvedValue(true);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('My runs', () => {
  it('has the last run, good by good', async () => {
    show();
    const last = await screen.findByTestId('last-run');
    expect(last).toHaveTextContent(
      'Test Commander One · sold at The Silver Lining, LHS 2661',
    );
    expect(last).toHaveTextContent('16,632');
    expect(last).toHaveTextContent('192 t for 42.1 M credits');
    expect(last).toHaveTextContent(
      /LHS 2661 was a Stronghold then, and had 72% of what its level holds\.\s*One merit for 2,480 credits\./u,
    );
    const rows = within(last)
      .getAllByRole('row')
      .slice(1)
      .map((row) => row.textContent?.replaceAll(/\s+/gu, ' ').trim());
    expect(rows).toEqual([
      'Platinum150 t36.6 M14,762',
      'Osmium22 t4.3 M1,744',
      'Samarium12 t0.3 M126',
      'Painitehad been on a carrier8 t0.8 Mnone',
    ]);
  });
  it('says at least, where of some of it the merits are not known', async () => {
    const [first] = runs.runs;
    const [, ...rest] = first.sales;
    theRuns.mockResolvedValue({
      ...runs,
      all: { ...runs.all, merits_not_known: 0 },
      runs: [
        {
          ...first,
          merits: 1_870,
          sales: [{ ...first.sales[0], merits: null }, ...rest],
        },
        ...runs.runs.slice(1),
      ],
    });
    show();
    expect(await screen.findByTestId('last-run')).toHaveTextContent(
      /Merits, at least\s*1,870/u,
    );
    // And of all of them only where it is so.
    expect(document.body).toHaveTextContent('In all: 5 runs, 54,228 merits.');
  });
  it('says not known, and no figure, where no merits are known of any of it', async () => {
    const sales = (merits: number | null) =>
      runs.runs[0].sales.map((sale) => ({ ...sale, merits }));
    const with_ = (merits: number | null): MyMiningRuns => ({
      ...runs,
      runs: [
        {
          ...runs.runs[0],
          merits: 0,
          credits_a_merit: null,
          sales: sales(merits),
        },
      ],
      older: null,
    });
    theRuns.mockResolvedValue(with_(null));
    const { unmount } = show();
    const last = await screen.findByTestId('last-run');
    expect(last).toHaveTextContent(
      /Merits not known 192 t for 42\.1 M credits/u,
    );
    expect(last).not.toHaveTextContent('at least');
    unmount();
    // None came, and that is known.
    theRuns.mockResolvedValue(with_(0));
    show();
    expect(await screen.findByTestId('last-run')).toHaveTextContent(
      /Merits 0 0 192 t/u,
    );
  });
  it('has the ones before, of both commanders, and the older ones on asking', async () => {
    show();
    const before = await screen.findByTestId('runs-before');
    const lines = () =>
      within(before)
        .getAllByRole('listitem')
        .map((one) => one.querySelector('summary')!.textContent);
    expect(lines()).toHaveLength(3);
    expect(lines()[0]).toMatch(
      /Meliae\s*30 December 2026 · Test Commander Two · 180 t\s*13,539/u,
    );
    expect(lines()[1]).toMatch(/Ross 1047.*a free system/su);
    expect(lines()[2]).toMatch(/Test Commander Two · 102 t.*at least 943/su);
    expect(before).toHaveTextContent(
      'Sold at Crackrock Cavern. LHS 2661 was a Stronghold then. How strongly it was held is not known.',
    );
    // Of one sale it is not known what it gave.
    expect(before).toHaveTextContent('In all: 5 runs, at least 54,228 merits.');
    await fireEvent.click(
      within(before).getByRole('button', { name: 'Show older ones' }),
    );
    await waitFor(() => expect(lines()).toHaveLength(4));
    expect(theRuns.mock.lastCall![0]).toBe(runs.older);
    expect(
      within(before).queryByRole('button', { name: 'Show older ones' }),
    ).toBeNull();
  });
  it('says what one merit costs them, and whose figure it is where they have none', async () => {
    show();
    const own = await screen.findByTestId('own-rates');
    await waitFor(() =>
      expect(own).toHaveTextContent(
        /In LHS 2661\s*2,5013 runs: 2,480 to 2,520/u,
      ),
    );
    expect(own).toHaveTextContent(
      /In a system of your power\s*2,5203 runs: 2,480 to 2,550/u,
    );
    expect(own).not.toHaveTextContent(/rank 85|far past/u);
    // A free system has its own line, and not a second one by its name.
    expect(own).not.toHaveTextContent('Ross 1047');
    expect(own).toHaveTextContent(
      /In another power's system\s*not from you yetnobody has a figure/u,
    );
    expect(own).not.toHaveTextContent('Edmund Mahon');
  });
  it('keeps the rates of two powers apart', async () => {
    theRates.mockResolvedValue({
      ...rates,
      rates: [
        ...rates.rates,
        { ...rates.rates[0], power: 'Yuri Grom', credits_a_merit: 1_700 },
      ],
    });
    show();
    expect(
      await screen.findByRole('heading', { name: 'Yuri Grom' }),
    ).toBeVisible();
    expect(screen.getByTestId('own-rates')).toHaveTextContent('1,700');
    expect(screen.getByTestId('own-rates')).toHaveTextContent('2,520');
  });
  it('names nobody where there is one commander', async () => {
    theRuns.mockResolvedValue({
      ...runs,
      runs: runs.runs.filter(({ journal_fid }) => journal_fid === 'F1000001'),
      older: null,
    });
    show();
    expect(await screen.findByTestId('last-run')).not.toHaveTextContent(
      'Test Commander',
    );
  });
  it('can be read by a screen reader', async () => {
    show();
    await screen.findByTestId('last-run');
    expect(
      await axe.run(document.body, {
        rules: {
          'color-contrast': { enabled: false },
          region: { enabled: false },
        },
      }),
    ).toMatchObject({ violations: [] });
  });
});

describe('a run', () => {
  const [last] = runs.runs;
  const [sale] = last.sales;
  it('has a good that was sold in parts on one line, if it is from one place', () => {
    const parts = { ...last, sales: [sale, { ...sale, tons: 10, merits: 5 }] };
    expect(goodsOf(parts)).toMatchObject([
      { tons: 160, merits: sale.merits! + 5, from: '' },
    ]);
    const apart = {
      ...last,
      sales: [sale, { ...sale, came_from: 'mixed' as const, mined_in: null }],
    };
    expect(goodsOf(apart).map(({ from }) => from)).toEqual([
      '',
      'from more than one place',
    ]);
    const unsure = { ...last, sales: [sale, { ...sale, merits: null }] };
    expect(goodsOf(unsure)[0].merits).toBeNull();
  });
  it('says where it was mined if that is another system', () => {
    expect(goodsOf(runs.runs[2])[0].from).toBe('mined in LHS 350');
  });
  it('never makes none of what is not known', () => {
    const with_ = (merits: number | null) => ({
      ...last,
      merits: merits ?? 0,
      sales: [{ ...sale, merits }],
    });
    expect(runMerits(with_(0))).toBe('none');
    expect(runMerits(with_(null))).toBe('not known');
    expect(runMerits(with_(1_200))).toBe('1,200');
  });
  it('says who held it', () => {
    expect(
      stoodWords({ ...last, stood: 'anothers', holder: 'Yuri Grom' }),
    ).toBe("LHS 2661 was Yuri Grom's then.");
  });
});

describe('without any', () => {
  it('says where the box is', async () => {
    theRuns.mockResolvedValue(none);
    show();
    const how = await screen.findByTestId('runs-none');
    expect(how).toHaveTextContent(SEND_MINING.name);
    expect(how).toHaveTextContent('File, Settings, and the ED-Finder tab');
    expect(how).toHaveTextContent('Send past journals');
    expect(screen.queryByRole('button', { name: 'Delete my runs' })).toBeNull();
  });
  it.each([
    ['the table is not there', async () => ({ ...none, ready: false })],
    [
      'the site is an older one',
      async () => {
        throw new ApiError(404, '/my-runs', { detail: 'Not Found' });
      },
    ],
  ])('says that it comes later where %s', async (_why, says) => {
    theRuns.mockImplementation(says);
    show();
    expect(await screen.findByTestId('runs-not-yet')).toBeVisible();
    expect(screen.queryByTestId('runs-none')).toBeNull();
  });
  it('says what went wrong, and asks again on a press', async () => {
    theRuns.mockRejectedValueOnce(
      new ApiError(503, '/my-runs', { detail: 'That took too long.' }),
    );
    show();
    expect(await screen.findByTestId('runs-problem')).toHaveTextContent(
      'That took too long.',
    );
    await fireEvent.click(screen.getByRole('button', { name: 'Look again' }));
    await screen.findByTestId('last-run');
  });
  it('asks nothing of a visitor', async () => {
    session.set({ loading: false, authenticated: false, user: null });
    show();
    await screen.findByTestId('runs-signed-out');
    expect(theRuns).not.toHaveBeenCalled();
    expect(theRates).not.toHaveBeenCalled();
  });
});

describe('Delete my runs', () => {
  const press = async () =>
    fireEvent.click(
      await screen.findByRole('button', { name: 'Delete my runs' }),
    );
  it('asks first, and does nothing on no', async () => {
    vi.mocked(ask).mockResolvedValue(false);
    show();
    await press();
    expect(ask).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Delete my runs?', danger: true }),
    );
    expect(remove).not.toHaveBeenCalled();
  });
  it('deletes them, and the rates with them', async () => {
    show();
    await press();
    await waitFor(() => expect(remove).toHaveBeenCalledOnce());
    theRuns.mockResolvedValue(none);
    await screen.findByText('Your runs are deleted.');
    await waitFor(() => expect(theRates).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.getByText('Your runs are deleted.')).toHaveFocus(),
    );
  });
  it('says so where it did not work, and keeps them in view', async () => {
    remove.mockRejectedValue(new ApiError(502, '/my-runs', '<html>'));
    show();
    await press();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'They could not be deleted just now.',
    );
    expect(screen.getByTestId('last-run')).toBeVisible();
  });
});

describe('the two views', () => {
  it('are one press apart', async () => {
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
      system: null,
      place: null,
    } as never);
    vi.mocked(api.getMyRoute).mockResolvedValue({
      ready: true,
      routes: [],
    } as never);
    render(Mining);
    const to = await screen.findByRole('button', { name: 'My runs' });
    expect(theRuns).not.toHaveBeenCalled();
    await fireEvent.click(to);
    await screen.findByTestId('last-run');
    expect(to).toHaveAttribute('aria-pressed', 'true');
    await fireEvent.click(
      screen.getByRole('button', { name: 'Where to mine' }),
    );
    expect(screen.queryByTestId('last-run')).toBeNull();
  });
});
