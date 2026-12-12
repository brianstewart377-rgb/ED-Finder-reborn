import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
import type { HaulAnswer, HaulGood, HaulTable } from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import HaulBoard from './HaulBoardTestHost.svelte';

vi.mock('$lib/api/client', () => ({
  getHaul: vi.fn(),
  getHaulSellers: vi.fn(),
  autocompleteSystems: vi.fn(),
  getPluginKeys: vi.fn(),
  makePluginKey: vi.fn(),
  cancelPluginKey: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

// EDDI's two real depot lists (tests/fixtures/haul), as the site answers
// for them: what is left of each good is needed minus delivered.
interface Depot {
  event: string;
  MarketID: number;
  timestamp: string;
  ConstructionProgress: number;
  ResourcesRequired: {
    Name: string;
    Name_Localised: string;
    RequiredAmount: number;
    ProvidedAmount: number;
  }[];
}
const depots = readFileSync(
  resolve(
    process.cwd(),
    '../../tests/fixtures/haul/eddi-colonisation-samples.jsonl',
  ),
  'utf8',
)
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line) as Depot)
  .filter((event) => event.event === 'ColonisationConstructionDepot');

function goodsOf(depot: Depot): HaulGood[] {
  return depot.ResourcesRequired.filter(
    (good) => good.RequiredAmount > good.ProvidedAmount,
  )
    .map((good) => {
      const left = good.RequiredAmount - good.ProvidedAmount;
      return {
        symbol: good.Name.slice(1, -'_name;'.length).toLowerCase(),
        name: good.Name_Localised,
        required: good.RequiredAmount,
        provided: good.ProvidedAmount,
        left,
        carrier: null,
        hold: null,
        to_buy: left,
      };
    })
    .sort((a, b) => b.left - a.left);
}

// Both lists added up, good by good, as the site adds them up.
function addedUp(lists: HaulGood[][]): HaulGood[] {
  const summed = new Map<string, HaulGood>();
  for (const good of lists.flat()) {
    const before = summed.get(good.symbol);
    summed.set(
      good.symbol,
      before
        ? {
            ...before,
            required: before.required + good.required,
            provided: before.provided + good.provided,
            left: before.left + good.left,
            to_buy: before.to_buy + good.to_buy,
          }
        : good,
    );
  }
  return [...summed.values()].sort((a, b) => b.left - a.left);
}

function tableOf(goods: HaulGood[], hold: number | null): HaulTable {
  const left = goods.reduce((sum, good) => sum + good.left, 0);
  return {
    goods,
    left_t: left,
    to_buy_t: goods.reduce((sum, good) => sum + good.to_buy, 0),
    trips: hold ? Math.ceil(left / hold) : null,
  };
}

const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number): string =>
  new Date(Date.now() - days * DAY).toISOString();

// Both builds were read an hour ago, so both count by default.
function answerFor(hold: number | null): HaulAnswer {
  const [first, second] = depots;
  return {
    hold_size_t: hold,
    hold_size_at: hold ? '2026-06-04T18:54:51Z' : null,
    hold_at: null,
    carrier_at: null,
    builds: [
      {
        market_id: second.MarketID,
        read_at: ago(1 / 24),
        system_id64: null,
        system_name: null,
        site_name: null,
        site_type: null,
        progress: second.ConstructionProgress,
        needs: tableOf(goodsOf(second), hold),
      },
      {
        market_id: first.MarketID,
        read_at: ago(1 / 24),
        system_id64: null,
        system_name: 'Col 285 Sector BW-U c3-5',
        site_name: null,
        site_type: 'SpaceConstructionDepot',
        progress: first.ConstructionProgress,
        needs: tableOf(goodsOf(first), hold),
      },
    ],
    together: tableOf(addedUp([goodsOf(first), goodsOf(second)]), hold),
  };
}

function signIn(): void {
  (auth as typeof auth & { set: (value: AuthState) => void }).set({
    authenticated: true,
    loading: false,
    user: {
      account_id: 'account-one',
      commander_name: 'Test Commander',
      is_owner: false,
    },
    ownerClaimAvailable: false,
    error: null,
  });
}

describe('the Haul page', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    vi.mocked(api.getPluginKeys).mockResolvedValue([]);
    // Where to buy has its own tests (WhereToBuy.test.ts); here it only waits.
    vi.mocked(api.getHaulSellers).mockReturnValue(new Promise(() => {}));
    signIn();
  });
  afterEach(() => cleanup());

  it('shows all builds together first, with trips at the hold size', async () => {
    const answer = answerFor(257);
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    const table = await screen.findByTestId('haul-table');
    expect(screen.getByTestId('haul-all')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(table).getAllByRole('row')).toHaveLength(
      answer.together.goods.length + 2,
    );
    expect(screen.getByTestId('haul-left-total')).toHaveTextContent(
      `${answer.together.left_t.toLocaleString()} t`,
    );
    expect(screen.getByTestId('haul-trips')).toHaveTextContent(
      `About ${answer.together.trips} trips at your hold of 257 t.`,
    );
    // The carrier and the hold are not known yet: no columns for them, and
    // still to buy would only repeat still needed.
    expect(within(table).queryByText('On your carrier')).toBeNull();
    expect(within(table).queryByText('In your hold')).toBeNull();
    expect(within(table).queryByText('Still to buy')).toBeNull();
    expect(screen.getByTestId('haul-trips')).toHaveTextContent(
      'at your hold of 257 t. Your carrier and your hold are not taken off yet',
    );
  });

  it('shows where to buy for one build, and asks for a build first', async () => {
    const answer = answerFor(257);
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    await screen.findByTestId('haul-where-pick');
    expect(screen.queryByTestId('haul-where')).toBeNull();
    expect(api.getHaulSellers).not.toHaveBeenCalled();
    const build = answer.builds[1];
    await fireEvent.click(screen.getByTestId(`haul-build-${build.market_id}`));
    expect(await screen.findByTestId('haul-where')).toBeTruthy();
    expect(screen.queryByTestId('haul-where-pick')).toBeNull();
    // Nothing is looked up until Find stations is pressed.
    expect(api.getHaulSellers).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByTestId('haul-find'));
    expect(vi.mocked(api.getHaulSellers).mock.calls[0][0]).toBe(
      build.market_id,
    );
  });

  it('keeps the plugin a click away once there are builds', async () => {
    vi.mocked(api.getHaul).mockResolvedValue(answerFor(257));
    render(HaulBoard);
    const setup = await screen.findByTestId('haul-setup');
    expect(setup).not.toHaveAttribute('open');
    expect(within(setup).getByTestId('plugin-download')).toBeTruthy();
  });

  it('shows one build’s list, biggest first, with its share done', async () => {
    const answer = answerFor(257);
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    const build = answer.builds[1];
    const button = await screen.findByTestId(`haul-build-${build.market_id}`);
    expect(button).toHaveTextContent('Col 285 Sector BW-U c3-5');
    expect(button).toHaveTextContent('Site not named yet · Orbital site');
    expect(button).toHaveTextContent('24% done');
    await fireEvent.click(button);
    expect(button).toHaveAttribute('aria-pressed', 'true');
    // The site is not named yet, so the heading is the system's name.
    expect(
      screen.getByRole('heading', { name: 'Col 285 Sector BW-U c3-5' }),
    ).toBeTruthy();
    const rows = within(screen.getByTestId('haul-table')).getAllByRole('row');
    const names = rows
      .slice(1, -1)
      .map((row) => within(row).getByRole('rowheader').textContent);
    expect(names).toEqual(build.needs.goods.map((good) => good.name));
  });

  it('shows the carrier’s and the hold’s columns once they are known', async () => {
    const answer = answerFor(257);
    const first = answer.builds[1].needs.goods[0];
    answer.builds[1].needs.goods[0] = {
      ...first,
      carrier: Math.floor(first.left / 2),
      hold: 0,
      to_buy: first.left - Math.floor(first.left / 2),
    };
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    await fireEvent.click(
      await screen.findByTestId(`haul-build-${answer.builds[1].market_id}`),
    );
    const table = screen.getByTestId('haul-table');
    expect(within(table).getByText('On your carrier')).toBeTruthy();
    expect(within(table).getByText('In your hold')).toBeTruthy();
    expect(within(table).getByText('Still to buy')).toBeTruthy();
    const changed = answer.builds[1].needs.goods[0];
    const cells = within(within(table).getAllByRole('row')[1]).getAllByRole(
      'cell',
    );
    expect(cells.map((cell) => cell.textContent)).toEqual([
      `${changed.left.toLocaleString()} t`,
      `${(changed.carrier ?? 0).toLocaleString()} t`,
      '0 t',
      `${changed.to_buy.toLocaleString()} t`,
    ]);
  });

  // The first build was read yesterday, the second 40 days ago.
  function oneRecentOneOld(): HaulAnswer {
    const answer = answerFor(257);
    answer.builds[0] = { ...answer.builds[0], read_at: ago(1) };
    answer.builds[1] = { ...answer.builds[1], read_at: ago(40) };
    return answer;
  }

  it('asks once, and counts every build, when all were read lately', async () => {
    vi.mocked(api.getHaul).mockResolvedValue(answerFor(257));
    render(HaulBoard);
    await screen.findByTestId('haul-table');
    expect(api.getHaul).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.getHaul).mock.calls[0]).toEqual([]);
    expect(screen.getByTestId('haul-all')).toHaveTextContent('2 of 2 builds');
    expect(screen.queryByTestId('haul-stale')).toBeNull();
  });

  it('starts a build not read for a fortnight unticked, and says it may be finished', async () => {
    const answer = oneRecentOneOld();
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    const recent = await screen.findByTestId(
      `haul-count-${answer.builds[0].market_id}`,
    );
    const old = screen.getByTestId(`haul-count-${answer.builds[1].market_id}`);
    expect(recent).toBeChecked();
    expect(old).not.toBeChecked();
    // Both builds stay listed; one is marked.
    expect(screen.getByTestId('haul-stale')).toHaveTextContent(
      'Not read for over 14 days: it may be finished.',
    );
    expect(screen.getAllByTestId('haul-stale')).toHaveLength(1);
    expect(screen.getByTestId('haul-all')).toHaveTextContent('1 of 2 builds');
    // The total was asked for again, adding up the recent build alone.
    await waitFor(() => expect(api.getHaul).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.getHaul).mock.calls[1][1]).toEqual([
      answer.builds[0].market_id,
    ]);
  });

  it('adds up again when a build is ticked or unticked, and keeps the choice', async () => {
    const answer = oneRecentOneOld();
    const [recentId, oldId] = answer.builds.map((build) => build.market_id);
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    await fireEvent.click(await screen.findByTestId(`haul-count-${oldId}`));
    await waitFor(() =>
      expect(vi.mocked(api.getHaul).mock.calls.at(-1)?.[1]).toEqual([
        recentId,
        oldId,
      ]),
    );
    expect(screen.getByTestId('haul-all')).toHaveTextContent('2 of 2 builds');
    await fireEvent.click(screen.getByTestId(`haul-count-${recentId}`));
    await waitFor(() =>
      expect(vi.mocked(api.getHaul).mock.calls.at(-1)?.[1]).toEqual([oldId]),
    );
    expect(
      JSON.parse(localStorage.getItem('edfinder.haul.counted') ?? ''),
    ).toEqual({ [String(oldId)]: true, [String(recentId)]: false });

    // Next visit: the member's own ticks win over how old a reading is.
    cleanup();
    vi.mocked(api.getHaul).mockClear();
    render(HaulBoard);
    expect(await screen.findByTestId(`haul-count-${oldId}`)).toBeChecked();
    expect(screen.getByTestId(`haul-count-${recentId}`)).not.toBeChecked();
    await waitFor(() => expect(api.getHaul).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.getHaul).mock.calls[1][1]).toEqual([oldId]);
  });

  it('counts none when every build is unticked', async () => {
    const answer = answerFor(257);
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    for (const build of answer.builds) {
      await fireEvent.click(
        await screen.findByTestId(`haul-count-${build.market_id}`),
      );
    }
    await waitFor(() =>
      expect(vi.mocked(api.getHaul).mock.calls.at(-1)?.[1]).toEqual([]),
    );
    expect(screen.getByTestId('haul-all')).toHaveTextContent('0 of 2 builds');
  });

  it('says how much of the carrier the journal accounts for, when it is less than the total', async () => {
    const answer = answerFor(257);
    vi.mocked(api.getHaul).mockResolvedValue({
      ...answer,
      carrier_total_t: 18_777,
      carrier_total_at: ago(1 / 24),
      carrier_counted_t: 1_803,
    });
    render(HaulBoard);
    const note = await screen.findByTestId('haul-carrier-note');
    expect(note).toHaveTextContent('Your carrier holds 18,777 t in all');
    expect(note).toHaveTextContent(
      'The journal accounts for 1,803 t of it, added up from the transfers it has seen',
    );
    expect(note).toHaveTextContent('"Still to buy" may be too high');
    cleanup();

    // Status seen, no transfers yet.
    vi.mocked(api.getHaul).mockResolvedValue({
      ...answer,
      carrier_total_t: 18_777,
      carrier_total_at: ago(1 / 24),
      carrier_counted_t: null,
    });
    render(HaulBoard);
    expect(await screen.findByTestId('haul-carrier-note')).toHaveTextContent(
      'The journal has shown no transfers to it yet, so nothing is taken off.',
    );
    cleanup();

    // Everything accounted for, or nothing known of the carrier: no note.
    for (const figures of [
      { carrier_total_t: 1_803, carrier_counted_t: 1_803 },
      { carrier_total_t: null, carrier_counted_t: null },
    ]) {
      vi.mocked(api.getHaul).mockResolvedValue({ ...answer, ...figures });
      render(HaulBoard);
      await screen.findByTestId('haul-table');
      expect(screen.queryByTestId('haul-carrier-note')).toBeNull();
      cleanup();
    }
  });

  it('says how to start when there are no builds', async () => {
    vi.mocked(api.getHaul).mockResolvedValue({
      hold_size_t: null,
      hold_size_at: null,
      hold_at: null,
      carrier_at: null,
      builds: [],
      together: { goods: [], left_t: 0, to_buy_t: 0, trips: null },
    });
    render(HaulBoard);
    await screen.findByTestId('haul-empty');
    // The plugin is right there to download, with its keys.
    expect(await screen.findByTestId('plugin-download')).toHaveAttribute(
      'href',
      '/api/v1/plugin/download',
    );
    expect(screen.queryByTestId('haul-setup')).toBeNull();
    expect(screen.getByTestId('haul-hold')).toHaveTextContent(
      'until then it cannot count trips',
    );
  });

  it('says so while Haul is not ready on the site', async () => {
    vi.mocked(api.getHaul).mockRejectedValue(
      new ApiError(503, '/api/v1/haul', {
        detail: 'Haul is not ready on this site yet.',
      }),
    );
    render(HaulBoard);
    expect(await screen.findByTestId('haul-not-ready')).toBeTruthy();
  });

  it('says the site could not be reached rather than showing an error page', async () => {
    vi.mocked(api.getHaul).mockRejectedValue(
      new ApiError(
        530,
        '/api/v1/haul',
        '<!DOCTYPE html><html><body>Error 1033</body></html>',
      ),
    );
    render(HaulBoard);
    expect(await screen.findByTestId('haul-problem')).toHaveTextContent(
      'The site could not be reached. Try again in a minute.',
    );
  });

  it('asks a visitor to sign in, and asks the site nothing', async () => {
    (auth as typeof auth & { set: (value: AuthState) => void }).set({
      authenticated: false,
      loading: false,
      user: null,
      ownerClaimAvailable: false,
      error: null,
    });
    render(HaulBoard);
    expect(
      screen.getByRole('heading', { name: 'Sign in to see your builds' }),
    ).toBeTruthy();
    await waitFor(() => expect(api.getHaul).not.toHaveBeenCalled());
  });
});
